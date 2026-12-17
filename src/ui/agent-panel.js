import { makeCommands } from '../headless/commands.js'
import { AgentRuntime } from '../agent/runtime.js'
import { createAssistantExecutor } from '../agent/undo-group.js'
import { buildBrief } from '../agent/context-builder.js'
import { OpenAICompatibleProvider } from '../agent/providers/provider.js'
import { createTranslator, onLocaleChange } from '../i18n/index.js'
import { agentMessages, bindAgentMarkup } from '../i18n/agent.js'
import { appendLesson, clearLessons, composeGuide, connectDesktopConfig, loadConfig, loadLearning, openConfigModal, saveConfig, saveLearning } from './huowan-config.js'

const t = createTranslator(agentMessages)
const STORAGE_KEY = 'firefly.huowan.settings'
const DEFAULTS = { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '', proxy: true, rememberKey: false }
const TOOL_NAMES = {
  'motion.direct':'动作编排','rig.contour':'部位与轮廓绑骨',
  'project.info': '查看工程概览', 'doc.validate': '检查工程结构', 'scene.query': '查看场景',
  'bone.create': '新建骨骼', 'bone.update': '调整骨骼', 'bone.delete': '删除骨骼',
  'slot.create': '新建插槽', 'slot.delete': '删除插槽', 'slot.rename': '重命名插槽',
  'anim.create': '新建动画', 'anim.delete': '删除动画', 'anim.rename': '重命名动画',
  'anim.select': '切换动画', 'keyframe.insert': '插入关键帧', 'slice.apply': '应用切片像素修改',
  'project.save': '保存工程到磁盘', undo: '撤销', redo: '重做',
}
const toolLabel = (name) => TOOL_NAMES[name] ? t(TOOL_NAMES[name]) : name
const projectNameLabel = (name) => name || t('未命名工程')

const EXAMPLES = [
  {
    label: '工程概览', goal: '概括当前工程里的骨骼、插槽和动画。',
    tool: 'project.info', args: {},
    answer: (info) => t('「{project}」有 {bones} 根骨骼、{slots} 个插槽和 {anims} 个动画。', {
      project: projectNameLabel(info.project), bones: info.bones, slots: info.slots, anims: info.anims.length,
    }) + (info.anims.length ? '\n' + t('动画：{names}', { names: info.anims.slice(0, 8).join(', ') }) : ''),
  },
  {
    label: '检查工程', goal: '检查当前工程的基础结构问题。',
    tool: 'doc.validate', args: {},
    answer: (result) => result.ok ? t('基础结构检查通过，插槽引用的骨骼均存在。')
      : t('发现 {count} 个结构问题。', { count: result.errors.length })
        + result.errors.slice(0, 5).map((error) => '\n' + t('涉及插槽：{slot}', { slot: error.slot })).join(''),
  },
  {
    label: '待机动画思路', goal: '基于当前骨骼，给出一条待机动画思路。',
    tool: 'scene.query', args: { depth: 4 },
    answer: (scene) => {
      const named = scene.bones.find((bone) => /body|torso|chest|spine|身体|躯干|胸/i.test(bone.name))
      const target = named || scene.bones.find((bone) => bone.parent)
      return target
        ? t('可以用「{bone}」做呼吸。先设一段约 2 秒的循环，在起点和末尾保持同一姿势，中间轻抬骨骼 2–4 像素，再将曲线设为缓入缓出。', { bone: target.name })
        : t('先创建一根控制身体的子骨骼并绑定图像。让身体在约 2 秒内轻微起伏，起止关键帧保持同一姿势。')
    },
  },
]

function normalizeSettings(raw) {
  return {
    baseURL: typeof raw?.baseURL === 'string' && raw.baseURL.trim() ? raw.baseURL.trim().replace(/\/+$/, '') : DEFAULTS.baseURL,
    model: typeof raw?.model === 'string' && raw.model.trim() ? raw.model.trim() : DEFAULTS.model,
    apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey : '',
    proxy: raw?.proxy !== false,
    rememberKey: raw?.rememberKey === true,
  }
}

function storeBrowserSettings({ baseURL, model, proxy }) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ baseURL, model, proxy })) } catch { /* 私人窗口可继续使用本次设置 */ }
}

function readBrowserSettings() {
  let raw
  try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') } catch { raw = {} }
  const settings = normalizeSettings(raw)
  if (Object.hasOwn(raw || {}, 'apiKey')) storeBrowserSettings(settings)
  return settings
}

function canConnect(settings) {
  if (settings.apiKey) return true
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(settings.baseURL).hostname) }
  catch { return false }
}

function providerFor(settings, timeoutMs = 90000, retries = 1) {
  return new OpenAICompatibleProvider({
    baseURL: settings.baseURL, model: settings.model, apiKey: settings.apiKey, timeoutMs, retries,
    proxyURL: settings.proxy ? '/api/llm/chat' : '',
  })
}

function providerError(error) {
  const code = error?.code && error.code !== 'RUNTIME_FAILED' ? error.code : error?.message
  if (['LLM_HTTP_401', 'LLM_HTTP_403'].includes(code)) return '模型服务拒绝了请求，请检查密钥与模型权限。'
  if (['LLM_HTTP_400', 'LLM_HTTP_404'].includes(code)) return '请检查服务地址、模型名称和工具调用支持。'
  if (code === 'LLM_HTTP_429') return '请求达到服务限额，请稍后重试。'
  if (code === 'LLM_TIMEOUT') return '连接超时，请重试或检查服务地址。'
  if (code === 'LLM_BAD_RESPONSE') return '服务回复格式不兼容，请检查模型配置。'
  return '无法完成请求。请检查模型连接后重试。'
}

function localExample(example) {
  return {
    async chat({ messages }) {
      const last = messages.at(-1)
      if (last.role !== 'tool') return { content: '', toolCalls: [{ id: 'local-example', name: example.tool, args: example.args }] }
      const reply = JSON.parse(last.content)
      return { content: reply.ok ? example.answer(reply.result) : t('这项工程检查未能完成。'), toolCalls: [] }
    },
  }
}

export function mountAgentPanel(state) {
  if (document.getElementById('yingwu-ai-panel')) return window.__huowan
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = new URL('./agent-panel.css', import.meta.url).href
  document.head.append(css)

  const launch = document.getElementById('btn-huowan') || document.createElement('button')
  launch.id = 'btn-huowan'
  launch.type = 'button'
  launch.classList.add('ai-launch')
  const updateLaunch = () => {
    const mark = launch.querySelector('.ws-glyph')
    launch.textContent = t('AI 助手')
    if (mark) launch.prepend(mark)
    launch.title = t('打开 AI 助手')
  }
  updateLaunch()
  launch.setAttribute('aria-controls', 'yingwu-ai-panel')
  launch.setAttribute('aria-expanded', 'false')
  if (!launch.isConnected) document.querySelector('#menubar nav.menu')?.append(launch)

  const panel = document.createElement('aside')
  panel.id = 'yingwu-ai-panel'
  panel.className = 'ai-theme'
  panel.setAttribute('aria-labelledby', 'ai-panel-title')
  panel.hidden = true
  panel.innerHTML = `
    <header class="ai-head">
      <div class="ai-title-block">
        <h2 id="ai-panel-title">AI 助手</h2>
        <span class="ai-connection" data-connection></span>
      </div>
      <button class="ai-quiet" type="button" data-settings>模型连接</button>
      <button class="ai-quiet ai-close" type="button" data-close aria-label="关闭 AI 助手" title="关闭">×</button>
    </header>
    <div class="ai-context">
      <span class="ai-project" data-project></span>
      <label class="ai-permission">
        <span class="ai-sr-only">工程操作权限</span>
        <select aria-label="工程操作权限" data-mode>
          <option value="suggest">确认后修改</option>
          <option value="readonly">只读查询</option>
        </select>
      </label>
    </div>
    <div class="ai-scroll">
      <section class="ai-starter">
        <h3>从当前工程开始</h3>
        <p>查看工程、排查结构，或让助手帮你编辑动画。每次改动都需要你确认。</p>
        <div class="ai-examples"></div>
      </section>
      <div class="ai-transcript" role="log" aria-label="对话记录" aria-live="polite" aria-relevant="additions"></div>
    </div>
    <form class="ai-composer">
      <label class="ai-sr-only" for="ai-message">给助手的任务</label>
      <textarea id="ai-message" rows="2" maxlength="4000" placeholder="例如：给角色加一个轻微的待机呼吸" aria-describedby="ai-keyboard"></textarea>
      <div class="ai-compose-foot">
        <span class="ai-muted" id="ai-keyboard">Enter 发送 · Shift+Enter 换行</span>
        <button class="ai-quiet" type="button" data-new hidden>新对话</button>
        <button class="ai-quiet" type="button" data-retry hidden>重试</button>
        <button class="ai-quiet" type="button" data-stop hidden>停止</button>
        <button class="ai-primary" type="submit" data-send disabled>发送</button>
      </div>
    </form>
    <div class="ai-status" role="status" aria-live="polite"></div>
  `
  document.body.append(panel)

  const settingsDialog = document.createElement('dialog')
  settingsDialog.className = 'ai-dialog ai-theme'
  settingsDialog.setAttribute('aria-labelledby', 'ai-settings-title')
  settingsDialog.innerHTML = `
    <div class="ai-dialog-head">
      <h2 id="ai-settings-title">模型连接</h2>
      <button class="ai-quiet" type="button" data-close-settings>关闭</button>
    </div>
    <form class="ai-connection-form">
      <p class="ai-muted">使用支持工具调用的 OpenAI 兼容服务。发送任务时，当前工程摘要会发送给该服务。</p>
      <label class="ai-field">服务地址<input name="url" type="url" autocomplete="off" required placeholder="https://api.openai.com/v1"></label>
      <label class="ai-field">模型<input name="model" type="text" autocomplete="off" required placeholder="gpt-4o-mini" maxlength="120"></label>
      <label class="ai-field">API 密钥<input name="key" type="password" autocomplete="new-password" spellcheck="false" maxlength="1024"></label>
      <button class="ai-quiet ai-clear-key" type="button" data-clear-key hidden>移除当前密钥</button>
      <label class="ai-check ai-remember"><input name="remember" type="checkbox"> 在此设备保存密钥</label>
      <label class="ai-check"><input name="proxy" type="checkbox"> 使用本地代理连接</label>
      <p class="ai-muted" data-key-note></p>
      <div class="ai-actions">
        <button class="ai-primary" type="submit" data-apply>保存设置</button>
        <button class="ai-quiet" type="button" data-test>测试连接</button>
        <button class="ai-quiet" type="button" data-advanced>高级配置</button>
      </div>
      <p class="ai-dialog-status" role="status" data-settings-status></p>
    </form>
  `
  document.body.append(settingsDialog)
  const updatePanelMarkup = bindAgentMarkup(panel, t)
  const updateSettingsMarkup = bindAgentMarkup(settingsDialog, t)

  const $ = (selector) => panel.querySelector(selector)
  const config = (selector) => settingsDialog.querySelector(selector)
  const input = $('#ai-message')
  const form = $('.ai-composer')
  const list = $('.ai-transcript')
  const scroll = $('.ai-scroll')
  const status = $('.ai-status')
  const connection = $('[data-connection]')
  const mode = $('[data-mode]')
  const settingsStatus = config('[data-settings-status]')
  const native = window.yingwuDesktopPreferences
  const adapterAvailable = typeof native?.read === 'function' && typeof native?.write === 'function'
  let settings = readBrowserSettings()
  let desktop
  let connectionStatus = ''
  let tested
  let testController
  let loadingSettings = adapterAvailable
  let discardKey = false
  let active
  let retry
  let previousRun
  let history = []
  const messageUpdates = []
  let statusKey = ''
  let settingsStatusKey = ''
  let projectLabel = state.projectName
  let projectDoc = state.doc
  let projectAssets = state.assets

  function cleanText(value) {
    const text = String(value ?? '')
    return settings.apiKey ? text.split(settings.apiKey).join('••••') : text
  }

  function updateConnection() {
    connection.textContent = t(connectionStatus || (canConnect(settings) ? '已配置 · 待验证' : '本地预览'))
    connection.dataset.connected = String(connectionStatus === '已连接')
  }

  function updateActions() {
    $('[data-send]').disabled = !!active || !input.value.trim()
    $('[data-stop]').hidden = !active
    $('[data-retry]').hidden = !retry || !!active
    $('[data-new]').hidden = list.childElementCount === 0 || !!active
    $('[data-settings]').disabled = !!active || loadingSettings
    mode.disabled = !!active
    for (const button of $('.ai-examples').children) button.disabled = !!active
  }

  function setStatus(key = '') {
    statusKey = key
    status.textContent = t(key)
  }

  function setSettingsStatus(key = '') {
    settingsStatusKey = key
    settingsStatus.textContent = t(key)
  }

  function addMessage(kind, text) {
    const follow = kind === 'user' || scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 40
    const row = document.createElement('article')
    row.className = 'ai-message ai-' + kind
    let author
    if (kind === 'user' || kind === 'assistant') {
      author = document.createElement('span')
      author.className = 'ai-author'
      row.append(author)
    }
    const content = document.createElement('div')
    const safeText = typeof text === 'function' ? text : cleanText(text)
    const refresh = () => {
      if (author) author.textContent = t(kind === 'user' ? '你' : 'AI 助手')
      content.textContent = typeof safeText === 'function' ? cleanText(safeText()) : safeText
    }
    refresh()
    messageUpdates.push(refresh)
    row.append(content)
    list.append(row)
    $('.ai-starter').hidden = true
    if (follow) scroll.scrollTop = scroll.scrollHeight
    updateActions()
  }

  function resetConversation() {
    history = []
    retry = null
    previousRun = null
    messageUpdates.length = 0
    list.replaceChildren()
    $('.ai-starter').hidden = false
    setStatus('')
    updateActions()
  }

  function updateProjectLabel() {
    $('[data-project]').textContent = projectNameLabel(state.projectName)
  }

  function updateProject() {
    updateProjectLabel()
    const changed = projectLabel !== state.projectName || (projectDoc !== state.doc && projectAssets !== state.assets)
    projectLabel = state.projectName
    projectDoc = state.doc
    projectAssets = state.assets
    if (!changed) return
    stop('工程已切换，当前任务已停止。')
    resetConversation()
  }
  state.on('doc', updateProject)
  updateProject()
  updateConnection()
  if (adapterAvailable) {
    $('[data-settings]').disabled = true
    Promise.resolve().then(() => native.read()).then((snapshot) => {
      desktop = native
      const local = settings
      if (snapshot?.settings) settings = normalizeSettings(snapshot.settings)
      if (!settings.apiKey && settings.baseURL === local.baseURL) settings.apiKey = local.apiKey
      connectDesktopConfig(snapshot || {}, (patch) => native.write(patch))
      updateConnection()
    }).catch(() => { setStatus('无法读取本机设置，可在当前会话中配置。') })
      .finally(() => { loadingSettings = false; updateActions() })
  }

  function showPanel(open) {
    panel.hidden = !open
    launch.setAttribute('aria-expanded', String(open))
    launch.classList.toggle('on', open)
    if (open) input.focus()
    else launch.focus()
  }
  launch.onclick = () => showPanel(panel.hidden)
  $('[data-close]').onclick = () => showPanel(false)
  panel.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); showPanel(false) }
  })

  function openSettings() {
    if (settingsDialog.open || $('[data-settings]').disabled) return
    discardKey = false
    tested = null
    config('[name="url"]').value = settings.baseURL
    config('[name="model"]').value = settings.model
    const key = config('[name="key"]')
    key.value = ''
    config('[data-clear-key]').hidden = !settings.apiKey
    config('[name="proxy"]').checked = settings.proxy
    config('[name="remember"]').checked = !!desktop && settings.rememberKey
    config('.ai-remember').hidden = !desktop
    updateSettingsKeyText()
    setSettingsStatus()
    settingsDialog.showModal()
  }

  function updateSettingsKeyText() {
    config('[name="key"]').placeholder = t(discardKey ? '密钥将在保存后移除'
      : settings.apiKey ? '已设置，留空保留' : '输入服务提供的 API 密钥')
    config('[data-key-note]').textContent = t(desktop
      ? '默认仅在当前会话使用。保存到设备的密钥由 Windows 加密。'
      : '密钥仅在当前会话使用。本机模型可按服务要求留空。')
  }

  function readDraft() {
    const field = config('[name="url"]')
    let url
    try { url = new URL(field.value.trim()) } catch { throw new Error('请输入完整的服务地址。') }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('服务地址必须是 HTTP 或 HTTPS URL，且不含账号或查询参数。')
    }
    const baseURL = url.href.replace(/\/+$/, '')
    const model = config('[name="model"]').value.trim()
    if (!model) throw new Error('请输入模型名称。')
    const key = config('[name="key"]').value.trim()
    const apiKey = key || (!discardKey && baseURL === settings.baseURL ? settings.apiKey : '')
    return { baseURL, model, apiKey, proxy: config('[name="proxy"]').checked, rememberKey: !!desktop && !!apiKey && config('[name="remember"]').checked }
  }

  function openAdvanced() {
    return openConfigModal({
      reflectNow: () => reflect(previousRun),
      clearLearned: async () => {
        await saveConfig(clearLessons(loadConfig()))
        await saveLearning({ ...loadLearning(), reflections: [] })
      },
    })
  }

  $('[data-settings]').onclick = openSettings
  config('[data-close-settings]').onclick = () => settingsDialog.close()
  config('[data-clear-key]').onclick = () => {
    discardKey = true
    config('[name="key"]').value = ''
    updateSettingsKeyText()
    config('[name="remember"]').checked = false
    config('[name="key"]').focus()
  }
  config('[data-advanced]').onclick = openAdvanced
  settingsDialog.addEventListener('keydown', (event) => event.stopPropagation())
  settingsDialog.addEventListener('close', () => { testController?.abort(); config('[name="key"]').value = '' })

  config('[data-test]').onclick = async () => {
    let draft
    try { draft = readDraft() } catch (error) { setSettingsStatus(error.message); return }
    if (!canConnect(draft)) { setSettingsStatus('请输入 API 密钥后再测试。'); return }
    const controller = new AbortController()
    testController = controller
    const button = config('[data-test]')
    button.disabled = true
    setSettingsStatus('正在测试连接…')
    try {
      await providerFor(draft, 20000, 0).chat({ messages: [{ role: 'user', content: 'Reply with OK.' }], signal: controller.signal })
      if (!controller.signal.aborted) {
        tested = draft
        setSettingsStatus('连接成功。保存后即可使用该模型。')
      }
    } catch (error) {
      if (!controller.signal.aborted) { tested = null; setSettingsStatus(providerError(error)) }
    } finally {
      if (testController === controller) testController = null
      button.disabled = false
    }
  }

  config('.ai-connection-form').onsubmit = async (event) => {
    event.preventDefault()
    let draft
    try { draft = readDraft() } catch (error) { setSettingsStatus(error.message); return }
    const button = config('[data-apply]')
    button.disabled = true
    setSettingsStatus('正在保存…')
    try {
      if (desktop) {
        const { apiKey, ...meta } = draft
        await desktop.write({ settings: { ...meta, ...(meta.rememberKey ? { apiKey } : {}) } })
      }
      settings = draft
      storeBrowserSettings(settings)
      connectionStatus = tested && ['baseURL', 'model', 'apiKey', 'proxy'].every((key) => tested[key] === settings[key]) ? '已连接' : ''
      updateConnection()
      settingsDialog.close()
      setStatus('模型设置已保存。')
    } catch { setSettingsStatus('无法保存本机设置，请重试。') }
    finally { button.disabled = false }
  }

  async function reflect(run, signal) {
    if (!run || run.status !== 'done') return ''
    let lesson
    if (canConnect(settings) && !run.preview) {
      const reply = await providerFor(settings, 30000, 0).chat({
        messages: [
          { role: 'system', content: t('用一行简洁中文总结可复用的动画编辑经验。') },
          { role: 'user', content: JSON.stringify({ goal: run.goal, tools: run.toolCalls.map((tool) => tool.name) }) },
        ],
        signal,
      })
      lesson = cleanText(reply.content).trim().split('\n')[0].slice(0, 160)
    } else lesson = t('已完成：{goal}', { goal: cleanText(run.goal).slice(0, 120) })
    signal?.throwIfAborted()
    if (!lesson) return ''
    const learning = loadLearning()
    const cfg = appendLesson(loadConfig(), lesson)
    if (learning.append) cfg.user = cfg.user.trimEnd() + '\n- ' + t('（自学）') + ' ' + lesson
    await saveConfig(cfg)
    await saveLearning({ ...learning, reflections: [...learning.reflections, { ts: new Date().toISOString(), text: lesson }] })
    return lesson
  }

  function stop(message = '已停止。已完成的修改可在编辑器中撤销。') {
    if (!active) return
    active.stopMessage = message
    active.controller.abort()
  }

  function verifyWorkspace(session) {
    if (state.doc !== session.doc || state.revision !== session.revision) stop('工程在对话期间有变更。请确认当前内容后重试。')
    session.controller.signal.throwIfAborted()
  }

  async function confirmChange(session, call) {
    verifyWorkspace(session)
    const dialog = document.createElement('dialog')
    dialog.className = 'ai-dialog ai-theme ai-confirm'
    dialog.setAttribute('aria-labelledby', 'ai-confirm-title')
    dialog.innerHTML = `
      <form method="dialog">
        <h2 id="ai-confirm-title">确认工程修改</h2>
        <p data-operation></p>
        <pre data-args></pre>
        <div class="ai-actions">
          <button class="ai-quiet" value="cancel" autofocus>跳过</button>
          <button class="ai-primary" value="approve">允许本次修改</button>
        </div>
      </form>
    `
    const refreshMarkup = bindAgentMarkup(dialog, t)
    const operation = dialog.querySelector('[data-operation]')
    const refreshOperation = () => { operation.textContent = toolLabel(call.name) + ' · ' + cleanText(projectNameLabel(state.projectName)) }
    refreshOperation()
    const unsubscribe = onLocaleChange(() => { refreshMarkup(); refreshOperation() })
    dialog.querySelector('[data-args]').textContent = cleanText(JSON.stringify(call.args || {}, null, 2)).slice(0, 1600)
    dialog.addEventListener('keydown', (event) => event.stopPropagation())
    document.body.append(dialog)
    const close = () => dialog.close('cancel')
    const signal = session.controller.signal
    signal.addEventListener('abort', close, { once: true })
    const approved = await new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'approve'), { once: true })
      dialog.showModal()
    })
    signal.removeEventListener('abort', close)
    unsubscribe()
    dialog.remove()
    if (!approved && !signal.aborted) addMessage('activity', () => t('已跳过 · {operation}', { operation: toolLabel(call.name) }))
    return approved
  }

  async function run(goal, { example, provider } = {}) {
    if (!goal || active) return
    const preview = !!example && !canConnect(settings) && !provider
    if (!preview && !provider && !canConnect(settings)) {
      setStatus('连接模型后可以发送自定义任务。')
      openSettings()
      return
    }
    goal = cleanText(goal)
    const permission = preview ? 'readonly' : mode.value
    const cmds = makeCommands(state)
    const executeCommand = createAssistantExecutor(state, cmds)
    const tools = Object.entries(cmds).map(([name, command]) => ({
      name, write: Boolean(command.write), schema: command.schema, desc: name==='motion.direct' ? 'Create an editable new animation. Provide a new name and text such as "nod, wave, pause 0.5s, bow", or beats [{action,seconds,side,strength}]. Actions: wave, nod, bow, breathe, walk, run, jump, pause. Optional mapping from role to bone.' :
        name==='rig.contour' ? 'Bind eligible single-image PSD layers to body roles and weighted contour meshes. Optional slots array.' :
        TOOL_NAMES[name] ? toolLabel(name) : '',
    }))
    const session = { controller: new AbortController(), doc: state.doc, revision: state.revision }
    const { signal } = session.controller
    const title = state.projectName
    active = session
    retry = null
    addMessage('user', goal)
    input.value = ''
    updateActions()
    const runtime = new AgentRuntime({
      provider: provider || (preview ? localExample(example) : providerFor(settings)),
      listTools: tools, permission, maxSteps: 12, translate: t,
      executeTool: async (name, args) => {
        verifyWorkspace(session)
        const result = await executeCommand(name, args || {})
        session.doc = state.doc
        session.revision = state.revision
        return result
      },
      onEvent: (event) => {
        if (event.type === 'thinking') setStatus(preview ? '正在查询本机工程…' : '正在等待模型回复…')
        if (event.type === 'tool' && !preview) {
          const key = event.ok ? '已执行 · {operation}' : '未完成 · {operation}'
          addMessage('activity', () => t(key, { operation: toolLabel(event.name) }))
        }
      },
    })
    try {
      const result = await runtime.run({
        goal, signal, history: preview ? [] : history,
        brief: buildBrief({
          userGoal: goal, tools, permission, translate: t,
          project: { name: cleanText(title), bones: state.doc.bones.length, slots: state.doc.slots.length, anims: Object.keys(state.doc.animations).length, anim: state.animName },
          selection: { bone: state.sel.bone, slot: state.sel.slot },
          guide: composeGuide(loadConfig()),
        }),
        confirm: ({ call }) => confirmChange(session, call),
      })
      result.preview = preview
      if (result.status === 'done') {
        const answer = cleanText(result.content || t('本轮处理完成。'))
        addMessage('assistant', result.content ? answer : () => t('本轮处理完成。'))
        if (!preview) history = [...history, { role: 'user', content: cleanText(goal).slice(0, 1600) }, { role: 'assistant', content: answer.slice(0, 1600) }].slice(-8)
        previousRun = { ...result, goal: cleanText(goal) }
        if (!preview && !provider) { connectionStatus = '已连接'; updateConnection() }
        setStatus(preview ? '本地预览完成' : '已完成')
        if (!preview && !provider && loadLearning().enabled) {
          try {
            setStatus('正在总结本轮经验…')
            await reflect(previousRun, signal)
            setStatus('已完成并记录经验')
          } catch { setStatus(signal.aborted ? session.stopMessage : '任务已完成，经验记录失败。') }
        }
      } else if (result.status === 'stopped') {
        if (state.projectName === title) retry = { goal, example }
        setStatus(session.stopMessage || '已停止。')
      } else {
        const message = result.status === 'max_steps' ? '本轮达到操作上限。可把任务拆小后继续。'
          : result.status === 'budget_exceeded' ? '工程输出超出本轮长度。请缩小查询范围。' : providerError(result.error)
        addMessage('error', () => t(message))
        retry = { goal, example }
        if (!preview && !provider && result.status === 'error') { connectionStatus = '连接未完成'; updateConnection() }
        setStatus(message)
      }
      return result
    } catch (error) {
      if (signal.aborted) setStatus(session.stopMessage || '已停止。')
      else {
        const key = providerError(error)
        addMessage('error', () => t(key))
        retry = { goal, example }
        setStatus('任务未完成。')
      }
    } finally {
      active = null
      updateActions()
    }
  }

  const exampleButtons = EXAMPLES.map((example) => {
    const button = document.createElement('button')
    button.className = 'ai-quiet'
    button.type = 'button'
    button.textContent = t(example.label)
    button.onclick = () => void run(t(example.goal), { example })
    $('.ai-examples').append(button)
    return button
  })
  onLocaleChange(() => {
    updateLaunch()
    updatePanelMarkup()
    updateSettingsMarkup()
    updateProjectLabel()
    updateConnection()
    updateSettingsKeyText()
    setSettingsStatus(settingsStatusKey)
    setStatus(statusKey)
    exampleButtons.forEach((button, index) => { button.textContent = t(EXAMPLES[index].label) })
    messageUpdates.forEach((update) => update())
  })
  input.addEventListener('input', updateActions)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      if (!active) form.requestSubmit()
    }
  })
  form.onsubmit = (event) => { event.preventDefault(); void run(input.value.trim()) }
  $('[data-new]').onclick = () => { resetConversation(); input.focus() }
  $('[data-retry]').onclick = () => { if (retry) void run(retry.goal, { example: retry.example }) }
  $('[data-stop]').onclick = () => stop()
  updateActions()

  const api = { root: panel, open: () => showPanel(true), close: () => showPanel(false), openAdvanced, runWithProvider: (provider, goal) => run(goal, { provider }) }
  window.__huowan = api
  return api
}
