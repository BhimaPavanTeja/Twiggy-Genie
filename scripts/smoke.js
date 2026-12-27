import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// Exercise the built app over HTTP. Never log response bodies or bearer tokens.
export async function smoke(base) {
  const client = new Client({ name: 'twiggy-release-check', version: '1.0.0' })
  const home = await fetch(base, { signal: AbortSignal.timeout(15000) })
  assert.ok(home.ok && (await home.text()).includes('Twiggy Genie'), 'Missing app shell')
  const headers = { 'Content-Type': 'application/json' }
  const post = async (path, body) => {
    const res = await fetch(new URL(path, base), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    })
    assert.ok(res.ok, path + ' returned HTTP ' + res.status)
    return res
  }
  const issued = await post('/api/eval/token', {
    city: 'Bengaluru',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 500,
  })
  if (issued.headers.get('X-Twiggy-Storage') === 'temporary') {
    console.warn('Demo mode. Connect a private Vercel Blob store for durable sessions.')
  }
  const { token } = await issued.json()
  assert.ok(typeof token === 'string' && token.length > 0, 'Missing evaluation token')
  headers.Authorization = 'Bearer ' + token
  try {
    const chat = await post('/api/chat', { message: 'Something spicy under ₹300 in 30 minutes' })
    const result = JSON.parse((await chat.text()).trim().split('\n').at(-1))
    assert.ok(result.type === 'done' && result.kind === 'preview', 'Chat preview failed')
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: headers.Authorization } },
      }),
    )
    const { tools } = await client.listTools()
    assert.equal(tools.length, 8)
    const cart = await client.callTool({ name: 'view_cart', arguments: {} })
    assert.ok(!cart.isError && cart.structuredContent.items.length === 1, 'MCP could not read cart')
    const { total, eta_minutes } = cart.structuredContent
    assert.ok(total > 0 && total < 300 && total === result.preview.total && eta_minutes <= 30)
    await post('/api/logout', {})
    const denied = await fetch(new URL('/api/cart', base), {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    assert.equal(denied.status, 401, 'Logout failed to revoke access')
    console.log('App shell, guest auth, chat, saved cart, MCP and logout passed.')
  } finally {
    await client.close()
  }
}

if (process.argv[2]) {
  await smoke(new URL(process.argv[2]).origin)
} else {
  const { default: app } = await import('../api/index.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await smoke('http://127.0.0.1:' + server.address().port)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
