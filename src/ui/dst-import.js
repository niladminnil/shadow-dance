import { assembleDstBundle } from '../core/dst-bundle.js'
import { escapeHtml } from '../core/math.js'
import { createTranslator } from '../i18n/index.js'
import { dstImportMessages } from '../i18n/dst-import.js'
import { localizedFormatError } from '../i18n/formats.js'

const t = createTranslator(dstImportMessages)
const h = (key, vars) => escapeHtml(t(key, vars))
const kinds = { anim: '动作数据', build: '外观与符号', texture: '图集贴图' }
const referenceReasons = { symbol: '找不到符号', frame: '找不到对应帧', texture: '对应贴图缺失' }

function fileList(names) {
  return names.map((name) => `<li><bdi>${escapeHtml(name)}</bdi></li>`).join('')
}

function bundleDetails(report) {
  const { parts, counts, missingFiles, missingTextures, missingReferences, damaged } = report
  const sources = parts.filter((part) => part.files.length)
  if (!sources.length) return ''
  const missing = missingFiles.map((file) => h('缺少 {file}（{kind}）', {
    file, kind: t(file === 'anim.bin' ? kinds.anim : kinds.build),
  })).concat(missingTextures.map((file) => h('缺少 {file}（{kind}）', { file, kind: t(kinds.texture) })))
  const summary = h('来源 {sources} 个 · 动画 {animations} 个 · 图集 {matched}/{total} 张', {
    sources: sources.length, animations: counts.animations, matched: counts.matchedTextures, total: counts.totalTextures,
  })
  const unreadable = damaged.map(({ source, name, error }) =>
    `<li><bdi>${escapeHtml(source)}</bdi> / <bdi>${escapeHtml(name)}</bdi> · ${escapeHtml(localizedFormatError(error))}</li>`).join('')
  const references = missingReferences.map(({ symbol, frame, count, reason }) =>
    `<li>${h('{symbol} · 第 {frame} 帧 · {count} 处（{reason}）', {
      symbol, frame, count, reason: t(referenceReasons[reason] || referenceReasons.symbol),
    })}</li>`).join('')
  const rest = Math.max(0, report.missingReferenceTotal - missingReferences.length)
  return `
    <p class="dst-summary">${summary}</p>
    ${missing.length || references ? `<section class="dst-missing">
      <h3>${h('需要补齐的内容')}</h3>
      ${missing.length ? `<ul>${missing.map((item) => `<li>${item}</li>`).join('')}</ul>` : ''}
      ${references ? `<details class="dst-references"><summary>${h('缺少符号或帧的引用：{count} 处', { count: counts.missingElements })}</summary>
        <p>${h('有些引用来自游戏运行时替换的部件。可继续补入相关分包。')}</p>
        <ul>${references}</ul>${rest ? `<p>${h('其余 {count} 组缺失引用已计入总数。', { count: rest })}</p>` : ''}
      </details>` : ''}
    </section>` : ''}
    ${unreadable ? `<details class="dst-unreadable" open><summary>${h('无法读取的文件')}</summary><ul>${unreadable}</ul></details>` : ''}
    <details class="dst-files"${sources.length <= 2 ? ' open' : ''}>
      <summary>${h('已读取的文件')}</summary>
      <ul>${sources.map((part) => `<li><bdi>${escapeHtml(part.name)}</bdi>
        <ul>${fileList(part.files.filter((file) => file.valid).map((file) => file.name))}</ul></li>`).join('')}</ul>
    </details>`
}

function sameSource(left, right) {
  if (left === right || (left.key && left.key === right.key)) return true
  if (left.name !== right.name) return false
  const files = Object.entries(left.entries)
  return files.length === Object.keys(right.entries).length && files.every(([filename, bytes]) => {
    const match = right.entries[filename]
    return bytes.byteLength === match?.byteLength && bytes.every((byte, index) => byte === match[index])
  })
}

function combineGroups(previous, incoming) {
  const groups = [...(previous?.groups || [])]
  for (const group of incoming) {
    if (!groups.some((old) => sameSource(old, group))) groups.push(group)
  }
  return groups
}

function sharesAnimationBank(left, right) {
  if (!left?.anim || !right.anim) return false
  const banks = new Set(left.anim.anims.map((clip) => clip.bankHash))
  return right.anim.anims.some((clip) => banks.has(clip.bankHash))
}

export function createDstImportController({
  modal, pick, routeFiles, load, canReplace, identity, notify, onImported, onPausedChange, returnFocus,
}) {
  let retained = null
  let paused = null
  let windowView = null
  let directLoading = false

  function currentBundle() {
    if (retained && retained.assets !== identity().assets) retained = null
    return retained
  }

  function isPending() {
    const current = currentBundle()
    return !!paused || (!!current && !current.plan.report.ready)
  }

  function updateResume() {
    onPausedChange(paused ? t('继续补包') : '')
  }

  function status(view, text) {
    if (view.status.textContent !== text) view.status.textContent = text
  }

  function syncControls(view) {
    const busy = !!view.busy
    view.apply.disabled = busy || !view.plan.report.loadable
    view.clear.disabled = busy || !view.groups.length
    view.add.disabled = view.build.disabled = view.pause.disabled = view.closeButton.disabled = busy
    view.details.setAttribute('aria-busy', String(busy))
  }

  function setBusy(view, mode) {
    const focused = document.activeElement
    view.busy = mode
    syncControls(view)
    if (mode && view.dialog.contains(focused) && focused.disabled) {
      view.resumeFocus = focused
      view.status.focus({ preventScroll: true })
    }
    if (!mode) {
      if (view.resumeFocus && focused === view.status) {
        const target = view.resumeFocus.disabled ? view.add : view.resumeFocus
        target.focus({ preventScroll: true })
      }
      view.resumeFocus = null
    }
  }

  function render(view) {
    const { report } = view.plan
    const selected = report.builds.find((build) => build.id === report.selectedBuildId)
    view.pickerRow.hidden = report.builds.length === 0
    view.build.replaceChildren(new Option(t('自动选择'), ''), ...report.builds.map((build) =>
      new Option(`${build.name} · ${build.source}`, build.id)))
    view.build.value = view.buildId || ''
    view.choice.textContent = selected ? t('当前外观：{name}', { name: selected.name }) : ''
    const previousDetails = Array.from(view.details.querySelectorAll('details'))
    const focusedDetails = previousDetails.find((detail) => detail.contains(document.activeElement))
    view.details.innerHTML = bundleDetails(report)
    for (const detail of view.details.querySelectorAll('details')) {
      const previous = previousDetails.find((old) => old.className === detail.className)
      if (!previous) continue
      detail.open = previous.open
      if (previous === focusedDetails) detail.querySelector('summary').focus({ preventScroll: true })
    }
    if (focusedDetails && !view.dialog.contains(document.activeElement)) {
      if (view.busy) view.resumeFocus = view.add
      const target = view.busy ? view.status : view.add
      target.focus({ preventScroll: true })
    }
    view.apply.textContent = t(report.ready ? '应用分包组合' : '先导入有效部分')
    syncControls(view)
    const availability = t(report.ready ? '已配齐当前组合，可以导入。' : report.loadable
      ? '可先导入有效部分。' : '还没有能导入的动作或外观，请继续补包。')
    status(view, view.groups.length
      ? t('已暂存 {count} 个来源。', { count: view.groups.length }) + ' ' + availability
      : availability)
  }

  async function importPlan(plan, draft, view) {
    if (!plan.report.loadable || !canReplace()) return false
    const previous = identity()
    const stillCurrent = () => {
      const current = identity()
      return current.assets === previous.assets && current.revision === previous.revision && (!view || view === windowView)
    }
    const firstPart = draft.groups[0]?.name.split(/[\\/]/).at(-1)
    const name = plan.build?.name || firstPart?.replace(/\.(zip|dyn|bin)$/i, '') || 'dst'
    const loaded = await load(plan, { beforeCommit: stillCurrent, name })
    if (!loaded) {
      const message = t('当前工程在分包读取期间发生了变化，请重新应用。')
      if (view) status(view, message)
      else notify(message, 'err')
      return false
    }
    retained = { ...draft, plan, assets: identity().assets }
    if (!plan.report.ready) notify(t('已导入有效部分。可以继续拖入分包补齐。'), 'ok')
    return true
  }

  function open(draft = paused || currentBundle()) {
    if (windowView) return windowView
    const view = {
      groups: draft?.groups || [],
      plan: draft?.plan || assembleDstBundle([]),
      buildId: draft?.buildId || null,
      queued: [],
    }
    const opened = modal({
      title: t('饥荒分包导入'),
      width: 660,
      initialFocus: '#dst-add-files',
      descriptionId: 'dst-drop-help',
      closeOnBackdrop: false,
      canClose: () => !view.busy,
      returnFocus,
      onClose: () => {
        if (windowView !== view) return
        const { groups, plan, buildId } = view
        paused = groups.length && !view.applied ? { groups, plan, buildId } : null
        windowView = null
        updateResume()
      },
      html: `
        <div id="dst-drop-area" class="dst-drop-area">
          <div id="dst-drop-help"><p>${h('把 ZIP、未加密的 DYN 或拆开的 BIN、TEX 拖到影舞窗口任意位置。')}</p>
          <small>${h('可暂时收起窗口。暂存的分包会保留到本次会话结束。')}</small></div>
          <button type="button" id="dst-add-files">${h('选择分包文件…')}</button>
        </div>
        <div class="dst-build-row" hidden>
          <label for="dst-build-select">${h('外观（Build）')}</label>
          <select id="dst-build-select" aria-describedby="dst-active-build"></select>
          <span id="dst-active-build"></span>
        </div>
        <p id="dst-import-status" role="status" aria-atomic="true" tabindex="-1"></p>
        <div class="dst-bundle-details"></div>`,
      actions: [
        { label: t('清空待合并列表'), keep: true },
        { label: t('暂时收起') },
        { label: t('应用分包组合'), keep: true },
      ],
    })
    windowView = view
    view.close = opened.close
    const root = opened.root
    view.dialog = root.querySelector('[role="dialog"]')
    view.status = root.querySelector('#dst-import-status')
    view.add = root.querySelector('#dst-add-files')
    view.build = root.querySelector('#dst-build-select')
    view.pickerRow = root.querySelector('.dst-build-row')
    view.choice = root.querySelector('#dst-active-build')
    view.details = root.querySelector('.dst-bundle-details')
    view.closeButton = root.querySelector('[data-close]')
    const foot = root.querySelector('.modal-foot')
    foot.classList.add('dst-dialog-actions')
    const [clear, pause, apply] = foot.querySelectorAll('button')
    Object.assign(view, { clear, pause, apply })
    view.apply.classList.add('primary')
    view.clear.addEventListener('click', () => {
      paused = retained = null
      updateResume()
      view.groups = []
      view.buildId = null
      view.plan = assembleDstBundle([])
      render(view)
      view.add.focus()
    })
    view.build.addEventListener('change', () => {
      view.buildId = view.build.value || null
      view.plan = assembleDstBundle(view.groups, { buildId: view.buildId })
      render(view)
    })
    view.add.addEventListener('click', async () => {
      try {
        const files = await pick()
        if (view === windowView && files.length) await addFiles(files)
      } catch (error) {
        if (error?.name !== 'AbortError' && view === windowView) {
          status(view, t('饥荒动画导入失败：{error}', { error: localizedFormatError(error) }))
        }
      }
    })
    view.apply.addEventListener('click', async () => {
      if (view.busy || !view.plan.report.loadable) return
      status(view, t('正在构建导入工程…'))
      setBusy(view, 'apply')
      let message = ''
      let loaded = false
      try {
        loaded = await importPlan(view.plan, { groups: view.groups, buildId: view.buildId }, view)
        if (!loaded && view.status.textContent !== t('正在构建导入工程…')) message = view.status.textContent
      } catch (error) {
        message = t('饥荒动画导入失败：{error}', { error: localizedFormatError(error) })
      } finally {
        setBusy(view, null)
        if (loaded) { view.applied = true; view.close(); onImported() }
        else if (view === windowView) { render(view); if (message) status(view, message) }
      }
    })
    render(view)
    return view
  }

  async function addFiles(files) {
    const view = windowView
    if (!view || view.busy === 'apply') return false
    if (view.busy === 'read') {
      view.queued.push(...files)
      return false
    }
    setBusy(view, 'read')
    try {
      for (let batch = files; batch.length; batch = view.queued.splice(0)) {
        status(view, t('正在读取分包…'))
        try { await routeFiles(batch) }
        catch (error) { status(view, t('饥荒动画导入失败：{error}', { error: localizedFormatError(error) })) }
      }
    } finally {
      setBusy(view, null)
    }
    return false
  }

  async function add(groups, { beforeShow } = {}) {
    if (directLoading || windowView?.busy === 'apply') return false
    const incoming = assembleDstBundle(groups)
    if (!incoming.report.recognized && !(windowView && incoming.report.damaged.length)) {
      if (windowView) status(windowView, t('这批文件中没有可用的饥荒动画分包。'))
      return null
    }
    const candidates = groups.filter((_, index) => incoming.report.parts[index]?.files.length)
    const current = currentBundle()
    let previous = windowView || paused || (isPending() && !incoming.report.ready ? current : null)
    if (!previous && !incoming.report.ready && sharesAnimationBank(current?.plan, incoming)) previous = current
    let compared
    if (!previous && current?.plan.anim && !incoming.anim && incoming.build) {
      const originalBuilds = new Set(current.plan.report.builds.map((build) => build.id))
      compared = assembleDstBundle(combineGroups(current, candidates), { buildId: current.buildId })
      if (compared.report.builds.some((build) => !originalBuilds.has(build.id) && build.matchedElements > 0)) {
        previous = current
      } else compared = null
    }
    const files = combineGroups(previous, candidates)
    const buildId = previous?.buildId || null
    const plan = compared || (previous || files.length !== groups.length ? assembleDstBundle(files, { buildId }) : incoming)
    if (plan.report.ready && !plan.report.damaged.length && plan.report.builds.length === 1 && !previous) {
      directLoading = true
      try { return await importPlan(plan, { groups: files, buildId }, null) }
      finally { directLoading = false }
    }
    beforeShow?.()
    const view = open({ groups: files, buildId, plan })
    Object.assign(view, { groups: files, buildId, plan })
    render(view)
    return false
  }

  return {
    open: () => { if (!directLoading) open() },
    add,
    addFiles,
    isOpen: () => !!windowView,
    updateResume,
    menuLabel: () => t(isPending() ? '继续补齐饥荒分包…' : '饥荒分包导入…'),
  }
}
