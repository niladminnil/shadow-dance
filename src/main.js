// 影舞 — 应用入口
import { layerCandidates, rigLayers } from './editor/layer-rig.js'
import { State } from './editor/state.js'
import { Viewport } from './editor/viewport.js'
import { Timeline } from './editor/timeline.js'
import { Panels } from './editor/panels.js'
import { SliceEditor } from './editor/slice-editor.js'
import { CANVAS_BACKGROUND_CHECKERS, CANVAS_BACKGROUND_PRESETS, normalizeCanvasBackground, THEME_CANVAS_BACKGROUND } from './editor/canvas-background.js'
import { Renderer } from './render/renderer.js'
import {
  importFiles, loadFromUrl, pickFiles, pickDirectory, filesFromDataTransfer,
  exportSpine, saveProject, openProjectFile, snapshotPng, exportCurrentFramePng, downloadBlob, exportFrames, exportSpriteSheet, exportGif, exportFramePsdPack, exportDst,
  localList, localWrite, loadLocalBundle, loadDstBundle, importImagesAsProject, markProjectSaved,
} from './editor/io.js'
import { exportScml } from './core/scml.js'
import { createEmptyDoc, docStats, spineExportReport } from './core/spine.js'
import { createStudio } from './ui/studio.js'
import { studioMessages } from './i18n/studio.js'
import { Assets } from './core/assets.js'
import { recommendSkinLayers } from './core/appearance.js'
import { desktopPreferences } from './ui/desktop-preferences.js'
import { installBoneDisplay } from './ui/bone-display.js'
import { initializeTheme, installThemePicker, themeMessages } from './ui/themes.js'
import { deskMessages } from './i18n/desks.js'
import { showRoleRig } from './ui/role-rig.js'
import { warpText } from './ui/warp-labels.js'
import { installDesks } from './ui/production-desks.js'
import { installWorkspace } from './ui/workspace.js'
import { installTimelineChrome } from './ui/timeline-chrome.js'
import { createDstImportController } from './ui/dst-import.js'
import { showSkinCompose } from './ui/skin-compose.js'
import { createExportDestination } from './ui/export-destination.js'
import { sniffBytes, isImageName } from './core/sniff.js'
import { createTranslator, formatDecimal, formatShortcut, languages, locale, onLocaleChange, selectLocale, translateStatic } from './i18n/index.js'
import { workspaceMessages } from './i18n/workspace.js'
import { skinComposeMessages } from './i18n/skin-compose.js'
import { canvasWorkflowMessages } from './i18n/canvas-workflow.js'
import { timelineWorkflowMessages } from './i18n/timeline-workflow.js'
import { localizeFormat, localizedFormatError } from './i18n/formats.js'

const t = createTranslator({ ...deskMessages, ...workspaceMessages, ...canvasWorkflowMessages, ...timelineWorkflowMessages, ...skinComposeMessages, ...studioMessages, ...themeMessages })
await initializeTheme(desktopPreferences)
translateStatic(document, t)
const appVersion = '0.8.5'
document.querySelector('.brand-ver').textContent = 'v' + appVersion

const templates = [
  { url: 'samples/paper-robot/paper-robot.json?studio=3', title: '星火信使 · 粒子与拖尾' },
  { url: 'samples/paper-robot/paper-robot.json?studio=1', title: '纸盒信使 · 互动与镜头' },
  { url: 'samples/paper-robot/paper-robot.json?studio=2', title: '夜班信使 · 布料与混音' },
  { url: 'samples/paper-robot/paper-robot.json', title: '纸盒信使' },
  { url: 'samples/tide-lantern/tide-lantern.json', title: '潮汐灯笼' },
]
const retiredSamples = new Set(['samples/aisha/aisha.json', 'samples/annv/annv.json'])

const $ = (id) => document.getElementById(id)

const state = new State()
const glCanvas = $('gl')
const overlay = $('overlay')
const renderer = new Renderer(glCanvas)
state.renderer = renderer
const viewport = new Viewport(state, glCanvas, overlay)
viewport.setRenderer(renderer)
const timeline = new Timeline(state, $('tlcanvas'), { onMenu: (items, x, y) => showMenu(items, x, y) })
timeline.bindKeyframeNavigation($('btn-prev-key'), $('btn-next-key'), $('tl-key-navigation-label'))
const timelineUnitControl = $('timeline-unit')
const timelineScrubber = $('timeline-scrubber')
const TIMELINE_UNIT_KEY = 'yingwu.timeline.unit'
let timelineUnitChosen = false

const exportDestination = createExportDestination({
  modal,
  download: downloadBlob,
})
let exportInProgress = false

async function runExport(errorKey, action) {
  if (exportInProgress) return
  exportInProgress = true
  const assets = state.assets
  const wasPlaying = state.playing
  if (wasPlaying) state.setPlaying(false)
  try {
    return await action(assets)
  } catch (error) {
    if (error?.name !== 'AbortError') {
      console.error(error)
      state.emit('toast', { text: t(errorKey) + localizedFormatError(error), type: 'err' })
    }
  } finally {
    if (wasPlaying && state.assets === assets) state.setPlaying(true)
    exportInProgress = false
  }
}

function checkExportProject(assets) {
  if (state.assets !== assets) throw new Error(t('选择保存位置时切换了工程，请重新导出。'))
}

function reportExport(result) {
  if (!result) return
  const key = result.mode === 'download' ? '已交给浏览器下载 {name}' : '已保存到 {name}'
  state.emit('toast', { text: t(key, { name: result.name }), type: 'ok' })
}

function exportFile(errorKey, name, mime, extension, produce) {
  return runExport(errorKey, async (assets) => {
    const destination = await exportDestination.pickFile(name, mime, extension)
    if (!destination) return
    checkExportProject(assets)
    const { blob, savedRevision } = await produce(destination.name)
    checkExportProject(assets)
    const result = await exportDestination.writeFile(destination, blob)
    if (savedRevision !== undefined && result?.mode === 'file') {
      markProjectSaved(state, savedRevision)
      updateTitle()
    }
    reportExport(result)
    return result
  })
}

function exportFolder(errorKey, archiveName, produce) {
  return runExport(errorKey, async (assets) => {
    const destination = await exportDestination.pickFolder(archiveName)
    if (!destination) return
    checkExportProject(assets)
    const files = await produce()
    checkExportProject(assets)
    const result = await exportDestination.writeFolder(destination, files)
    reportExport(result)
    return result
  })
}

function animationExportName(extension) {
  if (state.animName && Object.hasOwn(state.doc.animations || {}, state.animName)) {
    return `${state.projectName || 'anim'}-${state.animName}${extension}`
  }
  state.emit('toast', { text: localizedFormatError('没有可导出的动画'), type: 'err' })
  return null
}

const app = {
  importImages: async () => {
    const files = await pickFiles({ accept: 'image/*' })
    if (!files.length) return
    await importFiles(state, files.map((f) => ({ name: f.name, file: f })), renderer)
    panels.renderAssets()
  },
  importFolder: async () => {
    try {
      const files = await pickDirectory()
      await importProjectFiles(files)
    } catch (e) {
      if (e && e.name === 'AbortError') return
      state.emit('toast', { text: t('导入失败：') + localizedFormatError(e), type: 'err' })
    }
  },
  importSpine: async () => {
    const files = await pickFiles({ accept: '.json,.skel,.bytes,.atlas,.txt,.png,.jpg,.jpeg,.webp,.gif,application/json' })
    if (!files.length) return
    await importProjectFiles(files.map((file) => ({ name: file.name, file })))
  },
  importAny: async () => {
    const files = await pickFiles({ accept: '.ossa,.json,.skel,.bytes,.atlas,.txt,.scml,.svg,.fla,.zip,.dyn,.bin,.tex,.psd,.ai,.cdr,.pdf,.swf,.png,.jpg,.jpeg,.webp,.gif' })
    if (!files.length) return
    await importProjectFiles(files.map((file) => ({ name: file.name, file })))
  },
  importCdrSplit: async () => {
    const files = await pickFiles({ accept: '.cdr' })
    if (!files.length) return
    await importProjectFiles(files.map((file) => ({ name: file.name, file })), { cdrSplit: true })
  },
  importSvgGroups: async () => {
    const files = await pickFiles({ accept: '.svg' })
    if (!files.length) return
    await importProjectFiles(files.map((file) => ({ name: file.name, file })), { svgGroups: true })
  },
  layeredImages: async () => {
    const files = await pickFiles({ accept: 'image/*' })
    if (!files.length || !canReplaceProject()) return
    try {
      await importImagesAsProject(state, files.map((f) => ({ name: f.name, file: f })), renderer)
      afterImport()
    } catch (e) {
      state.emit('toast', { text: t('分层导入失败：') + localizedFormatError(e), type: 'err' })
    }
  },
  openProject: async () => {
    const files = await pickFiles({ accept: '.json,.ossa,application/json' })
    if (!files.length || !canReplaceProject()) return
    try {
      await openProjectFile(state, files[0], renderer)
      afterImport({ keepCamera: true })
    } catch (e) {
      state.emit('toast', { text: t('打开失败：') + localizedFormatError(e), type: 'err' })
    }
  },
  saveProject: () => exportFile('保存失败：', (state.projectName || 'project') + '.ossa.json',
    'application/json', '.ossa.json', async () => {
      const saved = await saveProject(state, { download: false })
      return { blob: new Blob([saved.text], { type: 'application/json' }), savedRevision: saved.revision }
    }),
  exportSpine: async (version, binary=false) => {
    const revision=state.revision
    const report=spineExportReport(state.doc,version)
    if (!report.lossless && !await studio.confirmReport('Spine '+version+(binary?' SKEL':''),report)) return
    return exportFolder('Spine 导出失败：',
      `${state.projectName || 'skeleton'}-spine${version.split('.').slice(0,2).join('')}${binary?'-skel':''}.zip`, async () => {
        if (state.revision!==revision) throw new Error(t('选择保存位置时切换了工程，请重新导出。'))
        state.emit('toast', { text: t('正在准备导出文件…') })
        return (await exportSpine(state, version, { download: false, format:binary?'skel':'json', omitStudio:!report.lossless })).files
      })
  },
  exportDst: () => exportFile('饥荒动画导出失败：', (state.projectName || 'anim') + '.zip',
    'application/zip', '.zip', async (name) => {
      state.emit('toast', { text: t('正在导出饥荒动画 zip…') })
      const result = await exportDst(state, { download: false, name })
      return { blob: new Blob([result.data], { type: 'application/zip' }) }
    }),
  exportScml: () => exportScmlPack(false),
  exportScmlVariants: () => exportScmlPack(false,true),
  exportScmlBaked: () => exportScmlPack(true),
  exportFrames: () => {
    const name = animationExportName(`-${Math.max(1, Math.min(120, state.fps()))}fps.zip`)
    if (name) return exportFile('序列帧导出失败：', name, 'application/zip', '.zip', () => {
      state.emit('toast', { text: t('正在导出序列帧（{arg1}）…', { arg1: state.animName }) })
      return exportFrames(state, renderer, { download: false })
    })
  },
  exportSheet: () => {
    const name = animationExportName('-sheet.zip')
    if (name) return exportFolder('精灵表导出失败：', name, async () => {
      state.emit('toast', { text: t('正在导出精灵表…') })
      const result = await exportSpriteSheet(state, renderer, { download: false })
      return [
        { name: `${result.name}-sheet.png`, data: result.blob },
        { name: `${result.name}-sheet.json`, data: JSON.stringify(result.meta, null, 1) },
      ]
    })
  },
  exportGif: () => {
    const name = animationExportName('.gif')
    if (name) return exportFile('GIF 导出失败：', name, 'image/gif', '.gif', async () => {
      state.emit('toast', { text: t('正在导出 GIF…') })
      const result = await exportGif(state, renderer, { download: false })
      return { blob: new Blob([result.data], { type: 'image/gif' }) }
    })
  },
  exportFramePsd: () => exportFile('PSD 导出失败：',
    `${state.projectName || 'frame'}-${state.animName || 'setup'}-${Math.round(state.time * 1000)}-psd.zip`,
    'application/zip', '.zip', async () => {
      state.emit('toast', { text: t('正在导出当前帧 PSD…') })
      const result = await exportFramePsdPack(state, { download: false, renderer })
      return { blob: new Blob([result.zipBytes], { type: 'application/zip' }) }
    }),
  snapshot: () => exportFile('截图导出失败：', (state.projectName || 'frame') + '-viewport.png', 'image/png', '.png',
    async (name) => {
      viewport.draw()
      return { blob: await snapshotPng(renderer, overlay, name, { download: false }) }
    }),
  exportCurrentFrame: () => exportFile('当前帧导出失败：', (state.projectName || 'frame') + '.png', 'image/png', '.png',
    async (name) => ({ blob: await exportCurrentFramePng(viewport, name, { download: false }) })),
  newProject: () => {
    if (!canReplaceProject()) return
    const empty = createEmptyDoc(400, 400)
    empty.animations.idle = { duration: 1, bones: {}, slots: {} }
    state.loadDoc(empty, new Assets(), { name: '' })
    renderer.dropTextures()
    afterImport()
    state.emit('toast', { text: t('已新建空白工程'), type: 'ok' })
  },
  loadSample: async (url) => {
    if (!canReplaceProject()) return false
    const loading = toast(t('正在载入示例…'))
    try {
      await loadFromUrl(state, url, renderer)
      afterImport()
      pushRecent({ kind: 'sample', url, name: state.projectName })
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t('示例载入失败：') + localizedFormatError(e), type: 'err' })
      return false
    } finally {
      loading.remove()
    }
  },
  help: () => showHelp(),
  about: () => showAbout(),
  browseLocal: (path) => openLocalBrowser(path),
  saveLocal: () => openSaveLocal(),
  pathAudit: () => showPathAudit(),
  showRoleRig: () => showRoleRig({state,modal,t,panels}),
  editSlice: (regionName = null) => {
    let session = null
    if (typeof regionName === 'string' && regionName) {
      session = state.openSliceForRegion(regionName)
    } else if (state.sel.slot) {
      session = state.openSliceSession(state.sel.slot)
    } else if (panels && panels.assetSel) {
      session = state.openSliceForRegion(panels.assetSel)
    }
    if (!session || session.error) {
      state.emit('toast', { text: (session && session.error) || t('先在资源面板选中一个切片，或选中插槽'), type: 'err' })
      return
    }
    if (sliceEditor) {sliceEditor.open(session);app.onPaintOpen?.()}
  },
}

const panels = new Panels(state, app)
const studio = createStudio({state, viewport, timeline, renderer, panels, modal, t, app,
  afterImport, canReplaceProject, exportFile, exportFolder, escapeHtml})
$('btn-skin-compose').addEventListener('click', () => showSkinCompose({ state, modal, recommendSkinLayers }))
const sliceEditor = new SliceEditor({
  state, renderer,
  onApply: (session) => state.applySliceSession(session),
})
sliceEditor.onApplied = () => { panels.renderAll(); viewport.draw(); updateTitle() }
const dstResume = $('dst-resume')
const dstImport = createDstImportController({
  modal,
  pick: async () => (await pickFiles({ accept: '.zip,.dyn,.bin,.tex' })).map((file) => ({ name: file.name, file })),
  routeFiles: (files) => importProjectFiles(files, { dstOnly: true }),
  load: (plan, options) => loadDstBundle(state, plan, renderer, options),
  canReplace: canReplaceProject,
  identity: () => ({ assets: state.assets, revision: state.revision }),
  notify: (text, type) => state.emit('toast', { text, type }),
  onImported: afterImport,
  onPausedChange: (label) => {
    dstResume.hidden = !label
    dstResume.textContent = label
  },
  returnFocus: () => dstResume.hidden ? document.querySelector('[data-menu="import"]') : dstResume,
})
dstResume.onclick = dstImport.open

// ---------------------------------------------------------------- 布局与循环
let fittedCamera = null

function fitCanvas() {
  const width = viewport.viewW, height = viewport.viewH
  if (!width || !height) return
  state.fitView(width, height)
  fittedCamera = { ...state.cam, width, height, assets: state.assets }
}

function fit() {
  viewport._resize()
  timeline.resize()
  fitCanvas()
}

function refitCanvas() {
  if (!fittedCamera || fittedCamera.assets !== state.assets) return
  const { x, y, zoom, width, height } = fittedCamera
  if (state.cam.x !== x || state.cam.y !== y || state.cam.zoom !== zoom) {
    fittedCamera = null
    return
  }
  if (width !== viewport.viewW || height !== viewport.viewH) fitCanvas()
}

function afterImport({ keepCamera = false } = {}) {
  setCleanPreview(false)
  panels.renderAll()
  updateAnimSelect()
  updateTitle()
  fittedCamera = null
  if (!keepCamera) fit()
  timeline.draw()
}

function canReplaceProject() {
  if (sliceEditor.isOpen()) return false
  return !state.dirty || window.confirm(t('当前工程有未保存的修改。放弃修改并继续？'))
}

async function importProjectFiles(files, opts = {}) {
  if (!files.length || sliceEditor.isOpen()) return false
  try {
    let keepCamera = false
    const changedProject = await importFiles(state, files, renderer, {
      ...opts,
      chooseEntity: studio.chooseEntity,
      onDstBundle: (groups) => dstImport.add(groups),
      beforeImport: () => !files.some((file) => isProjectName(file.name)) || canReplaceProject(),
      onNative: () => { keepCamera = true },
    })
    if (changedProject) afterImport({ keepCamera })
    return changedProject
  } catch (e) {
    if (opts.dstOnly) throw e
    state.emit('toast', { text: t('导入失败：') + localizedFormatError(e), type: 'err' })
    return false
  }
}

function isProjectName(name) {
  return /\.(json|ossa|scml|svg|fla|psd|zip|dyn|ai|cdr|pdf|swf|skel(?:\.bytes)?|atlas(?:\.txt)?|tex)$/i.test(name) ||
    /(?:^|[\\/])(?:anim|build)\.bin$/i.test(name)
}

function hasUnsavedChanges() {
  return state.dirty || !!sliceEditor.session?.dirty
}

window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedChanges()) e.preventDefault()
})
if (window.chrome?.webview) window.__ossaHasUnsavedChanges = hasUnsavedChanges

let last = performance.now()
let nextRefresh=0,viewChanged=true,overlayChanged=false
for(const event of ['doc','pose','assets','keys','sel','skin','tool']){
  state.on(event,()=>{viewChanged=true})
}
window.addEventListener('mousemove',()=>{overlayChanged=true})
window.addEventListener('mouseup',()=>{viewChanged=true})
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  const previous=state.time
  // setTime already draws the playback frame. A stationary cursor should not
  // compete with offscreen PNG encoders for a WebGL draw on every refresh.
  if (state.advancePlayback(dt)) studio.audioStep(previous,dt*state.playbackRate)
  else if(viewChanged || viewport.drag || now>=nextRefresh){
    viewport.draw()
    nextRefresh=now+500
  }else if(overlayChanged && !state.view.cleanPreview)viewport.drawOverlay()
  viewChanged=overlayChanged=false
  requestAnimationFrame(loop)
}

// ---------------------------------------------------------------- 顶栏
function updateTimeReadout() {
  const duration = state.duration()
  const inFrames = timeline.unit === 'frames'
  const fps = timeline.frameRate
  const lastFrame = timeline.lastFrame(duration)
  const frame = state.time === duration ? lastFrame : timeline.frameAt(state.time)
  const current = inFrames ? frame : formatDecimal(state.time)
  const end = inFrames ? lastFrame : formatDecimal(duration)
  $('time-readout').textContent = t(inFrames ? '{current} / {end} 帧' : '{current} / {end} 秒', { current, end })
  const pauseControls = duration <= 0
  for (const id of ['btn-first', 'btn-prev', 'btn-play', 'btn-next', 'btn-last']) {
    const button = $(id)
    if (button.disabled !== pauseControls) button.disabled = pauseControls
  }
  const limit = String(inFrames ? lastFrame : duration)
  const step = inFrames ? '1' : 'any'
  if (timelineScrubber.max !== limit) timelineScrubber.max = limit
  if (timelineScrubber.step !== step) timelineScrubber.step = step
  timelineScrubber.value = String(inFrames ? frame : state.time)
  if (timelineScrubber.disabled !== pauseControls) timelineScrubber.disabled = pauseControls
  timelineScrubber.setAttribute('aria-valuetext',
    t(inFrames ? '第 {current} 帧，末尾第 {end} 帧' : '{current} 秒，末尾 {end} 秒', { current, end }))
  const position = timeline.formatPosition(state.time, frame)
  $('status-mid').textContent = `${state.animName || t('初始姿态')} · ${position} · ${fps} fps`
}

function updateTimelineInfo() {
  const duration = state.duration()
  const position = timeline.formatPosition(duration, timeline.lastFrame(duration))
  $('tl-anim-info').textContent = state.animName ? `${position} · ${timeline.frameRate} fps` : t('setup 姿态')
}

function setTimelineUnit(unit) {
  timeline.unit = unit === 'frames' ? 'frames' : 'time'
  timelineUnitControl.value = timeline.unit
  timeline.updateKeyframeNavigation()
  updateTimeReadout()
  updateTimelineInfo()
  timeline.draw()
}

function restoreTimelineUnit() {
  let unit
  try { unit = localStorage.getItem(TIMELINE_UNIT_KEY) } catch { /* 隐私模式 */ }
  setTimelineUnit(unit)
  desktopPreferences?.readUI().then((saved) => {
    if (!timelineUnitChosen && saved?.timelineUnit) setTimelineUnit(saved.timelineUnit)
  }).catch(() => {})
}

function updatePlayButton() {
  const b = $('btn-play')
  b.textContent = state.playing ? '⏸' : '▶'
  b.setAttribute('aria-label', state.playing ? t('暂停动画') : t('播放动画'))
  setPressed(b, state.playing)
}

function updateAnimSelect() {
  const sel = $('anim-select')
  const names = Object.keys(state.doc.animations || {})
  sel.replaceChildren(new Option(t('初始姿态'), ''), ...names.map(n=>new Option(n,n)))
  sel.value=state.animName || ''
  updateTimelineInfo()
}

function updateTitle() {
  const st = docStats(state.doc)
  $('sheet-name').textContent = (state.projectName || t('未命名')) + (state.dirty ? ' •' : '')
  document.title = t("{arg1}{arg2} — 影舞 v{version}（{bones} 骨 / {slots} 槽 / {animations} 动画）", { arg1: state.projectName || t('未命名'), arg2: state.dirty ? ' •' : '', version: appVersion, bones: st.bones, slots: st.slots, animations: st.animations })
  $('status-left').textContent = t("{arg1} · {bones} 骨骼 · {slots} 插槽 · {animations} 动画{arg5}", { arg1: state.projectName || t('未命名'), bones: st.bones, slots: st.slots, animations: st.animations, arg5: state.dirty ? t(' · 未保存') : '' })
  $('status-right').textContent = t("缩放 {arg1}% · {length} 区域 / {arg3} 图片", { arg1: Math.round(state.cam.zoom * 100), length: state.assets.regionList.length, arg3: state.assets.imageList.length })
  $('zoom-val').textContent = Math.round(state.cam.zoom * 100) + '%'
}

// ---------------------------------------------------------------- 菜单
const MENUS = {
  file: () => {
    const items = [
      { label: t('新建工程'), shortcut: 'Ctrl+N', action: () => app.newProject() },
      { label: t('打开工程…'), shortcut: 'Ctrl+O', action: () => app.openProject() },
      { label: t('导入文件…'), action: () => app.importAny() },
      { label: dstImport.menuLabel(), action: dstImport.open },
      { label: t('保存工程（.ossa.json）'), shortcut: 'Ctrl+S', action: () => app.saveProject() },
      { label: t('自动保存与恢复…'), action: studio.recovery.open },
      { sep: true },
      { label: t('浏览本地工程…（直接读磁盘）'), action: () => app.browseLocal() },
      { label: t('保存工程到本地磁盘…'), action: () => app.saveLocal() },
      { label: t('增量保存到工程目录…'), shortcut: 'Ctrl+Alt+S', action: () => studio.directory() },
      { sep: true },
      ...templates.map(({ url, title }) => ({ label: t('载入模板：{name}', { name: t(title) }), action: () => app.loadSample(url) })),
    ]
    const recents = readRecent().slice(0, 5)
    if (recents.length) {
      items.push({ sep: true })
      for (const r of recents) {
        const label = (r.kind === 'path' ? t('最近：') : t('最近示例：')) + (r.kind === 'sample' ? recentSampleName(r) : r.name || t('工程'))
        items.push({ label, action: () => openRecent(r) })
      }
    }
    return items
  },
  edit: () => [
    { label: t('撤销'), shortcut: 'Ctrl+Z', action: () => state.undo() },
    { label: t('重做'), shortcut: 'Ctrl+Y', action: () => state.redo() },
    { sep: true },
    { label: t('为选中骨骼打关键帧'), shortcut: 'K', action: () => { state.keySelection(state.time); timeline.draw() } },
    { label: t('删除选中关键帧'), shortcut: 'Del', action: () => { state.deleteSelectedKeys(); timeline.draw() } },
    { sep: true },
    { label: t('全选关键帧'), shortcut: 'Ctrl+A', action: () => { state.selectAllKeys(); timeline.draw() } },
    { label: t('复制关键帧'), shortcut: 'Ctrl+C', action: () => { const n = state.copyKeys(); if (n) state.emit('toast', { text: t("已复制 {n} 个关键帧", { n }), type: 'ok' }) } },
    { label: t('粘贴关键帧'), shortcut: 'Ctrl+V', action: () => { state.pasteKeys(state.time); timeline.draw() } },
    { sep: true },
    { label: t('删除选中骨骼'), action: () => { if (state.sel.bone) { state.deleteBone(state.sel.bone); panels.renderAll() } } },
    { label: t('删除选中插槽'), action: () => { if (state.sel.slot) { state.deleteSlot(state.sel.slot); panels.renderAll() } } },
  ],
  view: () => [
    { label: t('适配视图'), shortcut: 'F', action: fit },
    { label: t('定位选中'), shortcut: 'Shift+F', disabled: !hasFrameSelection(), action: focusSelection },
    { label: (state.view.cleanPreview ? '✓ ' : '　') + t('纯净预览'), shortcut: 'V', action: toggleCleanPreview },
    { label: t('100% 缩放'), action: () => { state.cam.zoom = 1; state.emit('cam') } },
    { label: t('画布背景…'), action: showCanvasBackground },
    { label: t('界面主题')+'…', action: ()=>$('btn-theme').click() },
    { label: t('骨骼外观')+'…', action: ()=>$('bone-display').click() },
    { sep: true },
    { label: (state.view.boneMode === 'all' ? '✓ ' : '　') + t('骨骼显示：全部'), action: () => setCanvasOption('boneMode', 'all') },
    { label: (state.view.boneMode === 'sel' ? '✓ ' : '　') + t('骨骼显示：仅选中链'), action: () => setCanvasOption('boneMode', 'sel') },
    { label: (state.view.boneMode === 'none' ? '✓ ' : '　') + t('骨骼显示：隐藏'), action: () => setCanvasOption('boneMode', 'none') },
    { label: (state.view.showMesh ? '✓ ' : '　') + t('显示网格'), action: () => setCanvasOption('showMesh', !state.view.showMesh) },
    { label: (state.view.showImages ? '✓ ' : '　') + t('显示图片'), action: () => setCanvasOption('showImages', !state.view.showImages) },
    { label: (state.view.showGrid ? '✓ ' : '　') + t('显示网格线'), action: () => setCanvasOption('showGrid', !state.view.showGrid) },
    { sep: true },
    { label: (state.meshFlipV ? '✓ ' : '　') + t('网格 UV 上下镜像（兼容部分第三方导出）'), action: () => { state.meshFlipV = !state.meshFlipV } },
  ],
  import: () => [
    { label: 'Cubism · motion3.json / exp3.json', action: async () => {
      const files=await pickFiles({accept:'.json',multiple:false})
      if (files.length) await importProjectFiles(files.map(file=>({name:file.name,file})))
    } },
    { label: dstImport.menuLabel(), action: dstImport.open },
    { label: t('文件夹（Spine / SCML / 图片）…'), action: () => app.importFolder() },
    { label: t('Spine 工程（JSON / SKEL、图集和贴图）…'), action: () => app.importSpine() },
    { label: t('PSD 分层工程…'), action: () => app.importAny() },
    { label: t('任意文件（SCML / SVG / FLA / PSD / AI / CDR / PDF / SWF / 图片）…'), action: () => app.importAny() },
    { label: t('SVG 按群组拆分（CorelDRAW 导出的 SVG）…'), action: () => app.importSvgGroups() },
    { sep: true },
    { label: t('图片…（加入资源库）'), action: () => app.importImages() },
    { label: t('分层图片为工程（多选 PNG）…'), action: () => app.layeredImages() },
  ],
  export: () => [
    { label: t('Spine 3.8 JSON + atlas（文件夹）'), action: () => app.exportSpine('3.8.75') },
    { label: t('Spine 4.2 JSON + atlas（文件夹）'), action: () => app.exportSpine('4.2.0') },
    { label: 'Spine 4.2 SKEL + atlas', action: () => app.exportSpine('4.2.0',true) },
    { label: 'Spine 4.3 JSON + atlas', action: () => app.exportSpine('4.3.0') },
    { label: 'Spine 4.3 SKEL + atlas', action: () => app.exportSpine('4.3.13',true) },
    ...studio.exports(),
    { sep: true },
    { label: t('Spriter SCML（.scml + 图片）'), action: () => app.exportScml() },
    { label: 'Spriter SCML · 多实体换装', action: () => app.exportScmlVariants(), disabled:state.doc.skins.length<2 },
    { label: t('Spriter SCML（网格烘焙成精灵）'), action: () => app.exportScmlBaked() },
    { sep: true },
    { label: t('饥荒：联机版动画包（zip：anim.bin/build.bin/atlas.tex，可命名）'), action: () => app.exportDst() },
    { sep: true },
    { label: t('当前帧 PNG（透明）'), action: () => app.exportCurrentFrame() },
    { label: t('视口截图 PNG'), action: () => app.snapshot() },
    { label: t('当前动画序列帧（zip，PNG 序列）'), action: () => app.exportFrames() },
    { label: t('当前动画精灵表（sheet.png + sheet.json）'), action: () => app.exportSheet() },
    { label: t('当前动画 GIF'), action: () => app.exportGif() },
    { label: t('当前帧 PSD（含换皮参数）…'), action: () => app.exportFramePsd() },
  ],
  anim: () => [
    { label:t('图层自动绑骨…'), action:showLayerRig },
    { label:t('部位与轮廓绑骨…'), action:app.showRoleRig },
    { label:warpText('二维变形器…'), action:()=>import('./ui/warp.js').then(m=>m.openWarp(state)).catch(e=>toast(e.message,'err')) },
    { sep:true },
    { label: t('新建动画'), action: () => { state.addAnimation(); panels.renderAll(); updateAnimSelect() } },
    { label: t('复制当前动画'), action: () => { if (state.animName) { state.duplicateAnimation(state.animName); panels.renderAll(); updateAnimSelect() } } },
    { label: t('重命名当前动画…'), action: () => { if (state.animName) { const n = prompt(t('重命名动画'), state.animName); if (n) { state.renameAnimation(state.animName, n); panels.renderAll(); updateAnimSelect() } } } },
    { label: t('删除当前动画'), action: () => { if (state.animName) { state.deleteAnimation(state.animName); panels.renderAll(); updateAnimSelect() } } },
    { sep: true },
    { label: state.playing ? t('暂停') : t('播放'), shortcut: 'Space', disabled: state.duration() <= 0, action: togglePlay },
    { label: t('循环播放'), action: () => { state.loop = !state.loop; $('chk-loop').checked = state.loop } },
    { sep: true },
    { label: t('混合预览（多动画叠加）…'), action: () => toggleMix() },
  ],
  studio: studio.menu,
  help: () => [
    { label:t('入门指引'), action:()=>desks.tour() },
    { label:t('命令'), shortcut:'Ctrl+K', action:()=>desks.search() },
    { label:t('自定义快捷键'), action:()=>desks.bindings() },
    { label: t('快捷键与操作…'), action: () => showHelp() },
    { label: t('格式兼容性说明…'), action: () => showCompat() },
    { label: t('路径约束自检…'), action: () => app.pathAudit() },
    { label: t('运行自检（新标签）'), action: () => window.open('/tools/smoke.html', '_blank') },
    { sep: true },
    { label: t('关于影舞…'), action: () => showAbout() },
  ],
}

let menuTrigger = null
const menuButtons = [...document.querySelectorAll('#menubar button[data-menu]')]
const popup = $('ctxmenu')
popup.setAttribute('role', 'menu')

function showMenu(items, x, y, trigger = document.activeElement, last = false) {
  hideMenu()
  menuTrigger = trigger
  popup.setAttribute('aria-label', menuButtons.includes(trigger) ? trigger.textContent.trim() : t('快捷菜单'))
  popup.replaceChildren()
  for (const it of items) {
    if (it.sep) {
      const separator = document.createElement('div')
      separator.className = 'sep'
      separator.setAttribute('role', 'separator')
      popup.appendChild(separator)
      continue
    }
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'mi' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : '')
    button.setAttribute('role', 'menuitem')
    button.tabIndex = -1
    button.disabled = !!it.disabled
    const label = document.createElement('span')
    label.textContent = it.label
    button.appendChild(label)
    if (it.shortcut) {
      const shortcut = document.createElement('span')
      shortcut.className = 'sc'
      shortcut.textContent = formatShortcut(it.shortcut)
      shortcut.setAttribute('aria-hidden', 'true')
      button.appendChild(shortcut)
    }
    button.onclick = async () => {
      hideMenu(true)
      try { await it.action?.() } catch (e) {
        console.error(e)
        state.emit('toast', { text: t('操作失败：') + localizedFormatError(e), type: 'err' })
      }
    }
    popup.appendChild(button)
  }
  menuButtons.forEach((button) => {
    const active = button === trigger
    button.classList.toggle('open', active)
    button.setAttribute('aria-expanded', String(active))
  })
  popup.classList.add('open')
  popup.style.left = Math.max(4, Math.min(x, window.innerWidth - popup.offsetWidth - 6)) + 'px'
  popup.style.top = Math.max(4, Math.min(y, window.innerHeight - popup.offsetHeight - 6)) + 'px'
  const enabled = [...popup.querySelectorAll('.mi:enabled')]
  const first = last ? enabled.at(-1) : enabled[0]
  first?.focus()
}

function hideMenu(restore = false) {
  if (!popup.classList.contains('open')) return
  popup.classList.remove('open')
  for (const button of menuButtons) {
    button.classList.remove('open')
    button.setAttribute('aria-expanded', 'false')
  }
  if (restore && menuTrigger?.isConnected) menuTrigger.focus({ preventScroll: true })
  menuTrigger = null
}

function openTopMenu(button, last = false) {
  const rect = button.getBoundingClientRect()
  showMenu(MENUS[button.dataset.menu](), rect.left, rect.bottom + 4, button, last)
}

for (const button of menuButtons) {
  button.setAttribute('aria-haspopup', 'menu')
  button.setAttribute('aria-controls', 'ctxmenu')
  button.setAttribute('aria-expanded', 'false')
  button.addEventListener('click', () => {
    if (menuTrigger === button) hideMenu(true)
    else openTopMenu(button)
  })
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    openTopMenu(button, event.key === 'ArrowUp')
  })
}
popup.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') { hideMenu(true); return }
  if (event.key === 'Escape') { event.preventDefault(); hideMenu(true); return }
  const enabled = [...popup.querySelectorAll('.mi:enabled')]
  const index = enabled.indexOf(document.activeElement)
  const isTopMenu = menuButtons.includes(menuTrigger)
  const topIndex = menuButtons.indexOf(menuTrigger)
  if (isTopMenu && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    const step = event.key === 'ArrowLeft' ? -1 : 1
    openTopMenu(menuButtons[(topIndex + step + menuButtons.length) % menuButtons.length])
    return
  }
  const count = enabled.length
  if (!count) return
  let next
  if (event.key === 'ArrowDown') next = (index + 1) % count
  if (event.key === 'ArrowUp') next = (index - 1 + count) % count
  if (event.key === 'Home') next = 0
  if (event.key === 'End') next = count - 1
  if (next != null) { event.preventDefault(); enabled[next].focus() }
})
state.on('menu', ({ items, x, y }) => showMenu(items, x, y))
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('#ctxmenu, #menubar button[data-menu]')) hideMenu()
})

// ---------------------------------------------------------------- 工具栏 / 播放
function setPressed(button, pressed, className = 'on') {
  button.classList.toggle(className, pressed)
  button.setAttribute('aria-pressed', String(pressed))
}

function syncToolButtons() {
  for (const button of document.querySelectorAll('#toolbar button[data-tool]')) {
    setPressed(button, button.dataset.tool === state.tool, 'active')
  }
  const bb = document.getElementById('brush-bar')
  if (bb) bb.style.display = state.tool === 'paint' && !state.view.cleanPreview ? 'flex' : 'none'
}

$('brush-size').oninput = (e) => { state.brush.size = +e.target.value; $('brush-size-val').textContent = e.target.value }
$('brush-opacity').oninput = (e) => { state.brush.opacity = +e.target.value; $('brush-opacity-val').textContent = Math.round(e.target.value * 100) + '%' }
$('brush-color').oninput = (e) => { state.brush.color = e.target.value }
$('assets-edit').onclick = () => app.editSlice(panels.assetSel || null)
$('brush-open-slice').onclick = () => app.editSlice()
function syncViewButtons() {
  const mode = state.view.boneMode || 'all'
  const bb = $('btn-show-bones')
  $('bone-mode-name').textContent = { all: t('骨骼'), sel: t('骨骼链'), none: t('骨骼已隐藏') }[mode]
  bb.setAttribute('aria-label', t('骨骼显示：') + { all: t('全部'), sel: t('仅选中链'), none: t('隐藏') }[mode])
  setPressed(bb, mode !== 'none')
  setPressed($('btn-show-mesh'), state.view.showMesh)
  setPressed($('btn-show-images'), state.view.showImages)
  setPressed($('btn-clean-preview'), !!state.view.cleanPreview)
  $('viewport').classList.toggle('clean-preview', !!state.view.cleanPreview)
}

function setCleanPreview(active) {
  if (active === !!state.view.cleanPreview || (active && viewport.drag)) return
  state.view.cleanPreview = active
  syncViewButtons()
  syncToolButtons()
  viewport.draw()
}

function toggleCleanPreview() {
  setCleanPreview(!state.view.cleanPreview)
}

function hasFrameSelection() {
  return state.skel.boneByName.has(state.sel.bone) || state.skel.slotByName.has(state.sel.slot)
}

function syncFocusSelection() {
  $('btn-focus-selection').disabled = !hasFrameSelection()
}

function focusSelection() {
  if (!viewport.drag && viewport.focusSelection()) setCleanPreview(false)
}

const toolShortcuts = {
  q: 'select', w: 'translate', e: 'rotate', r: 'scale', t: 'shear',
  b: 'bone', m: 'deform', g: 'weight', p: 'paint',
}

function selectTool(tool) {
  state.tool = tool
  if (state.view.cleanPreview) setCleanPreview(false)
  else {
    syncToolButtons()
    viewport.draw()
  }
}

function setCanvasOption(key, value) {
  state.view[key] = value
  if (state.view.cleanPreview) setCleanPreview(false)
  else {
    syncViewButtons()
    viewport.draw()
  }
}

document.querySelectorAll('#toolbar button[data-tool]').forEach((b) => {
  b.onclick = () => selectTool(b.dataset.tool)
})
installBoneDisplay($('bone-display'),state,viewport,t,desktopPreferences)
installTimelineChrome()
const workspace = installWorkspace(t)
installThemePicker($('btn-theme'), t, desktopPreferences, {
  redraw() { workspace.sync(); viewport.draw(); timeline.draw() },
  bones() { $('bone-display').click() },
  background: showCanvasBackground,
  warn(text) { state.emit('toast',{text,type:'err'}) },
})
$('btn-show-bones').onclick = () => {
  const mode = state.view.boneMode || 'all'
  setCanvasOption('boneMode', mode === 'all' ? 'sel' : mode === 'sel' ? 'none' : 'all')
}
$('btn-show-mesh').onclick = () => setCanvasOption('showMesh', !state.view.showMesh)
$('btn-show-images').onclick = () => setCanvasOption('showImages', !state.view.showImages)
$('btn-clean-preview').onclick = toggleCleanPreview

$('btn-play').onclick = togglePlay
$('playback-rate').onchange = (event) => { state.setPlaybackRate(Number(event.target.value)) }
timelineUnitControl.onchange = () => {
  timelineUnitChosen = true
  setTimelineUnit(timelineUnitControl.value)
  try { localStorage.setItem(TIMELINE_UNIT_KEY, timeline.unit) } catch { /* 隐私模式 */ }
  desktopPreferences?.write({ ui: { timelineUnit: timeline.unit } }).catch(() => {})
}
$('btn-first').onclick = () => { state.setTime(0); timeline.draw(); updateTimeReadout() }
$('btn-last').onclick = () => { state.setTime(state.duration()); timeline.draw(); updateTimeReadout() }
$('btn-prev').onclick = () => stepFrame(-1)
$('btn-next').onclick = () => stepFrame(1)
$('chk-loop').onchange = (e) => { state.loop = e.target.checked }
$('btn-zoom-in').onclick = () => { state.zoomAt(viewport.viewW / 2, viewport.viewH / 2, 1.15, viewport.viewW, viewport.viewH) }
$('btn-zoom-out').onclick = () => { state.zoomAt(viewport.viewW / 2, viewport.viewH / 2, 1 / 1.15, viewport.viewW, viewport.viewH) }
$('btn-fit').onclick = fit
$('btn-focus-selection').onclick = focusSelection
$('btn-help').onclick = () => showHelp()
$('anim-select').onchange = (e) => { state.setAnim(e.target.value); timeline.draw(); updateTimeReadout() }
$('tl-prev-anim').onclick = () => cycleAnim(-1)
$('tl-next-anim').onclick = () => cycleAnim(1)
$('btn-key').onclick = () => { state.keySelection(state.time); timeline.draw() }
$('btn-del-key').onclick = () => { state.deleteSelectedKeys(); timeline.draw() }
$('btn-autokey').onclick = () => { state.autoKey = !state.autoKey; setPressed($('btn-autokey'), state.autoKey) }
function seekTimeline(time) {
  if (state.playing) state.setPlaying(false)
  state.setTime(Math.max(0, Math.min(time, state.duration())))
}
timelineScrubber.addEventListener('input', () => {
  const value = timelineScrubber.valueAsNumber
  if (timeline.unit === 'time') seekTimeline(value)
  else {
    const duration = state.duration()
    seekTimeline(value === timeline.lastFrame(duration) ? duration : value / timeline.frameRate)
  }
})
timelineScrubber.addEventListener('keydown', (event) => {
  if (timeline.unit !== 'time' || event.ctrlKey || event.metaKey || event.altKey) return
  const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowDown'
  const forwards = event.key === 'ArrowRight' || event.key === 'ArrowUp'
  if (!backwards && !forwards) return
  event.preventDefault()
  seekTimeline(state.time + (backwards ? -1 : 1) * (event.shiftKey ? 0.1 : 0.01))
})
$('btn-tl-fit').onclick = () => timeline.fitDuration()
$('btn-mode-dope').onclick = () => setTimelineMode('dope')
$('btn-mode-graph').onclick = () => setTimelineMode('graph')
function setTimelineMode(m) {
  timeline.mode = m
  setPressed($('btn-mode-dope'), m === 'dope')
  setPressed($('btn-mode-graph'), m === 'graph')
  timeline.draw()
}

function toggleMix() {
  const panel = $('mix-panel')
  const shown = panel.style.display !== 'none' && panel.style.display !== ''
  panel.style.display = shown ? 'none' : ''
  panels.renderMix()
  if (!shown) state.emit('toast', { text: t('混合预览：勾选「启用」后可按权重叠加多个动画'), type: 'ok' })
}

function togglePlay() {
  if (!state.animName || state.duration() <= 0) {
    state.emit('toast', { text: t('当前动画还没有可播放的时间段'), type: 'err' })
    return
  }
  state.setPlaying(!state.playing)
  updatePlayButton()
}
function stepFrame(dir) {
  const f = timeline.frameRate
  state.setTime(Math.max(0, Math.min(state.duration(), Math.round(state.time * f) / f + dir / f)))
  timeline.draw(); updateTimeReadout()
}
function cycleAnim(dir) {
  const names = Object.keys(state.doc.animations || {})
  if (!names.length) return
  const i = names.indexOf(state.animName)
  const n = names[(i + dir + names.length) % names.length]
  state.setAnim(n); updateAnimSelect(); timeline.draw()
}

// 点击可视工作区后，单键快捷键在该工作区生效。
for (const region of [$('viewport'), $('tl-body')]) {
  if (!region.hasAttribute('tabindex')) region.tabIndex = 0
  region.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('button, input, select, textarea, a')) region.focus({ preventScroll: true })
  }, { capture: true })
}

// ---------------------------------------------------------------- 快捷键
document.addEventListener('keydown', (e) => {
  const folderShortcut=e.altKey && (e.ctrlKey || e.metaKey) && e.code==='KeyS'
  if (e.defaultPrevented || e.isComposing || (e.altKey && !folderShortcut) || sliceEditor.isOpen() ||
      popup.classList.contains('open') || $('modal-root').classList.contains('open') || document.querySelector('dialog[open]')) return
  const el = e.target
  if (!(el instanceof Element) || el.closest('input, select, textarea, [contenteditable], #yingwu-ai-panel')) return
  const ctrl = e.ctrlKey || e.metaKey
  if(folderShortcut){e.preventDefault();studio.directory();return}
  const inWorkspace = !!el.closest('#viewport, #timeline')
  if (!ctrl && e.key === 'Escape' && state.view.cleanPreview && el.closest('#toolbar, #viewport, #timeline')) {
    e.preventDefault()
    setCleanPreview(false)
    return
  }
  if (!ctrl && (!inWorkspace || el.closest('button, a, [role="button"]'))) return
  const key = /^\p{Letter}$/u.test(e.key) && !/^[a-z]$/i.test(e.key) && /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3).toLowerCase() : e.key
  if (ctrl) {
    const k = key.toLowerCase()
    if (['a', 'c', 'v'].includes(k) && !inWorkspace) return
    if (k === 'z') {
      e.preventDefault()
      e.shiftKey ? state.redo() : state.undo()
      timeline.draw(); panels.renderAll(); return
    }
    if (k === 'y') { e.preventDefault(); state.redo(); timeline.draw(); panels.renderAll(); return }
    if (k === 's') { e.preventDefault(); app.saveProject(); return }
    if (k === 'a') { e.preventDefault(); const n = state.selectAllKeys(); timeline.draw(); state.emit('toast', { text: t("已选中 {n} 个关键帧", { n }) }); return }
    if (k === 'c') { e.preventDefault(); const n = state.copyKeys(); state.emit('toast', { text: n ? t("已复制 {n} 个关键帧", { n }) : t('没有选中关键帧'), type: n ? 'ok' : 'err' }); return }
    if (k === 'v') { e.preventDefault(); const n = state.pasteKeys(state.time); timeline.draw(); state.emit('toast', { text: n ? t("已粘贴 {n} 个关键帧", { n }) : t('剪贴板为空'), type: n ? 'ok' : 'err' }); return }
    if (k === 'o') { e.preventDefault(); app.openProject(); return }
    if (k === 'n') { e.preventDefault(); app.newProject(); return }
    if (k === 'e') { e.preventDefault(); app.exportSpine('3.8.75'); return }
    return
  }
  if (e.shiftKey && key.toLowerCase() === 'f') {
    e.preventDefault()
    focusSelection()
    return
  }
  if ((key === 'PageUp' || key === 'PageDown') && el.closest('#timeline')) {
    e.preventDefault()
    timeline.jumpToKeyframe(key === 'PageUp' ? -1 : 1)
    return
  }
  if (state.view.cleanPreview && el.closest('#viewport') && ['Delete', 'Backspace', 'k', 'a'].includes(key)) return
  if (Object.hasOwn(toolShortcuts, key)) {
    selectTool(toolShortcuts[key])
    return
  }
  switch (key) {
    case 'v': e.preventDefault(); toggleCleanPreview(); break
    case ' ':
      e.preventDefault(); togglePlay(); break
    case 'k': state.keySelection(state.time); timeline.draw(); break
    case 'a': $('btn-autokey').click(); break
    case 'f': fit(); break
    case 'Home': e.preventDefault(); state.setTime(0); timeline.draw(); updateTimeReadout(); break
    case 'End': e.preventDefault(); state.setTime(state.duration()); timeline.draw(); updateTimeReadout(); break
    case 'ArrowLeft': e.preventDefault(); stepFrame(e.shiftKey ? -10 : -1); break
    case 'ArrowRight': e.preventDefault(); stepFrame(e.shiftKey ? 10 : 1); break
    case ',': stepFrame(-1); break
    case '.': stepFrame(1); break
    case 'Delete':
    case 'Backspace':
      if (state.sel.keys.length || state.sel.bone || state.sel.slot) e.preventDefault()
      if (state.sel.keys && state.sel.keys.length) { state.deleteSelectedKeys(); timeline.draw() }
      else if (state.sel.bone) { state.deleteBone(state.sel.bone); panels.renderAll() }
      else if (state.sel.slot) { state.deleteSlot(state.sel.slot); panels.renderAll() }
      break
    case 'Escape': state.selectBone(null); panels.renderHierarchy(); panels.renderInspector(); break
    default: break
  }
})

// ---------------------------------------------------------------- 状态联动
state.on('time', () => { updateTimeReadout(); viewport.draw() })
state.on('play', updatePlayButton)
state.on('doc', () => { updateTitle(); updateAnimSelect(); updateTimeReadout(); timeline.draw() })
state.on('rebuild', () => { updateTitle(); panels.renderAll(); updateAnimSelect(); timeline.draw(); viewport.draw() })
state.on('anim', () => { updateAnimSelect(); updateTimeReadout(); timeline.draw(); viewport.draw() })
state.on('sel', () => { updateTitle(); syncFocusSelection() })
state.on('rebuild', syncFocusSelection)
state.on('cam', () => { updateTitle(); viewport.draw() })
state.on('view', () => viewport.draw())
state.on('assets', () => { panels.renderAssets(); updateTitle() })
state.on('cursor', ({ wx, wy }) => { $('hud-cursor').textContent = `${wx.toFixed(1)}, ${wy.toFixed(1)}` })
state.on('toast', (t) => { if (t) toast(t.text, t.type) })
state.on('focus-attachment', () => { panels.renderInspector() })
state.on('vector-help', (payload) => { showVectorHelp(payload || {}) })

// ---------------------------------------------------------------- 矢量格式说明
async function showVectorHelp({ ext = 'ai', error = '' } = {}) {
  let tools = { soffice: false, inkscape: false }
  try { tools = (await (await fetch('/api/convert/info')).json()).tools || tools } catch { /* 本地服务不可用 */ }
  const name = String(ext || '').toUpperCase()
  const m = modal({
    title: t("{name} 导入说明", { name }),
    width: 660,
    html: `
      <p>${error ? `<b style="color:var(--danger)">${escapeHtml(error)}</b><br>` : ''}${escapeHtml(t(t('当前环境检测：Inkscape')))} <b style="color:${tools.inkscape ? 'var(--ok)' : 'var(--danger)'}">${tools.inkscape ? t('已安装') : t('未安装')}</b> ·
      LibreOffice <b style="color:${tools.soffice ? 'var(--ok)' : 'var(--danger)'}">${tools.soffice ? t('已安装') : t('未安装')}</b></p>
      <h4>${escapeHtml(t("矢量格式现状"))}</h4>
      <table class="tbl"><thead><tr><th>${escapeHtml(t("格式"))}</th><th>${escapeHtml(t("能否直接导入"))}</th><th>${escapeHtml(t("办法"))}</th></tr></thead><tbody>
        <tr><td>SVG</td><td style="color:var(--ok)">${escapeHtml(t("可以"))}</td><td>${escapeHtml(t("拖入即可（拆成骨骼 + 贴图）"))}</td></tr>
        <tr><td>AI</td><td style="color:var(--ok)">${escapeHtml(t("可以（原生）"))}</td><td>${escapeHtml(t("按 PDF 解析第一页矢量路径；文字/图片不解析；失败时可装 Inkscape 转换"))}</td></tr>
        <tr><td>CDR</td><td style="color:var(--warn,#e6b062)">${escapeHtml(t("部分"))}</td><td>${escapeHtml(t("提取内嵌预览图（位图）；矢量需装 LibreOffice 转换，或在 CorelDRAW 导出 SVG/PDF"))}</td></tr>
        <tr><td>PDF</td><td style="color:var(--ok)">${escapeHtml(t("可以（原生）"))}</td><td>${escapeHtml(t("解析第一页矢量路径（FlateDecode 支持）"))}</td></tr>
        <tr><td>FLA</td><td style="color:var(--ok)">${escapeHtml(t("部分"))}</td><td>${escapeHtml(t("只支持 XFL（未压缩）形态；二进制 FLA 请在 Animate 里「另存为 XFL」"))}</td></tr>
        <tr><td>SWF</td><td style="color:var(--warn,#e6b062)">${escapeHtml(t("部分"))}</td><td>${escapeHtml(t("能提取内嵌位图；动画请在 Animate 里导出 GIF / PNG 序列（拖回会转成逐帧动画）"))}</td></tr>
      </tbody></table>
      <p class="muted">${escapeHtml(t("装好转换器后不需要重装 OSSA，重启程序即可生效（启动时检测工具）。"))}</p>
    `,
    actions: [{ label: t('关闭') }],
  })
  const foot = m.root.querySelector('.modal-foot')
  const mk = (text, url) => {
    const b = document.createElement('button')
    b.textContent = text
    b.onclick = () => window.open(url, '_blank')
    return b
  }
  foot.prepend(mk(t('Inkscape 下载'), 'https://inkscape.org/release/'))
  foot.prepend(mk(t('LibreOffice 下载'), 'https://www.libreoffice.org/download/download-libreoffice/'))
}
state.on('keys', () => timeline.draw())
state.on('hidden', () => { viewport.draw(); updateTitle() })
state.on('mix', () => { viewport.draw(); updateTitle() })

// ---------------------------------------------------------------- 提示 / 对话框
function toast(text, type = '') {
  const el = document.createElement('div')
  el.className = 'toast ' + type
  el.textContent = text
  $('toast-root').appendChild(el)
  setTimeout(() => el.remove(), type === 'err' ? 6400 : 4000)
  return el
}

function modal({
  title, html, actions = [{ label: t('关闭') }], width = 520,
  initialFocus, descriptionId, closeOnBackdrop = true, canClose, onClose, returnFocus,
}) {
  const root = $('modal-root')
  const appRoot = $('app')
  hideMenu(true)
  const opener = document.activeElement
  const description = descriptionId ? ` aria-describedby="${escapeHtml(descriptionId)}"` : ''
  root.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"${description} tabindex="-1" style="width:${width}px">
    <div class="modal-head"><b id="dialog-title">${escapeHtml(title)}</b><div class="spacer"></div><button type="button" class="icon" data-close aria-label="${escapeHtml(t("关闭对话框"))}">×</button></div>
    <div class="modal-body">${html}</div>
    <div class="modal-foot"></div>
  </div>`
  const dialog = root.querySelector('.modal')
  const foot = dialog.querySelector('.modal-foot')
  const close = () => {
    if (!root.contains(dialog) || canClose?.() === false) return
    root.classList.remove('open')
    root.replaceChildren()
    appRoot.inert = false
    onClose?.()
    if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true })
    if (document.activeElement === document.body) returnFocus?.()?.focus({ preventScroll: true })
  }
  for (const a of actions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = a.label
    button.onclick = () => {
      if (a.keep !== true) close()
      a.action?.()
    }
    foot.appendChild(button)
  }
  const cancel = dialog.querySelector('[data-close]')
  cancel.onclick = close
  root.classList.add('open')
  root.onclick = closeOnBackdrop ? (event) => { if (event.target === root) close() } : null
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    if (event.key !== 'Tab') return
    const focusable = [...dialog.querySelectorAll('a[href], button, input, select, textarea, details > summary, [tabindex="0"]')]
      .filter((element) => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length)
    const edge = event.shiftKey ? focusable[0] : focusable.at(-1)
    const target = event.shiftKey ? focusable.at(-1) : focusable[0]
    if (document.activeElement === edge || !focusable.includes(document.activeElement)) {
      event.preventDefault()
      target?.focus()
    }
  })
  appRoot.inert = true
  const requested = initialFocus && dialog.querySelector(initialFocus)
  const firstControl = requested || dialog.querySelector('.modal-body input, .modal-body select, .modal-body textarea') || cancel
  firstControl.focus()
  return { close, root }
}

$('btn-language').onclick = () => {
  const options = Object.entries(languages).map(([code, label]) =>
    `<option value="${code}" lang="${code}" ${code === locale ? 'selected' : ''}>${label}</option>`).join('')
  const dialog = modal({
    title: t('界面语言'),
    width: 360,
    html: `<label class="language-picker">${escapeHtml(t('语言'))}
      <select id="interface-language">${options}</select>
    </label>`,
    actions: [
      { label: t('取消') },
      { label: t('应用'), action: async () => {
        if (language.value === locale) return
        if (!await selectLocale(language.value, desktopPreferences)) {
          toast(t('语言设置未能保存。'), 'err')
        }
      } },
    ],
  })
  const language = dialog.root.querySelector('#interface-language')
}

onLocaleChange(() => {
  translateStatic(document, t)
  workspace.sync()
  dstImport.updateResume()
  $('toast-root').replaceChildren()
  panels.renderAll()
  syncViewButtons()
  updateAnimSelect()
  updatePlayButton()
  updateTimeReadout()
  updateTitle()
  viewport._resize()
  timeline.resize()
})

function showCanvasBackground() {
  const current = state.view.canvasBackground
  const themeColor = normalizeCanvasBackground(getComputedStyle($('viewport')).getPropertyValue('--stage')) || THEME_CANVAS_BACKGROUND
  const selected = CANVAS_BACKGROUND_PRESETS.find((preset) => preset.color === current)?.id || 'custom'
  const choices = CANVAS_BACKGROUND_PRESETS.map(({ id, label, color }) => {
    const checker = CANVAS_BACKGROUND_CHECKERS[id]
    const swatch = checker ? `--swatch:${checker[0]};--swatch-alt:${checker[1]}` : `--swatch:${color || themeColor}`
    return `
    <label class="canvas-background-choice">
      <input type="radio" name="canvas-background" value="${id}" ${selected === id ? 'checked' : ''}>
      <span class="canvas-background-swatch${checker ? ' is-checkered' : ''}" style="${swatch}" aria-hidden="true"></span>
      ${escapeHtml(t(label))}
    </label>`
  }).join('')
  const m = modal({
    title: t('画布背景'), width: 460,
    html: `<fieldset class="canvas-background-options">
      <legend>${escapeHtml(t("背景样式"))}</legend>
      <div class="canvas-background-choices">${choices}</div>
      <div class="canvas-background-custom">
        <label class="canvas-background-choice"><input type="radio" name="canvas-background" value="custom" ${selected === 'custom' ? 'checked' : ''}>${escapeHtml(t("自定义"))}</label>
        <input type="color" id="canvas-background-color" aria-label="${escapeHtml(t("自定义背景色选择器"))}">
        <input type="text" id="canvas-background-hex" maxlength="7" aria-label="${escapeHtml(t("自定义背景色十六进制值"))}" aria-describedby="canvas-background-status" spellcheck="false" autocomplete="off">
      </div>
      <p id="canvas-background-status" role="status"></p>
    </fieldset>
    <p class="muted">${escapeHtml(t("视口截图保留当前背景。当前帧 PNG 保留透明区域。"))}</p>`,
    actions: [{ label: t('取消') }, { label: t('应用'), keep: true, action: () => apply() }],
  })
  const custom = m.root.querySelector('input[value="custom"]')
  const picker = m.root.querySelector('#canvas-background-color')
  const hex = m.root.querySelector('#canvas-background-hex')
  const status = m.root.querySelector('#canvas-background-status')
  hex.value = picker.value = normalizeCanvasBackground(current) || themeColor
  const clearError = () => {
    hex.removeAttribute('aria-invalid')
    status.textContent = ''
  }
  const apply = () => {
    const choice = m.root.querySelector('input[name="canvas-background"]:checked').value
    const color = choice === 'custom' ? normalizeCanvasBackground(hex.value) : CANVAS_BACKGROUND_PRESETS.find((preset) => preset.id === choice).color
    if (choice === 'custom' && !color) {
      hex.setAttribute('aria-invalid', 'true')
      status.textContent = t('请输入 3 位或 6 位十六进制色值，例如 #8a96a8。')
      hex.focus()
      return
    }
    state.setCanvasBackground(color)
    m.close()
  }
  picker.addEventListener('input', () => {
    custom.checked = true
    hex.value = picker.value
    clearError()
  })
  hex.addEventListener('input', () => {
    custom.checked = true
    const color = normalizeCanvasBackground(hex.value)
    if (color) picker.value = color
    clearError()
  })
  hex.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    apply()
  })
  m.root.querySelectorAll('input[name="canvas-background"]').forEach((radio) => radio.addEventListener('change', clearError))
  m.root.querySelector('input[name="canvas-background"]:checked').focus()
  m.root.querySelector('.modal-foot button:last-child').classList.add('primary')
}

function showHelp() {
  modal({
    title: t('快捷键与操作（对齐 Spine 习惯）'),
    width: 720,
    html: `
      <p>${escapeHtml(t("聚焦画布或时间轴后可用单键快捷键。按 Tab 移到其他控件后，按键交由当前控件处理。"))}</p>
      <h4>${escapeHtml(t("工具"))}</h4>
      <div class="kbd-table">
        <span class="k"><kbd>Q</kbd></span><span class="v">${escapeHtml(t("选择"))}</span>
        <span class="k"><kbd>W</kbd></span><span class="v">${escapeHtml(t("平移骨骼"))}</span>
        <span class="k"><kbd>E</kbd></span><span class="v">${escapeHtml(t("旋转骨骼"))}</span>
        <span class="k"><kbd>R</kbd></span><span class="v">${escapeHtml(t("缩放骨骼"))}</span>
        <span class="k"><kbd>T</kbd></span><span class="v">${escapeHtml(t("剪切骨骼"))}</span>
        <span class="k"><kbd>M</kbd></span><span class="v">${escapeHtml(t("变形（拖网格顶点，自动写 deform 帧）"))}</span>
        <span class="k"><kbd>G</kbd></span><span class="v">${escapeHtml(t("权重刷（选骨骼后在网格上刷，Alt 减权重）"))}</span>
        <span class="k"><kbd>B</kbd></span><span class="v">${escapeHtml(t("创建骨骼（视口拖拽，父级为当前选中骨骼）"))}</span>
      </div>
      <h4>${escapeHtml(t("动画"))}</h4>
      <div class="kbd-table">
        <span class="k"><kbd>${escapeHtml(t("空格"))}</kbd></span><span class="v">${escapeHtml(t("播放 / 暂停"))}</span>
        <span class="k"><kbd>K</kbd></span><span class="v">${escapeHtml(t("为选中骨骼在当前时间打帧"))}</span>
        <span class="k"><kbd>A</kbd></span><span class="v">${escapeHtml(t("自动关键帧开关"))}</span>
        <span class="k"><kbd>←</kbd> <kbd>→</kbd></span><span class="v">${escapeHtml(t("前后一帧（Shift 十帧）"))}</span>
        <span class="k"><kbd>,</kbd> <kbd>.</kbd></span><span class="v">${escapeHtml(t("前后一帧"))}</span>
        <span class="k"><kbd>${escapeHtml(t('Page Up'))}</kbd> <kbd>${escapeHtml(t('Page Down'))}</kbd></span><span class="v">${escapeHtml(t('跳到相邻关键帧（时间轴）'))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Home'))}</kbd> <kbd>${escapeHtml(formatShortcut('End'))}</kbd></span><span class="v">${escapeHtml(t("跳到开头 / 结尾"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Del'))}</kbd></span><span class="v">${escapeHtml(t("删除选中关键帧；没有关键帧时删除选中骨骼/插槽"))}</span>
      </div>
      <h4>${escapeHtml(t("视图"))}</h4>
      <div class="kbd-table">
        <span class="k"><kbd>F</kbd></span><span class="v">${escapeHtml(t("适配视图"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Shift+F'))}</kbd></span><span class="v">${escapeHtml(t('定位选中骨骼或插槽'))}</span>
        <span class="k"><kbd>V</kbd> / <kbd>Esc</kbd></span><span class="v">${escapeHtml(t('切换纯净预览，按 Esc 返回编辑'))}</span>
        <span class="k">${escapeHtml(t("滚轮"))}</span><span class="v">${escapeHtml(t("以光标为中心缩放"))}</span>
        <span class="k">${escapeHtml(t("中键 / 右键拖"))}</span><span class="v">${escapeHtml(t("平移"))}</span>
        <span class="k">${escapeHtml(t("Alt + 左键拖"))}</span><span class="v">${escapeHtml(t("平移"))}</span>
      </div>
      <h4>${escapeHtml(t("文件"))}</h4>
      <div class="kbd-table">
        <span class="k"><kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>+<kbd>Z</kbd> / <kbd>Y</kbd></span><span class="v">${escapeHtml(t("撤销 / 重做"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>+<kbd>S</kbd></span><span class="v">${escapeHtml(t("保存工程"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>+<kbd>O</kbd></span><span class="v">${escapeHtml(t("打开工程"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>+<kbd>N</kbd></span><span class="v">${escapeHtml(t("新建工程"))}</span>
        <span class="k"><kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>+<kbd>E</kbd></span><span class="v">${escapeHtml(t("导出 Spine 3.8 文件"))}</span>
      </div>
      <h4>${escapeHtml(t("时间轴"))}</h4>
      <p>${escapeHtml(t("滚轮缩放时间轴，Shift + 滚轮横向滚动；拖动关键帧移动时间（Alt 关闭吸附），双击行空白处插入关键帧，右键可改曲线（线性 / 阶梯 / 缓动）。"))}</p>
    `,
  })
}

function showCompat() {
  modal({
    title: t('格式与兼容性'),
    width: 700,
    html: `
      <h4>${escapeHtml(t("已支持"))}</h4>
      <p><b>Spine 3.8–4.3 JSON / SKEL + atlas</b> · JSON + atlas → 3.8 / 4.2 / 4.3 · SKEL + atlas → 4.2 / 4.3</p>
      <p><b>Spriter SCML</b>${escapeHtml(t("：读取骨骼与精灵物件、动画时间轴、多动作组；导出可重新导入 Spriter 的 SCML + 图片文件（beta）。"))}</p>
      <p><b>SVG / PNG / JPG / WebP / GIF</b>${escapeHtml(t("：SVG 按图形拆分骨骼 + 贴图；图片进入资源库，双击即可挂到骨骼上。"))}</p>
      <p><b>FLA / XFL</b>${escapeHtml(t("：读取位图图层的位图实例与关键帧（beta）。"))}</p>
      <h4>${escapeHtml(t("已知限制"))}</h4>
      <p>Spine 4.3 · IK / Path / Physics / Slider / Transform · <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>S</kbd> · ${escapeHtml(t('增量保存到工程目录…'))}</p>
      <p>${escapeHtml(t('约束与物理'))} · 影舞使用独立的弹簧模拟。物理、路径与混合结果可能与外部播放器不同。</p>
      <p>Spriter SCML · 可编辑的骨架会简化网格和约束。选择 PNG × FPS 可将整角色烘焙为逐帧图像。</p>
      <p>Unity / Godot · PNG + JSON + C# / GDScript · 不包含可编辑的运行时骨架。</p>
      <p>Live2D · 可用分层图片建立参数与纠形动画，不支持直接编辑 moc3。</p>
      <p>${escapeHtml(t("· 网格「UV 上下镜像」是部分第三方管线（Unity 纹理）的差异，可在「视图」菜单里开关。"))}</p>
    `,
  })
}

// ---------------------------------------------------------------- 本地工程浏览 / 保存
async function openLocalBrowser(startPath) {
  const start = startPath || ''
  const m = modal({
    title: t('浏览本地工程（本地服务）'),
    width: 780,
    actions: [{ label: t('关闭') }],
    html: `
      <div style="display:flex;gap:6px;margin-bottom:8px">
        <input id="ls-path" style="flex:1" value="${escapeHtml(start)}" />
        <button id="ls-go">${escapeHtml(t("转到"))}</button>
      </div>
      <div id="ls-list" style="max-height:50vh;overflow:auto;border:1px solid var(--line);border-radius:4px;padding:4px"></div>
      <div class="muted" id="ls-note" style="margin-top:6px;font-size:11px"></div>
      <p class="muted" style="font-size:11px">${escapeHtml(t("打开 .json 文件时，将一并读取同目录的 .atlas 与图片。"))}</p>
    `,
  })
  const input = m.root.querySelector('#ls-path')
  const list = m.root.querySelector('#ls-list')
  const note = m.root.querySelector('#ls-note')
  const go = async (p) => {
    try {
      const r = await localList(p)
      input.value = r.path
      let html = ''
      const row = (icon, name, path, kind, extra = '') => `<div class="ls-row" data-path="${escapeHtml(path)}" data-kind="${kind}" style="display:flex;gap:8px;align-items:center;padding:3px 6px;border-radius:3px;cursor:pointer">
        <span>${icon}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(name)}</span><span class="muted" style="font-size:10px">${extra}</span></div>`
      if (r.parent && r.parent !== r.path) html += row('↑', '..', r.parent, 'dir')
      else for (const root of r.roots || []) {
        if (root !== r.path) html += row('↪', root, root, 'dir')
      }
      for (const d of r.dirs) html += row('📁', d.name, d.path, 'dir')
      for (const f of r.files) {
        const isProj = /\.(json|ossa|skel(?:\.bytes)?|svg|ai|pdf|cdr|zip|dyn|tex)$/i.test(f.name) || /^(anim|build)\.bin$/i.test(f.name)
        html += row(isProj ? '🎬' : '🖼', f.name, f.path, isProj ? 'file' : 'other', `${Math.round(f.size / 1024)} KB`)
      }
      list.innerHTML = html || `<div class="muted" style="padding:8px">${escapeHtml(t("（空目录）"))}</div>`
      note.textContent = t("{path} · {length} 个目录 / {arg3} 个文件", { path: r.path, length: r.dirs.length, arg3: r.files.length })
      for (const el of list.querySelectorAll('.ls-row')) {
        el.onmouseenter = () => { el.style.background = '#2f343b' }
        el.onmouseleave = () => { el.style.background = '' }
        el.onclick = async () => {
          const kind = el.dataset.kind
          const p = el.dataset.path
          if (kind === 'dir') { go(p); return }
          if (kind === 'file') {
            try {
              note.textContent = t("正在打开 {p} …", { p })
              const res = await loadLocalBundle(state, p, renderer, {
                beforeImport: canReplaceProject,
                onDstBundle: (groups) => dstImport.add(groups, { beforeShow: m.close }),
              })
              if (res.pending || res.cancelled) return
              m.close()
              pushRecent({ kind: 'path', path: p, name: res.base || p })
              afterImport({ keepCamera: !!res.native })
            } catch (e) {
              console.error(e)
              note.textContent = t('打开失败：') + localizedFormatError(e)
              state.emit('toast', { text: t('打开失败：') + localizedFormatError(e), type: 'err' })
            }
          }
        }
      }
    } catch (e) {
      note.textContent = t('读取失败：') + localizedFormatError(e)
    }
  }
  m.root.querySelector('#ls-go').onclick = () => go(input.value.trim())
  input.onkeydown = (e) => { if (e.key === 'Enter') go(input.value.trim()) }
  go(start)
}

async function openSaveLocal() {
  const file = (state.projectName || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.ossa.json'
  let def = file
  try {
    const { writeRoots } = await localList('')
    if (writeRoots?.[0]) {
      const root = writeRoots[0]
      def = root.replace(/[\\/]+$/, '') + (root.includes('\\') ? '\\' : '/') + file
    }
  } catch { /* 保存时会显示本地服务错误 */ }
  const m = modal({
    title: t('保存工程到本地磁盘'),
    width: 620,
    actions: [{ label: t('取消') }],
    html: `
      <div class="insp-rows one"><span class="insp-label">${escapeHtml(t("路径"))}</span><div class="insp-row-full"><input id="save-path" style="flex:1" value="${escapeHtml(def)}" /></div></div>
      <p class="muted">${escapeHtml(t("会把自包含工程（图片 base64 内嵌）写到该路径；父目录不存在会自动创建。"))}</p>
    `,
  })
  const input = m.root.querySelector('#save-path')
  const foot = m.root.querySelector('.modal-foot')
  const btn = document.createElement('button')
  btn.textContent = t('写入磁盘')
  btn.onclick = async () => {
    const p = input.value.trim()
    if (!p) return
    try {
      btn.disabled = true
      btn.textContent = t('写入中…')
      const saved = await saveProject(state, { download: false })
      const r = await localWrite(p, saved.text)
      markProjectSaved(state, saved.revision)
      pushRecent({ kind: 'path', path: r.path, name: saved.payload.name || saved.name })
      m.close()
      state.emit('toast', { text: t("已保存到 {path}（{arg2} KB）", { path: r.path, arg2: Math.round(r.bytes / 1024) }), type: 'ok' })
      updateTitle()
    } catch (e) {
      btn.disabled = false
      btn.textContent = t('写入磁盘')
      state.emit('toast', { text: t('保存失败：') + localizedFormatError(e), type: 'err' })
      console.error(e)
    }
  }
  foot.appendChild(btn)
}

function showPathAudit() {
  const rows = (state.skel.paths || []).map((c) => {
    const slot = c.target
    const att = slot ? state.skel.currentAttachment(slot) : null
    const st = state.pathStatus(att)
    return { name: c.name, target: slot ? slot.name : '-', bones: c.bones.length, ...st }
  })
  const html = rows.length
    ? `<table class="tbl"><thead><tr><th>${escapeHtml(t("约束"))}</th><th>${escapeHtml(t("目标"))}</th><th>${escapeHtml(t("骨骼"))}</th><th>${escapeHtml(t("状态"))}</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.target)}</td><td>${r.bones}</td>
        <td style="color:${r.ok ? 'var(--ok)' : 'var(--danger)'}">${escapeHtml(r.text)}${r.reason ? `<br><span class="muted">${escapeHtml(r.reason)}</span>` : ''}</td></tr>`).join('')}</tbody></table>`
    : `<p class="muted">${escapeHtml(t("当前工程没有路径约束。"))}</p>`
  modal({
    title: t('路径约束自检'),
    width: 720,
    html: html + '<p class="muted">闭合曲线和符合条件的 4.x 开放曲线按贝塞尔路径求解。其他可用路径按折线近似。</p>',
    actions: [{ label: t('关闭') }],
  })
}

function showLayerRig() {
  const slots = layerCandidates(state)
  if (!slots.length) {
    state.emit('toast',{text:t('请先导入分层 PSD 或独立图片，关闭网格纵向翻转。'),type:'err'})
    return
  }
  const selection = slots.includes(state.sel.slot) ? state.sel.slot : null
  const dlg = modal({title:t('图层自动绑骨…'),width:480,
    html:'<p>'+escapeHtml(t('保留原组层级和贴图。长图层生成可弯曲的双骨网格，短图层生成单骨网格。'))+'</p><select id="rig-range"></select> <select id="rig-type"></select><p role="status"></p>',
    actions:[{label:t('取消')},{label:t('生成骨骼与权重'),keep:true,action:()=>{
      try {
        const report=rigLayers(state,{slots:range.value==='all'?slots:[selection],mode:type.value})
        dlg.close()
        panels.renderAll()
        state.emit('toast',{text:t('已绑定 {n} 个图层，生成 {b} 根骨骼',{n:report.layers,b:report.bones})})
      } catch(e) { dlg.root.querySelector('[role=status]').textContent=e.message }
    }}]})
  const range=dlg.root.querySelector('#rig-range'), type=dlg.root.querySelector('#rig-type')
  if(selection) range.add(new Option(selection,'one'))
  range.add(new Option(t('全部可绑定图层')+' · '+slots.length,'all'))
  for (const [value,label] of [['auto','按长宽比'],['rigid','单骨'],['bend','双骨']]) type.add(new Option(t(label),value))
}

function showAbout() {  modal({
    title: t('关于影舞'),
    width: 520,
    html: `<p><b>${escapeHtml(t("影舞") + " " + appVersion)}</b> ${escapeHtml(t("· 二维骨骼动画编辑器"))}</p>
      <p>${escapeHtml(t("纯浏览器运行（WebGL2 + ES Modules，零第三方依赖），数据模型与 Spine JSON 对齐，可读写 Spine 3.8 / 4.x。"))}</p>
      <p>${escapeHtml(t("本工具不复用 Spine 的闭源编辑器代码；格式语义参考 Spine 官方运行时文档与公开运行时行为实现。"))}</p>
      <p class="muted">${escapeHtml(t("键盘快捷键与操作提示可从帮助菜单打开。"))}</p>`,
  })
}

// ---------------------------------------------------------------- 最近打开（菜单用）
const RECENT_KEY = 'ossa.recent'

function recentSampleName(recent) {
  const template = templates.find(({ url }) => url === recent.url)
  if (template) return t(template.title)
  return recent.name || t('工程')
}

function readRecent() {
  try {
    const entries = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return entries.filter((entry) => entry && (entry.kind !== 'sample' ||
      (typeof entry.url === 'string' && !retiredSamples.has(entry.url.replace(/^\//, '')))))
  } catch { return [] }
}
function pushRecent(entry) {
  if (!entry) return
  const key = entry.kind === 'path' ? 'path:' + entry.path : 'sample:' + entry.url
  const list = readRecent().filter((x) => (x.kind === 'path' ? 'path:' + x.path : 'sample:' + x.url) !== key)
  list.unshift({ ...entry, key, time: Date.now() })
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))) } catch { /* 隐私模式 */ }
}
async function openRecent(r) {
  try {
    if (r.kind === 'path') {
      const result = await loadLocalBundle(state, r.path, renderer, {
        beforeImport: canReplaceProject,
        onDstBundle: (groups) => dstImport.add(groups),
      })
      if (result.pending || result.cancelled) return
      afterImport({ keepCamera: !!result.native })
    } else {
      await app.loadSample(r.url)
    }
  } catch (e) {
    state.emit('toast', { text: t('打开失败：') + localizedFormatError(e), type: 'err' })
  }
}

// ---------------------------------------------------------------- 全窗口拖放（智能识别）
let dragDepth = 0
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++ })
window.addEventListener('dragover', (e) => { e.preventDefault() })
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1) })
window.addEventListener('drop', async (e) => {
  e.preventDefault()
  dragDepth = 0
  if (sliceEditor.isOpen()) return
  const files = await filesFromDataTransfer(e.dataTransfer)
  if (!files.length) return
  const names = files.map((f) => (f.name || '').toLowerCase())
  const hasProject = names.some(isProjectName)
  const imgs = files.filter((f) => isImageName(f.name || ''))
  try {
    if (dstImport.isOpen()) {
      await dstImport.addFiles(files)
    } else if (files.length === 1 && /\.gif$/i.test(names[0])) {
      if (!canReplaceProject()) return
      const { importGifAsFrames } = await import('./editor/io.js')
      await importGifAsFrames(state, files[0].file, renderer)
      afterImport()
    } else if (hasProject || names.some((name) => name.endsWith('.bin'))) {
      await importProjectFiles(files)
    } else if (imgs.length) {
      await importFiles(state, files, renderer)
      panels.renderAssets()
      const rest = files.filter((f) => !isImageName(f.name || ''))
      if (rest.length) {
        const s = localizeFormat(sniffBytes(await readHead(rest[0].file), rest[0].name))
        state.emit('toast', {
          text: t("图片已加入资源库；{name} 未导入：{label}{arg3}", { name: rest[0].name, label: s.label, arg3: s.hint ? ' · ' + s.hint : '' }), type: 'err',
        })
      }
    } else {
      // 一个都不认识：别静默失败，按文件头说清楚是什么、该怎么办
      const s = localizeFormat(await sniffFirst(files))
      state.emit('toast', {
        text: t("无法识别 {filename}：{label}{hint}", { filename: s.name || t('该文件'), label: s.label, hint: s.hint ? ' · ' + s.hint : '' }), type: 'err',
      })
    }
  } catch (err) {
    console.error(err)
    state.emit('toast', { text: t('拖入失败：') + localizedFormatError(err), type: 'err' })
  }
})

async function readHead(file, n = 256) {
  try {
    const buf = await file.slice(0, n).arrayBuffer()
    return new Uint8Array(buf)
  } catch { return new Uint8Array() }
}

async function sniffFirst(files) {
  for (const f of files) {
    const s = sniffBytes(await readHead(f.file), f.name)
    if (s.format !== 'unknown') return { ...s, name: f.name }
  }
  return { ...sniffBytes(new Uint8Array(), files[0] && files[0].name), name: files[0] && files[0].name }
}

// ---------------------------------------------------------------- 启动
// ---------------------------------------------------------------- 导出 SCML
async function exportScmlPack(bakeMeshes = false, variants = false) {
  const revision = state.revision
  const encode = variants ? (await import('./core/scml.js')).exportScmlVariants : exportScml
  const { text, textures, warnings } = encode(state.doc, state.assets, { duration: state.duration(), entityName: state.projectName, meshBake: bakeMeshes, skinLayers:state.skel.skinLayers })
  if (warnings.length && !await studio.confirmReport('Spriter SCML',{warnings})) return
  return exportFolder('SCML 导出失败：', `${state.projectName || 'project'}-scml${bakeMeshes ? '-baked' : ''}.zip`, async () => {
    if (state.revision!==revision) throw new Error(t('选择保存位置时切换了工程，请重新导出。'))
    state.emit('toast', { text: t('正在准备导出文件…') })
    const files = [{ name: (state.projectName || 'project') + '.scml', data: text }]
    const seen = new Set()
    for (const t of textures) {
      if (!t || !t.image || seen.has(t.name)) continue
      seen.add(t.name)
      const crop = t.crop || { x: 0, y: 0, w: t.image.width, h: t.image.height }
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(crop.w))
      c.height = Math.max(1, Math.round(crop.h))
      c.getContext('2d').drawImage(t.image, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      files.push({ name: t.name, data: new Uint8Array(await blob.arrayBuffer()) })
    }
    return files
  })
}

// ---------------------------------------------------------------- 工具函数
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) }
function escapeAttr(s) { return escapeHtml(s) }

// ---------------------------------------------------------------- 启动
async function boot() {
  syncToolButtons(); syncViewButtons(); syncFocusSelection()
  restoreTimelineUnit()
  $('btn-autokey').classList.toggle('on', state.autoKey)
  $('chk-loop').checked = state.loop
  updateTitle(); updateTimeReadout()
  const params = new URLSearchParams(location.search)
  const proj = params.get('proj')
  try {
    if (proj) await app.loadSample(proj)
    else {
      // 默认直接进新工程（欢迎页已移除）
      const empty = createEmptyDoc(400, 400)
      empty.animations.idle = { duration: 1, bones: {}, slots: {} }
      state.loadDoc(empty, new Assets(), { name: '' })
      renderer.dropTextures()
      afterImport()
    }
  } catch (e) {
    console.error(e)
  }
  fit()
  const surfaces = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target === $('viewport')) refitCanvas()
      else timeline.resize()
    }
  })
  surfaces.observe($('viewport'))
  surfaces.observe($('tl-body'))
  requestAnimationFrame(loop)
}

const desks=await installDesks({state,t,app,studio,panels,viewport,timeline,sliceEditor,selectTool,focusSelection,
  bind:showLayerRig,menus:MENUS,bridge:desktopPreferences,modal})

// 调试入口
window.OSSA = { state, panels, timeline, viewport, app, renderer, studio }

// 工具内 AI 助手
if (desktopPreferences) window.yingwuDesktopPreferences = desktopPreferences
import('./ui/agent-panel.js').then(({ mountAgentPanel }) => {
  window.__huowan = mountAgentPanel(state, app)
}).catch((e) => console.warn(t('AI 助手加载失败'), e))

boot()
