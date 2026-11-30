// MCP over HTTP at /mcp/<grant> on the management UI's server, driven by the official SDK client's
// streamable HTTP transport in both eras:
// - the same tools as the stdio server for the same grant, and the command line's answers for a
//   read, a write, a refusal and a page; a management command called by name is refused as over stdio;
// - a connection is one scene: legacy, one connection; 2026-07-28, the scene `?session=` names;
// - legacy: an unknown session 404, DELETE ends it, at most 32 held; 2026-07-28: mirrored headers
//   checked against the body, an unknown method 404;
// - a plugin enabled is heard on the legacy GET stream and on a 2026-07-28 `subscriptions/listen`.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { startServer, type RunningServer } from '@pneuma-base/viewer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mcpOverHttp } from '../dist/mcp/http.js'
import { builtinPlugins } from '../dist/plugins.js'
import { factsOf, sandbox, tempDir, type Sandbox } from './helpers.js'
import { BOTH_FACES, call, connect, eraOptions, expectParity, library, ok, PARITY_CASES, sameStart, sceneRows, textOf, type Era } from './mcp-cases.js'

const servers: RunningServer[] = []
const views: ChildProcessWithoutNullStreams[] = []
afterAll(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
  for (const v of views.splice(0)) v.kill('SIGINT')
})

/** `pneuma-base view` for `lib`, the real command, on a free port; its endpoint once it printed its address. */
function viewEndpoint(sb: Sandbox, lib: string): Promise<string> {
  const child = sb.start(['view', lib, '--no-open', '--port', '0'])
  views.push(child)
  return new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
      const match = /(http:\/\/127\.0\.0\.1:\d+)\/\?token=/.exec(out)
      if (match) resolve(match[1] as string)
    })
    child.once('exit', (code) => reject(new Error(`view exited with ${code}: ${out}`)))
  })
}

/** The management UI's server for `lib` with MCP over HTTP, as `view` starts it, on a free port. */
async function serveHttp(sb: Sandbox, lib: string): Promise<RunningServer> {
  const home = join(sb.home, '.pneuma-base')
  const server = await startServer({ dir: lib, builtins: builtinPlugins, home, env: {}, port: 0, mcp: mcpOverHttp({ home, builtins: builtinPlugins, env: {}, cwd: sb.home }) })
  servers.push(server)
  return server
}

type Connected = { client: Client; transport: StreamableHTTPClientTransport }

async function connectHttp(server: RunningServer | string, grant: string, era: Era, session?: string): Promise<Connected> {
  const endpoint = typeof server === 'string' ? server : server.endpoint
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp/${grant}${session === undefined ? '' : `?session=${session}`}`))
  const client = new Client({ name: 'pneuma-base-test', version: '0' }, eraOptions(era))
  await client.connect(transport)
  return { client, transport }
}

const MODERN = '2026-07-28'
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} }

/** One raw POST to `/mcp/<grant>`, so a test can send any header or body. */
async function post(server: RunningServer, grant: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${server.endpoint}/mcp/${grant}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text, json: () => JSON.parse(text) }
}

const modernHeaders = (method: string, name?: string): Record<string, string> => ({ 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(name === undefined ? {} : { 'mcp-name': name }) })
const initialize = (id = 1) => ({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '0' } } })

describe.each(['legacy', 'modern'] as const)('MCP over HTTP from pneuma-base view (%s)', (era) => {
  let sb: Sandbox
  let http: Connected
  let stdio: Client
  beforeAll(async () => {
    sb = sandbox()
    const lib = library(sb)
    http = await connectHttp(await viewEndpoint(sb, lib), 'g', era, BOTH_FACES)
    stdio = await connect(sb, 'g', era)
    await sameStart(sb, http.client)
  })
  afterAll(async () => {
    await http?.client.close()
    await stdio?.close()
  })

  // The full list runs over standard input and output in mcp.test.ts; over HTTP, one case of each kind.
  it('speaks the era asked for, lists the stdio server’s tools, answers a read, a write, a refusal and a page as the command line does, and refuses a management command as over stdio', async () => {
    expect(http.client.getProtocolEra()).toBe(era)
    expect((await http.client.listTools()).tools).toEqual((await stdio.listTools()).tools)
    for (const argv of ['find notes --include-archived', 'put - --to notes/a.md --imported', 'archive notes/missing.md', 'show files --dir notes']) {
      const c = PARITY_CASES.find((p) => p[2].join(' ') === argv)
      if (c === undefined) throw new Error(`no parity case ${argv}`)
      await expectParity(sb, http.client, c)
    }
    const overHttp = await call(http.client, 'grant_create', { name: 'x', agent: 'y' })
    const overStdio = await call(stdio, 'grant_create', { name: 'x', agent: 'y' })
    expect(overHttp).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', reason: 'agent-session' } })
    expect(overHttp.structuredContent).toEqual(overStdio.structuredContent)
    expect(textOf(overHttp)).toBe(textOf(overStdio))
  })
})

describe('MCP over HTTP on the management UI’s server', () => {
  let sb: Sandbox
  let lib: string
  let server: RunningServer
  beforeAll(async () => {
    sb = sandbox()
    lib = library(sb)
    server = await serveHttp(sb, lib)
  })

  it('makes a connection one scene of the grant’s agent: a legacy one for all its calls; a 2026-07-28 one the scene `?session=` names, or with none each call the agent’s scene of the day', async () => {
    const { client } = await connectHttp(server, 'g', 'legacy')
    expect(textOf(await call(client, 'start', { sentence: '整理下单流程' }))).toContain('【已记录】')
    const ref = {namespace: 'drawing/job', id: 'J42', scope: 'studio'}
    expect(await call(client, 'put', { text: '# 流程\n', to: 'docs/flow.md', generated: true, 'origin-ref': [JSON.stringify(ref)] })).toMatchObject({ isError: false })
    expect(await call(client, 'inspect', {target: 'docs/flow.md'})).toMatchObject({
      structuredContent: {provenance: {kind: 'agent-generated', references:[ref], claims:[{evidence:'reported',ref}]}},
    })
    expect(await call(client, 'say', { kind: 'note', about: 'docs/flow.md', text: '初稿' })).toMatchObject({ isError: false })
    await client.close()
    const legacy = sceneRows(sb, lib).filter((row) => row.actor.name === 'claude')
    expect(legacy).toHaveLength(1)
    expect(legacy[0].text).toBe('整理下单流程')
    expect(legacy[0].meta[0].text).toBe('添加 1 个条目')

    const named = await connectHttp(server, 'g', 'modern', 'named-scene')
    expect(textOf(await call(named.client, 'start', { sentence: '整理支付服务' }))).toContain('【已记录】')
    expect(await call(named.client, 'put', { text: '# 支付\n', to: 'docs/pay.md', generated: true })).toMatchObject({ isError: false })
    await named.client.close()
    const anonymous = await connectHttp(server, 'g', 'modern')
    expect(await call(anonymous.client, 'put', { text: '# 别的\n', to: 'docs/other.md', generated: true })).toMatchObject({ isError: false })
    await anonymous.client.close()
    const scenes = [...new Set(factsOf(lib).map((f) => f.scene as string))]
    expect(scenes).toContain('named-scene')
    expect(scenes.filter((s) => s.startsWith('adhoc-claude-'))).toHaveLength(1)
    expect(sceneRows(sb, lib).filter((row) => row.actor.name === 'claude').map((row) => row.text)).toContain('整理支付服务')
  })

  it('keeps a legacy connection by its session id: needed after initialize, 404 when unknown or ended by DELETE, 400 with an era it does not serve; at most 32, a 33rd ending the one idle longest', async () => {
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(400)
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-session-id': 'no-such-session' })).status).toBe(404)
    const get = (headers: Record<string, string>) => fetch(`${server.endpoint}/mcp/g`, { headers: { accept: 'text/event-stream', ...headers } })
    expect((await get({})).status).toBe(400)
    expect((await get({ 'mcp-session-id': 'no-such-session' })).status).toBe(404)

    const opened = await post(server, 'g', initialize())
    expect(opened.status).toBe(200)
    const raw = opened.headers.get('mcp-session-id') as string
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 2, method: 'ping' }, { 'mcp-session-id': raw, 'mcp-protocol-version': '1999-01-01' })).status).toBe(400)
    expect((await post(server, 'g', { jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-session-id': raw })).status).toBe(202)

    const { client, transport } = await connectHttp(server, 'g', 'legacy')
    const id = transport.sessionId as string
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 2, method: 'ping' }, { 'mcp-session-id': id })).status).toBe(200)
    await transport.terminateSession()
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 3, method: 'ping' }, { 'mcp-session-id': id })).status).toBe(404)
    expect((await post(server, 'ro', { jsonrpc: '2.0', id: 3, method: 'ping' }, { 'mcp-session-id': id })).status).toBe(404)
    await client.close()

    const ids: string[] = []
    for (let i = 0; i < 33; i++) ids.push((await post(server, 'g', initialize())).headers.get('mcp-session-id') as string)
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 2, method: 'ping' }, { 'mcp-session-id': ids[0] as string })).status).toBe(404)
    expect((await post(server, 'g', { jsonrpc: '2.0', id: 2, method: 'ping' }, { 'mcp-session-id': ids[32] as string })).status).toBe(200)
  })

  it('answers a 2026-07-28 request whose mirrored headers match the body, a name given in base64 too, and refuses what the era does not take: a mirrored header missing or saying otherwise, a method or version it does not have, a batch; a notification is 202', async () => {
    const listTools = (id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/list', params: { _meta: META } })
    const callFind = (id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'find', arguments: { text: '甲' }, _meta: META } })
    const r = await post(server, 'g', listTools(), modernHeaders('tools/list'))
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('application/json')
    expect(r.json().result.tools.length).toBeGreaterThan(5)
    expect((await post(server, 'g', callFind(), modernHeaders('tools/call', 'find'))).json().result).toMatchObject({ isError: false })
    expect((await post(server, 'g', callFind(), modernHeaders('tools/call', `=?base64?${Buffer.from('find').toString('base64')}?=`))).status).toBe(200)

    for (const [body, headers] of [
      [callFind(), modernHeaders('tools/call', 'inspect')],
      [callFind(), modernHeaders('tools/call')],
      [callFind(), modernHeaders('tools/list', 'find')],
      [callFind(), { 'mcp-method': 'tools/call', 'mcp-name': 'find' }],
      [callFind(), { ...modernHeaders('tools/call', 'find'), 'mcp-protocol-version': '2025-11-25' }],
      [listTools(), {}],
    ] as const) {
      const refused = await post(server, 'g', body, headers)
      expect(refused.status, JSON.stringify(headers)).toBe(400)
      expect(refused.json(), JSON.stringify(headers)).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32020 } })
    }

    const unknown = await post(server, 'g', { jsonrpc: '2.0', id: 7, method: 'nothing/here', params: { _meta: META } }, modernHeaders('nothing/here'))
    expect(unknown.status).toBe(404)
    expect(unknown.json()).toMatchObject({ id: 7, error: { code: -32601 } })
    const future = { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' }
    const unsupported = await post(server, 'g', { jsonrpc: '2.0', id: 8, method: 'tools/list', params: { _meta: future } }, { ...modernHeaders('tools/list'), 'mcp-protocol-version': '2099-01-01' })
    expect(unsupported.status).toBe(400)
    expect(unsupported.json()).toMatchObject({ id: 8, error: { code: -32022, data: { supported: [MODERN] } } })

    expect((await post(server, 'g', [listTools(1), listTools(2)], modernHeaders('tools/list'))).status).toBe(400)
    expect((await post(server, 'g', { jsonrpc: '2.0', method: 'notifications/progress', params: {} }, { 'mcp-protocol-version': MODERN })).status).toBe(202)
  })
})

describe('a plugin added while connected over HTTP', () => {
  it('is heard on the legacy GET stream and on a 2026-07-28 subscriptions/listen stream', async () => {
    const sb = sandbox()
    const lib = join(tempDir(), 'lib')
    ok(sb.run(['init', lib]))
    ok(sb.run(['--library', lib, 'grant', 'create', 'g', '--agent', 'claude']))
    const server = await serveHttp(sb, lib)
    const clients = { legacy: (await connectHttp(server, 'g', 'legacy')).client, modern: (await connectHttp(server, 'g', 'modern')).client }
    try {
      const heard = { legacy: [] as string[], modern: [] as string[] }
      for (const era of ['legacy', 'modern'] as const) {
        clients[era].setNotificationHandler('notifications/tools/list_changed', () => void heard[era].push('tools'))
        if (era === 'modern') await clients[era].listen({ toolsListChanged: true })
        expect((await clients[era].listTools()).tools.map((t) => t.name), era).not.toContain('version_list')
      }
      ok(sb.run(['--library', lib, 'plugin', 'enable', 'version']))
      for (const era of ['legacy', 'modern'] as const) {
        await expect.poll(() => ({ era, heard: heard[era].includes('tools') }), { timeout: 15_000, interval: 200 }).toEqual({ era, heard: true })
        expect((await clients[era].listTools()).tools.map((t) => t.name), era).toContain('version_list')
      }
    } finally {
      await clients.legacy.close()
      await clients.modern.close()
    }
  })
})
