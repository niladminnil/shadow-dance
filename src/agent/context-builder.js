// 萤火 — ContextBuilder：组装 Agent Brief（阶段 4）
// 纯函数，无网络无 DOM；token 估算用字符数/3（保守）

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3)
}

const DEFAULT_RULES = [
  '只通过工具修改文档，不直接生成完整 Spine JSON',
  '写操作前必须展示计划并等待确认（除非权限为 auto 且工具在白名单）',
  '渲染图仅用于视觉验证，状态查询必须走结构化 API',
  '遇到错误按错误码恢复，不要重复同一失败调用',
]

export function buildBrief(input = {}) {
  const {
    project = {},
    selection = null,
    tools = [],
    permission = 'suggest',
    skills = [],
    errors = [],
    guide = '',
    budget = 6000,
    userGoal = '',
    translate: t = (key, values) => values ? key.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? '')) : key,
  } = input

  const allowed = tools.filter((t) => {
    if (permission === 'readonly') return !t.write
    if (permission === 'suggest') return true
    return true
  })

  const sections = []
  const add = (title, body) => sections.push({ title: t(title), body })
  add('角色', t('你是影舞的动画编辑助手，帮助用户安全地修改 2D 骨骼动画工程。'))
  if (userGoal) add('本次目标', userGoal)
  add('项目摘要', [
    t('名称: {name}', { name: project.name || t('(未命名)') }),
    t('骨骼: {bones} / 插槽: {slots} / 动画: {anims}', { bones: project.bones ?? '?', slots: project.slots ?? '?', anims: project.anims ?? '?' }),
    project.anim ? t('当前动画: {animation}', { animation: project.anim }) : '',
    project.time != null ? t('当前时间: {time}s', { time: project.time }) : '',
  ].filter(Boolean).join('\n'))
  if (selection) add('当前选择', JSON.stringify(selection))
  add('可用工具', allowed.map((tool) => `- ${tool.name}${tool.write ? ' ' + t('(写)') : ''}: ${tool.desc || ''}`).join('\n') || t('(无)'))
  add('硬规则', DEFAULT_RULES.map((rule) => '- ' + t(rule)).join('\n'))
  if (skills.length) add('相关技能', skills.map((s) => `- ${s.name}: ${s.when || ''}`).join('\n'))
  if (errors.length) add('已知错误码', errors.map((e) => `- ${e.code}: ${e.hint || ''}`).join('\n'))
  if (guide) add('项目规范', guide)
  add('输出要求', t('先给计划（步骤/影响对象/预计修改），确认后再执行；最终用简洁中文总结结果与验证情况。'))

  // 预算裁剪：从尾部丢整段，保留角色/目标/规则
  const keep = new Set(['角色', '本次目标', '硬规则', '输出要求'].map((title) => t(title)))
  let out = sections.slice()
  const total = () => estimateTokens(out.map((s) => s.title + '\n' + s.body).join('\n\n'))
  while (total() > budget && out.length > keep.size) {
    for (let i = out.length - 1; i >= 0; i--) {
      if (!keep.has(out[i].title)) { out.splice(i, 1); break }
    }
  }
  const text = out.map((s) => `## ${s.title}\n${s.body}`).join('\n\n')
  return { sections: out, text, estimatedTokens: estimateTokens(text), budget, permission, toolCount: allowed.length }
}
