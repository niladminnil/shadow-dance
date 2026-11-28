// 探针：用与火丸相同的 provider 直接打 DeepSeek，打印原始 400 原因
import { OpenAICompatibleProvider, toOpenAITools } from '../src/agent/providers/provider.js'
import { makeCommands } from '../src/headless/commands.js'

const key = process.env.DS_KEY
if (!key) { console.log('NO KEY'); process.exit(1) }
const cmds = makeCommands({})
const tools = Object.entries(cmds).map(([name, c]) => ({ name, write: !!c.write, description: 'cmd ' + name, schema: c.schema }))
console.log('tool count', tools.length)
console.log('names', tools.map((t) => t.name).join(','))
console.log('sample schema', JSON.stringify(toOpenAITools(tools.slice(0, 2)), null, 1).slice(0, 600))

const provider = new OpenAICompatibleProvider({ baseURL: 'https://api.deepseek.com/v1', apiKey: key, model: 'deepseek-chat', timeoutMs: 60000, retries: 0, proxyURL: '' })
try {
  const r = await provider.chat({ messages: [{ role: 'user', content: '你好，请只回复 ok' }] })
  console.log('OK', JSON.stringify(r).slice(0, 300))
} catch (e) {
  console.log('ERR', e.message)
  console.log('BODY', (e.body || '').slice(0, 800))
}

// 带工具再试
try {
  const r = await provider.chat({ messages: [{ role: 'user', content: '创建一根骨骼' }], tools })
  console.log('TOOLS OK', JSON.stringify(r).slice(0, 400))
} catch (e) {
  console.log('TOOLS ERR', e.message)
  console.log('TOOLS BODY', (e.body || '').slice(0, 800))
}
