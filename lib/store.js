import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync } from 'node:fs'
import { get, put, BlobPreconditionFailedError } from '@vercel/blob'
import { z } from 'zod'
import { profileSchema, cleanProfile, fail } from './commerce.js'

// One document per account. Every mutation compares the version it read.
let db
// A project may also have a public Blob store under the SDK's default prefix.
// Explicit credentials take precedence over the default store's OIDC binding.
const privateStore = { access: 'private', token: process.env.TWIGGY_READ_WRITE_TOKEN || undefined }
const cloud = Boolean(
  privateStore.token || process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID,
)
// A standalone demo can use one warm function. Never downgrade an existing
// Blob connection on an error or let a stale token recreate a lost session.
export const demoMode =
  !cloud && Boolean(process.env.VERCEL || process.env.VERCEL_ENV === 'production')
if (!cloud) {
  if (demoMode && process.env.REQUIRE_PERSISTENCE === '1')
    throw Error('Connect a private Vercel Blob store.')
  const { DatabaseSync } = await import('node:sqlite')
  if (!demoMode) mkdirSync('.local', { recursive: true })
  db = new DatabaseSync(demoMode ? ':memory:' : process.env.DB_PATH || '.local/twiggy.db')
  db.exec(
    'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, data TEXT, version INTEGER)',
  )
}
async function read(id) {
  if (!cloud) return db.prepare('SELECT data,version FROM accounts WHERE id=?').get(id)
  // Request the stored representation. Compression can weaken the ETag needed for ifMatch.
  const obj = await get('users/' + id + '.json', {
    ...privateStore,
    useCache: false,
    headers: { 'Accept-Encoding': 'identity' },
  })
  return obj && { data: await new Response(obj.stream).text(), version: obj.blob.etag }
}
async function write(id, user, version) {
  const data = JSON.stringify(user)
  if (!cloud) {
    const result = version
      ? db
          .prepare('UPDATE accounts SET data=?,version=version+1 WHERE id=? AND version=?')
          .run(data, id, version)
      : db.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?,1)').run(id, data)
    if (!result.changes) fail('Account changed or already exists. Refresh and retry.', 409)
    return
  }
  try {
    await put('users/' + id + '.json', data, {
      ...privateStore,
      addRandomSuffix: false,
      allowOverwrite: !!version,
      ifMatch: version,
      contentType: 'application/json',
    })
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError || /already exists/.test(e.message))
      fail('Account changed or already exists. Refresh and retry.', 409)
    throw e
  }
}
const hash = (s) => createHash('sha256').update(s).digest('hex')
const key = () => randomBytes(32).toString('hex')
const derive = (password, salt) => promisify(scrypt)(password, salt, 64)
const credentials = z.object({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(8).max(128),
})
function session(id, user) {
  const secret = key()
  user.sessions = [
    ...user.sessions.filter((s) => s.expires > Date.now()).slice(-4),
    { digest: hash(secret), expires: Date.now() + 7 * 86400000 },
  ]
  return id + '.' + secret
}
export async function create(input, signup = false) {
  const profile = profileSchema.parse(input)
  const user = { profile, cart: [], orders: [], sessions: [], messages: [] }
  let id = key()
  if (signup) {
    const { email, password } = credentials.parse(input)
    if (email === 'demo@twiggy.test') fail('Reserved demo account')
    id = hash(email)
    user.salt = key()
    user.password = (await derive(password, user.salt)).toString('hex')
    user.email = email
  }
  const token = session(id, user)
  await write(id, user)
  return { token }
}
export async function login(input) {
  const { email, password } = credentials.parse(input)
  if (email === 'demo@twiggy.test' && password === 'Explore123!')
    return create({ name: 'Demo', city: 'Bengaluru', diet: 'veg', budget: 500 })
  const id = hash(email),
    record = await read(id),
    user = JSON.parse(record?.data || '{}')
  const actual = await derive(password, user.salt || key())
  if (!user.password || !timingSafeEqual(actual, Buffer.from(user.password, 'hex')))
    fail('Invalid email or password.', 401)
  const token = session(id, user)
  await write(id, user, record.version)
  return { token }
}
export async function account(token) {
  if (!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) fail('Bearer token required.', 401)
  const [id, secret] = token.split('.')
  const record = await read(id)
  const user = JSON.parse(record?.data || '{}'),
    digest = hash(secret)
  if (!user.sessions?.some((s) => s.digest === digest && s.expires > Date.now()))
    fail('Sign in again.', 401)
  user.profile = cleanProfile(user.profile)
  return {
    user,
    logout() {
      user.sessions = user.sessions.filter((s) => s.digest !== digest)
    },
    async save() {
      if (JSON.stringify(user) !== record.data) await write(id, user, record.version)
    },
  }
}
