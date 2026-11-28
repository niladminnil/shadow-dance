// 探针 2：DeepSeek + AgentRuntime 完整工具循环（假执行器）
import { OpenAICompatibleProvider } from '../src/agent/providers/provider.js'
import { AgentRuntime } from '../src/agent/runtime.js'
import { buildBrief } from '../src/agent/context-builder.js'
import { makeCommands } from '../src/headless/commands.js'

const key = process.env.DS_KEY
if (!key) { console.log('NO KEY'); process.exit(1) }
const cmds = makeCommands({ doc: { bones: [], slots: [], animations: {} }, animName: '', time: 0, projectName: 'probe' })
const listTools = Object.entries(cmds).map(([name, c]) => ({ name, write: !!c.write, description: 'command ' + name, schema: c.schema }))
const executed = []
const provider = new OpenAICompatibleProvider({ baseURL: 'https://api.deepseek.com/v1', apiKey: key, model: 'deepseek-chat', timeoutMs: 90000, retries: 0, proxyURL: '' })
const rt = new AgentRuntime({
  provider,
  executeTool: async (name, args) => { executed.push({ name, args }); return { ok: true, note: 'executor stub' } },
  listTools,
  permission: 'suggest',
  maxSteps: 6,
})
const brief = buildBrief({ userGoal: '创建两根骨骼', tools: listTools, project: { name: 'probe', bones: 0, slots: 0, anims: 0 }, guide: '## 运行约定\n写操作由界面确认框处理；直接调用工具执行，不要只描述计划或停下来问是否执行。' })
const run = await rt.run({ goal: '创建两根骨骼：root_a，然后 root_b 作为 root_a 的子骨骼', brief, confirm: async () => true })
console.log('STATUS', run.status)
console.log('TOOLS', JSON.stringify(executed))
console.log('CONTENT', (run.content || '').slice(0, 300))
console.log('ERROR', JSON.stringify(run.error || null))
process.exit(run.status === 'done' ? 0 : 1)
