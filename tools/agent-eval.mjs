#!/usr/bin/env node
// Agent 评测：按 tasks.json 执行工具调用并产出指标（默认 mock/无 LLM）
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const node = process.execPath
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
const limit = Number(opt('--limit', '30'))
const outPath = opt('--json', path.join(root, 'reports', 'agent-eval.json'))
const projectPath = opt('--project', path.join(root, 'samples', 'paper-robot', 'paper-robot.json'))

const tasksData = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'tasks.json'), 'utf8'))
const tasks = tasksData.tasks.slice(0, limit)

const host = spawn(node, [path.join(root, 'host', 'animsrv.mjs'), root], { stdio: ['ignore', 'pipe', 'pipe'] })
const info = await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('host timeout')), 60000)
  host.stdout.on('data', (b) => {
    for (const line of b.toString().split('\n')) {
      try { const j = JSON.parse(line); if (j.ok && j.port) { clearTimeout(t); res(j) } } catch { /* 忽略 */ }
    }
  })
  host.stderr.on('data', (b) => process.stderr.write(b))
})
const token = JSON.parse(fs.readFileSync(info.tokenFile, 'utf8')).token
const base = 'http://127.0.0.1:' + info.port
const call = async (name, a = {}) => {
  const res = await fetch(base + '/v1/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': token },
    body: JSON.stringify({ name, args: a }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw Object.assign(new Error((j.error && j.error.message) || 'command failed'), { code: j.error && j.error.code })
  return j.result
}

const records = []
let toolCalls = 0
let toolErrors = 0
let rollbacks = 0
let stepTokens = 0
try {
  await call('openProject', { path: projectPath })
  for (const task of tasks) {
    const t0 = Date.now()
    let ok = true
    const errors = []
    for (const step of task.steps) {
      toolCalls++
      try {
        const r = await call(step.command, step.args || {})
        stepTokens += Math.ceil(JSON.stringify(r || '').length / 3)
        if (step.command === 'txnRollback') rollbacks++
        if (step.command === 'validate' && r && r.ok === false) { ok = false; errors.push('VALIDATION_FAILED') }
      } catch (e) {
        ok = false; toolErrors++; errors.push(e.code || 'TOOL_FAILED')
      }
    }
    records.push({ id: task.id, category: task.category, goal: task.goal, ok, errors, ms: Date.now() - t0 })
  }
} finally {
  try { host.kill() } catch { /* 忽略 */ }
}

const success = records.filter((r) => r.ok).length
const metrics = {
  total: records.length,
  success,
  successRate: records.length ? +(success / records.length).toFixed(4) : 0,
  toolCalls,
  toolErrors,
  toolErrorRate: toolCalls ? +(toolErrors / toolCalls).toFixed(4) : 0,
  rollbacks,
  rollbackRate: records.length ? +(rollbacks / records.length).toFixed(4) : 0,
  avgMs: records.length ? Math.round(records.reduce((a, r) => a + r.ms, 0) / records.length) : 0,
  tokensEstimate: stepTokens,
  generatedAt: new Date().toISOString(),
}
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify({ metrics, records }, null, 2))
console.log(JSON.stringify({ ok: success === records.length, metrics, failed: records.filter((r) => !r.ok) }))
process.exit(success === records.length ? 0 : 1)
