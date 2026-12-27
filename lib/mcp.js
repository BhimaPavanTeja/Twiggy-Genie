import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { tools, execute } from './commerce.js'

function server(account) {
  const mcp = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(tools)) {
    mcp.registerTool(name, { description, inputSchema, outputSchema }, async (args) => {
      try {
        const result = execute(account.user, name, args)
        await account.save?.()
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        }
      } catch (e) {
        return {
          isError: true,
          content: [
            { type: 'text', text: e.status ? e.message : 'Tool failed. Refresh and retry.' },
          ],
        }
      }
    })
  }
  return mcp
}
export async function remote(req, res) {
  const mcp = server(req.account)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => mcp.close())
  await mcp.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
// A chat turn commits as one optimistic transaction, even with several calls.
export async function withClient(user, fn, emit) {
  const mcp = server({ user })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'genie-web', version: '1.0.0' })
  await mcp.connect(serverSide)
  try {
    await client.connect(clientSide)
    return await fn(async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      const summary = result.isError
        ? result.content[0].text
        : name === 'search_restaurants'
          ? result.structuredContent.restaurants.length + ' restaurants'
          : name === 'get_menu'
            ? result.structuredContent.dishes.length + ' dishes'
            : result.structuredContent.status || '₹' + result.structuredContent.total
      emit({ type: 'tool', name, summary, error: !!result.isError })
      if (result.isError) throw Object.assign(new Error(summary), { status: 400 })
      return result.structuredContent
    })
  } finally {
    await client.close()
    await mcp.close()
  }
}
