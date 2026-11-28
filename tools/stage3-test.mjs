#!/usr/bin/env node
// 阶段 3 golden test：batch / tools / logs / openapi / 单写者冲突
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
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
  let j = null
  try { j = JSON.parse(r.stdout.trim()) } catch { /* 忽略 */ }
  return { code: r.status, json: j }
}
try {
  run(['project', 'open', path.join(root, 'samples', 'paper-robot', 'paper-robot.json')])
  const before = run(['scene', 'query', '--depth', '9', '--select', 'bones']).json.result.bones.length
  const batch = run(['batch', '--args', JSON.stringify([
    { name: 'bone.create', args: { name: 'batch_bone' }, dryRun: true },
    { name: 'anim.create', args: { name: 'batch_anim' }, dryRun: true },
  ])])
  check('batch 返回两条结果', batch.code === 0 && batch.json.result.length === 2 && batch.json.ok === true)
  const after = run(['scene', 'query', '--depth', '9', '--select', 'bones']).json.result.bones.length
  check('batch dry-run 不落盘', after === before)

  const tools = run(['tool', 'list'])
  check('tools 数量 >= 10', tools.json.result.length >= 10)

  const logs = run(['log', 'list', '--limit', '10'])
  check('logs 有记录', logs.code === 0 && logs.json.result.length > 0)

  const api = run(['openapi'])
  check('openapi 含 /v1/batch', api.code === 0 && !!api.json.paths['/v1/batch'])

  const t1 = run(['txn', 'begin'])
  check('txn begin', t1.code === 0)
  const t2 = run(['txn', 'begin'])
  check('第二个 txn 被拒绝（CONFLICT/4）', t2.code === 4 || (t2.json && t2.json.error && t2.json.error.code === 'CONFLICT'))
  const rollback = run(['txn', 'rollback', '--token', t1.json.result.token])
  check('原事务可以回滚', rollback.code === 0)
} finally {
  try { host.kill() } catch { /* 忽略 */ }
}
process.exit(failed ? 1 : 0)
