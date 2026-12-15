#!/usr/bin/env node
// MCP 握手自检：initialize → tools/list → tools/call（打开工程 / 出帧 / 改骨骼）
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { appRoot, findTestToken, makeTestOutput } from './animcli_test_env.mjs'

const tokenFile = findTestToken()
if (!tokenFile || !fs.existsSync(tokenFile)) throw new Error('请先启动已允许测试输出目录的 OSSA 无头实例')
const proj = path.join(appRoot, 'samples/paper-robot/paper-robot.json')
const outPng = path.join(makeTestOutput('mcp'), 'frame.png')
const child = spawn(process.execPath, [path.join(appRoot, 'mcp/ossa-mcp.mjs')], {
  env: { ...process.env, OSSA_ROOT: appRoot, ANIMCLI_TOKEN_FILE: tokenFile, OSSA_MCP_NO_AUTOSTART: '1' },
  stdio: ['pipe', 'pipe', 'inherit'],
})

let seq = 0
const waiters = new Map()
const lines = createInterface({ input: child.stdout })
lines.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  const w = waiters.get(msg.id)
  if (w) { waiters.delete(msg.id); w(msg) }
})
function rpc(method, params) {
  const id = ++seq
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  return new Promise((res, rej) => {
    const t = setTimeout(() => { waiters.delete(id); rej(new Error('timeout ' + method)) }, 30000)
    waiters.set(id, (m) => { clearTimeout(t); res(m) })
  })
}
const text = (r) => r.result && r.result.content && r.result.content[0] && r.result.content[0].text
const successText = (r) => {
  const value = text(r)
  assert.ok(!r.error && !r.result?.isError && typeof value === 'string', value || JSON.stringify(r.error))
  return value
}

try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'selftest', version: '0' } })
  console.log('initialize:', init.result.protocolVersion, init.result.serverInfo.name)
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')

  const list = await rpc('tools/list', {})
  assert.equal(new Set(list.result.tools.map(t => t.name)).size, list.result.tools.length, 'MCP 工具名必须唯一')
  console.log('tools:', list.result.tools.length, list.result.tools.slice(0, 8).map((t) => t.name).join(', '))

  const opened = await rpc('tools/call', { name: 'ossa_open_project', arguments: { path: proj } })
  console.log('open:', successText(opened))

  const info = await rpc('tools/call', { name: 'ossa_project_info', arguments: {} })
  console.log('info:', successText(info).slice(0, 160).replace(/\n/g, ' '))

  const render = await rpc('tools/call', { name: 'ossa_render', arguments: { anim: 'idle', time: 0.4, width: 400, height: 400, out: outPng } })
  const meta = JSON.parse(successText(render))
  assert.ok(fs.statSync(outPng).size > 1000, 'MCP 出帧应写入测试目录')
  console.log('render:', meta.width + 'x' + meta.height, 'pixel', meta.pixelHash.slice(0, 10), 'bytes', meta.bytes)

  const bone = await rpc('tools/call', { name: 'ossa_exec', arguments: { name: 'bone.create', args: { name: 'mcp_test_bone', x: 40, y: 0 } } })
  console.log('bone.create:', successText(bone).slice(0, 120).replace(/\n/g, ' '))

  const del = await rpc('tools/call', { name: 'ossa_exec', arguments: { name: 'bone.delete', args: { name: 'mcp_test_bone' } } })
  console.log('bone.delete:', successText(del).slice(0, 120).replace(/\n/g, ' '))

  const bad = await rpc('tools/call', { name: 'ossa_exec', arguments: { name: 'no.such.command', args: {} } })
  assert.equal(bad.result.isError, true)
  console.log('unknown command isError:', bad.result.isError, text(bad).slice(0, 80))
  console.log('MCP 自检完成')
} finally {
  lines.close()
  child.kill()
}
