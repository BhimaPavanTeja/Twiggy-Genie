// Explicit opt-in for Twiggy's simulator. Creates two test users and cancels a simulated order.
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
if (!process.argv[2]) throw new Error('Provide a Twiggy simulator origin.')
const { origin: url } = new URL(process.argv[2])
const sessions = []
const headers = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t })
async function fresh() {
  const r = await fetch(url + '/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], budget: 500, city: 'Bengaluru' }),
  })
  assert.equal(r.status, 200)
  assert.notEqual(r.headers.get('X-Twiggy-Storage'), 'temporary')
  const { token } = await r.json()
  const c = new Client({ name: 'evaluation', version: '1.0.0' })
  sessions.push([token, c])
  await c.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  const { tools } = await c.listTools()
  assert.equal(tools.length, 8)
  assert.ok(tools.every((t) => t.outputSchema.properties && t.inputSchema.properties))
  return async (name, args = {}, reject = false) => {
    const result = await c.callTool({ name, arguments: args })
    assert.equal(!!result.isError, reject, name)
    return result.structuredContent
  }
}
try {
  const a = await fresh(),
    b = await fresh()
  const s = await a('search_restaurants', { cuisine: 'South Indian', veg: true, max_price: 400 })
  assert.ok(s.restaurants.length)
  assert.ok((await a('get_menu', { restaurant_id: 'R001' })).dishes.some((d) => d.id === 'D0001'))
  await a('add_to_cart', { dish_id: 'D0002' }, true)
  await a('add_to_cart', { dish_id: 'D0001' })
  await a('add_to_cart', { dish_id: 'D0001' }, true)
  assert.equal((await b('view_cart')).total, 0)
  assert.equal((await a('view_cart')).total, 343)
  const { confirmation_id } = await a('preview_order')
  await b('place_order', { confirmation_id }, true)
  const { order_id } = await a('place_order', { confirmation_id })
  assert.ok(order_id)
  await a('place_order', { confirmation_id }, true)
  await b('track_order', { order_id }, true)
  const o = await a('track_order', { order_id })
  assert.equal(o.total, 343)
  assert.equal((await a('cancel_order', { order_id })).status, 'CANCELLED')
  console.log(
    'All eight live tools, typed schemas, per-user isolation, diet, budget, confirmation replay and simulated cancellation passed.',
  )
} finally {
  for (const [token, c] of sessions) {
    await c.close()
    await fetch(url + '/api/logout', { method: 'POST', headers: headers(token) })
  }
}
