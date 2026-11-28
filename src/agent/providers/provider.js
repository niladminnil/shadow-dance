// 萤火 — LLMProvider 抽象（阶段 4）
// 统一 chat() 契约；OpenAI 兼容 provider 负责消息/工具格式转换。
// 支持 proxyURL：把请求转发给本地代理（绕过浏览器 CORS）。

export class LLMProvider {
  async chat(_request) { throw new Error('LLMProvider.chat not implemented') }
}

export class MockProvider extends LLMProvider {
  constructor(replies) { super(); this.replies = replies.slice() }
  async chat(_req) {
    if (!this.replies.length) return { content: '(mock 结束)', toolCalls: [] }
    return this.replies.shift()
  }
}

export function sanitizeToolName(n) { return String(n).replace(/[^a-zA-Z0-9_-]/g, '_') }

export function toOpenAITools(tools = []) {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: sanitizeToolName(t.name),
      description: t.description || t.desc || '',
      parameters: toJsonSchema(t.parameters || t.schema),
    },
  }))
}

function toJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} }
  if (schema.type === 'object' && schema.properties) return schema
  const properties = {}
  const required = []
  for (const [k, v] of Object.entries(schema)) {
    const raw = typeof v === 'string' ? v : 'string'
    const optional = raw.endsWith('?')
    const type = raw.replace('?', '') || 'string'
    properties[k] = { type: type === 'number' ? 'number' : type === 'boolean' ? 'boolean' : 'string' }
    if (!optional) required.push(k)
  }
  const out = { type: 'object', properties }
  if (required.length) out.required = required
  return out
}

export function toOpenAIMessages(messages = []) {
  return messages.map((m) => {
    if (m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((t) => ({
          id: t.id,
          type: 'function',
          function: { name: sanitizeToolName(t.name), arguments: JSON.stringify(t.args || {}) },
        })),
      }
    }
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.toolCallId || m.tool_call_id, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }
    }
    return { role: m.role, content: m.content || '' }
  })
}

export class OpenAICompatibleProvider extends LLMProvider {
  constructor({ baseURL = 'https://api.openai.com/v1', apiKey, model = 'gpt-4o-mini', timeoutMs = 90000, retries = 1, fetchImpl = fetch, proxyURL = '' } = {}) {
    super()
    this.baseURL = String(baseURL).replace(/\/+$/, '')
    this.apiKey = apiKey
    this.model = model
    this.timeoutMs = timeoutMs
    this.retries = retries
    this.proxyURL = proxyURL || ''
    this.fetchImpl = typeof fetchImpl === 'function' ? fetchImpl.bind(globalThis) : fetchImpl
  }

  async chat({ messages, tools = [], signal }) {
    const toolNameMap = new Map()
    for (const t of tools) toolNameMap.set(sanitizeToolName(t.name), t.name)
    const payload = { model: this.model, messages: toOpenAIMessages(messages) }
    if (tools.length) payload.tools = toOpenAITools(tools)
    const viaProxy = this.proxyURL
    const url = viaProxy ? this.proxyURL : this.baseURL + '/chat/completions'
    const body = viaProxy ? { baseURL: this.baseURL, apiKey: this.apiKey, payload } : payload
    const headers = viaProxy ? { 'content-type': 'application/json' } : { 'content-type': 'application/json', ...(this.apiKey ? { authorization: 'Bearer ' + this.apiKey } : {}) }

    let lastErr = null
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      signal?.throwIfAborted()
      const deadline = AbortSignal.timeout(this.timeoutMs)
      const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
      try {
        const res = await this.fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: requestSignal })
        if (!res.ok) {
          await res.body?.cancel?.().catch(() => {})
          throw Object.assign(new Error('LLM_HTTP_' + res.status), { status: res.status })
        }
        const json = await res.json()
        const msg = json.choices && json.choices[0] && json.choices[0].message
        if (!msg) throw new Error('LLM_BAD_RESPONSE')
        const toolCalls = (msg.tool_calls || []).map((t) => ({
          id: t.id,
          name: t.function && (toolNameMap.get(t.function.name) || t.function.name),
          args: t.function && t.function.arguments ? safeJson(t.function.arguments) : {},
        }))
        return { content: msg.content || '', toolCalls, usage: json.usage || null }
      } catch (e) {
        signal?.throwIfAborted()
        lastErr = deadline.aborted ? new Error('LLM_TIMEOUT') : e
        if (attempt === this.retries || (e.status >= 400 && e.status < 500 && e.status !== 429)) break
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
      }
    }
    throw lastErr || new Error('LLM_FAILED')
  }
}

function safeJson(s) {
  try { return JSON.parse(s) } catch { return { __raw: String(s) } }
}
