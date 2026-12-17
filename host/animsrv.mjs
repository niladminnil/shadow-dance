// 萤火 — 阶段 1 无头宿主：启动隐藏 Edge（headless=new）+ 静态服务 + CDP 桥 + /v1 API
// 不依赖可见窗口、不截屏；渲染走页面 canvas（离屏后备缓冲）。
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import url from 'node:url'
import { AgentRuntime } from '../src/agent/runtime.js'
import { buildBrief } from '../src/agent/context-builder.js'
import { MockProvider, OpenAICompatibleProvider } from '../src/agent/providers/provider.js'
import { createFileAccess, envRoots } from '../src/server/file-access.mjs'

const root = path.resolve(process.argv[2] || '.')
// --allow "D:\corpus,E:\assets"：把工程目录以外的素材库加入可读范围（多个用逗号分隔）
// --allow-write "D:\output"：批准可写的工作区（多个用逗号分隔）
const allowDirs = []
const writeDirs = []
let desktopMode = false
for (let i = 3; i < process.argv.length; i++) {
  const a = process.argv[i]
  if (a === '--allow' && process.argv[i + 1]) { allowDirs.push(process.argv[i + 1]); i++ }
  else if (a.startsWith('--allow=')) allowDirs.push(a.slice(8))
  else if (a === '--allow-write' && process.argv[i + 1]) { writeDirs.push(process.argv[i + 1]); i++ }
  else if (a.startsWith('--allow-write=')) writeDirs.push(a.slice('--allow-write='.length))
  else if (a === '--desktop') desktopMode = true
}
const readRoots = allowDirs.join(',').split(',').map((s) => s.trim()).filter(Boolean).map((d) => path.resolve(d))
const writeRoots = writeDirs.join(',').split(',').map((s) => s.trim()).filter(Boolean).map((d) => path.resolve(d))
const extraServeArgs = [
  '--headless',
  ...readRoots.flatMap((dir) => ['--read-root', dir]),
  ...writeRoots.flatMap((dir) => ['--write-root', dir]),
]
if (desktopMode) extraServeArgs.push('--desktop')
const hostPort = Number(process.env.ANIMSRV_PORT || 0)
const token = process.env.ANIMSRV_TOKEN || randomBytes(32).toString('hex')
const instanceId = randomUUID()
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p))
if (!EDGE) { console.error('EDGE_NOT_FOUND'); process.exit(2) }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
}

async function startStatic(port) {
  return spawn(process.execPath, [path.join(root, 'serve.mjs'), root, String(port), ...extraServeArgs], { stdio: 'ignore' })
}

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.ws = null }
  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true })
      this.ws.addEventListener('error', rej, { once: true })
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)
        clearTimeout(timer)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
      }
    })
    this.ws.addEventListener('close', () => {
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer)
        reject(new Error('浏览器调试连接已关闭'))
      }
      this.pending.clear()
    })
  }
  send(method, params = {}, sessionId = null, timeout = 30000) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('浏览器调试连接不可用'))
    const id = ++this.id
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('浏览器命令超时：' + method))
        this.ws.close()
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      try { this.ws.send(JSON.stringify(payload)) } catch (e) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e)
      }
    })
  }
  async evaluate(expr, sessionId, timeout = 60000) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId, timeout)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'EVAL_ERROR')
    return r.result && r.result.value
  }
}

async function launchEdge(devPort, profile, appUrl) {
  const args = [
    '--headless=new',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--remote-debugging-port=' + devPort,
    '--user-data-dir=' + profile,
    'about:blank',
  ]
  const proc = spawn(EDGE, args, { stdio: 'ignore' })
  return proc
}

async function waitDevTools(devPort, timeout = 30000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch('http://127.0.0.1:' + devPort + '/json/version')
      if (r.ok) {
        const j = await r.json()
        return { wsUrl: j.webSocketDebuggerUrl }
      }
    } catch { /* 还没起来 */ }
    await sleep(200)
  }
  throw new Error('DEVTOOLS_TIMEOUT')
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

async function main() {
  const output = await createFileAccess({
    appRoot: root, readRoots: [...envRoots(process.env.OSSA_READ_ROOTS), ...readRoots],
    writeRoots: [...envRoots(process.env.OSSA_WRITE_ROOTS), ...writeRoots], defaultWorkspace: desktopMode,
  })
  const writeCommandOutput = (file, data) => output.write(path.resolve(file), data)
  const staticPort = await freePort()
  const staticProc = await startStatic(staticPort)
  let tmpBase = os.tmpdir()
  try {
    const probe = await fs.promises.mkdtemp(path.join(tmpBase, 'animcli-probe-'))
    await fs.promises.rmdir(probe)
  } catch {
    tmpBase = path.join(root, '.tmp')
    await fs.promises.mkdir(tmpBase, { recursive: true })
  }
  const profile = await fs.promises.mkdtemp(path.join(tmpBase, 'animcli-edge-'))
  const devPort = await freePort()
  const edge = await launchEdge(devPort, profile, `http://127.0.0.1:${staticPort}/?headless=1`)
  const dt = await waitDevTools(devPort)
  const cdp = new CDP(dt.wsUrl)
  await cdp.connect()
  const appUrl = `http://127.0.0.1:${staticPort}/?headless=1`
  const { targetId } = await cdp.send('Target.createTarget', { url: appUrl })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })

  const t0 = Date.now()
  for (;;) {
    try {
      const ok = await cdp.evaluate('!!(window.__headless)', sessionId, 5000)
      if (ok) await cdp.evaluate('window.__APP_ROOT = ' + JSON.stringify(root), sessionId, 5000)
      if (ok) break
    } catch { /* 页面还在加载 */ }
    if (Date.now() - t0 > 60000) throw new Error('HEADLESS_PAGE_TIMEOUT')
    await sleep(200)
  }

  const logs = []
  let currentProject = null
  let heldLock = null
  let workQueue = Promise.resolve()
  const enqueue = (work) => {
    const pending = workQueue.then(work)
    workQueue = pending.catch(() => {})
    return pending
  }
  const conflict = (message) => Object.assign(new Error(message), { code: 'CONFLICT' })
  const holdProjectLock = () => {
    if (!currentProject) return
    const key = process.platform === 'win32' ? currentProject.toLowerCase() : currentProject
    const hash = createHash('sha256').update(key).digest('hex')
    const lock = path.join(tmpBase, 'animcli-lock-' + hash + '.json')
    const claim = () => fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, instanceId }), { flag: 'wx', mode: 0o600 })
    try { claim() } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let owner
      try { owner = JSON.parse(fs.readFileSync(lock, 'utf8')) } catch { throw conflict('project lock is busy') }
      try {
        process.kill(owner.pid, 0)
        throw conflict('project is locked by another instance')
      } catch (err) {
        if (err.code !== 'ESRCH') throw err
      }
      // 只清理已退出的进程留下的锁。重新声明仍使用独占创建。
      if (fs.readFileSync(lock, 'utf8') !== JSON.stringify(owner)) throw conflict('project lock changed')
      try { fs.unlinkSync(lock) } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      try { claim() } catch (err) {
        if (err.code === 'EEXIST') throw conflict('project is locked by another instance')
        throw err
      }
    }
    heldLock = lock
  }
  const releaseProjectLock = () => {
    if (!heldLock) return
    try {
      const owner = JSON.parse(fs.readFileSync(heldLock, 'utf8'))
      if (owner.instanceId === instanceId) fs.unlinkSync(heldLock)
    } catch { /* 锁可能已被清除 */ }
    heldLock = null
  }
  const record = (name, ms, ok, error) => {
    logs.push({ ts: new Date().toISOString(), name, ms, ok, error: error || null })
    if (logs.length > 500) logs.shift()
  }
  const builtin = new Set(['openProject', 'projectInfo', 'sceneQuery', 'renderFrame', 'validate', 'txnBegin', 'txnCommit', 'txnRollback', 'tools'])
  const evaluateCommand = async (name, args, { dryRun = false, txn } = {}) => {
    const request = builtin.has(name) ? { ...args, txn } : { name, args, dryRun, txn }
    const method = builtin.has(name) ? name : 'exec'
    const expr = `(async () => {
      try {
        return { value: await window.__headless[${JSON.stringify(method)}](${JSON.stringify(request)}) }
      } catch (error) {
        return { error: { message: String(error.message || error), code: error.code } }
      }
    })()`
    const response = await cdp.evaluate(expr, sessionId, 180000)
    if (response.error) throw Object.assign(new Error(response.error.message), { code: response.error.code })
    return response.value
  }
  const runCommand = async (name, args = {}, options = {}) => {
    const started = Date.now()
    let lockedThisCall = false
    try {
      if (name === 'openProject') {
        if (options.dryRun) throw Object.assign(new Error('project open does not support dry-run'), { code: 'USAGE' })
        if (typeof args.path !== 'string' || !args.path) throw Object.assign(new Error('project path required'), { code: 'USAGE' })
        args = { ...args, path: path.resolve(root, args.path) }
      }
      if (name === 'project.save' && typeof args.path === 'string' && args.path) {
        args = { ...args, path: path.resolve(args.path) }
      }
      if (name === 'txnBegin' && !heldLock) {
        holdProjectLock()
        lockedThisCall = !!heldLock
      }
      if (options.txn && args.out) throw conflict('disk writes require a committed project')
      let result = await evaluateCommand(name, args, options)
      if (name === 'openProject') {
        try { currentProject = fs.realpathSync.native(args.path) } catch { currentProject = args.path }
      }
      if (name === 'txnCommit' || name === 'txnRollback') releaseProjectLock()

      if (name === 'renderFrame' && result?.pngBase64) {
        const { pngBase64, ...meta } = result
        const bytes = Buffer.from(pngBase64, 'base64')
        const out = options.dryRun ? null : args.out || null
        if (out) await writeCommandOutput(out, bytes)
        result = { ...meta, out, bytes: bytes.length, ...(args.returnData ? { pngBase64 } : {}) }
      }
      const field = name === 'export.skel' ? 'skelBase64' : name === 'project.exportPackage' ? 'zipBase64' : null
      if (field && result?.result?.[field] && args.out) {
        const { [field]: encoded, ...meta } = result.result
        const bytes = Buffer.from(encoded, 'base64')
        const out = options.dryRun ? null : args.out
        if (out) await writeCommandOutput(out, bytes)
        result = { ...result, result: { ...meta, out, bytes: bytes.length } }
      }
      record(name, Date.now() - started, true)
      return result
    } catch (e) {
      if (lockedThisCall) releaseProjectLock()
      record(name, Date.now() - started, false, String(e.message || e))
      if (e.status === 403) e.code = 'DENIED'
      if (!e.code && name === 'openProject') e.code = 'PROJECT_LOAD_FAILED'
      throw e
    }
  }
  const runInPage = (name, args, options) => enqueue(() => runCommand(name, args, options))

  // Agent：provider 选择（环境变量优先；无 key 用 mock，便于测试）
  const provider = process.env.OPENAI_API_KEY
    ? new OpenAICompatibleProvider({
        baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
        apiKey: process.env.OPENAI_API_KEY,
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      })
    : new (class extends MockProvider {
        async chat(req) {
          const last = req.messages[req.messages.length - 1]
          const goal = last && last.role === 'user' ? last.content : ''
          return { content: '（mock 模式，未配置 OPENAI_API_KEY）已理解目标：' + goal, toolCalls: [] }
        }
      })([])
  const runtimeRuns = []

  const buildAgentBrief = async ({ goal = '', permission = 'suggest', budget = 6000 } = {}) => {
    let tools = []
    let project = {}
    try { tools = await runInPage('tools', {}) } catch { /* 忽略 */ }
    try {
      const info = await runInPage('projectInfo', {})
      project = { name: info.project, bones: info.bones, slots: info.slots, anims: info.animations ? info.animations.length : 0, anim: info.anim, time: info.time }
    } catch { /* 忽略 */ }
    return buildBrief({ project, tools, permission, budget, userGoal: goal, guide: '' })
  }

  const server = http.createServer(async (req, res) => {
    const u = url.parse(req.url, true)
    const hostname = req.headers.host
    const port = req.socket.localPort
    if (!['127.0.0.1', 'localhost'].some((name) => hostname === name + ':' + port) ||
      (req.headers.origin && req.headers.origin !== 'http://' + hostname) ||
      (req.headers['sec-fetch-site'] && !['none', 'same-origin'].includes(req.headers['sec-fetch-site']))) {
      return sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: 'invalid request origin' } })
    }
    const auth = req.headers['x-anim-token']
    if (auth !== token) return sendJson(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'invalid token' } })
    if (u.pathname === '/v1/health') return sendJson(res, 200, { ok: true, renderer: 'webgl', pid: process.pid, instanceId, root })
    if (u.pathname === '/v1/shutdown' && req.method === 'POST') {
      res.once('finish', shutdown)
      sendJson(res, 200, { ok: true, pid: process.pid, instanceId })
      return
    }
    if (u.pathname === '/agent') {
      try {
        const html = fs.readFileSync(path.join(root, 'src', 'agent', 'ui.html'), 'utf8').replace('__TOKEN__', token)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(html)
      } catch (e) {
        sendJson(res, 500, { ok: false, error: { code: 'UI_MISSING', message: String(e.message || e) } })
      }
      return
    }    if (u.pathname === '/v1/agent/brief') {
      const brief = await buildAgentBrief({ goal: String(u.query.goal || ''), permission: String(u.query.permission || 'suggest'), budget: Number(u.query.budget || 6000) })
      return sendJson(res, 200, { ok: true, result: brief })
    }
    if (u.pathname === '/v1/agent/runs') {
      return sendJson(res, 200, { ok: true, result: runtimeRuns.map((r) => ({ id: r.id, goal: r.goal, status: r.status, steps: r.toolCalls.length, tokens: r.tokens, startedAt: r.startedAt })) })
    }
    if (u.pathname.startsWith('/v1/agent/runs/') && u.pathname.endsWith('/replay')) {
      const id = u.pathname.split('/')[4]
      const run = runtimeRuns.find((r) => r.id === id)
      if (!run) return sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'run not found' } })
      return sendJson(res, 200, { ok: true, result: run.events || [] })
    }
    if (u.pathname === '/v1/agent/chat' && req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      let body = {}
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { return sendJson(res, 400, { ok: false, error: { code: 'BAD_JSON', message: 'body must be JSON' } }) }
      const goal = String(body.goal || '')
      if (!goal) return sendJson(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'goal required' } })
      const permission = body.permission || 'suggest'
      const brief = await buildAgentBrief({ goal, permission, budget: body.budget || 6000 })
      const events = []
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' })
      const send = (ev) => {
        const safe = ev && ev.type === 'start'
          ? { type: 'start', runId: ev.run && ev.run.id, goal: ev.run && ev.run.goal }
          : ev
        events.push(safe)
        res.write('data: ' + JSON.stringify(safe) + '\n\n')
      }
      let tools = []
      try { tools = await runInPage('tools', {}) } catch { /* 忽略 */ }
      const rt = new AgentRuntime({ provider, executeTool: runInPage, listTools: tools, permission, onEvent: send })
      const run = await rt.run({ goal, brief, confirm: async () => body.confirmWrites === true })
      run.events = events
      runtimeRuns.push(run)
      send({ type: 'result', runId: run.id, status: run.status, content: run.content || '', toolCalls: run.toolCalls })
      res.end()
      return
    }
    if (u.pathname === '/v1/tools') {
      try { return sendJson(res, 200, { ok: true, result: await runInPage('tools', {}) }) } catch (e) {
        return sendJson(res, 500, { ok: false, error: { code: 'TOOLS_FAILED', message: String(e.message || e) } })
      }
    }
    if (u.pathname === '/v1/logs') {
      return sendJson(res, 200, { ok: true, result: logs.slice(-Number(u.query.limit || 100)) })
    }
    if (u.pathname === '/v1/openapi.json') {
      return sendJson(res, 200, {
        openapi: '3.0.0',
        info: { title: '影舞 Agent API', version: '0.3' },
        paths: {
          '/v1/health': { get: {} },
          '/v1/command': { post: {} },
          '/v1/batch': { post: {} },
          '/v1/tools': { get: {} },
          '/v1/logs': { get: {} },
        },
      })
    }
    if (u.pathname === '/v1/batch' && req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return sendJson(res, 400, { ok: false, error: { code: 'BAD_JSON', message: 'body must be JSON' } }) }
      if (!Array.isArray(body?.commands) || body.commands.some((cmd) => typeof cmd?.name !== 'string')) {
        return sendJson(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'commands must be an array of named commands' } })
      }
      const results = await enqueue(async () => {
        const results = []
        for (const cmd of body.commands) {
          try {
            const result = await runCommand(cmd.name, cmd.args || {}, { dryRun: cmd.dryRun === true, txn: cmd.txn ?? body.txn })
            results.push({ ok: true, name: cmd.name, result })
          } catch (e) {
            results.push({ ok: false, name: cmd.name, error: { code: e.code || 'COMMAND_FAILED', message: String(e.message || e) } })
            if (body.stopOnError !== false) break
          }
        }
        return results
      })
      return sendJson(res, 200, { ok: results.every((r) => r.ok), result: results })
    }
    if (u.pathname === '/v1/command' && req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return sendJson(res, 400, { ok: false, error: { code: 'BAD_JSON', message: 'body must be JSON' } }) }
      const { name, args = {}, txn } = body || {}
      if (typeof name !== 'string' || !name) return sendJson(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'name required' } })
      try {
        const result = await runInPage(name, args, { txn, dryRun: body.dryRun === true })
        return sendJson(res, 200, { ok: true, result })
      } catch (e) {
        const code = e.code || 'COMMAND_FAILED'
        const status = code === 'CONFLICT' ? 409 : code === 'DENIED' ? 403 : 400
        return sendJson(res, status, { ok: false, error: { code, message: String(e.message || e) } })
      }
    }
    return sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: u.pathname } })
  })

  await new Promise((resolve) => server.listen(hostPort, '127.0.0.1', resolve))
  const port = server.address().port
  let tokenFile = path.join(process.env.ANIMCLI_TOKEN_DIR || tmpBase, `animcli-${process.pid}.json`)
  const connection = JSON.stringify({ port, token, pid: process.pid, instanceId, root })
  try {
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true })
    fs.writeFileSync(tokenFile, connection, { mode: 0o600 })
  } catch {
    const fallback = path.join(root, '.tmp')
    fs.mkdirSync(fallback, { recursive: true })
    tokenFile = path.join(fallback, `animcli-${process.pid}.json`)
    fs.writeFileSync(tokenFile, connection, { mode: 0o600 })
  }
  console.log(JSON.stringify({ ok: true, port, pid: process.pid, instanceId, tokenFile }))

  const shutdown = () => {
    releaseProjectLock()
    try { fs.unlinkSync(tokenFile) } catch { /* 忽略 */ }
    try { edge.kill() } catch { /* 忽略 */ }
    try { staticProc.kill() } catch { /* 忽略 */ }
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* 忽略 */ }
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
