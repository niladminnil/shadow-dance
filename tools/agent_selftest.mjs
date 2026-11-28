#!/usr/bin/env node
// 内置 AI 自检：工具定义必须是合法 JSON Schema，且写操作受权限/确认控制
import assert from 'node:assert/strict'
import { AgentRuntime, schemaToJsonSchema } from '../src/agent/runtime.js'
import { toOpenAIMessages } from '../src/agent/providers/provider.js'

const s = schemaToJsonSchema({ name: 'string', parent: 'string?', x: 'number?', write: 'boolean?' })
assert.equal(s.type, 'object')
assert.deepEqual(s.properties.name, { type: 'string' })
assert.deepEqual(s.properties.x, { type: 'number' })
assert.deepEqual(s.properties.write, { type: 'boolean' })
assert.deepEqual(s.required, ['name'], '只有不带 ? 的参数是必填')

let seen = null
const calls = []
const provider = { async chat(req) { seen = req.tools; return { content: '完成', toolCalls: [] } } }
const rt = new AgentRuntime({
  provider,
  listTools: [
    { name: 'bone.create', write: true, schema: { name: 'string?', x: 'number?' } },
    { name: 'project.info', write: false, schema: { name: 'string?' } },
  ],
  permission: 'readonly',
  executeTool: async (name, args) => { calls.push([name, args]); return { created: true } },
})
await rt.run({ goal: '建一根骨骼', brief: { text: '' } })
assert.deepEqual(seen.map((tool) => tool.name), ['project.info'])
assert.equal(seen[0].parameters.type, 'object')
assert.ok(seen[0].description.length > 0)
assert.ok(seen[0].parameters.properties.name)

// readonly 下写工具应被拒绝
const denied = []
const p2 = {
  async chat(req) {
    if (!req.messages.some((m) => m.role === 'tool')) return { content: 'x', toolCalls: [{ id: 'c1', name: 'bone.create', args: { name: 'b' } }] }
    return { content: 'ok', toolCalls: [] }
  },
}
const rt2 = new AgentRuntime({ provider: p2, listTools: [{ name: 'bone.create', write: true, schema: {} }], permission: 'readonly', executeTool: async (n) => { denied.push(n); return {} } })
const run2 = await rt2.run({ goal: 'x', brief: { text: '' } })
assert.equal(denied.length, 0, 'readonly 不应执行写工具')
assert.ok(run2.toolCalls.length === 0)

const history = toOpenAIMessages([{ role: 'assistant', toolCalls: [{ id: 'c1', name: 'project.info', args: {} }] }])
assert.equal(history[0].tool_calls[0].function.name, 'project_info')

const abort = new AbortController()
const cancellable = new AgentRuntime({
  provider: p2,
  listTools: [{ name: 'bone.create', write: true, schema: {} }],
  executeTool: () => assert.fail('取消后不得执行写操作'),
})
const stopped = await cancellable.run({ goal: 'x', signal: abort.signal, confirm: () => { abort.abort(); return true } })
assert.equal(stopped.status, 'stopped')

console.log('AI 自检通过：工具 schema 合法，readonly 拦截生效')
