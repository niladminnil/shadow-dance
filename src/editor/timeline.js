// 骨匠 OSSA — 时间轴：摄影表（dopesheet）+ 曲线图
import { applyCurve, clamp, curveOf } from '../core/math.js'
import { ensureTrack, sampleMulti } from '../core/skeleton.js'
import { createTranslator, formatDecimal } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'

const t = createTranslator(editorMessages)

const LABEL_W = 178
const RULER_H = 22
const ROW_H = 19
const HEADER_KEY = 7

export class Timeline {
  constructor(state, canvas, opts = {}) {
    this.state = state
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.onMenu = opts.onMenu || (() => {})
    this.mode = 'dope'
    this.unit = 'time'
    this.scrollT = 0
    this.scrollY = 0
    this.pxPerSec = 260
    this.drag = null
    this.hoverKey = null
    this.rows = []
    this._bind()
    this.resize()
    window.addEventListener('resize', () => this.resize())
    state.on('keys', () => this.draw())
    state.on('time', () => this.draw())
    state.on('anim', () => { this.scrollT = 0; this.draw() })
    state.on('sel', () => this.draw())
    state.on('rebuild', () => this.draw())
  }

  resize() {
    const c = this.canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = c.parentElement.clientWidth, h = c.parentElement.clientHeight
    c.width = Math.max(1, Math.round(w * dpr))
    c.height = Math.max(1, Math.round(h * dpr))
    this.dpr = dpr
    this.w = w; this.h = h
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.draw()
  }

  // ---------------------------------------------------------------- 坐标
  t2x(t) { return LABEL_W + (t - this.scrollT) * this.pxPerSec }
  x2t(x) { return this.scrollT + (x - LABEL_W) / this.pxPerSec }
  rowY(i) { return RULER_H + i * ROW_H - this.scrollY }
  rowAt(y) { return Math.floor((y - RULER_H + this.scrollY) / ROW_H) }
  get frameRate() {
    const native = this.state.doc.animations?.[this.state.animName]?.dst?.fps
    const fps = Number.isFinite(native) && native > 0 ? native : Number(this.state.fps())
    return Number.isFinite(fps) && fps > 0 ? fps : 30
  }
  frameAt(time) { return Math.round(time * this.frameRate) }
  lastFrame(duration) { return duration > 0 ? Math.max(1, this.frameAt(duration)) : 0 }
  formatPosition(time, frame = this.frameAt(time)) {
    return this.unit === 'frames' ? t('{frame} 帧', { frame }) : t('{time} 秒', { time: fmt(time) })
  }
  get visibleRows() {
    const maxRows = Math.ceil((this.h - RULER_H) / ROW_H)
    return this.rows.slice(0, maxRows + 4)
  }

  // ---------------------------------------------------------------- 绘制
  draw() {
    const ctx = this.ctx
    const s = this.state
    const W = this.w, H = this.h
    this.rows = s.timelineRows()
    ctx.clearRect(0, 0, W, H)
    // 背景
    ctx.fillStyle = '#171c28'
    ctx.fillRect(0, 0, W, H)
    if (!s.animName) {
      ctx.fillStyle = '#99a8c0'
      ctx.font = '12px "Segoe UI", sans-serif'
      ctx.fillText(t("在「动画」面板新建动画"), 20, 40)
      return
    }
    const dur = s.duration()
    const ticks = this.rulerTicks()
    this.drawRuler(ctx, dur, ticks)
    if (this.mode === 'graph') {
      this.drawGraph(ctx, dur)
    } else {
      this.drawRows(ctx, dur)
    }
    this.drawPlayhead(ctx, dur)
    this.drawVerticalGrid(ctx, ticks)
    if (this.mode !== 'graph') {
      ctx.fillStyle = '#1b2231'
      ctx.fillRect(0, RULER_H, LABEL_W, H - RULER_H)
      this.drawLabels(ctx)
    }
  }

  rulerTicks() {
    const frames = this.unit === 'frames'
    const unitsPerSecond = frames ? this.frameRate : 1
    let step = 0.1
    if (frames) {
      const minStep = Math.max(1, 44 * unitsPerSecond / this.pxPerSec)
      const scale = 10 ** Math.floor(Math.log10(minStep))
      step = [1, 2, 5, 10].find((factor) => factor * scale >= minStep) * scale
    } else {
      while (step * this.pxPerSec < 44) step *= 2
      while (step * this.pxPerSec > 120) step /= 2
    }
    const end = this.x2t(this.w) * unitsPerSecond
    const first = Math.max(0, Math.ceil(this.scrollT * unitsPerSecond / step - 1e-6))
    const ticks = []
    for (let index = first; index * step <= end; index++) {
      const value = index * step
      ticks.push({ x: Math.round(this.t2x(value / unitsPerSecond)) + .5, label: frames ? String(value) : fmt(value) })
    }
    return ticks
  }

  drawRuler(ctx, dur, ticks) {
    const W = this.w
    ctx.save()
    ctx.fillStyle = '#222a3b'
    ctx.fillRect(0, 0, W, RULER_H)
    ctx.strokeStyle = '#333e55'
    ctx.beginPath(); ctx.moveTo(0, RULER_H + 0.5); ctx.lineTo(W, RULER_H + 0.5); ctx.stroke()
    const fps = this.frameRate
    ctx.font = '10px "Consolas", monospace'
    ctx.fillStyle = '#bec8db'
    ctx.fillText(t(this.unit === 'frames' ? '标尺（帧）' : '标尺（秒）'), 10, 14)
    const endT = this.x2t(W)
    ctx.strokeStyle = '#586586'
    for (const { x, label } of ticks) {
      ctx.beginPath(); ctx.moveTo(x, RULER_H - 8); ctx.lineTo(x, RULER_H); ctx.stroke()
      ctx.fillText(label, x + 2, 10)
    }
    // 帧刻度
    if (fps && this.pxPerSec / fps > 4) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)'
      for (let f = Math.ceil(this.scrollT * fps); f / fps <= endT; f++) {
        const x = Math.round(this.t2x(f / fps)) + 0.5
        if (x < LABEL_W) continue
        ctx.beginPath(); ctx.moveTo(x, RULER_H - 3); ctx.lineTo(x, RULER_H); ctx.stroke()
      }
    }
    // 时长标记
    if (dur > 0) {
      const x = this.t2x(dur)
      ctx.strokeStyle = 'rgba(255,211,141,0.65)'
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.h); ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([])
    }
    ctx.restore()
  }

  drawRows(ctx, dur) {
    const s = this.state
    const W = this.w
    const rows = this.rows
    ctx.save()
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowY(i)
      if (y > this.h || y + ROW_H < RULER_H) continue
      const r = rows[i]
      const isHead = r.kind.endsWith('Head') || r.kind === 'drawOrder' || r.kind === 'events'
      ctx.fillStyle = isHead ? '#222a3b' : (i % 2 ? '#1b2130' : '#171c28')
      ctx.fillRect(LABEL_W, y, W - LABEL_W, ROW_H)
      if (isHead) {
        ctx.strokeStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath(); ctx.moveTo(LABEL_W, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke()
      }
    }
    // 关键帧
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowY(i)
      if (y > this.h || y + ROW_H < RULER_H) continue
      const r = rows[i]
      if (!r.keys) continue
      const cy = y + ROW_H / 2
      for (const k of r.keys) {
        const x = this.t2x(k.time || 0)
        if (x < LABEL_W - 8 || x > W + 8) continue
        const sel = s.sel.keys.some((sk) => sk.group === groupOf(r) && sk.name === r.name && sk.track === r.track && Math.abs(sk.time - (k.time || 0)) < 1e-4)
        this.drawKey(ctx, x, cy, sel, k, r)
      }
      // 连接线
      if (r.keys.length > 1 && r.kind !== 'deform') {
        ctx.strokeStyle = 'rgba(150,170,190,0.18)'
        ctx.beginPath()
        const y0 = y + ROW_H / 2
        ctx.moveTo(this.t2x(r.keys[0].time || 0), y0)
        ctx.lineTo(this.t2x(r.keys[r.keys.length - 1].time || 0), y0)
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  drawKey(ctx, x, y, selected, key, row) {
    const stepped = curveOf(key, 0) === 'stepped'
    ctx.save()
    ctx.translate(x, y)
    ctx.beginPath()
    if (stepped) { ctx.rect(-3.5, -3.5, 7, 7) }
    else { ctx.moveTo(0, -4.6); ctx.lineTo(4.6, 0); ctx.lineTo(0, 4.6); ctx.lineTo(-4.6, 0); ctx.closePath() }
    ctx.fillStyle = selected ? '#ffd38d' : '#ad99ff'
    ctx.fill()
    ctx.strokeStyle = 'rgba(0,0,0,.65)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  drawVerticalGrid(ctx, ticks) {
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.035)'
    ctx.beginPath()
    for (const { x } of ticks) {
      ctx.moveTo(x, RULER_H); ctx.lineTo(x, this.h)
    }
    ctx.stroke()
    ctx.restore()
  }

  drawPlayhead(ctx, dur) {
    const s = this.state
    const x = this.t2x(s.time)
    if (x < LABEL_W) return
    ctx.save()
    ctx.strokeStyle = '#ffd38d'
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, this.h); ctx.stroke()
    ctx.fillStyle = '#ffd38d'
    ctx.beginPath()
    ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 7); ctx.closePath(); ctx.fill()
    ctx.font = '10px "Consolas", monospace'
    ctx.fillStyle = '#111723'
    const label = this.formatPosition(s.time, s.time === dur ? this.lastFrame(dur) : this.frameAt(s.time))
    const tw = ctx.measureText(label).width
    ctx.fillStyle = '#ffd38d'
    ctx.fillRect(x + 2, 1, tw + 6, 12)
    ctx.fillStyle = '#111723'
    ctx.fillText(label, x + 5, 10)
    ctx.restore()
  }

  drawLabels(ctx) {
    const rows = this.rows
    const s = this.state
    ctx.save()
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowY(i)
      if (y > this.h || y + ROW_H < RULER_H) continue
      const r = rows[i]
      const isHead = r.kind.endsWith('Head') || r.kind === 'drawOrder' || r.kind === 'events'
      if (isHead) {
        ctx.fillStyle = '#273146'
        ctx.fillRect(0, y, LABEL_W, ROW_H)
      }
      const indent = (r.indent || 0) * 12 + 8
      ctx.font = isHead ? '11px "Segoe UI", sans-serif' : '10.5px "Segoe UI", sans-serif'
      ctx.fillStyle = isHead ? '#edf0f8' : '#bec8db'
      ctx.fillText(clipText(ctx, r.label, LABEL_W - indent - 10), indent, y + ROW_H - 5.5)
      if (isHead) {
        ctx.fillStyle = 'rgba(255,255,255,.06)'
        ctx.fillRect(0, y + ROW_H - 1, LABEL_W, 1)
      }
    }
    // 分隔线
    ctx.strokeStyle = '#333e55'
    ctx.beginPath(); ctx.moveTo(LABEL_W + 0.5, 0); ctx.lineTo(LABEL_W + 0.5, this.h); ctx.stroke()
    // 标签列标题
    ctx.fillStyle = '#222a3b'
    ctx.fillRect(0, 0, LABEL_W, RULER_H)
    ctx.fillStyle = '#bec8db'
    ctx.font = '10px "Segoe UI", sans-serif'
    const count = t('{count} 行', { count: rows.length })
    const titleWidth = LABEL_W - 22 - ctx.measureText(count).width
    ctx.fillText(clipText(ctx, t('骨骼 / 插槽 · 通道'), titleWidth), 8, 14)
    ctx.fillStyle = '#99a8c0'
    ctx.textAlign = 'right'
    ctx.fillText(count, LABEL_W - 8, 14)
    ctx.restore()
    void s
  }

  // ---------------------------------------------------------------- 曲线图
  drawGraph(ctx, dur) {
    const s = this.state
    const anim = s.doc.animations[s.animName]
    const area = { x: LABEL_W + 54, y: RULER_H + 16, w: this.w - LABEL_W - 54, h: this.h - RULER_H - 26 }
    const boneName = s.sel.bone || (anim && Object.keys(anim.bones || {})[0])
    const tracks = (anim && anim.bones && anim.bones[boneName]) || {}
    const defs = { rotate: ['angle', 0], translate: ['x', 0], scale: ['x', 1], shear: ['x', 0] }
    const colors = { rotate: '#ff9f6b', translate: '#6bd0ff', scale: '#9ee86b', shear: '#d79fff' }
    const labels = { rotate: t("旋转"), translate: t("平移 X"), scale: t("缩放 X"), shear: t("剪切 X") }
    const list = []
    for (const t of ['rotate', 'translate', 'scale', 'shear']) {
      const keys = tracks[t]
      if (!keys || !keys.length) continue
      const [prop, def] = defs[t]
      let mn = Infinity, mx = -Infinity
      for (const k of keys) {
        const v = k[prop] == null ? def : k[prop]
        mn = Math.min(mn, v); mx = Math.max(mx, v)
      }
      if (!Number.isFinite(mn)) { mn = def; mx = def }
      if (mx - mn < 1e-4) { mn -= 1; mx += 1 }
      const pad = (mx - mn) * 0.18
      list.push({ track: t, prop, def, keys, color: colors[t], label: labels[t], min: mn - pad, max: mx + pad })
    }
    this.graph = { list, area, boneName }

    // 背景与图例
    ctx.save()
    ctx.fillStyle = '#1b2231'
    ctx.fillRect(0, RULER_H, LABEL_W, this.h - RULER_H)
    ctx.fillStyle = '#edf0f8'
    ctx.font = '12px "Segoe UI", sans-serif'
    ctx.fillText(boneName ? t("曲线：{value}", { value: boneName }) : t("曲线"), 10, RULER_H + 20)
    ctx.font = '10.5px "Segoe UI", sans-serif'
    ctx.fillStyle = '#99a8c0'
    ctx.fillText(t("拖动关键帧改值/时间，右键改缓动"), 10, RULER_H + 36)
    if (!list.length) {
      ctx.fillStyle = '#99a8c0'
      ctx.fillText(t("（这根骨骼在当前动画里还没有曲线）"), LABEL_W + 20, RULER_H + 40)
      ctx.restore()
      return
    }
    ctx.fillStyle = 'rgba(0,0,0,.18)'
    ctx.fillRect(area.x, area.y, area.w, area.h)
    // 网格与 0 轴
    ctx.strokeStyle = 'rgba(255,255,255,.06)'
    ctx.beginPath()
    for (let i = 0; i <= 4; i++) {
      const y = area.y + (area.h * i) / 4
      ctx.moveTo(area.x, y); ctx.lineTo(area.x + area.w, y)
    }
    ctx.stroke()

    for (const tr of list) {
      const toY = (v) => area.y + area.h - ((v - tr.min) / (tr.max - tr.min)) * area.h
      // 曲线
      ctx.strokeStyle = tr.color
      ctx.lineWidth = 1.6
      ctx.beginPath()
      const stepPx = 3
      let first = true
      for (let x = area.x; x <= area.x + area.w; x += stepPx) {
        const t = this.x2t(x)
        const v = sampleMulti(tr.keys, t, [tr.prop], [tr.def])[0]
        const y = toY(v)
        if (first) { ctx.moveTo(x, y); first = false } else ctx.lineTo(x, y)
      }
      ctx.stroke()
      // 关键帧
      for (const k of tr.keys) {
        const x = this.t2x(k.time || 0)
        if (x < area.x - 6 || x > area.x + area.w + 6) continue
        const v = k[tr.prop] == null ? tr.def : k[tr.prop]
        const y = toY(v)
        const sel = s.sel.keys.some((sk) => sk.group === 'bone' && sk.name === boneName && sk.track === tr.track && Math.abs(sk.time - (k.time || 0)) < 1e-4)
        ctx.beginPath()
        ctx.arc(x, y, sel ? 5 : 3.5, 0, Math.PI * 2)
        ctx.fillStyle = sel ? '#ffd38d' : tr.color
        ctx.fill()
        ctx.strokeStyle = 'rgba(0,0,0,.6)'
        ctx.lineWidth = 1
        ctx.stroke()
        // 数值
        if (sel) {
          ctx.fillStyle = '#ffd38d'
          ctx.font = '10px "Consolas", monospace'
          ctx.fillText(String(Math.round(v * 100) / 100), x + 7, y - 6)
        }
      }
      // 图例
      ctx.fillStyle = tr.color
      ctx.fillRect(10, RULER_H + 48 + list.indexOf(tr) * 18, 8, 8)
      ctx.fillStyle = '#edf0f8'
      ctx.font = '10.5px "Segoe UI", sans-serif'
      ctx.fillText(tr.label, 24, RULER_H + 56 + list.indexOf(tr) * 18)
      ctx.fillStyle = '#99a8c0'
      ctx.fillText(`${fmt(tr.min)} ~ ${fmt(tr.max)}`, 24, RULER_H + 68 + list.indexOf(tr) * 18)
    }
    ctx.restore()
    void dur
  }

  graphHit(px, py) {
    if (!this.graph) return null
    const { list, area, boneName } = this.graph
    for (const tr of list) {
      const toY = (v) => area.y + area.h - ((v - tr.min) / (tr.max - tr.min)) * area.h
      for (const k of tr.keys) {
        const x = this.t2x(k.time || 0)
        const v = k[tr.prop] == null ? tr.def : k[tr.prop]
        const y = toY(v)
        if (Math.hypot(px - x, py - y) <= 8) return { tr, key: k, boneName }
      }
    }
    return null
  }

  // ---------------------------------------------------------------- 命中
  hitKey(px, py) {
    const idx = this.rowAt(py)
    if (idx < 0 || idx >= this.rows.length) return null
    const r = this.rows[idx]
    if (!r.keys) return null
    const y = this.rowY(idx) + ROW_H / 2
    if (Math.abs(py - y) > 8) return null
    for (const k of r.keys) {
      if (Math.abs(this.t2x(k.time || 0) - px) <= 6) return { row: r, key: k, rowIndex: idx }
    }
    return null
  }

  selectedKeyRefs() {
    const s = this.state
    return s.sel.keys || []
  }

  // ---------------------------------------------------------------- 交互
  _bind() {
    const c = this.canvas
    c.addEventListener('mousedown', (e) => this.onDown(e))
    window.addEventListener('mousemove', (e) => this.onMove(e))
    window.addEventListener('mouseup', (e) => this.onUp(e))
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    c.addEventListener('dblclick', (e) => this.onDblClick(e))
    c.addEventListener('contextmenu', (e) => { e.preventDefault(); this.onContext(e) })
  }

  local(e) {
    const r = this.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  snapTime(t, e) {
    if (e && e.altKey) return t
    const step = 1 / this.frameRate
    return Math.round(t / step) * step
  }

  onDown(e) {
    const p = this.local(e)
    const s = this.state
    if (p.y < RULER_H) {
      this.drag = { type: 'scrub' }
      s.setTime(clamp(this.snapTime(this.x2t(p.x), e), 0, Math.max(s.duration(), 0)), { noApply: false })
      this.draw()
      return
    }
    if (this.mode === 'graph' && p.x > LABEL_W && p.y > RULER_H) {
      const hit = this.graphHit(p.x, p.y)
      if (hit) {
        const ref = { group: 'bone', name: hit.boneName, track: hit.tr.track, time: hit.key.time || 0 }
        s.sel.keys = [ref]
        s.setTime(hit.key.time || 0)
        s.beginEdit("调整曲线关键帧")
        this.drag = { type: 'gkey', hit, snapshot: true, startT: this.x2t(p.x), startY: p.y, startV: hit.key[hit.tr.prop] == null ? hit.tr.def : hit.key[hit.tr.prop] }
        s.emit('sel')
        this.draw()
      } else {
        this.drag = { type: 'scrub' }
        s.setTime(clamp(this.snapTime(this.x2t(p.x), e), 0, Math.max(s.duration(), 0)))
      }
      return
    }
    if (p.x < LABEL_W) {
      const idx = this.rowAt(p.y)
      const r = this.rows[idx]
      if (r) {
        if (r.kind === 'bone' || r.kind === 'boneHead') s.selectBone(r.name)
        else if (r.kind.startsWith('slot') || r.kind === 'deform') s.selectSlot(r.name)
        s.emit('sel')
      }
      return
    }
    const hit = this.hitKey(p.x, p.y)
    if (hit) {
      const ref = { group: groupOf(hit.row), name: hit.row.name, track: hit.row.track, time: hit.key.time || 0 }
      const exists = s.sel.keys.some((k) => k.group === ref.group && k.name === ref.name && k.track === ref.track && Math.abs(k.time - ref.time) < 1e-4)
      if (e.shiftKey || e.ctrlKey) {
        if (exists) s.sel.keys = s.sel.keys.filter((k) => !(k.group === ref.group && k.name === ref.name && k.track === ref.track && Math.abs(k.time - ref.time) < 1e-4))
        else s.sel.keys = [...s.sel.keys, ref]
      } else if (!exists) {
        s.sel.keys = [ref]
      }
      s.setTime(hit.key.time || 0)
      this.drag = { type: 'key', refs: s.sel.keys.slice(), startT: this.x2t(p.x), moved: false }
      s.emit('sel')
      this.draw()
      return
    }
    // 空白：拖动播放头
    this.drag = { type: 'scrub' }
    s.setTime(clamp(this.snapTime(this.x2t(p.x), e), 0, Math.max(s.duration(), 0)))
    this.draw()
  }

  onMove(e) {
    const p = this.local(e)
    const s = this.state
    const d = this.drag
    if (d && d.type === 'scrub') {
      s.setTime(clamp(this.snapTime(this.x2t(p.x), e), 0, Math.max(s.duration(), 0)))
      this.autoScroll(p.x)
      this.draw()
      return
    }
    if (d && d.type === 'gkey') {
      const { tr, key, boneName } = d.hit
      const area = this.graph.area
      const dt = this.x2t(p.x) - d.startT
      if (Math.abs(dt) > 1e-4) key.time = Math.max(0, this.snapTime((key.time || 0) + dt, e))
      d.startT = this.x2t(p.x)
      const dv = ((d.startY - p.y) / area.h) * (tr.max - tr.min)
      const v = round4(d.startV + dv * 0.999)
      key[tr.prop] = v
      const anim = s.doc.animations[s.animName]
      if (anim && anim.bones[boneName] && anim.bones[boneName][tr.track]) anim.bones[boneName][tr.track].sort((a, b) => (a.time || 0) - (b.time || 0))
      s.applyPose()
      s.emit('keys')
      this.draw()
      return
    }
    if (d && d.type === 'key') {
      const dt = this.x2t(p.x) - d.startT
      if (Math.abs(dt) > 1e-4) d.moved = true
      const anim = s.doc.animations[s.animName]
      if (!anim) return
      if (!d.snapshot) {
        s.beginEdit("移动关键帧")
        d.snapshot = true
      }
      for (const ref of d.refs) {
        const keys = keysFor(anim, ref, s)
        const k = keys.find((x) => Math.abs((x.time || 0) - ref.time) < 1e-4)
        if (!k) continue
        k.time = Math.max(0, this.snapTime(ref.time + dt, e))
      }
      for (const ref of d.refs) {
        const keys = keysFor(anim, ref, s)
        keys.sort((a, b) => (a.time || 0) - (b.time || 0))
      }
      s.applyPose()
      s.emit('keys')
      this.draw()
      return
    }
    // hover 光标
    const hit = this.hitKey(p.x, p.y)
    this.canvas.style.cursor = p.x < LABEL_W ? 'default' : hit ? 'ew-resize' : p.y < RULER_H ? 'col-resize' : 'text'
  }

  onUp() {
    if (this.drag && this.drag.snapshot) this.state.endEdit()
    this.drag = null
  }

  onWheel(e) {
    e.preventDefault()
    const p = this.local(e)
    if (e.ctrlKey || e.metaKey) {
      const tAt = this.x2t(p.x)
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15
      this.pxPerSec = clamp(this.pxPerSec * f, 20, 4000)
      this.scrollT = Math.max(0, tAt - (p.x - LABEL_W) / this.pxPerSec)
    } else if (e.shiftKey) {
      this.scrollT = Math.max(0, this.scrollT - e.deltaY / this.pxPerSec)
    } else {
      const maxScroll = Math.max(0, this.rows.length * ROW_H - (this.h - RULER_H))
      this.scrollY = clamp(this.scrollY + e.deltaY, 0, maxScroll)
    }
    this.draw()
  }

  autoScroll(x) {
    if (x > this.w - 30) this.scrollT += 0.02
    else if (x < LABEL_W + 10) this.scrollT = Math.max(0, this.scrollT - 0.02)
  }

  onDblClick(e) {
    const p = this.local(e)
    const idx = this.rowAt(p.y)
    const r = this.rows[idx]
    if (!r || p.x < LABEL_W) return
    const s = this.state
    const t = this.snapTime(this.x2t(p.x), e)
    if (r.kind === 'bone' && r.name) {
      s.beginEdit("插入关键帧")
      s.keyBoneField(r.name, trackToField(r.track), t)
      s.keyBoneField(r.name, trackToField(r.track) === 'x' ? 'y' : r.track === 'rotate' ? 'rotation' : trackToField(r.track), t)
      s.endEdit()
      s.applyPose()
      s.emit('keys')
    } else if (r.kind === 'slotHead' || r.kind === 'slot') {
      s.beginEdit("插入附件关键帧")
      const slot = s.skel.slotByName.get(r.name)
      if (slot) {
        const keys = ensureTrack(s.doc.animations[s.animName], 'slots', r.name, 'attachment')
        if (!keys.some((k) => Math.abs((k.time || 0) - t) < 1e-4)) {
          keys.push({ time: t, name: slot.attachmentName })
          keys.sort((a, b) => a.time - b.time)
        }
      }
      s.endEdit()
      s.emit('keys')
    }
  }

  onContext(e) {
    const p = this.local(e)
    const s = this.state
    const hit = this.hitKey(p.x, p.y)
    const items = []
    items.push({ label: t("全选关键帧"), shortcut: 'Ctrl+A', action: () => { const n = s.selectAllKeys(); this.draw(); s.emit('toast', { text: t("已选中 {count} 个关键帧", { count: n }) }) } })
    items.push({ label: t("复制关键帧"), shortcut: 'Ctrl+C', action: () => { const n = s.copyKeys(); s.emit('toast', { text: n ? t("已复制 {count} 个关键帧", { count: n }) : t("没有选中关键帧"), type: n ? 'ok' : 'err' }) } })
    items.push({ label: t("粘贴到 {position}", { position: this.formatPosition(s.time) }), shortcut: 'Ctrl+V', action: () => { const n = s.pasteKeys(s.time); if (n) this.draw(); s.emit('toast', { text: n ? t("已粘贴 {count} 个关键帧", { count: n }) : t("剪贴板为空"), type: n ? 'ok' : 'err' }) } })
    items.push({ sep: true })
    if (hit) {
      if (!s.sel.keys.length) s.sel.keys = [{ group: groupOf(hit.row), name: hit.row.name, track: hit.row.track, time: hit.key.time || 0 }]
      items.push({ label: t("删除关键帧"), danger: true, action: () => s.deleteSelectedKeys() })
      items.push({ sep: true })
      for (const [label, curve] of [[t("线性"), null], [t("阶梯"), 'stepped'], [t("缓入缓出"), [0.25, 0, 0.75, 1]], [t("缓入"), [0.42, 0, 1, 1]], [t("缓出"), [0, 0, 0.58, 1]]]) {
        items.push({
          label: t("曲线：") + label,
          action: () => {
            s.beginEdit("修改曲线")
            const anim = s.doc.animations[s.animName]
            for (const ref of s.sel.keys) {
              const keys = keysFor(anim, ref, s)
              const k = keys.find((x) => Math.abs((x.time || 0) - ref.time) < 1e-4)
              if (!k) continue
              if (curve == null) delete k.curve
              else k.curve = curve
            }
            s.endEdit()
            s.applyPose()
            s.emit('keys')
          },
        })
      }
    } else {
      const idx = this.rowAt(p.y)
      const r = this.rows[idx]
      if (r && r.kind === 'bone') {
        items.push({ label: t("在 {position} 打帧", { position: this.formatPosition(this.snapTime(this.x2t(p.x), e)) }), action: () => { s.setTime(this.snapTime(this.x2t(p.x), e)); s.keySelection(s.time) } })
      }
      items.push({ label: t("时间轴适配"), action: () => { this.scrollT = 0; this.pxPerSec = Math.max(60, (this.w - LABEL_W) / Math.max(0.5, s.duration() || 1)); this.draw() } })
    }
    this.onMenu(items, e.clientX, e.clientY)
  }
}

function groupOf(row) {
  if (row.kind === 'bone') return 'bone'
  if (row.kind === 'slot') return 'slot'
  if (row.kind === 'deform') return 'deform'
  if (row.kind === 'drawOrder') return 'drawOrder'
  if (row.kind === 'events') return 'events'
  return 'other'
}

function keysFor(anim, ref, state) {
  if (ref.group === 'bone') return ((anim.bones || {})[ref.name] || {})[ref.track] || []
  if (ref.group === 'slot') return ((anim.slots || {})[ref.name] || {})[ref.track] || []
  if (ref.group === 'deform') {
    for (const skin of Object.values(anim.deform || {})) {
      if (skin[ref.name] && skin[ref.name][ref.track]) return skin[ref.name][ref.track]
    }
  }
  if (ref.group === 'drawOrder') return anim.drawOrder || []
  if (ref.group === 'events') return anim.events || []
  return []
}

function trackToField(track) {
  return { rotate: 'rotation', translate: 'x', scale: 'scaleX', shear: 'shearX' }[track] || 'rotation'
}

function fmt(t) { return formatDecimal(Math.round(t * 1000) / 1000) }
function round4(v) { return Math.round(v * 10000) / 10000 }
function clipText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text
  let s = text
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1)
  return s + '…'
}
