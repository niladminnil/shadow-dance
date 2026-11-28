#!/usr/bin/env node
// 阶段 2 golden test：写命令 / dry-run / txn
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
  const project = path.join(root, 'samples', 'paper-robot', 'paper-robot.json')
  run(['project', 'open', project])

  const tools = run(['tool', 'list'])
  check('tool list', tools.code === 0 && Array.isArray(tools.json.result) && tools.json.result.length >= 5)

  const before = run(['scene', 'query', '--depth', '9', '--select', 'bones']).json.result.bones.length
  const dry = run(['exec', 'bone.create', '--args', JSON.stringify({ name: 'dry_bone' }), '--dry-run'])
  check('dry-run 返回 diff', dry.code === 0 && dry.json.result.dryRun === true && dry.json.result.diff.counts.added === 1)
  const afterDry = run(['scene', 'query', '--depth', '9', '--select', 'bones']).json.result.bones.length
  check('dry-run 不落盘', afterDry === before, `${before} -> ${afterDry}`)

  const t1 = run(['txn', 'begin'])
  check('txn begin', t1.code === 0 && !!t1.json.result.token)
  const token1 = t1.json.result.token
  const edit1 = run(['exec', 'bone.create', '--args', JSON.stringify({ name: 'txn_bone' }), '--txn', token1])
  check('事务内写入骨骼', edit1.code === 0)
  const rollback = run(['txn', 'rollback', '--token', token1])
  const info2 = run(['scene', 'query', '--depth', '9', '--select', 'bones'])
  const hasTxn = info2.json.result.bones.some((b) => b.name === 'txn_bone')
  check('txn rollback 撤销骨骼', rollback.code === 0 && !hasTxn)

  const t2 = run(['txn', 'begin'])
  const token2 = t2.json.result.token
  const edit2 = run(['exec', 'bone.create', '--args', JSON.stringify({ name: 'commit_bone' }), '--txn', token2])
  check('待提交事务内写入骨骼', edit2.code === 0)
  const commit = run(['txn', 'commit', '--token', token2])
  check('txn commit', commit.code === 0 && commit.json.result.diff.counts.added === 1)
} finally {
  try { host.kill() } catch { /* 忽略 */ }
}
process.exit(failed ? 1 : 0)
