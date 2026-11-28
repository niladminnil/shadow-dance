// 萤火 — Agent Runtime（阶段 4）：工具循环 / 权限 / 预算 / 运行日志
import { estimateTokens } from './context-builder.js'

// 命令注册表里的参数表是 "name: 'string?'" 这种简写，模型 API 要的是 JSON Schema，
// 直接透传会让真实 provider 报 400（工具定义非法）
export function schemaToJsonSchema(schema) {
  const properties = {}
  const required = []
  for (const [k, v] of Object.entries(schema || {})) {
    const raw = String(v)
    const optional = raw.endsWith('?')
    const type = raw.replace('?', '')
    if (type.endsWith('[]')) properties[k] = { type: 'array', items: { type: type.slice(0, -2) } }
    else if (type === 'array') properties[k] = { type: 'array', items: {} }
    else properties[k] = { type: ['number', 'boolean', 'object'].includes(type) ? type : 'string' }
    if (!optional) required.push(k)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

export class AgentRuntime {
  constructor({ provider, executeTool, listTools = [], permission = 'suggest', maxSteps = 8, tokenBudget = 24000, onEvent = null,
    translate = (key, { name }) => key.replace('{name}', () => name),
  } = {}) {
    this.provider = provider
    this.executeTool = executeTool
    this.listTools = listTools
    this.permission = permission
    this.maxSteps = maxSteps
    this.tokenBudget = tokenBudget
    this.onEvent = onEvent
    this.translate = translate
    this.runs = []
  }

  emit(ev) { if (this.onEvent) this.onEvent(ev) }

  async run({ goal, brief, history = [], signal, confirm = async () => true } = {}) {
    const run = { id: 'run-' + Date.now().toString(36), goal, startedAt: new Date().toISOString(), steps: [], toolCalls: [], status: 'running', tokens: 0 }
    this.runs.push(run)
    const earlier = history.filter((m) => m.role === 'user' || m.role === 'assistant')
    const messages = [{ role: 'system', content: brief ? brief.text : '' }, ...earlier, { role: 'user', content: goal }]
    const tools = (this.listTools || []).filter((t) => this.permission !== 'readonly' || !t.write).map((t) => ({
      name: t.name,
      description: t.desc || t.description || this.translate(t.write ? '写操作：{name}' : '查询：{name}', { name: t.name }),
      parameters: schemaToJsonSchema(t.schema),
    }))
    this.emit({ type: 'start', run })

    try {
      for (let step = 0; step < this.maxSteps; step++) {
        signal?.throwIfAborted()
        this.emit({ type: 'thinking', step })
        const reply = await this.provider.chat({ messages, tools, signal })
        signal?.throwIfAborted()
        run.tokens += estimateTokens(JSON.stringify(reply))
        this.emit({ type: 'assistant', content: reply.content, toolCalls: reply.toolCalls })
        if (!reply.toolCalls || !reply.toolCalls.length) {
          messages.push({ role: 'assistant', content: reply.content })
          run.status = 'done'
          run.content = reply.content
          run.endedAt = new Date().toISOString()
          this.emit({ type: 'done', content: reply.content })
          return run
        }
        messages.push({ role: 'assistant', content: reply.content || '', toolCalls: reply.toolCalls })
        for (const call of reply.toolCalls) {
          signal?.throwIfAborted()
          const tool = (this.listTools || []).find((t) => t.name === call.name)
          if (!tool) {
            messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify({ ok: false, error: { code: 'UNKNOWN_TOOL', message: call.name } }) })
            continue
          }
          if (tool.write && this.permission === 'readonly') {
            messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify({ ok: false, error: { code: 'DENIED', message: 'readonly mode' } }) })
            continue
          }
          if (tool.write) {
            const ok = await confirm({ run, call, tool })
            signal?.throwIfAborted()
            if (!ok) {
              messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify({ ok: false, error: { code: 'CANCELLED', message: 'user cancelled' } }) })
              continue
            }
          }
          const t0 = Date.now()
          let result
          try {
            result = { ok: true, result: await this.executeTool(call.name, call.args) }
          } catch (e) {
            result = { ok: false, error: { code: e.code || 'TOOL_FAILED', message: String(e.message || e) } }
          }
          const entry = { name: call.name, args: call.args, ms: Date.now() - t0, ok: result.ok }
          run.toolCalls.push(entry)
          signal?.throwIfAborted()
          this.emit({ type: 'tool', ...entry, result })
          messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(result) })
          run.tokens += estimateTokens(JSON.stringify(result))
          if (run.tokens > this.tokenBudget) {
            run.status = 'budget_exceeded'
            run.endedAt = new Date().toISOString()
            this.emit({ type: 'error', code: 'TOKEN_BUDGET_EXCEEDED', run })
            return run
          }
        }
      }
      run.status = 'max_steps'
      run.endedAt = new Date().toISOString()
      return run
    } catch (e) {
      if (signal?.aborted) {
        run.status = 'stopped'
        run.endedAt = new Date().toISOString()
        return run
      }
      run.status = 'error'
      run.error = { code: e.code || 'RUNTIME_FAILED', message: String(e.message || e) }
      run.endedAt = new Date().toISOString()
      this.emit({ type: 'error', ...run.error })
      return run
    }
  }

  replay(runId) {
    const run = this.runs.find((r) => r.id === runId)
    return run ? [{ type: 'start', run }, ...run.toolCalls.map((t) => ({ type: 'tool', ...t })), { type: 'end', status: run.status }] : null
  }
}
