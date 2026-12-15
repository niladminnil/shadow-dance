#!/usr/bin/env node
// 骨匠 OSSA — MCP 服务器（stdio，JSON-RPC 2.0，零依赖）
// 把无头实例的 /v1 API 暴露成 MCP 工具，任何支持 MCP 的客户端都能直接驱动工程：
//   {"command":"node","args":["mcp/ossa-mcp.mjs"]}
// 环境变量：OSSA_ROOT 应用目录(默认本文件上级)、OSSA_ALLOW 额外可读目录(逗号分隔)、
//           OSSA_MCP_NO_AUTOSTART=1 禁止自动起服务、ANIMCLI_TOKEN_FILE 指定实例
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findInstance, startInstance } from '../cli/instance.mjs'
import { schemaToJsonSchema } from '../src/agent/runtime.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(process.env.OSSA_ROOT || path.join(HERE, '..'))
const AUTO_START = process.env.OSSA_MCP_NO_AUTOSTART !== '1'

let connection
function ensureConn() {
  connection ??= (async () => {
    const live = await findInstance(APP_ROOT)
    if (live) return live
    if (!AUTO_START) throw new Error('没有运行中的 OSSA 无头实例')
    return startInstance(APP_ROOT, {
      allow: process.env.OSSA_ALLOW,
      allowWrite: process.env.OSSA_ALLOW_WRITE,
      desktop: process.env.OSSA_DESKTOP === '1',
    })
  })().catch((error) => { connection = null; throw error })
  return connection
}

async function api(pathname, body) {
  const c = await ensureConn()
  const res = await fetch(`http://127.0.0.1:${c.port}${pathname}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': c.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({ ok: false, error: { code: 'BAD_RESPONSE', message: 'non-JSON response' } }))
  if (!res.ok || !j.ok) {
    const e = new Error((j.error && j.error.message) || `HTTP ${res.status}`)
    e.code = (j.error && j.error.code) || 'HTTP_' + res.status
    throw e
  }
  return j.result
}

async function command(name, args = {}, extra = {}) {
  return api('/v1/command', { name, args, ...extra })
}

// ---------------------------------------------------------------- 工具定义
const BUILTIN = [
  {
    name: 'ossa_open_project',
    description: '打开一个 Spine 工程或 .ossa.json 工程（绝对路径，或相对应用目录）。会顺带加载同目录/子目录的 atlas 与贴图。',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: '工程 json 路径' } }, required: ['path'] },
    call: (a) => command('openProject', { path: a.path }),
  },
  {
    name: 'ossa_project_info',
    description: '读取当前工程概要：骨骼/插槽/皮肤数量、动画列表、当前动画与时间、内容哈希。',
    inputSchema: { type: 'object', properties: { txn: { type: 'string' } } },
    call: ({ txn } = {}) => command('projectInfo', {}, { txn }),
  },
  {
    name: 'ossa_scene',
    description: '查询场景结构：骨骼层级（含 setup 位移/旋转）与插槽列表。',
    inputSchema: {
      type: 'object',
      properties: {
        depth: { type: 'number', description: '骨骼层级深度，默认 2' },
        select: { type: 'string', enum: ['all', 'bones', 'slots'] },
        txn: { type: 'string' },
      },
    },
    call: (a) => command('sceneQuery', { depth: a.depth == null ? 2 : a.depth, select: a.select || null }, { txn: a.txn }),
  },
  {
    name: 'ossa_render',
    description: '把当前工程渲染成一帧 PNG（无头 WebGL，不弹窗）。返回像素哈希与包围盒；给 out 时直接写文件。',
    inputSchema: {
      type: 'object',
      properties: {
        anim: { type: 'string', description: '动画名（省略则用当前姿态）' },
        time: { type: 'number', description: '动画时间（秒）' },
        width: { type: 'number' },
        height: { type: 'number' },
        out: { type: 'string', description: 'PNG 输出绝对路径' },
        txn: { type: 'string' },
      },
    },
    call: async (a) => {
      const args = { width: a.width || 512, height: a.height || 512 }
      if (a.anim) args.anim = a.anim
      if (typeof a.time === 'number') args.time = a.time
      if (a.out) args.out = a.out
      return command('renderFrame', args, { txn: a.txn })
    },
  },
  {
    name: 'ossa_validate',
    description: '检查工程结构：插槽骨骼是否存在、动画轨道是否指向已删除对象等。',
    inputSchema: { type: 'object', properties: { txn: { type: 'string' }, version: { type: 'string' } } },
    call: ({ txn, version } = {}) => command('validate', { version }, { txn }),
  },
  {
    name: 'ossa_exec',
    description: '调用任意无头命令（编辑/查询），返回结果与文档差异。先用 ossa_tools 查命令名与参数。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '命令名，例如 bone.create、keyframe.insert、export.spine' },
        args: { type: 'object', additionalProperties: true },
        dryRun: { type: 'boolean', description: '在隔离工作区预演' },
        txn: { type: 'string', description: '活动事务的 token' },
      },
      required: ['name'],
    },
    call: (a) => command(a.name, a.args || {}, { dryRun: a.dryRun === true, txn: a.txn }),
  },
  {
    name: 'ossa_tools',
    description: '列出全部无头命令及其参数表（bone/slot/anim/keyframe/doc/export 等）。',
    inputSchema: { type: 'object', properties: {} },
    call: () => command('tools', {}),
  },
  {
    name: 'ossa_batch',
    description: '一次提交多条命令（顺序执行，返回每条的结果与差异），适合脚本化搭建/批量改键。',
    inputSchema: {
      type: 'object',
      properties: {
        commands: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' }, args: { type: 'object' }, dryRun: { type: 'boolean' } }, required: ['name'] },
        },
        txn: { type: 'string', description: '活动事务的 token' },
      },
      required: ['commands'],
    },
    call: async (a) => {
      const c = await ensureConn()
      const res = await fetch(`http://127.0.0.1:${c.port}/v1/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-anim-token': c.token },
        body: JSON.stringify({ commands: a.commands || [], txn: a.txn }),
      })
      const j = await res.json()
      if (!res.ok) throw Object.assign(new Error((j.error && j.error.message) || 'batch failed'), { code: 'BATCH_FAILED' })
      return j.result
    },
  },
]

// dotted 命令也各暴露一个工具，方便客户端直接点选
async function dynamicTools() {
  let list = []
  try { list = await command('tools', {}) } catch { return [] }
  return list
    .filter((t) => !['tools'].includes(t.name))
    .map((t) => {
      const inputSchema = schemaToJsonSchema(t.schema)
      inputSchema.properties.txn = { type: 'string', description: '活动事务的 token' }
      if (t.write || t.editsSession) inputSchema.properties.dryRun = { type: 'boolean', description: '在隔离工作区预演' }
      return {
        name: 'ossa_' + t.name.replace(/[.\-]/g, '_'),
        description: '无头命令 ' + t.name,
        inputSchema,
        call: ({ txn, dryRun, ...args }) => command(t.name, args, { txn, dryRun: dryRun === true }),
        dotted: t.name,
      }
    })
}

let cachedTools = null
async function allTools() {
  if (cachedTools) return cachedTools
  const dyn = await dynamicTools()
  // 实例还没起来时不要缓存空列表，否则之后再也拿不到 dotted 命令
  const byName = new Map(BUILTIN.map(t => [t.name, t]))
  for (const tool of dyn) if (!byName.has(tool.name)) byName.set(tool.name, tool)
  const tools = [...byName.values()]
  if (dyn.length) cachedTools = tools
  return tools
}

function findTool(name) {
  return (cachedTools || []).find((t) => t.name === name) || BUILTIN.find((t) => t.name === name)
}

// ---------------------------------------------------------------- JSON-RPC over stdio
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}
function ok(id, result) { send({ jsonrpc: '2.0', id, result }) }
function fail(id, code, message, data) { send({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } }) }

async function handle(msg) {
  const { id, method, params } = msg || {}
  if (!method) return
  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: (params && params.protocolVersion) || '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'ossa', version: '1.0.0' },
      instructions: '影舞的动画工程操作接口。先 ossa_open_project，再 ossa_project_info / ossa_scene 了解结构，用 ossa_exec 改骨骼与关键帧，用 ossa_render 出帧自检。',
    })
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return
  if (method === 'ping') return ok(id, {})
  if (method === 'tools/list') {
    try {
      const tools = await allTools()
      return ok(id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    } catch (e) {
      return fail(id, -32603, '工具列表获取失败：' + (e.message || e))
    }
  }
  if (method === 'tools/call') {
    const name = params && params.name
    const args = (params && params.arguments) || {}
    await allTools()
    const tool = findTool(name)
    if (!tool) return fail(id, -32602, '未知工具：' + name)
    try {
      const r = await tool.call(args)
      const text = typeof r === 'string' ? r : JSON.stringify(r, null, 1)
      return ok(id, { content: [{ type: 'text', text }], isError: false })
    } catch (e) {
      return ok(id, { content: [{ type: 'text', text: JSON.stringify({ ok: false, code: e.code || 'ERROR', message: e.message || String(e) }) }], isError: true })
    }
  }
  if (method === 'resources/list') return ok(id, { resources: [] })
  if (method === 'prompts/list') return ok(id, { prompts: [] })
  return fail(id, -32601, 'Method not found: ' + method)
}

let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  for (;;) {
    const nl = buf.indexOf('\n')
    if (nl < 0) break
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue }
    Promise.resolve(handle(msg)).catch((e) => {
      if (msg && msg.id != null) fail(msg.id, -32603, e.message || String(e))
    })
  }
})
process.stdin.on('end', () => process.exit(0))
