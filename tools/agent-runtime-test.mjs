#!/usr/bin/env node
// Agent Runtime 单元测试（MockProvider，无网络）
import { AgentRuntime } from '../src/agent/runtime.js'
import { MockProvider } from '../src/agent/providers/provider.js'
import { buildBrief } from '../src/agent/context-builder.js'

let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

const tools = [
  { name: 'scene.query', write: false },
  { name: 'bone.create', write: true },
]
const brief = buildBrief({ tools, project: { name: 'p' } })

const calls = []
const exec = async (name, args) => { calls.push([name, args]); return { name: 'bone1' } }

// 1) 正常：工具调用 -> 最终回答
const provider = new MockProvider([
  { content: '', toolCalls: [{ id: 'c1', name: 'bone.create', args: { name: 'b' } }] },
  { content: '完成', toolCalls: [] },
])
const rt = new AgentRuntime({ provider, executeTool: exec, listTools: tools, permission: 'suggest' })
const run = await rt.run({ goal: '加骨骼', brief, confirm: async () => true })
check('run 完成', run.status === 'done', run.status)
check('执行了工具', calls.length === 1 && calls[0][0] === 'bone.create')
check('记录工具调用', run.toolCalls.length === 1 && run.toolCalls[0].ok === true)
check('最终内容', run.content === '完成')
check('token 累计', run.tokens > 0)
check('可回放', Array.isArray(rt.replay(run.id)) && rt.replay(run.id).length >= 3)

// 2) 只读拒绝写工具
calls.length = 0
const ro = new AgentRuntime({
  provider: new MockProvider([
    { content: '', toolCalls: [{ id: 'c1', name: 'bone.create', args: {} }] },
    { content: '结束', toolCalls: [] },
  ]),
  executeTool: exec, listTools: tools, permission: 'readonly',
})
const roRun = await ro.run({ goal: 'x', brief })
check('只读不执行写工具', calls.length === 0 && roRun.status === 'done')

// 3) 用户取消
calls.length = 0
const cancel = new AgentRuntime({
  provider: new MockProvider([
    { content: '', toolCalls: [{ id: 'c1', name: 'bone.create', args: {} }] },
    { content: '取消', toolCalls: [] },
  ]),
  executeTool: exec, listTools: tools, permission: 'suggest',
})
const cRun = await cancel.run({ goal: 'x', brief, confirm: async () => false })
check('取消时不执行', calls.length === 0)

// 4) 工具报错结构化
const failRt = new AgentRuntime({
  provider: new MockProvider([
    { content: '', toolCalls: [{ id: 'c1', name: 'bone.create', args: {} }] },
    { content: 'ok', toolCalls: [] },
  ]),
  executeTool: async () => { throw Object.assign(new Error('boom'), { code: 'BOOM' }) },
  listTools: tools, permission: 'suggest',
})
const fRun = await failRt.run({ goal: 'x', brief, confirm: async () => true })
check('工具错误被记录', fRun.toolCalls.length === 1 && fRun.toolCalls[0].ok === false)

// 5) 未知工具
const unk = new AgentRuntime({
  provider: new MockProvider([{ content: '', toolCalls: [{ id: 'c1', name: 'nope', args: {} }] }, { content: 'done', toolCalls: [] }]),
  executeTool: exec, listTools: tools,
})
const uRun = await unk.run({ goal: 'x', brief })
check('未知工具不崩溃', uRun.status === 'done')

process.exit(failed ? 1 : 0)
