// 骨匠 OSSA — 本地服务：静态文件 + 本地工程浏览/读写 API（只用 Node 内置模块）
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { createFileAccess, createScope, envRoots, httpError, isWithin, resolveInScope } from './src/server/file-access.mjs'

const root = path.resolve(process.argv[2] || '.')
const port = Number(process.argv[3] || 8730)
const readRoots = envRoots(process.env.OSSA_READ_ROOTS)
const writeRoots = envRoots(process.env.OSSA_WRITE_ROOTS)
const mountSpecs = []
const trustedDirs = new Set(['src', 'assets', 'samples', 'tools', 'runtime', 'docs'])
for (let i = 4; i < process.argv.length; i++) {
  const [flag, inline] = process.argv[i].split(/=(.*)/s, 2)
  if (flag === '--headless' || flag === '--desktop') continue
  if (!['--read-root', '--write-root', '--mount'].includes(flag)) throw new Error('未知参数：' + flag)
  const value = inline ?? process.argv[++i]
  if (!value) throw new Error('缺少参数：' + flag)
  if (flag === '--read-root') readRoots.push(path.resolve(value))
  if (flag === '--write-root') writeRoots.push(path.resolve(value))
  if (flag !== '--mount') continue
  const eq = value.indexOf('=')
  if (eq < 0) throw new Error('挂载格式必须为 /前缀=目录')
  const prefix = value.slice(0, eq).replace(/\/$/, '')
  if (!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(prefix) ||
    trustedDirs.has(prefix.split('/')[1].toLowerCase()) || /^\/(?:api|file)(?:\/|$)/i.test(prefix)) {
    throw new Error('不可用的挂载前缀：' + prefix)
  }
  const mountRoot = path.resolve(value.slice(eq + 1))
  if (!value.slice(eq + 1)) throw new Error('挂载目录不能为空')
  mountSpecs.push({ prefix, root: mountRoot })
  readRoots.push(mountRoot)
}
const access = await createFileAccess({
  appRoot: root, readRoots, writeRoots,
  defaultWorkspace: !process.argv.includes('--headless') || process.argv.includes('--desktop'),
})
const mounts = await Promise.all(mountSpecs.map(async (mount) => ({ ...mount, scope: await createScope(mount.root) })))
const sessionToken = randomBytes(32).toString('hex')

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.atlas': 'text/plain; charset=utf-8', '.scml': 'text/xml; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.skel': 'application/octet-stream', '.zip': 'application/zip', '.fla': 'application/zip',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
}

function requestOrigin(req) {
  const actualPort = req.socket.localPort
  const portSuffix = actualPort === 80 ? '' : ':' + actualPort
  const aliases = ['127.0.0.1' + portSuffix, 'localhost' + portSuffix]
  if (!aliases.includes(req.headers.host)) throw httpError(403, '无效的本地服务地址')
  return 'http://' + req.headers.host
}

function checkOrigin(req, origin) {
  const site = req.headers['sec-fetch-site']
  if ((req.headers.origin && req.headers.origin !== origin) ||
    (site && site !== 'same-origin' && site !== 'none')) {
    throw httpError(403, '仅允许影舞应用页面访问')
  }
}

function cookieName(req) {
  return 'ossa_session_' + req.socket.localPort
}

function requireSession(req, origin) {
  checkOrigin(req, origin)
  const expected = cookieName(req) + '=' + sessionToken
  if (!String(req.headers.cookie || '').split(';').some((cookie) => cookie.trim() === expected)) {
    throw httpError(401, '请在影舞应用页面中重新打开')
  }
}

function startBrowserSession(req, res, origin) {
  if (req.method !== 'GET' || req.headers['sec-fetch-mode'] !== 'navigate' ||
    req.headers['sec-fetch-dest'] !== 'document' || !['none', 'same-origin'].includes(req.headers['sec-fetch-site'])) return
  checkOrigin(req, origin)
  res.setHeader('set-cookie', cookieName(req) + '=' + sessionToken + '; Path=/; HttpOnly; SameSite=Strict')
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req, limit = 64 * 1024 * 1024) {
  if (Number(req.headers['content-length']) > limit) {
    req.resume()
    return Promise.reject(httpError(413, '请求体过大'))
  }
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        chunks.length = 0
        reject(httpError(413, '请求体过大'))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => { if (size <= limit) resolve(Buffer.concat(chunks, size)) })
    req.on('error', reject)
  })
}

// 工程相关扩展名
const PROJ_EXT = new Set(['.json', '.ossa', '.skel', '.scml', '.svg', '.fla', '.zip', '.dyn', '.ai', '.cdr', '.pdf', '.swf'])
const CONVERT_EXT = new Set(['ai', 'pdf', 'cdr', 'swf'])
const INERT_MIME = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.woff2', '.json', '.atlas', '.zip', '.skel', '.fla', '.txt'])
const PRIVILEGED = new Map([
  ['/api/ls', 'GET'], ['/api/read', 'GET'], ['/api/write', 'POST'], ['/file', 'GET'],
  ['/api/convert/info', 'GET'], ['/api/convert', 'POST'], ['/api/llm/chat', 'POST'],
])

// ---------------------------------------------------------------- 外部矢量转换（可选）
const CONVERTER_PATHS = {
  soffice: [
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  ],
  inkscape: [
    'C:\\Program Files\\Inkscape\\bin\\inkscape.exe',
    'C:\\Program Files\\Inkscape\\inkscape.exe',
  ],
}
function findTool(name) {
  for (const p of CONVERTER_PATHS[name] || []) { try { if (fs.existsSync(p)) return p } catch { /* 忽略 */ } }
  const exts = (process.env.PATHEXT || '.EXE').split(';')
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext.toLowerCase())
      try { if (fs.existsSync(p)) return p } catch { /* 忽略 */ }
    }
  }
  return null
}
const TOOLS = { soffice: findTool('soffice'), inkscape: findTool('inkscape') }
function runTool(file, outDir, timeout = 120000) {
  return new Promise((resolve) => {
    const done = (err, stdout, stderr) => resolve({ err, stdout: stdout || '', stderr: stderr || '' })
    try {
      if (TOOLS.soffice) execFile(TOOLS.soffice, ['--headless', '--convert-to', 'svg', '--outdir', outDir, file], { timeout }, done)
      else if (TOOLS.inkscape) {
        const out = path.join(outDir, path.basename(file).replace(/\.[^.]+$/, '') + '.svg')
        execFile(TOOLS.inkscape, [file, '--export-type=svg', '--export-filename=' + out], { timeout }, done)
      } else resolve({ err: new Error('no converter') })
    } catch (e) { resolve({ err: e }) }
  })
}

function inertHeaders(res) {
  res.setHeader('content-security-policy', "sandbox; default-src 'none'")
  res.setHeader('cross-origin-resource-policy', 'same-origin')
}

async function streamFile(req, res, file, trusted) {
  const handle = await fs.promises.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw httpError(404, '文件不存在')
    const ext = path.extname(file).toLowerCase()
    if (!trusted) inertHeaders(res)
    res.writeHead(200, {
      'content-type': (trusted || INERT_MIME.has(ext) ? MIME[ext] : null) || 'application/octet-stream',
      'cache-control': 'no-cache',
      'content-length': stat.size,
    })
    if (req.method === 'HEAD') res.end()
    else await pipeline(handle.createReadStream({ autoClose: false }), res)
  } finally {
    await handle.close()
  }
}

async function readProxyResponse(response) {
  const limit = 8 * 1024 * 1024
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks, size)
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw httpError(502, '上游响应过大')
    }
    chunks.push(value)
  }
}

async function proxyChat(req, res) {
  let body
  try { body = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8')) } catch (error) {
    if (error.status) throw error
    throw httpError(400, '无效的 JSON 请求')
  }
  let upstream
  try { upstream = new URL(body?.baseURL) } catch { throw httpError(400, '无效的模型服务地址') }
  if (!['http:', 'https:'].includes(upstream.protocol) ||
    upstream.username || upstream.password || upstream.search || upstream.hash) {
    throw httpError(400, '模型服务地址必须为不含凭证和查询串的 HTTP(S) URL')
  }
  upstream.pathname = upstream.pathname.replace(/\/+$/, '') + '/chat/completions'
  try {
    const response = await fetch(upstream, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: { 'content-type': 'application/json', ...(body.apiKey ? { authorization: 'Bearer ' + body.apiKey } : {}) },
      body: JSON.stringify(body.payload || {}),
    })
    const data = await readProxyResponse(response)
    res.writeHead(response.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(data)
  } catch (error) {
    throw httpError(502, '模型服务请求失败：' + error.message)
  }
}

let activeConversions = 0

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')

  try {
    const origin = requestOrigin(req)
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw httpError(400, '请求地址无效')
    const u = new URL(req.url, origin)
    if (u.origin !== origin) throw httpError(400, '请求地址无效')
    let p
    try { p = decodeURIComponent(u.pathname) } catch { throw httpError(400, '请求路径编码无效') }
    if (PRIVILEGED.has(p)) {
      requireSession(req, origin)
      if (req.method !== PRIVILEGED.get(p)) throw httpError(405, '不支持该请求方法')
    }

    if (p === '/api/llm/chat') return await proxyChat(req, res)
    if (p === '/api/convert/info') {
      return sendJson(res, 200, { ok: true, tools: { soffice: !!TOOLS.soffice, inkscape: !!TOOLS.inkscape } })
    }

    if (p === '/api/convert') {
      const ext = String(u.searchParams.get('ext') || 'ai').toLowerCase().replace(/^\./, '')
      if (!CONVERT_EXT.has(ext)) throw httpError(400, '不支持该转换格式')
      if (!TOOLS.soffice && !TOOLS.inkscape) {
        return sendJson(res, 501, {
          error: '没有可用的矢量转换器（LibreOffice 或 Inkscape 都没装）',
          tools: { soffice: false, inkscape: false },
          hint: '安装 Inkscape 或 LibreOffice 后重开 OSSA；或者先在原软件里导出 SVG / PDF。',
        })
      }
      if (activeConversions >= 2) throw httpError(429, '转换器繁忙，请稍后重试')
      activeConversions += 1
      let tmpDir
      try {
        const body = await readBody(req, 120 * 1024 * 1024)
        tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ossa-conv-'))
        const file = path.join(tmpDir, 'in.' + ext)
        await fs.promises.writeFile(file, body)
        const r = await runTool(file, tmpDir)
        const output = path.join(tmpDir, 'in.svg')
        const stat = await fs.promises.stat(output).catch(() => null)
        if (!stat?.isFile() || stat.size > 120 * 1024 * 1024) {
          return sendJson(res, 502, {
            error: '转换失败',
            detail: (r.stderr || r.stdout || String(r.err || '')).slice(-800),
          })
        }
        return await streamFile(req, res, output, false)
      } finally {
        activeConversions -= 1
        if (tmpDir) await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
      }
    }

    if (p === '/api/ls') {
      const requested = await access.read(u.searchParams.get('path') || access.roots[0])
      const stat = await fs.promises.stat(requested.realPath)
      const dir = stat.isDirectory() ? requested.path : path.dirname(requested.path)
      const parent = path.dirname(dir)
      const resolvedDir = stat.isDirectory() ? requested : await access.read(dir)
      const entries = await fs.promises.readdir(resolvedDir.realPath, { withFileTypes: true })
      const dirs = []
      const files = []
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        const full = path.join(dir, e.name)
        if (e.isDirectory()) dirs.push({ name: e.name, path: full })
        else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase()
          if (!PROJ_EXT.has(ext) && !['.atlas', '.png', '.jpg', '.jpeg', '.webp', '.tex'].includes(ext) &&
            !/^(anim|build)\.bin$/i.test(e.name)) continue
          const entry = await access.read(full).catch(() => null)
          if (!entry) continue
          const s = await fs.promises.stat(entry.realPath).catch(() => null)
          files.push({ name: e.name, path: full, size: s ? s.size : 0, modified: s?.mtimeMs || 0, ext })
        }
      }
      dirs.sort((a, b) => a.name.localeCompare(b.name))
      files.sort((a, b) => a.name.localeCompare(b.name))
      return sendJson(res, 200, {
        ok: true, path: dir,
        parent: parent !== dir && isWithin(resolvedDir.scope.path, parent) ? parent : null,
        roots: access.roots, writeRoots: access.writeRoots, dirs, files,
      })
    }

    if (p === '/api/read') {
      const { realPath } = await access.read(u.searchParams.get('path'))
      const handle = await fs.promises.open(realPath, 'r')
      try {
        const stat = await handle.stat()
        if (!stat.isFile()) throw httpError(404, '文件不存在')
        if (stat.size > 80 * 1024 * 1024) throw httpError(413, '文件过大')
        const buf = await handle.readFile()
        if (u.searchParams.get('digest') === '1') {
          return sendJson(res,200,{size:buf.length,sha256:createHash('sha256').update(buf).digest('hex')})
        }
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(buf)
      } finally {
        await handle.close()
      }
    }

    if (p === '/api/write') {
      const body = await readBody(req)
      const file = await access.write(u.searchParams.get('path'), body)
      return sendJson(res, 200, { ok: true, path: file, bytes: body.length })
    }

    if (p === '/file') {
      const file = await access.read(u.searchParams.get('path'))
      return await streamFile(req, res, file.realPath, false)
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, '不支持该请求方法')
    if (p === '/') p = '/index.html'
    const mount = mounts.find((entry) => p.startsWith(entry.prefix + '/'))
    if (mount) {
      requireSession(req, origin)
      const file = await resolveInScope(path.join(mount.root, p.slice(mount.prefix.length)), mount.scope)
      return await streamFile(req, res, file.realPath, false)
    }
    const dir = p.split('/')[1]
    if (p !== '/index.html' && !trustedDirs.has(dir)) throw httpError(404, '文件不存在')
    const file = await resolveInScope(path.join(root, p), access.app)
    const trusted = p === '/index.html' || ['src', 'tools', 'runtime'].includes(dir)
    if (trusted && path.extname(file.realPath).toLowerCase() === '.html') startBrowserSession(req, res, origin)
    return await streamFile(req, res, file.realPath, trusted)
  } catch (e) {
    if (res.headersSent || res.destroyed) return
    const status = e.status || (e.code === 'ENOENT' ? 404 : e.code === 'EACCES' || e.code === 'EPERM' ? 403 : 500)
    sendJson(res, status, { ok: false, error: e.status ? e.message : ({ 404: '文件不存在', 403: '访问被拒绝' }[status] || '本地服务无法完成请求') })
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log('影舞服务已启动: http://127.0.0.1:' + server.address().port + '/')
  console.log('根目录: ' + root)
  console.log('可浏览根: ' + access.roots.join(' | '))
  console.log('可写根: ' + access.writeRoots.join(' | '))
})
