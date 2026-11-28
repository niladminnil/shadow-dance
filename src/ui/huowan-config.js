import { createTranslator, locale, onLocaleChange } from '../i18n/index.js'
import { agentMessages, bindAgentMarkup } from '../i18n/agent.js'

const t = createTranslator(agentMessages)
const CFG_KEY = 'firefly.huowan.cfg'
const LEARN_KEY = 'firefly.huowan.learn'

export const DEFAULTS = {
  user: '用简洁的中文回答。修改前说明涉及的对象与预计变化，修改后说明结果以及如何撤销。',
  persona: '你是影舞的动画编辑助手。使用编辑器里的术语，涉及数据时给出对象名与数值。',
  memory: '影舞编辑 2D 骨骼动画。工程格式是 .ossa.json，可导入 Spine、SCML 和其他素材。左侧是层级与资源，中间是视口，右侧是属性，底部是时间轴。',
  rules: '只通过工具操作工程。每次写操作必须得到用户确认。修改失败时说明原因，不重复执行同一操作。保护工程数据和 API 密钥。自学只追加经验，不修改固定守则。',
}

const LEARNING_DEFAULTS = { enabled: false, append: false, reflections: [] }
let desktop

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {} } catch { return {} }
}

function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 浏览器禁用存储时保留当前会话 */ }
}

function knownWordings(key) { return [key, ...agentMessages[key]] }

function isDefault(key, value) {
  return knownWordings(DEFAULTS[key]).includes(value)
}

function customConfig(raw) {
  return Object.fromEntries(Object.keys(DEFAULTS)
    .filter((key) => typeof raw?.[key] === 'string' && !isDefault(key, raw[key]))
    .map((key) => [key, raw[key]]))
}

function normalizeConfig(raw) {
  const defaults = Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, t(value)]))
  return { ...defaults, ...customConfig(raw) }
}

function normalizeLearning(raw) {
  const reflections = Array.isArray(raw?.reflections) ? raw.reflections : []
  return {
    enabled: raw?.enabled === true,
    append: raw?.append === true,
    reflections: reflections.filter((item) => typeof item?.text === 'string').slice(-100)
      .map(({ ts, text }) => ({ ts: typeof ts === 'string' ? ts : '', text })),
  }
}

export function connectDesktopConfig({ config, learning }, write) {
  desktop = {
    write,
    config: customConfig(config ?? readLocal(CFG_KEY)),
    learning: normalizeLearning(learning ?? readLocal(LEARN_KEY)),
  }
}

export function loadConfig() { return normalizeConfig(desktop?.config ?? readLocal(CFG_KEY)) }

export async function saveConfig(config) {
  const value = customConfig(config)
  if (desktop) {
    await desktop.write({ config: value })
    desktop.config = value
  }
  saveLocal(CFG_KEY, value)
}

export function loadLearning() { return normalizeLearning(desktop?.learning ?? { ...LEARNING_DEFAULTS, ...readLocal(LEARN_KEY) }) }

export async function saveLearning(learning) {
  const value = normalizeLearning(learning)
  if (desktop) {
    await desktop.write({ learning: value })
    desktop.learning = value
  }
  saveLocal(LEARN_KEY, value)
}

export function composeGuide(cfg) {
  return [
    '## ' + t('助手人设') + '\n' + cfg.persona,
    '## ' + t('用户指令') + '\n' + cfg.user,
    '## ' + t('记忆') + '\n' + cfg.memory,
    '## ' + t('固定守则') + '\n' + cfg.rules,
  ].join('\n\n')
}

const LESSON_HEADINGS = knownWordings('自学').map((heading) => '## ' + heading)
const LESSON_PREFIXES = knownWordings('（自学）').map((prefix) => '- ' + prefix)
const lessonIndex = (lines) => lines.findIndex((line) => LESSON_HEADINGS.includes(line.trimEnd()))

export function appendLesson(cfg, lesson) {
  const clean = lesson.replace(/\s+/g, ' ').trim()
  if (!clean) return cfg
  const lines = cfg.memory.split('\n')
  const start = lessonIndex(lines)
  if (start < 0) lines.push('', '## ' + t('自学'), '- ' + clean)
  else lines.splice(start + 1, 0, '- ' + clean)
  cfg.memory = lines.join('\n')
  return cfg
}

export function clearLessons(cfg) {
  const lines = cfg.memory.split('\n')
  const start = lessonIndex(lines)
  if (start >= 0) {
    const next = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line))
    lines.splice(start, (next < 0 ? lines.length : next) - start)
  }
  return {
    ...cfg, memory: lines.join('\n').trimEnd(),
    user: cfg.user.split('\n').filter((line) => !LESSON_PREFIXES.some((prefix) => line.startsWith(prefix))).join('\n'),
  }
}

const TABS = [
  { key: 'user', label: '用户指令', hint: '设置回答风格、常用流程和编辑偏好。' },
  { key: 'persona', label: '人设', hint: '设置助手的角色和表达风格。' },
  { key: 'memory', label: '记忆', hint: '为助手补充工程背景和长期偏好。' },
  { key: 'rules', label: '固定守则', hint: '保存固定守则前需要二次确认。' },
]

export function openConfigModal({ onSaved = () => {}, reflectNow = async () => '', clearLearned = async () => {} } = {}) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ai-dialog ai-theme ai-advanced'
  dialog.setAttribute('aria-labelledby', 'ai-advanced-title')
  dialog.innerHTML = `
    <div class="ai-dialog-head">
      <h2 id="ai-advanced-title">高级配置</h2>
      <button class="ai-quiet" type="button" data-close aria-label="关闭高级配置">关闭</button>
    </div>
    <div class="ai-tab-row" aria-label="配置类别"></div>
    <label class="ai-field">
      <span class="ai-tab-name"></span>
      <textarea rows="8" class="ai-advanced-text" aria-describedby="ai-advanced-hint"></textarea>
    </label>
    <p id="ai-advanced-hint" class="ai-muted"></p>
    <div class="ai-actions">
      <button type="button" class="ai-primary" data-save>保存当前类别</button>
      <button type="button" class="ai-quiet" data-reset>恢复预设</button>
    </div>
    <section class="ai-learn" aria-labelledby="ai-learn-title">
      <h3 id="ai-learn-title">经验记录</h3>
      <label class="ai-check"><input type="checkbox" data-learn> 在成功回复后总结经验</label>
      <label class="ai-check"><input type="checkbox" data-append> 同时追加到用户指令</label>
      <div class="ai-actions">
        <button type="button" class="ai-quiet" data-reflect>总结上一轮</button>
        <button type="button" class="ai-quiet" data-clear>清空记录</button>
      </div>
      <ul class="ai-lessons"></ul>
    </section>
    <p class="ai-dialog-status" role="status"></p>
  `
  document.body.append(dialog)
  const refreshMarkup = bindAgentMarkup(dialog, t)
  const $ = (selector) => dialog.querySelector(selector)
  const text = $('.ai-advanced-text')
  const status = $('.ai-dialog-status')
  const tabs = $('.ai-tab-row')
  const drafts = loadConfig()
  let active = TABS[0]
  let renderStatus = () => ''

  function setStatus(key) {
    renderStatus = typeof key === 'function' ? key : () => t(key)
    status.textContent = renderStatus()
  }

  function select(tab) {
    active = tab
    text.value = drafts[tab.key]
    $('.ai-tab-name').textContent = t(tab.label)
    $('#ai-advanced-hint').textContent = t(tab.hint)
    for (const [index, button] of [...tabs.children].entries()) {
      button.textContent = t(TABS[index].label)
      button.setAttribute('aria-pressed', String(button.dataset.key === tab.key))
    }
  }
  for (const tab of TABS) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'ai-quiet'
    button.dataset.key = tab.key
    button.onclick = () => select(tab)
    tabs.append(button)
  }
  select(active)
  text.oninput = () => { drafts[active.key] = text.value }
  $('[data-close]').onclick = () => dialog.close()
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.addEventListener('keydown', (event) => event.stopPropagation())

  async function act(button, operation, { refresh = false } = {}) {
    button.disabled = true
    try { setStatus(await operation()) }
    catch { setStatus('无法完成，请重试。') }
    finally {
      button.disabled = false
      if (refresh) renderLearning()
    }
  }

  $('[data-save]').onclick = (event) => {
    const { key, label } = active
    if (key === 'rules' && (!window.confirm(t('修改固定守则？')) || !window.confirm(t('确认保存新的固定守则？')))) return
    const next = { ...loadConfig(), [key]: drafts[key] }
    void act(event.currentTarget, async () => {
      await saveConfig(next)
      onSaved(next)
      return () => t('已保存{category}', { category: t(label) })
    })
  }
  $('[data-reset]').onclick = () => {
    drafts[active.key] = t(DEFAULTS[active.key])
    text.value = drafts[active.key]
    setStatus('预设已填入，保存后生效。')
  }

  function renderLearning() {
    const learning = loadLearning()
    $('[data-learn]').checked = learning.enabled
    $('[data-append]').checked = learning.append
    const items = learning.reflections.slice().reverse().map(({ ts, text: lesson }) => {
      const item = document.createElement('li')
      const date = /^\d{4}-\d{2}-\d{2}T/.test(ts) ? Date.parse(ts) : NaN
      const timestamp = Number.isFinite(date) ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(date) : ts
      item.textContent = timestamp ? timestamp + ' · ' + lesson : lesson
      return item
    })
    $('.ai-lessons').replaceChildren(...items)
    $('.ai-lessons').hidden = items.length === 0
    $('[data-clear]').disabled = items.length === 0 && lessonIndex(loadConfig().memory.split('\n')) < 0
  }

  for (const key of ['learn', 'append']) {
    $('[data-' + key + ']').onchange = (event) => {
      const checkbox = event.currentTarget
      const field = key === 'learn' ? 'enabled' : 'append'
      void act(checkbox, async () => {
        await saveLearning({ ...loadLearning(), [field]: checkbox.checked })
        return '已更新经验记录设置。'
      }, { refresh: true })
    }
  }
  function refreshMemory(previous) {
    if (drafts.memory !== previous) return
    drafts.memory = loadConfig().memory
    if (active.key === 'memory') text.value = drafts.memory
  }
  $('[data-reflect]').onclick = (event) => {
    const previous = loadConfig().memory
    setStatus('正在总结…')
    void act(event.currentTarget, async () => {
      const result = await reflectNow()
      refreshMemory(previous)
      return result ? '已记录本轮经验。' : '没有可总结的对话。'
    }, { refresh: true })
  }
  $('[data-clear]').onclick = (event) => {
    if (!window.confirm(t('清空所有自学经验？'))) return
    const previous = loadConfig().memory
    void act(event.currentTarget, async () => {
      await clearLearned()
      refreshMemory(previous)
      return '已清空经验记录。'
    }, { refresh: true })
  }
  renderLearning()
  const unsubscribe = onLocaleChange(() => {
    for (const key of Object.keys(drafts)) if (isDefault(key, drafts[key])) drafts[key] = t(DEFAULTS[key])
    refreshMarkup()
    select(active)
    renderLearning()
    status.textContent = renderStatus()
  })
  dialog.addEventListener('close', unsubscribe, { once: true })
  dialog.showModal()
  return { mask: dialog, close: () => dialog.close() }
}
