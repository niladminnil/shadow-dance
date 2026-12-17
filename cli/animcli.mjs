#!/usr/bin/env node
// Shadow Dance CLI drives the local headless /v1 API.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findInstance, startInstance, stopInstance } from './instance.mjs'
import { cliHelp, cliLanguageOptions } from '../src/i18n/cli.js'

const EXIT = { OK: 0, USAGE: 2, VALIDATION: 3, CONFLICT: 4, DENIED: 5 }

// Only the isolated Windows starter sets this, never pass it to the host.
const reply = process.env.ANIMCLI_START_REPLY
delete process.env.ANIMCLI_START_REPLY
function answer(text) {
  if (reply) fs.writeFileSync(reply, text, {flag:'wx',mode:0o600})
  else process.stdout.write(text)
}

function fail(code, message, details = null, exit = EXIT.USAGE) {
  answer(JSON.stringify({ ok: false, error: { code, message, details } }) + '\n')
  process.exit(exit)
}

function parseArgs(argv) {
  const out = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next == null || next.startsWith('--')) out.flags[key] = true
      else { out.flags[key] = next; i++ }
    } else out._.push(a)
  }
  return out
}

async function call(conn, name, args, extra = {}) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args, txn: conn.txn, ...extra }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) {
    const e = j.error || { code: 'HTTP_' + res.status, message: 'request failed' }
    if (e.code === 'UNAUTHORIZED' || e.code === 'DENIED') fail(e.code, e.message, null, EXIT.DENIED)
    if (e.code === 'CONFLICT') fail(e.code, e.message, e.details, EXIT.CONFLICT)
    if (e.code === 'PROJECT_LOAD_FAILED') fail(e.code, e.message, e.details, EXIT.VALIDATION)
    fail(e.code || 'FAILED', e.message, e.details, EXIT.USAGE)
  }
  return j.result
}

async function main() {
  const argv = process.argv.slice(2)
  const { _, flags } = parseArgs(argv)
  if (flags.help === true) {
    const help = cliHelp(flags.lang)
    if (!help) fail('USAGE', '--lang must be one of: ' + cliLanguageOptions.replaceAll('|', ', '))
    answer(help)
    return
  }
  const [group, sub] = _
  if (!group) fail('USAGE', 'animcli <project|scene|render|validate|health> ...')

  const appRoot = path.resolve(flags.app || process.env.ANIMCLI_APP_ROOT || fileURLToPath(new URL('..', import.meta.url)))
  if (group === 'server' && sub === 'start') {
    const { token: _token, ...started } = await startInstance(appRoot, {
      allow: flags.allow, allowWrite: flags['allow-write'], desktop: flags.desktop,
    })
    answer(JSON.stringify({ ok: true, ...started }) + '\n')
    return
  }

  if (group === 'dst' && sub === 'check') {
    const inputs = _.slice(2)
    if (!inputs.length || Object.keys(flags).some(k => k !== 'together') || ('together' in flags && flags.together !== true))
      fail('USAGE', 'animcli dst check <dir|file> ... [--together]')
    const { checkBundles } = await import('./dst-check.mjs')
    const checks = await checkBundles(inputs, flags.together)
    answer(JSON.stringify(checks) + '\n')
    if (!checks.ok) process.exitCode = EXIT.VALIDATION
    return
  }
  const conn = await findInstance(appRoot, flags['token-file'])
  if (!conn) fail('NO_INSTANCE', '找不到运行中的实例（animcli server start 启动）')
  conn.txn = flags.txn || process.env.ANIMCLI_TXN_TOKEN
  if (group === 'server') {
    if (sub === 'status') {
      const { token: _token, txn: _txn, ...status } = conn
      process.stdout.write(JSON.stringify({ ok: true, ...status }) + '\n')
      return
    }
    if (sub === 'stop') {
      process.stdout.write(JSON.stringify({ ok: true, ...await stopInstance(conn) }) + '\n')
      return
    }
    fail('USAGE', 'animcli server start|stop|status [--app <dir>] [--allow <读目录>] [--allow-write <写目录>]')
  }

  if (group === 'health') {
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/health`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'batch') {
    let commands = []
    if (flags.file) commands = JSON.parse(fs.readFileSync(flags.file, 'utf8'))
    else if (flags.args) commands = JSON.parse(flags.args)
    else fail('USAGE', 'animcli batch --args JSON | --file cmds.json')
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
      body: JSON.stringify({ commands, txn: conn.txn, stopOnError: true }),
    })
    const j = await res.json()
    process.stdout.write(JSON.stringify(j) + '\n')
    if (!j.ok) process.exit(EXIT.VALIDATION)
    return
  }
  if (group === 'log' && sub === 'list') {
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/logs?limit=${flags.limit || 50}`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'openapi') {
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/openapi.json`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'project' && sub === 'open') {
    const file = _[2]
    if (!file) fail('USAGE', 'animcli project open <file>')
    const result = await call(conn, 'openProject', { path: path.resolve(file), cdrMode: flags.split === true ? 'split' : undefined })
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'project' && sub === 'save') {
    const file = flags.out || _[2]
    if (!file) fail('USAGE', 'animcli project save <file> [--dry-run]')
    const result = await call(conn, 'project.save', { path: path.resolve(file) }, { dryRun: flags['dry-run'] === true })
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'project' && sub === 'export-skel') {
    const out = flags.out || _[2]
    if (typeof out !== 'string' || !/\.(skel|zip)$/i.test(out)) fail('USAGE', 'animcli project export-skel --out <file.skel|file.zip> [--omit-studio] [--dry-run]')
    const result = await call(conn, /\.zip$/i.test(out)?'project.exportPackage':'export.skel', {
      version:flags.version==='4.3'?'4.3.13':flags.version==='4.2'||!flags.version?'4.2.0':flags.version,format:'skel',omitStudio:flags['omit-studio']===true,out:path.resolve(out),
    }, {dryRun:flags['dry-run']===true})
    process.stdout.write(JSON.stringify({ok:true,result:result.result})+'\n')
    return
  }
  if (group === 'project' && sub === 'export-dst') {
    const result = await call(conn, 'project.exportDst', {
      fps: flags.fps != null ? Number(flags.fps) : undefined,
      maxSize: flags['max-size'] != null ? Number(flags['max-size']) : undefined,
      padding: flags.padding != null ? Number(flags.padding) : undefined,
      name: flags.name,
    })
    if (result?.result?.zipBase64) {
      const payload = result.result
      const out = flags.out || path.join(process.cwd(), payload.name || 'dst.zip')
      fs.writeFileSync(out, Buffer.from(payload.zipBase64, 'base64'))
      process.stdout.write(JSON.stringify({ ok: true, result: { ...payload, zipBase64: undefined, out } }) + '\n')
    } else process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'scene' && sub === 'query') {
    const result = await call(conn, 'sceneQuery', {
      depth: flags.depth != null ? Number(flags.depth) : 2,
      select: flags.select || null,
    })
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'validate') {
    const result = await call(conn, 'validate', {})
    process.stdout.write(JSON.stringify({ ok: result.ok, result }) + '\n')
    process.exit(result.ok ? EXIT.OK : EXIT.VALIDATION)
  }
  if (group === 'render' && sub === 'frame') {
    const spec = {
      anim: flags.anim || null,
      time: flags.time != null ? Number(flags.time) : 0,
      width: flags.width != null ? Number(flags.width) : 512,
      height: flags.height != null ? Number(flags.height) : 512,
      returnData: !!flags.out,
      meshFlipV: flags.flip === true || flags.flip === '1' || flags.flip === 'true',
    }
    const { pngBase64, ...result } = await call(conn, 'renderFrame', spec)
    if (flags.out) {
      if (!pngBase64) fail('RENDER_DATA_MISSING', '无头实例没有返回 PNG 数据')
      const out = path.resolve(flags.out)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, Buffer.from(pngBase64, 'base64'))
      result.out = out
    }
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'agent' && sub === 'brief') {
    const q = new URLSearchParams({ goal: flags.goal || '', permission: flags.permission || 'suggest', budget: String(flags.budget || 6000) })
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/agent/brief?${q}`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'agent' && sub === 'chat') {
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/agent/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
      body: JSON.stringify({ goal: flags.goal || '', permission: flags.permission || 'suggest', budget: Number(flags.budget || 6000), confirmWrites: flags['confirm-writes'] === true }),
    })
    const text = await res.text()
    for (const line of text.split('\n')) {
      if (!line.startsWith('data: ')) continue
      process.stdout.write(line.slice(6) + '\n')
    }
    return
  }
  if (group === 'agent' && sub === 'runs') {
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/agent/runs`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'agent' && sub === 'replay') {
    const id = _[2] || flags.id
    if (!id) fail('USAGE', 'animcli agent replay <runId>')
    const res = await fetch(`http://127.0.0.1:${conn.port}/v1/agent/runs/${encodeURIComponent(id)}/replay`, { headers: { 'x-anim-token': conn.token } })
    process.stdout.write(JSON.stringify(await res.json()) + '\n')
    return
  }
  if (group === 'tool' && sub === 'list') {
    const result = await call(conn, 'tools', {})
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'plugin' && sub === 'run') {
    if (!_[2]) fail('USAGE','animcli plugin run <recipe.json> [--args JSON] [--dry-run]')
    let extension,params
    try {
      extension=JSON.parse(fs.readFileSync(_[2],'utf8').replace(/^\uFEFF/,''))
      params=JSON.parse(flags.args || '{}')
    } catch(e) { fail('USAGE',e.message) }
    const result=await call(conn,'workflow.run',{extension,params,expectedHash:flags.hash},{dryRun:flags['dry-run']===true})
    process.stdout.write(JSON.stringify({ok:true,result})+'\n')
    return
  }
  if (group === 'exec') {
    const name = sub || _[1]
    if (!name || (flags.file && flags.args)) fail('USAGE', 'animcli exec <command> [--args JSON | --file args.json]')
    let args = {}
    if (flags.args || flags.file) {
      try { args = JSON.parse(flags.file ? fs.readFileSync(flags.file,'utf8').replace(/^\uFEFF/,'') : flags.args) }
      catch (e) { fail('USAGE', 'Invalid command JSON · '+e.message) }
    }
    const result = await call(conn, name, args, { dryRun: flags['dry-run'] === true })
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  if (group === 'txn' && ['begin', 'commit', 'rollback'].includes(sub)) {
    const fn = sub === 'begin' ? 'txnBegin' : sub === 'commit' ? 'txnCommit' : 'txnRollback'
    const result = await call(conn, fn, { token: flags.token || conn.txn })
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
    return
  }
  fail('USAGE', `unknown command: ${group} ${sub || ''}`)
}

main().catch((e) => fail(e.code || 'FAILED', String(e.message || e), e.details, EXIT.USAGE))
