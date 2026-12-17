// 骨匠 OSSA — 切片编辑器（画笔 / 橡皮 / 压感 / 轴心锁定外扩）
import {
  beginStroke, endStroke, undoStroke, redoStroke,
  brushFootprint, stampAt, stampLine, usedBounds,
} from '../core/sliceedit.js'
import { paintMessages } from '../i18n/paint.js'
import { PaintWorkshop } from '../ui/paint-workshop.js'
import { activatePaint, writable } from '../core/paint-layers.js'
import { ABR_MAX_FILE_BYTES, parseAbr } from '../core/abr.js'
import { parseAco, rgbToHex, paletteFromCanvas } from '../core/palette.js'
import { escapeHtml } from '../core/math.js'
import { createTranslator, locale } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { sliceRotationMessages } from '../i18n/slice-rotation.js'

import { bindBrushFields, bindSliceColorFields, brushField, drawBrushPreview, maxBrushSize, sliceColorFields } from '../ui/slice-controls.js'
import { sliceControlMessages } from '../i18n/slice-controls.js'

const t = createTranslator({ ...editorMessages, ...sliceControlMessages, ...sliceRotationMessages,...paintMessages })
const h = (key, vars) => escapeHtml(t(key, vars))

function sliceError(message) {
  const limit = /^切片宽度和高度不能超过 (\d+) 像素$/.exec(message)
  return limit ? t('切片宽度和高度不能超过 {max} 像素', { max: limit[1] }) : t(message)
}

const $ = (sel, root) => root.querySelector(sel)

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)) }

const MAX_BRUSH_TIPS = 256
const MAX_BRUSH_PIXELS = 96 * 1024 * 1024

const TOOLS = new Set(['brush', 'eraser', 'picker', 'hand'])
const TOOL_KEYS = { b: 'brush', e: 'eraser', i: 'picker', h: 'hand' }
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

export class SliceEditor {
  constructor({ state, renderer, onApply } = {}) {
    this.state = state
    this.renderer = renderer
    this.onApply = onApply
    this.session = null
    this.root = null
    this.zoom = 1
    this.rotation = 0
    this.offset = { x: 0, y: 0 }
    this.tool = 'brush'
    this.last = null
    this.pointerId = null
    this.presets = { brush: {
      size: 32, hardness: 0.65, opacity: 0.92, flow: 0.85, spacing: 0.12,
      pressureSize: true, pressureOpacity: false, color: '#ff6b6b', eraser: false,
    }, eraser: {
      size: 32, hardness: 0.85, opacity: 1, flow: 1, spacing: 0.12,
      pressureSize: true, pressureOpacity: false, color: '#000000', eraser: true,
    } }
    this.paintTool = 'brush'
    this.cursor = null
    this.showGrid = false
    this.spaceHeld = false
    this.palette = []
    this.brushTips = []
    this.nextTipId = 0
    this._onKey = (e) => this.onKey(e)
    this._releaseModifiers = (e) => {
      if (e.type === 'blur' || e.code === 'Space' || e.key === ' ') this.setSpace(false)
      if (e.type === 'blur' || e.key === 'Alt') { this.pickHeld = false; this.refreshCursor() }
    }
  }

  get brush() { return this.presets[this.paintTool] }

  isOpen() { return !!this.root?.open }

  open(session) {
    if (!session || session.error) {
      if (this.state) this.state.emit('toast', { text: sliceError(session?.error || '无法编辑这个切片'), type: 'err' })
      return
    }
    if (this.isOpen() && !this.cancel()) return
    activatePaint(session,t('原始切片'),t('绘画层'))
    this.session = session
    this.last = null
    this.cursor = { ...session.pivot, p: 1, type: 'keyboard' }
    this.rotation = 0
    this.stageSize = null
    this.secondary=null
    if (this.root && this.renderedLocale !== locale) {
      this.brushTips=this.brushTips.filter(tip=>!tip.builtIn)
      this.resizeObserver.disconnect()
      this.root.remove()
      this.root = null
    }
    if (!this.root) this.build()
    if (!this.root.isConnected) document.body.appendChild(this.root)
    this.root.showModal()
    this.paint.reset()
    this.syncRotationControls()
    this.note('')
    this.renderPalette()
    this.renderBrushTips()
    this.refreshInfo()
    this.fit()
    this.setTool('brush')
    document.addEventListener('keydown', this._onKey, true)
    document.addEventListener('keyup', this._releaseModifiers, true)
    window.addEventListener('blur', this._releaseModifiers)
  }

  close() {
    this.paint?.closePopup()
    if(this.paint)this.paint.view=null
    if (this.isOpen()) this.root.close()
    // Closed editors keep their controls and preferences, but release shared DOM ids.
    this.root?.remove()
    document.removeEventListener('keydown', this._onKey, true)
    document.removeEventListener('keyup', this._releaseModifiers, true)
    window.removeEventListener('blur', this._releaseModifiers)
    this.session = null
    this.last = null
    this.pointerId = null
    this.pan = null
    this.keyboardStroke = false
    this.strokeBrush = null
    this.pickHeld = false
    this.cursor = null
    this.stage?.classList.remove('panning')
    this.setSpace(false)
  }

  cancel() {
    if ((this.session?.dirty || this.last) && !window.confirm(t("放弃本次切片修改？"))) return false
    this.close()
    return true
  }

  build() {
    this.renderedLocale = locale
    const root = document.createElement('dialog')
    root.className = 'slice-mask'
    root.setAttribute('aria-labelledby', 'slice-title')
    root.innerHTML = `
      <div class="slice-dialog">
        <header class="slice-head">
          <div class="slice-title"><h2 id="slice-title">${h("切片编辑器")}</h2><span class="slice-sub" id="slice-sub"></span></div>
          <div class="slice-actions">
            <button class="slice-btn" data-act="undo" title="${h("撤销 Ctrl+Z")}" aria-keyshortcuts="Control+Z Meta+Z">${h("撤销")}</button>
            <button class="slice-btn" data-act="redo" title="${h("重做 Ctrl+Shift+Z")}" aria-keyshortcuts="Control+Shift+Z Control+Y Meta+Shift+Z">${h("重做")}</button>
            <button class="slice-btn" data-act="cancel">${h("取消")}</button>
            <button class="slice-btn primary" data-act="apply">${h("应用切片")}</button>
          </div>
        </header>
        <div class="slice-toolbar">
          <div class="slice-modes" role="group" aria-label="${h("绘制工具")}">
            <button class="slice-tool" data-tool="brush" aria-pressed="true" aria-keyshortcuts="B">${h("画笔")} <kbd>B</kbd></button>
            <button class="slice-tool" data-tool="eraser" aria-pressed="false" aria-keyshortcuts="E">${h("橡皮")} <kbd>E</kbd></button>
            <button class="slice-tool" data-tool="picker" aria-pressed="false" aria-keyshortcuts="I">${h("吸管")} <kbd>I</kbd></button>
            <button class="slice-tool" data-tool="hand" aria-pressed="false" aria-keyshortcuts="H">${h("平移")} <kbd>H</kbd></button>
          </div>
          <div class="slice-brush-bank">
            <canvas id="slice-tip-preview" width="30" height="30" aria-hidden="true"></canvas>
            <label for="slice-tip-select">${h('笔尖')}</label>
            <select id="slice-tip-select"></select>
            <button type="button" class="slice-btn" data-act="abr">${h('导入笔刷 .abr')}</button>
            <input id="slice-abr-file" type="file" accept=".abr" hidden>
          </div>
          <div class="slice-brush-fields">
            ${brushField('size')}${brushField('hard')}${brushField('opacity')}
          </div>
        </div>
        <details class="slice-options">
          <summary>${h("笔刷细节")}</summary>
          <div class="slice-options-body">
            ${brushField('flow')}${brushField('spacing')}
            <button type="button" class="slice-btn" data-act="remove-tip" disabled>${h('移除当前笔尖')}</button>
            <small id="slice-tip-note" hidden>${h('采样笔尖使用自身的透明度形状。')}</small>
            <label class="slice-check"><input id="slice-pressure-size" type="checkbox" checked> ${h("压感大小")}</label>
            <label class="slice-check"><input id="slice-pressure-opacity" type="checkbox"> ${h("压感透明")}</label>
          </div>
        </details>
        <div class="slice-workspace">
          <div class="slice-stage" id="slice-stage">
            <div class="slice-board">
              <canvas id="slice-canvas" role="application" tabindex="0" autofocus aria-label="${h("切片画布")}" aria-describedby="slice-key-help"></canvas>
              <div class="slice-pixel-grid" aria-hidden="true" hidden></div>
              <div class="slice-cursor" aria-hidden="true" hidden></div>
            </div>
          </div>
          <aside class="slice-color-panel" aria-labelledby="slice-color-title">
            <h3 id="slice-color-title">${h('自选颜色')}</h3>
            ${sliceColorFields()}
            <section class="slice-palette-section" aria-labelledby="slice-palette-label">
              <h3 id="slice-palette-label">${h('色板')}</h3>
              <div class="slice-palette" id="slice-palette" role="group" aria-labelledby="slice-palette-label"></div>
              <p id="slice-palette-empty">${h('色板中还没有颜色。')}</p>
              <div class="slice-actions">
                <button type="button" class="slice-btn" data-act="add-swatch">${h('加入色板')}</button>
                <button type="button" class="slice-btn" data-act="aco">${h('导入 .aco 色板')}</button>
                <button type="button" class="slice-btn" data-act="from-slice">${h('从切片取色')}</button>
              </div>
              <input id="slice-aco-file" type="file" accept=".aco,application/octet-stream" hidden>
            </section>
          </aside>
        </div>
        <footer class="slice-foot">
          <div class="slice-view-row">
            <div class="slice-view" role="group" aria-label="${h("画布视图")}">
              <button class="slice-btn" data-act="zoom-out" aria-label="${h("缩小")}" title="${h("缩小 (-)")}">−</button>
              <button class="slice-btn" data-act="actual" aria-label="${h("实际尺寸 (100%)")}" title="${h("实际尺寸 (100%)")}"><span id="slice-zoom">100%</span></button>
              <button class="slice-btn" data-act="zoom-in" aria-label="${h("放大")}" title="${h("放大 (+)")}">+</button>
              <button class="slice-btn" data-act="fit" aria-keyshortcuts="0">${h("适配")}</button>
              <button class="slice-btn" data-act="grid" aria-pressed="${this.showGrid}" title="${h("放大至 600% 后显示像素网格")}">${h("像素网格")}</button>
              <button class="slice-btn" data-act="rotation-toggle" aria-expanded="false" aria-controls="slice-rotation-controls" title="${h('临时旋转切片视图')}">${h('视图旋转')} <span id="slice-angle">0°</span></button>
            </div>
            <span id="slice-coordinate" class="mono"></span>
            <span id="slice-info"></span>
          </div>
          <div id="slice-rotation-controls" role="group" aria-label="${h('视图旋转')}" hidden>
            <button class="slice-btn" data-act="rotate-left" aria-label="${h('逆时针旋转 90°')}" title="${h('逆时针旋转 90°')}">↶ 90°</button>
            <button class="slice-btn" data-act="rotate-right" aria-label="${h('顺时针旋转 90°')}" title="${h('顺时针旋转 90°')}">↷ 90°</button>
            <label>${h('旋转角度')} <input id="slice-angle-range" type="range" min="-180" max="180" step="1" value="0"></label>
            <input id="slice-angle-number" type="number" step="any" min="-180" max="180" inputmode="decimal" value="0" aria-label="${h('旋转角度（度）')}">
            <button class="slice-btn" data-act="rotate-reset" aria-keyshortcuts="R">${h('恢复 0°')} <kbd>R</kbd></button>
          </div>
          <div class="slice-feedback">
            <span id="slice-key-help">${h("方向键逐像素移动 · Shift ×10 · Enter 落笔或取色 · Shift+Enter 连画 · 空格拖动平移 · Ctrl+滚轮缩放 · Alt+点击取色")}</span>
            <span id="slice-note" role="status"></span>
            <span id="slice-key-coordinate" class="slice-sr-only" role="status"></span>
          </div>
        </footer>
      </div>`
    document.body.appendChild(root)
    this.root = root
    this.stage = $('#slice-stage', root)
    this.board = $('.slice-board', root)
    this.display = $('#slice-canvas', root)
    this.cursorEl = $('.slice-cursor', root)
    this.gridEl = $('.slice-pixel-grid', root)
    this.info = $('#slice-info', root)
    this.sub = $('#slice-sub', root)
    this.paletteEl = $('#slice-palette', root)
    this.syncBrushFields = bindBrushFields(root, () => this.brush, () => {
      this.note('')
      this.paint?.preview()
      this.refreshCursor()
    })
    this.syncColorFields = bindSliceColorFields(root, (color) => this.setColor(color))
    this.angleRange = $('#slice-angle-range', root)
    this.angleNumber = $('#slice-angle-number', root)
    this.angleRange.addEventListener('input', () => this.setRotation(this.angleRange.valueAsNumber))
    this.angleNumber.addEventListener('input', () => {
      if (this.angleNumber.validity.valid) this.setRotation(this.angleNumber.valueAsNumber, false)
    })
    this.angleNumber.addEventListener('change', () => this.syncRotationControls())

    root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')
      if (act) { this.action(act.dataset.act); return }
      const tb = e.target.closest('[data-tool]')
      if (tb) this.setTool(tb.dataset.tool)
    })
    root.addEventListener('cancel', (e) => { e.preventDefault(); this.cancel() })
    for (const [id, property] of [['pressure-size', 'pressureSize'], ['pressure-opacity', 'pressureOpacity']]) {
      $('#slice-' + id, root).addEventListener('change', (event) => {
        this.brush[property] = event.target.checked
        this.refreshCursor()
      })
    }
    $('#slice-tip-select', root).addEventListener('change', (event) => this.selectBrushTip(event.target.value))
    $('#slice-abr-file', root).addEventListener('change', (event) => {
      const file = event.target.files[0]
      event.target.value = ''
      this.importAbr(file)
    })
    $('#slice-aco-file', root).addEventListener('change', (e) => {
      const file = e.target.files[0]
      e.target.value = ''
      this.importAco(file)
    })

    this.stage.addEventListener('pointerdown', (e) => this.pointerDown(e))
    this.stage.addEventListener('pointermove', (e) => this.pointerMove(e))
    this.stage.addEventListener('pointerup', (e) => this.pointerUp(e))
    this.stage.addEventListener('pointercancel', (e) => this.pointerUp(e))
    this.stage.addEventListener('lostpointercapture', (e) => this.pointerUp(e))
    this.stage.addEventListener('pointerleave', () => {
      if (this.pointerId === null && this.cursor?.type !== 'keyboard') { this.cursor = null; this.refreshCursor() }
    })
    this.display.addEventListener('blur', () => { if (this.keyboardStroke) this.finishStroke() })
    this.display.addEventListener('focus', () => {
      if (this.session && !this.cursor) this.cursor = { ...this.session.pivot, p: 1, type: 'keyboard' }
      this.refreshCursor()
    })
    this.stage.addEventListener('wheel', (e) => {
      e.preventDefault()
      if (this.last || this.pan) return
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.stage.clientHeight : 1
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const anchor = this.stagePoint(e)
        this.setZoom(this.zoom * Math.exp(clamp(-e.deltaY * scale / 300, -0.35, 0.35)), anchor)
      } else this.panBy(-e.deltaX * scale, -e.deltaY * scale)
    }, { passive: false })
    this.resizeObserver = new ResizeObserver(() => this.resizeStage())
    this.resizeObserver.observe(this.stage)
    this.paint=new PaintWorkshop(this,t)
  }

  syncInputs() {
    $('#slice-pressure-size', this.root).checked = this.brush.pressureSize
    $('#slice-pressure-opacity', this.root).checked = this.brush.pressureOpacity
    this.syncBrushFields()
    this.updateTipControls()
    this.syncColor()
    this.paint?.preview()
    this.refreshCursor()
  }

  setSize(value) {
    const number = $('#slice-size-number', this.root)
    this.brush.size = clamp(Math.round(value), +number.min, +number.max)
    this.syncBrushFields()
    this.paint?.preview()
    this.refreshCursor()
  }

  syncColor() {
    const color = this.presets.brush.color
    this.syncColorFields(color)
    for (const swatch of this.paletteEl.children) swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color))
  }

  setColor(color) {
    this.presets.brush.color = color
    this.syncColor()
    this.note('')
  }

  setTool(tool) {
    if (!TOOLS.has(tool)&&!Object.values(this.paint.keys).includes(tool) || this.last) return
    if(tool==='guide'){
      if(!this.paint.view&&!this.paint.setContext(true))return
      this.note(t('单击设置角色参考线，双击清除'))
    }
    if(this.paint.view&&['gradient','select'].includes(tool))this.paint.setContext(false)
    this.tool = tool
    if (tool !== 'picker' && tool !== 'hand') this.paintTool = tool==='eraser'?'eraser':'brush'
    for (const b of this.root.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool))
    this.stage.dataset.tool = tool
    this.syncInputs()
  }

  action(act) {
    if (!this.session) return
    if (act === 'cancel') { this.cancel(); return }
    if (this.last || this.pan || this.paint?.drag) return
    if (act === 'fit') { this.fit(); return }
    if (act === 'actual') { this.setZoom(1); return }
    if (act === 'zoom-out' || act === 'zoom-in') { this.setZoom(this.zoom * (act === 'zoom-in' ? 1.25 : 0.8)); return }
    if (act === 'rotation-toggle') {
      const controls = $('#slice-rotation-controls', this.root)
      controls.hidden = !controls.hidden
      $('[data-act="rotation-toggle"]', this.root).setAttribute('aria-expanded', String(!controls.hidden))
      return
    }
    if (act === 'rotate-left' || act === 'rotate-right' || act === 'rotate-reset') {
      this.setRotation(act === 'rotate-reset' ? 0 : this.rotation + (act === 'rotate-left' ? -90 : 90))
      return
    }
    if (act === 'grid') {
      this.showGrid = !this.showGrid
      $('[data-act="grid"]', this.root).setAttribute('aria-pressed', String(this.showGrid))
      this.updateView()
      if (this.showGrid && this.zoom < 6) this.note(t("放大至 600% 后显示像素网格"))
      return
    }
    if (act === 'undo') {
      this.restoreStroke(undoStroke)
      return
    }
    if (act === 'redo') {
      this.restoreStroke(redoStroke)
      return
    }
    if (act === 'abr') { $('#slice-abr-file', this.root).click(); return }
    if (act === 'remove-tip') { this.removeTip(); return }
    if (act === 'add-swatch') {
      const hex = $('#slice-hex', this.root)
      if (hex.getAttribute('aria-invalid') === 'true') { hex.focus(); return }
      const color = this.presets.brush.color
      const value = Number.parseInt(color.slice(1), 16)
      this.mergePalette([{ r: value >> 16, g: (value >> 8) & 255, b: value & 255 }])
      this.note(t('已加入色板：{color}', { color }))
      return
    }
    if (act === 'aco') { $('#slice-aco-file', this.root).click(); return }
    if (act === 'from-slice') {
      const colors = paletteFromCanvas(this.session.canvas, 16)
      this.mergePalette(colors)
      this.note(this.paletteMessage(colors.length))
      return
    }
    if (act === 'apply') {
      if (!this.session || !this.session.dirty) { this.note(t("还没有修改")); return }
      let res
      try { res = this.onApply?.(this.session) } catch (e) { this.note(sliceError(e.message || String(e))); return }
      if (!res?.ok) { this.note(sliceError(res?.error || '应用失败')); return }
      if (this.onApplied) this.onApplied(res)
      this.close()
    }
  }

  paletteMessage(count) {
    return count ? t("已从切片提取 {count} 个颜色", { count }) : t("切片中没有可取样的颜色")
  }

  note(text) {
    if (this.root) $('#slice-note', this.root).textContent = text
  }

  async importAbr(file) {
    if (!file || this.importingBrush) return
    const session = this.session
    const trigger = $('[data-act="abr"]', this.root)
    const fail = (reason) => this.note(t('导入笔刷失败：{file}。{reason}', { file: file.name, reason: t(reason) }))
    if (file.size > ABR_MAX_FILE_BYTES) { fail('超过文件大小限制。'); return }
    trigger.disabled = this.importingBrush = true
    try {
      const bytes = await file.arrayBuffer()
      if (session !== this.session) return
      const { brushes, skipped } = parseAbr(bytes)
      if (!brushes.length) { fail('未找到可用的采样笔尖。'); return }
      let pixels = this.brushTips.reduce((total, record) => total + record.tip.mask.byteLength, 0)
      const added = []
      for (const [index, tip] of brushes.entries()) {
        if (this.brushTips.length + added.length >= MAX_BRUSH_TIPS ||
            pixels + tip.mask.byteLength > MAX_BRUSH_PIXELS) continue
        pixels += tip.mask.byteLength
        added.push({ id: String(++this.nextTipId), group: file.name, tip, number: index + 1 })
      }
      if (!added.length) { fail('达到笔尖库容量上限，请移除不需要的导入笔尖。'); return }
      this.brushTips.push(...added)
      this.renderBrushTips()
      if (!this.last && !this.pan) this.selectBrushTip(added[0].id)
      const omitted = skipped + brushes.length - added.length
      this.note(t(omitted ? '载入了 {count} 个笔尖，跳过 {skipped} 个。' : '载入了 {count} 个笔尖。',
        { count: added.length, skipped: omitted }))
    } catch (error) {
      if (session === this.session) fail(error.code === 'ABR_LIMIT' ? '超过文件大小限制。' : '笔刷文件无法读取或格式不受支持。')
    } finally {
      trigger.disabled = this.importingBrush = false
    }
  }

  brushTipName(record) {
    return record.tip.name || t('笔尖 {number}', { number: record.number })
  }

  renderBrushTips() {
    const list = $('#slice-tip-select', this.root)
    list.replaceChildren(new Option(t('圆形笔尖'), ''))
    const groups = new Map()
    for (const record of this.brushTips) {
      let group = groups.get(record.group)
      if (!group) {
        group = document.createElement('optgroup')
        group.label = record.group
        groups.set(record.group, group)
        list.append(group)
      }
      group.append(new Option(this.brushTipName(record), record.id))
    }
    this.updateTipControls()
  }

  updateTipControls() {
    const paint = this.presets.brush
    $('#slice-tip-select', this.root).value = this.activeTipId || ''
    $('[data-act="remove-tip"]', this.root).disabled = !paint.tip || !!this.brushTips.find(r=>r.tip===paint.tip)?.builtIn
    $('#slice-tip-note', this.root).hidden = !this.brush.tip
    drawBrushPreview($('#slice-tip-preview', this.root), paint.tip)
  }

  selectBrushTip(id) {
    if (!this.session || this.last || this.pan) { this.updateTipControls(); return }
    const record = this.brushTips.find((entry) => entry.id === id)
    const paint = this.presets.brush
    if (record) {
      if (!paint.tip) this.roundBrush = { size: paint.size, spacing: paint.spacing }
      paint.tip = record.tip
      paint.size = Math.min(maxBrushSize, Math.max(paint.tip.width, paint.tip.height))
      paint.spacing = clamp(paint.tip.spacing ?? this.roundBrush.spacing, 0.02, 3)
    } else if (paint.tip) {
      delete paint.tip
      Object.assign(paint, this.roundBrush)
    }
    this.activeTipId = record?.id || ''
    this.setTool('brush')
  }

  removeTip() {
    const record = this.brushTips.find((entry) => entry.id === this.activeTipId)
    if (!record) return
    this.brushTips = this.brushTips.filter((entry) => entry !== record)
    this.selectBrushTip('')
    this.renderBrushTips()
    $('#slice-tip-select', this.root).focus({ preventScroll: true })
    this.note(t('已移除 {name}。', { name: this.brushTipName(record) }))
  }

  async importAco(file) {
    if (!file) return
    const session = this.session
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (session !== this.session) return
      const aco = parseAco(bytes)
      this.mergePalette(aco.colors)
      this.note(t("已载入 PS 色板：{count} 色", { count: aco.colors.length }))
    } catch (e) {
      if (session === this.session) this.note(t('色板读取失败：') + t(e.message || String(e)))
    }
  }

  mergePalette(colors) {
    const seen = new Set(this.palette.map((c) => `${c.r},${c.g},${c.b}`))
    for (const c of colors || []) {
      const key = `${c.r},${c.g},${c.b}`
      if (seen.has(key)) continue
      seen.add(key); this.palette.push(c)
      if (this.palette.length > 48) this.palette.shift()
    }
    this.renderPalette()
  }

  renderPalette() {
    if (!this.paletteEl) return
    $('#slice-palette-empty', this.root).hidden = this.palette.length > 0
    this.paletteEl.replaceChildren(...this.palette.map((c) => {
      const hex = rgbToHex(c)
      const b = document.createElement('button')
      b.className = 'slice-swatch'
      b.dataset.color = hex
      b.style.setProperty('--c', hex)
      b.title = c.name ? `${hex} · ${c.name}` : hex
      b.setAttribute('aria-label', b.title)
      b.setAttribute('aria-pressed', String(hex === this.presets.brush.color))
      b.addEventListener('click', () => {
        this.setColor(hex)
        this.setTool('brush')
      })
      return b
    }))
  }

  fit() {
    if (!this.session) return
    const { minX, maxX, minY, maxY } = this.rotatedBounds(1)
    const w = this.stage.clientWidth, h = this.stage.clientHeight
    this.stageSize = { w, h }
    this.zoom = clamp(Math.min((w - 48) / (maxX - minX), (h - 48) / (maxY - minY)), 0.08, 4)
    this.offset = { x: (w - (minX + maxX) * this.zoom) / 2, y: (h - (minY + maxY) * this.zoom) / 2 }
    this.render()
  }

  resizeStage() {
    if (!this.isOpen() || !this.stageSize) return
    const { clientWidth: w, clientHeight: h } = this.stage
    const previous = this.stageSize
    this.stageSize = { w, h }
    this.panBy((w - previous.w) / 2, (h - previous.h) / 2)
  }

  viewCenter() { return { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 } }

  setZoom(value, anchor = this.viewCenter()) {
    const zoom = clamp(value, 0.08, 16)
    const ratio = zoom / this.zoom
    this.offset.x = anchor.x - (anchor.x - this.offset.x) * ratio
    this.offset.y = anchor.y - (anchor.y - this.offset.y) * ratio
    this.zoom = zoom
    this.updateView()
  }

  setRotation(value, syncNumber = true) {
    if (!this.session || this.last || this.pan || !Number.isFinite(value)) return
    const anchor = this.viewCenter()
    const point = this.stageToCanvas(anchor)
    const turn = value % 360
    this.rotation = turn > 180 ? turn - 360 : turn < -180 ? turn + 360 : turn || 0
    const moved = this.canvasToStage(point)
    this.offset.x += anchor.x - moved.x
    this.offset.y += anchor.y - moved.y
    this.syncRotationControls(syncNumber)
    this.updateView()
  }

  syncRotationControls(syncNumber = true) {
    const degrees = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(this.rotation)}°`
    $('#slice-angle', this.root).textContent = degrees
    this.angleRange.value = Math.round(this.rotation)
    this.angleRange.setAttribute('aria-valuetext', degrees)
    if (syncNumber) this.angleNumber.value = this.rotation
  }

  rotateDelta(x, y, reverse = false) {
    const radians = this.rotation * (reverse ? -1 : 1) * Math.PI / 180
    const cos = Math.cos(radians), sin = Math.sin(radians)
    return { x: x * cos - y * sin, y: x * sin + y * cos }
  }

  canvasToStage({ x, y }) {
    if(this.paint?.mirror)x=(this.paint.view||this.session.canvas).width-x
    const rotated = this.rotateDelta(x * this.zoom, y * this.zoom)
    return { x: this.offset.x + rotated.x, y: this.offset.y + rotated.y }
  }

  stageToCanvas({ x, y }) {
    const pos=this.rotateDelta((x - this.offset.x) / this.zoom, (y - this.offset.y) / this.zoom, true)
    if(this.paint?.mirror)pos.x=(this.paint.view||this.session.canvas).width-pos.x
    return pos
  }

  rotatedBounds(zoom) {
    const { width, height } = this.paint?.view||this.session.canvas
    const right = this.rotateDelta(width * zoom, 0)
    const bottom = this.rotateDelta(0, height * zoom)
    return {
      minX: Math.min(0, right.x) + Math.min(0, bottom.x), maxX: Math.max(0, right.x) + Math.max(0, bottom.x),
      minY: Math.min(0, right.y) + Math.min(0, bottom.y), maxY: Math.max(0, right.y) + Math.max(0, bottom.y),
    }
  }

  panBy(x, y) {
    this.offset.x += x
    this.offset.y += y
    this.updateView()
  }

  updateView() {
    if (!this.session) return
    const { width, height } = this.paint?.view||this.session.canvas
    const dw = width * this.zoom, dh = height * this.zoom
    const w = this.stage.clientWidth, h = this.stage.clientHeight
    const { minX, maxX, minY, maxY } = this.rotatedBounds(this.zoom)
    const insetX = Math.min(36, maxX - minX, w / 2), insetY = Math.min(36, maxY - minY, h / 2)
    this.offset.x = clamp(this.offset.x, insetX - maxX, w - insetX - minX)
    this.offset.y = clamp(this.offset.y, insetY - maxY, h - insetY - minY)
    this.board.style.transform = `translate(${this.offset.x}px, ${this.offset.y}px) rotate(${this.rotation}deg)`+(this.paint?.mirror?' translateX('+dw+'px) scaleX(-1)':'')
    this.display.style.width = `${dw}px`
    this.display.style.height = `${dh}px`
    this.gridEl.hidden = !!this.paint.view || !this.showGrid || this.zoom < 6
    this.stage.classList.toggle('show-pixels', this.zoom >= 4)
    this.gridEl.style.backgroundSize = `${this.zoom}px ${this.zoom}px`
    const percent = `${Math.round(this.zoom * 100)}%`
    $('#slice-zoom', this.root).textContent = percent
    $('[data-act="actual"]', this.root).setAttribute('aria-label', t("当前缩放 {percent}，恢复实际尺寸", { percent }))
    this.refreshCursor()
  }

  render() {
    if (!this.session || !this.display) return
    const {width:sw,height:sh}=this.paint.view||this.session.canvas
    if (this.display.width !== sw) this.display.width = sw
    if (this.display.height !== sh) this.display.height = sh
    const c = this.display.getContext('2d')
    c.clearRect(0, 0, sw, sh)
    if(this.paint.view){
      this.paint.view.draw(c)
      this.updateView()
      return
    }
    c.drawImage(this.session.canvas, 0, 0)
    const o = this.session.original
    const displayUnit = 1 / this.zoom
    c.save()
    c.strokeStyle = '#b8a6ff'
    c.lineWidth = 1.5 * displayUnit
    c.setLineDash([6 * displayUnit, 4 * displayUnit])
    c.strokeRect(o.x, o.y, o.w, o.h)
    c.setLineDash([])
    c.beginPath()
    const { x: px, y: py } = this.session.pivot
    const cross = 8 * displayUnit
    c.moveTo(px - cross, py); c.lineTo(px + cross, py)
    c.moveTo(px, py - cross); c.lineTo(px, py + cross)
    c.strokeStyle = '#191622'
    c.lineWidth = 3 * displayUnit
    c.stroke()
    c.strokeStyle = '#e8dcff'
    c.lineWidth = 1 * displayUnit
    c.stroke()
    c.restore()
    this.paint.overlays(c)
    this.updateView()
  }

  requestRender() {
    if (this.renderFrame) return
    this.renderFrame = requestAnimationFrame(() => {
      this.renderFrame = null
      this.render()
    })
  }

  setSpace(active) {
    this.spaceHeld = active
    if (!this.stage) return
    this.stage.classList.toggle('pan-ready', active)
    this.refreshCursor()
  }

  refreshCursor() {
    if (!this.session || !this.cursorEl) return
    const point = this.cursor
    const mapped=point&&this.paint?.view?this.paint.view.toView(point):point
    const visible = mapped && this.tool !== 'hand' && !this.spaceHeld && !this.pan &&
      (point.type !== 'keyboard' || document.activeElement === this.display)
    this.cursorEl.hidden = !visible
    const coordinate = $('#slice-coordinate', this.root)
    if (!visible) { coordinate.textContent = ''; return }
    const { x, y } = this.session.original
    const pressure = this.last && point.type === 'pen' ? t(" · 压感 {value}%", { value: Math.round(point.p * 100) }) : ''
    coordinate.textContent = `X ${Math.floor(point.x - x)}  ·  Y ${Math.floor(point.y - y)}${pressure}`
    const isPicker = this.tool === 'picker' || this.pickHeld
    const brush = this.strokeBrush || this.brush
    const radius=brushFootprint(brush, this.last ? point.p : 1)
    const factor=this.paint.view?.factor||1
    const width=radius.width*factor,height=radius.height*factor*(brush.tiltScale||1)
    Object.assign(this.cursorEl.style, {
      left: `${mapped.x * this.zoom}px`, top: `${mapped.y * this.zoom}px`,
      rotate: (brush.tiltAngle||0)+'rad',
      width: `${isPicker ? 14 : Math.max(4, width * this.zoom)}px`,
      height: `${isPicker ? 14 : Math.max(4, height * this.zoom)}px`,
    })
    this.cursorEl.classList.toggle('is-picker', isPicker)
    this.cursorEl.classList.toggle('is-sampled', !isPicker && !brush.eraser && !!brush.tip)
    this.cursorEl.classList.toggle('is-keyboard', point.type === 'keyboard')
  }

  stagePoint(e) {
    const r = this.stage.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  point(e) {
    const stage=this.stagePoint(e),pos=this.stageToCanvas(stage)
    const hit=this.paint.view?this.paint.view.hit(pos):pos
    if(!hit&&this.tool!=='guide')return null
    return {...(hit||pos),stage,p:e.pointerType==='pen'?e.pressure:1,type:e.pointerType,
      tiltX:e.tiltX||0,tiltY:e.tiltY||0}
  }

  pointerDown(e) {
    if (!this.session || this.pointerId !== null || this.keyboardStroke) return
    const pan = e.button === 1 || (e.button === 0 && (this.tool === 'hand' || this.spaceHeld))
    const penEraser = e.pointerType === 'pen' && e.button === 5
    if (!pan && (e.target !== this.display || (e.button !== 0 && !penEraser))) return
    e.preventDefault()
    this.display.focus({ preventScroll: true })
    const pt = this.point(e)
    if (!pan && !pt)return
    if (!pan && (this.tool === 'picker' || e.altKey)) {
      this.cursor = pt
      this.pickColor(pt)
      return
    }
    if(e.isTrusted)e.target.setPointerCapture(e.pointerId)
    this.pointerId = e.pointerId
    if (pan) {
      this.pan = this.stagePoint(e)
      this.stage.classList.add('panning')
      this.refreshCursor()
      return
    }
    if(!penEraser&&this.paint.beginDrag(pt))return
    this.startStroke(pt, penEraser ? this.presets.eraser : this.brush)
  }

  pointerMove(e) {
    if (!this.session || (this.pointerId !== null && e.pointerId !== this.pointerId)) return
    if (this.pan) {
      const next = this.stagePoint(e)
      this.panBy(next.x - this.pan.x, next.y - this.pan.y)
      this.pan = next
      return
    }
    if (this.pointerId === null) {
      if (!this.keyboardStroke) {
        this.pickHeld = e.altKey
        this.cursor = e.target === this.display ? this.point(e) : null
        this.refreshCursor()
      }
      return
    }
    if(this.paint.drag){this.paint.dragTo(this.point(e));return}
    if (!this.last) return
    const events = e.getCoalescedEvents?.()
    const points = (events?.length ? events : [e]).map((ev) => this.point(ev))
    const origin = { ...this.session.original, canvasWidth:this.session.canvas.width }
    for (const point of points) {
      if(!point){this.skipSegment=true;continue}
      const x = point.x + this.session.original.x - origin.x
      const y = point.y + this.session.original.y - origin.y
      this.moveStroke({ ...point, x, y })
    }
    this.requestRender()
  }

  pointerUp(e) {
    if (!this.session || e.pointerId !== this.pointerId) return
    this.pointerId = null
    if(this.paint.drag){this.paint.endDrag();return}
    if (this.pan) {
      this.pan = null
      this.stage.classList.remove('panning')
      this.cursor = null
      this.refreshCursor()
      return
    }
    this.finishStroke()
  }

  pickColor(point) {
    const { width, height } = this.session.canvas
    const x = clamp(Math.floor(point.x), 0, width - 1), y = clamp(Math.floor(point.y), 0, height - 1)
    const [r, g, b, a] = this.session.canvas.getContext('2d').getImageData(x, y, 1, 1).data
    if (!a) { this.note(t("当前像素透明，请选择有颜色的像素")); return }
    const color = rgbToHex({ r, g, b })
    this.setColor(color)
    this.note(t("已取色 {color}", { color }))
    if (this.tool === 'picker') this.setTool('brush')
  }

  startStroke(point, brush, keyboard = false) {
    if(!writable(this.session)||brush.eraser&&this.session.layers[this.session.active].alphaLock&&!this.session.editMask){
      this.note(t('请先显示图层或解除锁定'))
      return false
    }
    if (brush.opacity === 0 || brush.flow === 0) { this.note(t('不透明度或流量为零。')); return false }
    this.strokeBrush = { ...brush }
    if(!brush.eraser&&['smudge','blend','blur'].includes(this.tool))this.strokeBrush.effect=this.tool
    this.smoothing=keyboard?0:this.paint.q('#paint-steady').valueAsNumber/100
    this.symmetry=this.paint.q('#paint-mirror').checked
    this.tilt=this.paint.q('#paint-tilt').checked
    this.pendingPoint=null
    this.skipSegment=false
    this.keyboardStroke = keyboard
    beginStroke(this.session,true)
    const origin = { ...this.session.original, canvasWidth:this.session.canvas.width }
    this.paintAt(point,null)
    this.cursor = this.last = this.rebasePoint(point, origin)
    this.updateButtons()
    this.requestRender()
  }

  paintAt(point,last){
    const s=this.session,b=this.strokeBrush
    if(!last)b.previous=null
    if(this.tilt&&point.type==='pen'&&!b.tip){
      b.tiltScale=1-.72*Math.min(1,Math.hypot(point.tiltX||0,point.tiltY||0)/75)
      b.tiltAngle=Math.atan2(point.tiltY||0,point.tiltX||0)-this.rotation*Math.PI/180
    }
    const origin={...s.original}
    const dab=(a,z)=>a?stampLine(s,a.x,a.y,z.x,z.y,a.p,z.p,b):stampAt(s,z.x,z.y,z.p,b)
    dab(last,point)
    if(this.symmetry&&!b.effect){
      const flip=p=>p&&({...p,x:2*s.pivot.x-p.x-s.original.x+origin.x,y:p.y+s.original.y-origin.y})
      const next=flip(point),old=s.sampledStroke
      s.sampledStroke=this.secondary||null
      if(Math.abs(next.x-point.x-s.original.x+origin.x)>.01)dab(flip(last),next)
      this.secondary=s.sampledStroke
      s.sampledStroke=old
    }
  }
  moveStroke(point,finish=false){
    const origin = { ...this.session.original, canvasWidth:this.session.canvas.width }
    const raw=point
    if(this.smoothing&&!finish&&!this.skipSegment&&!this.keyboardStroke){
      const distance=Math.hypot(point.x-this.last.x,point.y-this.last.y)
      const k=this.smoothing/(1+distance/50)
      point={...point}
      for(const key of ['x','y','p','tiltX','tiltY'])point[key]=(raw[key]||0)*(1-k)+(this.last[key]||0)*k
    }
    this.paintAt(point,this.skipSegment?null:this.last)
    this.skipSegment=false
    this.cursor = this.last = this.rebasePoint(point, origin)
    this.pendingPoint=point===raw?null:{...raw,x:raw.x+this.session.original.x-origin.x,y:raw.y+this.session.original.y-origin.y}
  }

  rebasePoint(point, origin) {
    const x = this.session.original.x - origin.x, y = this.session.original.y - origin.y
    if(this.paint.view)return point&&{...point,x:point.x+x,y:point.y+y}
    const dx=this.paint.mirror?this.session.canvas.width-origin.canvasWidth-x:x
    const shift = this.rotateDelta(dx * this.zoom, y * this.zoom)
    this.offset.x -= shift.x
    this.offset.y -= shift.y
    return point && { ...point, x: point.x + x, y: point.y + y }
  }

  finishStroke() {
    if (!this.last) return
    const keyboard = this.keyboardStroke
    if(this.pendingPoint&&!this.skipSegment)this.moveStroke(this.pendingPoint,true)
    this.secondary=null
    endStroke(this.session)
    this.last = null
    this.strokeBrush = null
    this.keyboardStroke = false
    this.refreshInfo(true)
    this.render()
    if (keyboard) this.note(t("连画完成"))
  }

  restoreStroke(restore) {
    const origin = { ...this.session.original, canvasWidth:this.session.canvas.width }
    if (!restore(this.session)) return
    this.cursor = this.rebasePoint(this.cursor, origin)
    this.refreshInfo()
    this.render()
  }

  updateButtons() {
    $('[data-act="undo"]', this.root).disabled = !!this.last || !this.session.history.length
    $('[data-act="redo"]', this.root).disabled = !!this.last || !this.session.redo.length
    $('[data-act="apply"]', this.root).disabled = !!this.last || !this.session.dirty
  }

  refreshInfo(strokeOnly=false) {
    if (!this.session || !this.info) return
    // Avoid a GPU readback for strokes whose accumulated bounds remain inside the original.
    const {used:u,original:o}=this.session
    const used=u.x>=o.x&&u.y>=o.y&&u.x+u.w<=o.x+o.w&&u.y+u.h<=o.y+o.h?o:usedBounds(this.session)
    const addL = Math.max(0, this.session.original.x - used.x)
    const addT = Math.max(0, this.session.original.y - used.y)
    const addR = Math.max(0, (used.x + used.w) - (this.session.original.x + this.session.original.w))
    const addB = Math.max(0, (used.y + used.h) - (this.session.original.y + this.session.original.h))
    const { mode, original, regionName, imageName } = this.session
    const kind = mode === 'dst' ? t("饥荒帧") : mode === 'image' ? t("独立图片") : t("图集切片")
    this.sub.textContent = `${regionName || imageName || ''} · ${kind}`
    this.info.textContent = t("原片 {width}×{height} · 应用 {width2}×{height2}", { width: original.w, height: original.h, width2: used.w, height2: used.h }) +
      (addL || addT || addR || addB ? t(" · 外扩 左 {addL} / 上 {addT} / 右 {addR} / 下 {addB}", { addL, addT, addR, addB }) : '')
    this.updateButtons()
    if(strokeOnly)this.paint.refreshThumbnail()
    else this.paint.refresh()
  }

  onKey(e) {
    if (!this.isOpen() || e.isComposing) return
    let key = e.key.toLowerCase()
    if (/^\p{Letter}$/u.test(key) && !/^[a-z]$/.test(key)) {
      if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase()
      else if (e.code === 'BracketLeft') key = '['
      else if (e.code === 'BracketRight') key = ']'
    }
    if(this.paint.popup&&key==='escape'){
      e.preventDefault();e.stopImmediatePropagation();this.paint.closePopup();return
    }
    const command = e.ctrlKey || e.metaKey
    const editingValue = e.target.matches?.('input[type=text], input[type=number], input[type=range], input[type=color], select')
    if (editingValue && command && (key === 'z' || key === 'y')) return
    if (key === 'escape' || (command && (key === 'z' || key === 'y'))) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (key === 'escape') this.cancel()
      else {
        if (this.keyboardStroke) this.finishStroke()
        this.action(e.shiftKey || key === 'y' ? 'redo' : 'undo')
      }
      return
    }
    if (e.target === this.display && key === 'alt' && !this.last) {
      this.pickHeld = true
      this.refreshCursor()
      return
    }
    if(command&&key==='d'&&!editingValue){
      e.preventDefault();e.stopImmediatePropagation();this.paint.action('deselect');return
    }
    if (command || e.altKey || editingValue) return
    if(key==='q'){e.preventDefault();this.paint.wheel();return}
    if(this.paint.keys[key]&&!TOOL_KEYS[key]){
      e.preventDefault();e.stopImmediatePropagation();this.setTool(this.paint.keys[key]);return
    }
    if (e.target === this.display && (ARROWS[e.key] || key === 'enter' || key === ' ')) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this.onCanvasKey(e)
      return
    }
    if (!TOOL_KEYS[key] && !['[', ']', '-', '+', '=', '0', 'r'].includes(key)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (this.last || this.pan) return
    if (key === '[' || key === ']') this.setSize(this.brush.size + (key === '[' ? -1 : 1) * (e.shiftKey ? 10 : 1))
    else if (TOOL_KEYS[key]) this.setTool(TOOL_KEYS[key])
    else if (key === 'r') this.action('rotate-reset')
    else this.action(key === '0' ? 'fit' : key === '-' ? 'zoom-out' : 'zoom-in')
  }

  onCanvasKey(e) {
    if (this.pointerId !== null || this.pan) return
    if (e.key === ' ') { if (!this.last) this.setSpace(true); return }
    const arrow = ARROWS[e.key]
    if (this.tool === 'hand' || this.spaceHeld) {
      if (arrow) this.panBy(-arrow[0] * 32, -arrow[1] * 32)
      return
    }
    if(['select','gradient','guide'].includes(this.tool))return
    const current = this.cursor || this.session.pivot
    const step = e.shiftKey ? 10 : 1
    const { width, height } = this.session.canvas
    const delta = arrow ? this.rotateDelta(arrow[0], arrow[1], true) : { x: 0, y: 0 }
    const point = {
      x: clamp(Math.floor(current.x) + Math.round(delta.x) * step + 0.5, 0.5, width - 0.5),
      y: clamp(Math.floor(current.y) + Math.round(delta.y) * step + 0.5, 0.5, height - 0.5),
      p: 1, type: 'keyboard',
    }
    if (arrow) {
      if (this.keyboardStroke) this.moveStroke(point)
      else this.cursor = point
      this.revealCursor()
      if (!e.repeat) this.announceCursor()
      if (this.keyboardStroke) this.requestRender()
      return
    }
    if (e.repeat) return
    if (this.tool === 'picker') {
      this.cursor = point
      this.pickColor(point)
    } else if (this.keyboardStroke) {
      this.finishStroke()
    } else {
      if (this.startStroke(point, this.brush, e.shiftKey) === false) return
      if (e.shiftKey) this.note(t("连画中，按方向键绘制，Enter 结束"))
      else this.finishStroke()
    }
    this.revealCursor()
  }

  announceCursor() {
    const { x, y } = this.session.original
    const column = Math.floor(this.cursor.x - x), row = Math.floor(this.cursor.y - y)
    $('#slice-key-coordinate', this.root).textContent = t("横坐标 {column}，纵坐标 {row}", { column, row })
  }

  revealCursor() {
    const p=this.paint.view?this.paint.view.toView(this.cursor):this.cursor
    if(!p)return
    const { x: sx, y: sy } = this.canvasToStage(p)
    const w = this.stage.clientWidth, h = this.stage.clientHeight
    this.panBy(clamp(sx, 12, Math.max(12, w - 12)) - sx, clamp(sy, 12, Math.max(12, h - 12)) - sy)
  }
}
