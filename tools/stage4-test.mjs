#!/usr/bin/env node
// 阶段 4 golden test：Agent Brief / chat SSE / runs / replay（mock provider）
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const node = process.execPath
const cli = path.join(root, 'cli', 'animcli.mjs')
let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

const host = spawn(node, [path.join(root, 'host', 'animsrv.mjs'), root], { stdio: ['ignore', 'pipe', 'pipe'] })
let info = null
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('host timeout')), 60000)
  host.stdout.on('data', (b) => {
    for (const line of b.toString().split('\n')) {
      try { const j = JSON.parse(line); if (j.ok && j.port) { info = j; clearTimeout(t); res() } } catch { /* 忽略 */ }
    }
  })
  host.stderr.on('data', (b) => process.stderr.write(b))
})
const env = { ...process.env, ANIMCLI_TOKEN_FILE: info.tokenFile }
const run = (args) => {
  const r = spawnSync(node, [cli, ...args], { encoding: 'utf8', env })
  const lines = r.stdout.trim().split('\n').filter(Boolean)
  const parsed = lines.map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  return { code: r.status, lines: parsed, raw: r.stdout }
}

try {
  run(['project', 'open', path.join(root, 'samples', 'paper-robot', 'paper-robot.json')])

  const brief = run(['agent', 'brief', '--goal', '加一个待机动画'])
  const b = brief.lines[0]
  check('brief 返回 ok', b && b.ok === true)
  check('brief 含工具段', b && /## 可用工具/.test(b.result.text))
  check('brief token 估算', b && b.result.estimatedTokens > 0)
  check('brief 权限字段', b && b.result.permission === 'suggest')

  const chat = run(['agent', 'chat', '--goal', '加一个待机动画'])
  const events = chat.lines
  const result = events.find((e) => e.type === 'result')
  check('chat 有 result 事件', !!result)
  check('chat 状态 done', result && result.status === 'done', result && result.status)
  check('chat 内容非空', result && typeof result.content === 'string' && result.content.length > 0)

  const runs = run(['agent', 'runs'])
  check('runs 有记录', runs.lines[0] && runs.lines[0].result.length >= 1)
  const runId = runs.lines[0].result[0].id

  const token = JSON.parse(fs.readFileSync(info.tokenFile, 'utf8')).token
  const uiRes = await fetch('http://127.0.0.1:' + info.port + '/agent', { headers: { 'x-anim-token': token } })
  const uiHtml = await uiRes.text()
  check('Agent UI 可访问', uiRes.status === 200 && uiHtml.includes('Schattentanz') && uiHtml.includes('Shadow Dance') && !uiHtml.includes('__TOKEN__'), 'status=' + uiRes.status + ' len=' + uiHtml.length)
  const replay = run(['agent', 'replay', runId])
  check('replay 返回事件', replay.lines[0] && Array.isArray(replay.lines[0].result) && replay.lines[0].result.length > 0, JSON.stringify(replay.lines[0]).slice(0, 220))
} finally {
  try { host.kill() } catch { /* 忽略 */ }
}
process.exit(failed ? 1 : 0)
