const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { launch } = require('./config.cjs')
const { version } = require('./package.json')
const { lookup } = require('./help.cjs')

async function connect() {
  const client = new Client({ name: 'ungcheon-lab', version })
  const transport = new StdioClientTransport({ ...launch, cwd: __dirname, stderr: 'ignore' })
  try {
    await client.connect(transport, { timeout: 8000 })
    return client
  } catch (error) {
    await transport.close()
    throw error
  }
}
// The browser can request an index, a known topic, or the standard bell schedule.
// No text, session, URL, path, tool name or executable comes from the browser.
function route(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) return null
  if (body.view === 'index') return { name: 'search_help', arguments: {} }
  if (body.view === 'bells') return { name: 'get_bell_schedule', arguments: {} }
  if (typeof body.guide === 'string' && lookup(body.guide))
    return { name: 'get_guide', arguments: { id: body.guide } }
  return null
}
function makeBridge() {
  let connection,
    timer,
    pending = 0
  async function close() {
    clearTimeout(timer)
    const previous = connection
    connection = null
    if (previous) await previous.then((c) => c.close()).catch(() => {})
  }
  async function query(body) {
    const request = route(body)
    if (!request) throw Object.assign(Error('지원하지 않는 도움말 요청입니다.'), { status: 400 })
    clearTimeout(timer)
    pending++
    try {
      connection ??= connect()
      const client = await connection
      const result = await client.callTool(request, undefined, { timeout: 5000 })
      if (result.isError || !result.structuredContent) throw Error('unavailable')
      return result.structuredContent
    } catch {
      await close()
      throw Object.assign(Error('도움말 MCP 연결을 확인한 뒤 다시 시도하세요.'), { status: 503 })
    } finally {
      pending--
      if (pending === 0 && connection) timer = setTimeout(close, 120000).unref()
    }
  }
  return { query, close }
}
module.exports = { makeBridge, connect, route }
