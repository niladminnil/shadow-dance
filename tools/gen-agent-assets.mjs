#!/usr/bin/env node
// 生成 agent/tools.json（来自命令注册表）与 agent/tasks.json（30 条评测任务）
import fs from 'node:fs'
import path from 'node:path'
import { makeCommands } from '../src/headless/commands.js'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const agentDir = path.join(root, 'agent')
fs.mkdirSync(agentDir, { recursive: true })

const cmds = makeCommands({})
const tools = Object.entries(cmds).map(([name, c]) => ({ name, write: !!c.write, schema: c.schema || {} }))
fs.writeFileSync(path.join(agentDir, 'tools.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  count: tools.length,
  tools,
}, null, 2))
console.log('tools.json:', tools.length)

const tasks = []
const add = (category, goal, steps, extra = {}) => tasks.push({ id: 't' + String(tasks.length + 1).padStart(2, '0'), category, goal, steps, expect: { allOk: true, ...extra } })

for (let i = 0; i < 10; i++) add('query', `查询场景（第 ${i + 1} 次）`, [
  { command: 'sceneQuery', args: { depth: 1 + (i % 3), select: i % 2 ? 'bones' : 'slots' } },
])
for (let i = 0; i < 8; i++) add('bone', `新建并修改骨骼 #${i + 1}`, [
  { command: 'bone.create', args: { name: `eval_bone_${i}` } },
  { command: 'bone.update', args: { name: `eval_bone_${i}`, x: i, y: -i } },
])
for (let i = 0; i < 6; i++) add('anim', `新建动画并打关键帧 #${i + 1}`, [
  { command: 'anim.create', args: { name: `eval_anim_${i}` } },
  { command: 'keyframe.insert', args: { anim: `eval_anim_${i}`, bone: 'root', track: 'x', time: 0, value: i } },
])
for (let i = 0; i < 3; i++) add('render', `渲染检查帧 #${i + 1}`, [
  { command: 'renderFrame', args: { anim: null, time: i * 0.1, width: 128, height: 128 } },
])
add('validate', '文档校验', [{ command: 'validate', args: {} }])
add('txn', '事务回滚验证', [
  { command: 'txnBegin', args: {} },
  { command: 'bone.create', args: { name: 'eval_rollback_bone' } },
  { command: 'txnRollback', args: {} },
], { rollback: true })
add('txn', '事务提交验证', [
  { command: 'txnBegin', args: {} },
  { command: 'bone.create', args: { name: 'eval_commit_bone' } },
  { command: 'txnCommit', args: {} },
], { commit: true })

fs.writeFileSync(path.join(agentDir, 'tasks.json'), JSON.stringify({ version: 1, count: tasks.length, tasks }, null, 2))
console.log('tasks.json:', tasks.length)
