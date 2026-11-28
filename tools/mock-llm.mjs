import http from 'node:http'

const server = http.createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', '*')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  const chunks = []
  for await (const c of req) chunks.push(c)
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'bad json' }))
    return
  }
  const problems = []
  if (body.tools) {
    for (const t of body.tools) {
      if (t.type !== 'function' || !t.function || !t.function.name) problems.push('tools not openai function format')
      if (!t.function.parameters || t.function.parameters.type !== 'object') problems.push('parameters not json schema')
    }
  }
  const msgs = body.messages || []
  const hasToolMsg = msgs.some((m) => m.role === 'tool')
  const assistantWithCalls = msgs.find((m) => m.role === 'assistant' && m.tool_calls)
  if (hasToolMsg) {
    if (!assistantWithCalls) problems.push('assistant tool_calls missing')
    for (const m of msgs.filter((m) => m.role === 'tool')) if (!m.tool_call_id) problems.push('tool message missing tool_call_id')
  }
  if (problems.length) {
    res.writeHead(422, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: problems.join('; ') } }))
    console.error('MOCK 422:', problems.join('; '))
    return
  }
  const msg = hasToolMsg
    ? { role: 'assistant', content: '火丸（mock 模型）：工具已执行完成。' }
    : {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'bone.create', arguments: JSON.stringify({ name: 'mock_bone' }) } }],
      }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: msg }], usage: { total_tokens: 42 } }))
})
server.listen(8999, '127.0.0.1', () => console.log('mock LLM on 8999'))
