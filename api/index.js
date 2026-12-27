import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { account, login, create, demoMode } from '../lib/store.js'
import { execute, profileSchema, view, track, invalidate } from '../lib/commerce.js'
import { remote } from '../lib/mcp.js'
import { chat } from '../lib/genie.js'

const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Referrer-Policy', 'no-referrer')
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
  )
  next()
})
if (process.env.VERCEL) app.set('trust proxy', 1)
app.use(express.static('public'))
app.use(express.json({ limit: '32kb' }))
app.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (demoMode) res.set('X-Twiggy-Storage', 'temporary')
  next()
})
const limit = rateLimit({ windowMs: 60000, limit: 90, standardHeaders: true, legacyHeaders: false })
app.post('/api/eval/token', limit, async (req, res) => res.json(await create(req.body)))
app.post('/api/signup', limit, async (req, res) => res.json(await create(req.body, true)))
app.post('/api/login', limit, async (req, res) => res.json(await login(req.body)))
app.use(async (req, res, next) => {
  const token = req.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]
  req.account = await account(token)
  next()
})
app.post(
  '/mcp',
  (req, res, next) => {
    // Native clients may omit Origin. Reject cross-site browser requests.
    const origin = req.get('origin')
    if (origin && origin !== req.protocol + '://' + req.get('host')) return res.sendStatus(403)
    next()
  },
  remote,
)
app.all('/mcp', (req, res) => res.set('Allow', 'POST').sendStatus(405))
app.post('/api/logout', async (req, res) => {
  req.account.logout()
  await req.account.save()
  res.sendStatus(204)
})
app.get('/api/me', (req, res) => {
  const u = req.account.user
  res.json({
    demoMode,
    canConfirm: !!u.chatConfirmation && u.pending?.expires_at > Date.now(),
    profile: u.profile,
    email: u.email,
    cart: view(u),
    messages: u.messages,
    orders: u.orders.slice(0, 20).map((o) => track(u, o)),
  })
})
app.post('/api/chat/reset', async (req, res) => {
  const u = req.account.user
  u.messages = []
  invalidate(u)
  if (!u.cart.length) delete u.constraints
  await req.account.save()
  res.sendStatus(204)
})
app.put('/api/profile', async (req, res) => {
  const u = req.account.user
  const updated = profileSchema.parse({ ...u.profile, ...req.body })
  if (updated.city !== u.profile.city && req.body.lat == null) {
    delete updated.lat
    delete updated.lng
  }
  u.profile = updated
  invalidate(u)
  delete u.constraints
  const cart = view(u)
  if (cart.items.some((i) => !i.eligible) || cart.total > updated.budget) u.cart = []
  await req.account.save()
  res.json(updated)
})
const route =
  (name, args = (req) => req.body || {}) =>
  async (req, res) => {
    const out = execute(req.account.user, name, args(req))
    await req.account.save()
    res.json(out)
  }
function searchFilters(req) {
  return Object.fromEntries(
    Object.entries(req.query).map(([k, v]) => [
      k,
      k.startsWith('min_') || k.startsWith('max_')
        ? Number(v)
        : k === 'veg'
          ? v === 'true'
          : k === 'allergens'
            ? String(v).split(',')
            : v,
    ]),
  )
}
app.get('/api/restaurants', route('search_restaurants', searchFilters))
app.get(
  '/api/restaurants/:restaurant_id/menu',
  route('get_menu', (req) => ({ ...searchFilters(req), ...req.params })),
)
app.get('/api/cart', route('view_cart'))
app.post('/api/cart', route('add_to_cart'))
app.post('/api/orders/preview', route('preview_order'))
app.post('/api/orders', route('place_order'))
app.get(
  '/api/orders/:order_id',
  route('track_order', (req) => req.params),
)
app.post(
  '/api/orders/:order_id/cancel',
  route('cancel_order', (req) => req.params),
)
app.get('/api/orders/:order_id/events', (req, res) => {
  const order = track(req.account.user, req.params)
  // Each connection lasts at most 20 seconds. Refresh storage for cancellations.
  res.set('Content-Type', 'text/event-stream')
  let last,
    closed = false
  const start = Date.now()
  res.on('close', () => {
    closed = true
  })
  async function push(o) {
    if (closed) return
    if (o.status !== last) {
      res.write('data: ' + JSON.stringify(o) + '\n\n')
      last = o.status
    }
    if (['DELIVERED', 'CANCELLED'].includes(last) || Date.now() - start > 20000) return res.end()
    setTimeout(async () => {
      if (closed) return
      try {
        const a = await account(req.get('authorization').split(' ')[1])
        await push(track(a.user, req.params))
      } catch {
        res.end()
      }
    }, 3000)
  }
  push(order)
})
app.post('/api/chat', rateLimit({ windowMs: 60000, limit: 90 }), async (req, res) => {
  const message = z.string().trim().min(1).max(500).parse(req.body?.message)
  res.set('Content-Type', 'application/x-ndjson')
  await chat(req.account, message, (event) => res.write(JSON.stringify(event) + '\n'))
  res.end()
})
app.use((err, req, res, next) => {
  if (err instanceof z.ZodError)
    err = { status: 400, message: err.issues[0].path.join('.') + ' ' + err.issues[0].message }
  const error = err.status && err.status < 500 ? err.message : 'Server error. Try again.'
  if (res.headersSent) return res.end(JSON.stringify({ type: 'error', error }) + '\n')
  if (err.status === 401) res.set('WWW-Authenticate', 'Bearer')
  if (!err.status) console.error(err.name)
  res.status(err.status || 500).json({ error })
})
export default app
