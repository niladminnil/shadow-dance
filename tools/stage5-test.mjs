#!/usr/bin/env node
// 阶段 5 验收：GUIDE / tools.json / skills / 30 任务 / 评测指标
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const node = process.execPath
let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

// 1) 生成产物
const gen = spawnSync(node, [path.join(root, 'tools', 'gen-agent-assets.mjs')], { encoding: 'utf8' })
check('生成脚本成功', gen.status === 0, gen.stderr && gen.stderr.slice(0, 120))

const toolsJson = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'tools.json'), 'utf8'))
check('tools.json 数量 >= 10', toolsJson.count >= 10, String(toolsJson.count))
check('tools.json 含 bone.create', toolsJson.tools.some((t) => t.name === 'bone.create'))
check('tools.json 含 schema', toolsJson.tools.every((t) => t.schema && typeof t.schema === 'object'))

const tasksData = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'tasks.json'), 'utf8'))
check('tasks 数量 = 30', tasksData.count === 30, String(tasksData.count))
check('tasks id 唯一', new Set(tasksData.tasks.map((t) => t.id)).size === 30)
check('tasks 均有步骤', tasksData.tasks.every((t) => Array.isArray(t.steps) && t.steps.length > 0))

const guide = fs.readFileSync(path.join(root, 'agent', 'GUIDE.md'), 'utf8')
for (const h of ['## 角色', '## 硬规则', '## 工具使用协议', '## SOP', '## 错误恢复', '## 禁止事项']) {
  check('GUIDE 含 ' + h, guide.includes(h))
}
for (const s of ['idle-animation', 'batch-keyframes', 'import-repair']) {
  const p = path.join(root, 'agent', 'skills', s, 'SKILL.md')
  check('技能存在: ' + s, fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes('## SOP'))
}

// 2) 评测（前 5 条任务）
const ev = spawnSync(node, [path.join(root, 'tools', 'agent-eval.mjs'), '--limit', '5', '--json', path.join(root, 'reports', 'agent-eval.json')], { encoding: 'utf8' })
let metrics = null
try { metrics = JSON.parse(ev.stdout.trim()).metrics } catch { /* 解析失败 */ }
check('评测退出码 0', ev.status === 0, String(ev.status) + (ev.stderr ? ' ' + ev.stderr.slice(0, 120) : ''))
check('评测 total=5', metrics && metrics.total === 5)
check('评测成功率 100%', metrics && metrics.successRate === 1)
check('评测产出报告', fs.existsSync(path.join(root, 'reports', 'agent-eval.json')))
check('评测指标齐全', metrics && ['successRate', 'toolErrorRate', 'rollbackRate', 'avgMs', 'tokensEstimate'].every((k) => k in metrics))

process.exit(failed ? 1 : 0)
