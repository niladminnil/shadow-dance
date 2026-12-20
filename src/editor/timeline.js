// 骨匠 OSSA — 时间轴：摄影表（dopesheet）+ 曲线图
import { clamp, curveOf } from '../core/math.js'
import { ensureTrack } from '../core/skeleton.js'
import { editorPalette } from './theme-palette.js'
import { boneProperty, propertyTracks, curveChannels, keyRef, sameKey, plotCurve, setHandle } from './curves.js'
import { createTranslator, formatDecimal, onLocaleChange } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { timelineWorkflowMessages } from '../i18n/timeline-workflow.js'

const t = createTranslator(editorMessages)
const workflowText = createTranslator(timelineWorkflowMessages)

const LABEL_W = 178
const RULER_H = 22
const ROW_H = 19
const HEADER_KEY = 7
const TIME_EPSILON = 1e-6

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
    state.on('inspect-channel',prop=>this.inspectChannel(prop))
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
  get keyframeScope() {
    const selection = this.state.sel
    const kind = selection.activeObject
    return kind && selection[kind] ? { kind, name: selection[kind] } : null
  }

  bindKeyframeNavigation(previousButton, nextButton, label) {
    this.keyframeNavigation = { previousButton, nextButton, label }
    previousButton.addEventListener('click', () => this.jumpToKeyframe(-1))
    nextButton.addEventListener('click', () => this.jumpToKeyframe(1))
    for (const event of ['anim', 'doc', 'keys', 'rebuild', 'sel']) {
      this.state.on(event, () => this.refreshKeyframeNavigation())
    }
    this.state.on('time', () => this.updateKeyframeNavigation())
    onLocaleChange(() => this.updateKeyframeNavigation())
    this.refreshKeyframeNavigation()
  }

  refreshKeyframeNavigation() {
    const scope = this.keyframeScope
    const times = new Set()
    const duration = this.state.duration()
    for (const row of this.state.timelineRows({ allBones: !scope || scope.kind !== 'bone' })) {
      if (scope && !matchesObject(row, scope)) continue
      for (const key of row.keys || []) {
        const time = key.time ?? 0
        if (Number.isFinite(time) && time >= 0) times.add(Math.min(duration, time))
      }
    }
    this.keyframeTimes = [...times].sort((a, b) => a - b)
    this.updateKeyframeNavigation()
  }

  adjacentKeyframe(direction) {
    const times = this.keyframeTimes || []
    const previous = direction < 0
    const threshold = this.state.time + direction * TIME_EPSILON
    let start = 0
    let end = times.length
    while (start < end) {
      const middle = Math.floor((start + end) / 2)
      const pastKey = previous ? times[middle] < threshold : times[middle] <= threshold
      if (pastKey) start = middle + 1
      else end = middle
    }
    return times[previous ? start - 1 : start]
  }

  updateKeyframeNavigation() {
    if (!this.keyframeNavigation) return
    const { previousButton, nextButton, label } = this.keyframeNavigation
    const scope = this.keyframeScope
    const scopeLabel = scope
      ? workflowText(scope.kind === 'bone' ? '骨骼 {name}' : '插槽 {name}', scope)
      : workflowText('整个动画')
    const groupLabel = workflowText('关键帧')
    if (label.textContent !== groupLabel) label.textContent = groupLabel
    for (const [button, direction, nameKey, shortcutKey, unavailableKey] of [
      [previousButton, -1, '上一个关键帧', 'Page Up', '没有更早的关键帧'],
      [nextButton, 1, '下一个关键帧', 'Page Down', '没有更晚的关键帧'],
    ]) {
      const time = this.adjacentKeyframe(direction)
      const name = workflowText(nameKey)
      const detail = time == null ? workflowText(unavailableKey) : this.formatPosition(time)
      const title = `${name} (${workflowText(shortcutKey)}) · ${scopeLabel} · ${detail}`
      const accessibleName = name + ' · ' + scopeLabel
      if (button.getAttribute('aria-label') !== accessibleName) button.setAttribute('aria-label', accessibleName)
      const disabled = String(time == null)
      if (button.getAttribute('aria-disabled') !== disabled) button.setAttribute('aria-disabled', disabled)
      if (button.title !== title) button.title = title
    }
  }

  jumpToKeyframe(direction) {
    const time = this.adjacentKeyframe(direction)
    if (time == null) return false
    this.revealTime(time)
    return true
  }

  revealTime(time) {
    const width = Math.max(0, this.w - LABEL_W)
    const margin = Math.min(26, width / 4)
    const x = this.t2x(time)
    if (x < LABEL_W + margin) this.scrollT = Math.max(0, time - margin / this.pxPerSec)
    if (x > this.w - margin) this.scrollT = Math.max(0, time - (width - margin) / this.pxPerSec)
    if (this.state.playing) this.state.setPlaying(false)
    this.state.setTime(time)
  }

  inspectChannel(prop) {
    const s = this.state, name = s.sel.bone
    const field = propertyTracks(s.doc.animations[s.animName]?.bones?.[name]).get(prop)
    if (!field) return
    const {track,channel,keys} = field
    const time = k => k.time || 0
    const nearest = keys.reduce((a,b) => Math.abs(time(a)-s.time) <= Math.abs(time(b)-s.time) ? a : b)
    const row = {kind:'bone',name,track}
    s.sel.keys = [keyRef(row,nearest)]
    this.revealTime(time(nearest))
    this.focusChannel(row,channel)
    document.getElementById('btn-mode-graph').click()
    const index = this.graph.channels.findIndex(c=>c.id === this.activeChannel)
    this.channelScroll = Math.max(0,index-this.graph.len+1)
    this.draw()
  }

  focusChannel(row,channel=0) {
    const s = this.state
    this.activeChannel = JSON.stringify([row.kind,row.name,row.track,channel])
    if (row.kind === 'bone') {
      s.channelFocus = {anim:s.animName,name:row.name,track:row.track,prop:boneProperty(row.track,channel)}
      const tracks = s.doc.animations[s.animName]?.bones?.[row.name] || {}
      const index = 1 + Object.keys(tracks).filter(name=>Array.isArray(tracks[name]) && tracks[name].length).indexOf(row.track)
      if (index > 0 && (this.rowY(index)<RULER_H || this.rowY(index)+ROW_H>this.h)) {
        this.scrollY = Math.max(0,(index+1)*ROW_H-this.h+RULER_H)
      }
      s.selectBone(row.name)
    } else if (row.kind==='slot') s.selectSlot(row.name)
  }

  fitDurationScale() {
    const width = Math.max(1, this.w - LABEL_W)
    const usable = width - Math.min(24, width / 8)
    return Math.min(4000, usable / Math.max(0.5, this.state.duration() || 1))
  }

  fitDuration() {
    this.scrollT = 0
    this.pxPerSec = this.fitDurationScale()
    this.draw()
  }

  get visibleRows() {
    const maxRows = Math.ceil((this.h - RULER_H) / ROW_H)
    return this.rows.slice(0, maxRows + 4)
  }

  // ---------------------------------------------------------------- 绘制
  draw() {
    const colors = this.colors = editorPalette().timeline
    const ctx = this.ctx
    const s = this.state
    const W = this.w, H = this.h
    this.rows = s.timelineRows()
    ctx.clearRect(0, 0, W, H)
    // 背景
    ctx.fillStyle = colors.surface
    ctx.fillRect(0, 0, W, H)
    if (!s.animName) {
      ctx.fillStyle = colors.muted
      ctx.font = '12px "Segoe UI", sans-serif'
      ctx.fillText(t("在「动画」面板新建动画"), 20, 40)
      return
    }
    const dur = s.duration()
    const ticks = this.rulerTicks()
    const playhead = this.drawRuler(ctx, dur, ticks)
    if (this.mode === 'graph') {
      this.drawGraph(ctx, dur)
    } else {
      this.drawRows(ctx, dur)
    }
    if (playhead) this.drawPlayhead(ctx, playhead)
    this.drawVerticalGrid(ctx, ticks)
    if (this.mode !== 'graph') {
      ctx.fillStyle = colors.sidebar
      ctx.fillRect(0, RULER_H, LABEL_W, H - RULER_H)
      this.drawLabels(ctx)
      const d=this.drag
      if (d?.type==='box') {
        ctx.fillStyle=colors.marquee
        ctx.strokeStyle=colors.emphasis
        ctx.fillRect(d.x,d.y,d.x2-d.x,d.y2-d.y)
        ctx.strokeRect(d.x,d.y,d.x2-d.x,d.y2-d.y)
      }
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
    const colors = this.colors
    const W = this.w
    ctx.save()
    ctx.fillStyle = colors.group
    ctx.fillRect(0, 0, W, RULER_H)
    ctx.strokeStyle = colors.divider
    ctx.beginPath(); ctx.moveTo(0, RULER_H + 0.5); ctx.lineTo(W, RULER_H + 0.5); ctx.stroke()
    const fps = this.frameRate
    ctx.font = '10px "Consolas", monospace'
    ctx.fillStyle = colors.text
    ctx.fillText(t(this.unit === 'frames' ? '标尺（帧）' : '标尺（秒）'), 10, 14)
    const endT = this.x2t(W)
    // Measure once in the ruler typeface. A localized frame/time label can
    // extend over either neighboring tick, especially at the end of a clip.
    const cursor = this.t2x(this.state.time)
    let playhead
    if (cursor >= LABEL_W && cursor <= W) {
      const time = this.state.time
      const label = this.formatPosition(time, time === dur ? this.lastFrame(dur) : this.frameAt(time))
      const width = ctx.measureText(label).width + (colors.badgeRadius ? 12 : 6)
      const left = clamp(colors.badgeRadius ? cursor - width / 2 : cursor + 2, LABEL_W, Math.max(LABEL_W, W - width))
      playhead = { x: cursor, label, left, width }
    }
    ctx.strokeStyle = colors.tick
    for (const { x, label } of ticks) {
      ctx.beginPath(); ctx.moveTo(x, RULER_H - 8); ctx.lineTo(x, RULER_H); ctx.stroke()
      if (colors.badgeRadius && playhead && x < playhead.left + playhead.width + 3 &&
          x + ctx.measureText(label).width + 5 > playhead.left) continue
      ctx.fillText(label, x + 2, 10)
    }
    // 帧刻度
    if (fps && this.pxPerSec / fps > 4) {
      ctx.strokeStyle = colors.minor
      for (let f = Math.ceil(this.scrollT * fps); f / fps <= endT; f++) {
        const x = Math.round(this.t2x(f / fps)) + 0.5
        if (x < LABEL_W) continue
        ctx.beginPath(); ctx.moveTo(x, RULER_H - 3); ctx.lineTo(x, RULER_H); ctx.stroke()
      }
    }
    // 时长标记
    if (dur > 0) {
      const x = this.t2x(dur)
      ctx.strokeStyle = colors.duration
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.h); ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([])
    }
    ctx.restore()
    return playhead
  }

  drawRows(ctx, dur) {
    const colors = this.colors
    const s = this.state
    const W = this.w
    const rows = this.rows
    ctx.save()
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowY(i)
      if (y > this.h || y + ROW_H < RULER_H) continue
      const r = rows[i]
      const isHead = r.kind.endsWith('Head') || r.kind === 'drawOrder' || r.kind === 'events'
      const f = s.channelFocus
      const active = r.kind === 'bone' && f?.anim === s.animName && f.name === r.name && f.track === r.track && this.keyframeScope?.kind === 'bone'
      ctx.fillStyle = active ? colors.curveSelection : isHead ? colors.group : (i % 2 ? colors.stripe : colors.surface)
      ctx.fillRect(LABEL_W, y, W - LABEL_W, ROW_H)
      if (isHead) {
        ctx.strokeStyle = colors.groupRule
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
        const sel = s.sel.keys.some(sk=>sameKey(sk,keyRef(r,k)))
        this.drawKey(ctx, x, cy, sel, k, r)
      }
      // 连接线
      if (r.keys.length > 1 && r.kind !== 'deform') {
        ctx.strokeStyle = colors.link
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
    const colors = this.colors
    const stepped = curveOf(key, 0) === 'stepped'
    ctx.save()
    ctx.translate(x, y)
    ctx.beginPath()
    if (stepped) { ctx.rect(-3.5, -3.5, 7, 7) }
    else { ctx.moveTo(0, -4.6); ctx.lineTo(4.6, 0); ctx.lineTo(0, 4.6); ctx.lineTo(-4.6, 0); ctx.closePath() }
    ctx.fillStyle = selected ? colors.selected : colors.key
    ctx.fill()
    ctx.strokeStyle = colors.keyBorder
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  drawVerticalGrid(ctx, ticks) {
    const colors = this.colors
    ctx.save()
    ctx.strokeStyle = colors.grid
    ctx.beginPath()
    for (const { x } of ticks) {
      ctx.moveTo(x, RULER_H); ctx.lineTo(x, this.h)
    }
    ctx.stroke()
    ctx.restore()
  }

  drawPlayhead(ctx, { x, label, left, width }) {
    const colors = this.colors
    ctx.save()
    ctx.strokeStyle = colors.playhead
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, this.h); ctx.stroke()
    ctx.fillStyle = colors.playhead
    const badge = colors.badgeRadius
    const markerY = badge ? 14 : 0
    ctx.beginPath()
    ctx.moveTo(x - 5, markerY); ctx.lineTo(x + 5, markerY); ctx.lineTo(x, markerY + 7); ctx.closePath(); ctx.fill()
    if (badge) {
      ctx.beginPath()
      ctx.roundRect(left, 1, width, 15, badge)
      ctx.fill()
    } else ctx.fillRect(left, 1, width, 12)
    ctx.font = '10px "Consolas", monospace'
    ctx.fillStyle = colors.playheadText
    ctx.fillText(label, left + (badge ? 6 : 3), badge ? 12 : 10)
    ctx.restore()
  }

  drawLabels(ctx) {
    const colors = this.colors
    const rows = this.rows
    const scope = this.keyframeScope
    ctx.save()
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowY(i)
      if (y > this.h || y + ROW_H < RULER_H) continue
      const r = rows[i]
      const isHead = r.kind.endsWith('Head') || r.kind === 'drawOrder' || r.kind === 'events'
      const active = matchesObject(r, scope)
      if (isHead || active) {
        ctx.fillStyle = active ? colors.active : colors.heading
        ctx.fillRect(0, y, LABEL_W, ROW_H)
        if (active) {
          ctx.fillStyle = colors.accent
          ctx.fillRect(0, y, 2, ROW_H)
        }
      }
      const indent = (r.indent || 0) * 12 + 8
      ctx.font = isHead ? '11px "Segoe UI", sans-serif' : '10.5px "Segoe UI", sans-serif'
      ctx.fillStyle = active ? colors.activeText : isHead ? colors.strong : colors.text
      ctx.fillText(clipText(ctx, r.label, LABEL_W - indent - 10), indent, y + ROW_H - 5.5)
      if (isHead) {
        ctx.fillStyle = colors.minor
        ctx.fillRect(0, y + ROW_H - 1, LABEL_W, 1)
      }
    }
    // 分隔线
    ctx.strokeStyle = colors.divider
    ctx.beginPath(); ctx.moveTo(LABEL_W + 0.5, 0); ctx.lineTo(LABEL_W + 0.5, this.h); ctx.stroke()
    // 标签列标题
    ctx.fillStyle = colors.group
    ctx.fillRect(0, 0, LABEL_W, RULER_H)
    ctx.fillStyle = colors.text
    ctx.font = '10px "Segoe UI", sans-serif'
    const count = t('{count} 行', { count: rows.length })
    const titleWidth = LABEL_W - 22 - ctx.measureText(count).width
    ctx.fillText(clipText(ctx, t('骨骼 / 插槽 · 通道'), titleWidth), 8, 14)
    ctx.fillStyle = colors.muted
    ctx.textAlign = 'right'
    ctx.fillText(count, LABEL_W - 8, 14)
    ctx.restore()
  }

  // ---------------------------------------------------------------- 曲线图
  drawGraph(ctx) {
    const s=this.state
    const scope=this.keyframeScope
    const key=s.sel.keys[0]
    const focus=key && (!scope || (scope.kind===key.group && scope.name===key.name) || !['bone','slot'].includes(key.group)) ? key : null
    const rows=s.timelineRows({allBones:true})
    const channels=curveChannels(rows,this.colors.channels)
    const primary=channels.filter(c=>focus ? c.row.name===focus.name && c.row.kind===focus.group && c.row.track===focus.track
      : scope && c.row.name===scope.name && c.row.kind===scope.kind)
    const order=primary.length ? [...primary,...channels.filter(c=>!primary.includes(c))] : channels
    const signature=JSON.stringify([s.animName,scope,focus?.group,focus?.name,focus?.track])
    if (this.graphSignature!==signature) {
      this.channelScroll=0
      if (!primary.some(c=>c.id===this.activeChannel)) this.activeChannel=null
      this.graphSignature=signature
    }
    const area={x:LABEL_W,y:RULER_H+14,w:this.w-LABEL_W,h:this.h-RULER_H-26}
    plotCurve(this,ctx,area,order,this.colors)
  }

  graphHit(px,py) {
    const g=this.graph
    if (!g) return null
    return [...g.dots,...g.handles].find(h=>Math.hypot(px-h.x,py-h.y)<=7) || null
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
    if (e.button!=null && e.button!==0) return
    const p = this.local(e)
    const s = this.state
    if (p.y < RULER_H) {
      this.drag = { type: 'scrub' }
      s.setTime(clamp(this.snapTime(this.x2t(p.x), e), 0, Math.max(s.duration(), 0)), { noApply: false })
      this.draw()
      return
    }
    if (this.mode === 'graph') {
      const g=this.graph
      if (!g) return
      if (p.x<LABEL_W) {
        const tr=g.list[Math.floor((p.y-61)/21)]
        if (tr) {
          if (tr.row.kind==='bone' || tr.row.kind==='slot') s.sel.keys=[]
          this.focusChannel(tr.row,tr.channel)
          this.draw()
        }
        return
      }
      const hit=this.graphHit(p.x,p.y)
      if (!hit) {
        this.drag={type:'scrub'}
        s.setTime(clamp(this.snapTime(this.x2t(p.x),e),0,s.duration()))
        return
      }
      const {tr,key}=hit
      const bounds={min:g.min,max:g.max}
      this.activeChannel=tr.id
      if (hit.which!=null) {
        this.drag={type:'handle',hit,bounds}
      } else {
        s.sel.keys=[keyRef(tr.row,key)]
        this.focusChannel(tr.row,tr.channel)
        s.setTime(key.time || 0)
        const pos=tr.keys.indexOf(key)
        this.drag={type:'gkey',hit,bounds,startT:key.time || 0,startX:p.x,startY:p.y,startV:tr.read(key),
          prev:tr.keys[pos-1],next:tr.keys[pos+1]}
        s.emit('sel')
      }
      this.draw()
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
      const ref = keyRef(hit.row,hit.key)
      const exists = s.sel.keys.some((k) => sameKey(k,ref))
      if (e.shiftKey || e.ctrlKey) {
        if (exists) s.sel.keys = s.sel.keys.filter((k) => !(sameKey(k,ref)))
        else s.sel.keys = [...s.sel.keys, ref]
      } else if (!exists) {
        s.sel.keys = [ref]
      }
      if (s.sel.keys.length === 1 && !e.shiftKey && !e.ctrlKey) this.focusChannel(hit.row)
      s.setTime(hit.key.time || 0)
      this.drag = { type: 'key', refs: s.sel.keys.slice(), startT: this.x2t(p.x), anchor:ref.time, moved: false }
      s.emit('sel')
      this.draw()
      return
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      this.drag={type:'box',x:p.x,y:p.y,x2:p.x,y2:p.y,initial:e.ctrlKey||e.metaKey ? s.sel.keys.slice() : []}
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
    if (d?.type==='box') {
      d.x2=Math.max(LABEL_W,p.x)
      d.y2=Math.max(RULER_H,p.y)
      const refs=d.initial.slice()
      this.rows.forEach((r,i)=>{
        const y=this.rowY(i)+ROW_H/2
        if (y<Math.min(d.y,d.y2) || y>Math.max(d.y,d.y2)) return
        for (const k of r.keys || []) {
          const x=this.t2x(k.time || 0)
          if (x<Math.min(d.x,d.x2) || x>Math.max(d.x,d.x2)) continue
          const ref=keyRef(r,k)
          if (!d.initial.some(a=>sameKey(a,ref))) refs.push(ref)
        }
      })
      s.sel.keys=refs
      s.emit('sel')
      this.draw()
      return
    }
    if (d && (d.type==='gkey' || d.type==='handle')) {
      const {tr,key,which,next}=d.hit
      const {area}=this.graph
      const {min,max}=d.bounds
      if (!d.snapshot) { s.beginEdit("调整曲线关键帧"); d.snapshot=true }
      if (d.type==='handle') {
        setHandle(tr,key,next,which,this.x2t(p.x),round4(max-(p.y-area.y)/area.h*(max-min)))
      } else {
        const at=Math.abs(p.x-d.startX)>1 ? this.snapTime(d.startT+(p.x-d.startX)/this.pxPerSec,e) : d.startT
        const time=clamp(round4(at),d.prev?(d.prev.time||0)+1e-4:0,d.next?d.next.time-1e-4:Infinity)
        const value=round4(d.startV+(d.startY-p.y)/area.h*(max-min))
        const dt=time-(key.time||0),before=tr.read(key)
        tr.write(key,value)
        const dv=tr.read(key)-before
        for (const [k,i] of [[key,0],[d.prev,2]]) k?.curveAbsolute?.forEach((h,c)=>{
          if (!h) return
          h[i]+=dt
          if (c===tr.channel) h[i+1]+=dv
        })
        key.time=time
        s.sel.keys=[keyRef(tr.row,key)]
      }
      s.skel.dynamics=null
      s.applyPose()
      s.emit('keys')
      this.draw()
      return
    }
    if (d && d.type === 'key') {
      const dt = this.x2t(p.x) - d.startT
      if (!s.doc.animations[s.animName] || !d.refs.length) return
      if (!d.snapshot) {
        if (Math.abs(dt)<1e-5) return
        // Resolve references only once. Looking up the old time after moving a
        // key loses the drag target, or starts moving an unrelated key.
        d.items=[]
        d.tracks=new Map()
        for (const ref of d.refs) {
          const keys=s.trackKeys(ref)
          const key=keys?.find(k=>Math.abs((k.time||0)-ref.time)<1e-5)
          if (!key) continue
          d.items.push({ref,key,start:key.time||0})
          if (!d.tracks.has(keys)) d.tracks.set(keys,keys.map(k=>({key:k,start:k.time||0,handles:k.curveAbsolute?.map(h=>h?.slice())})))
        }
        if (!d.items.length) return
        d.earliest=Math.min(...d.items.map(i=>i.start))
        s.beginEdit("移动关键帧")
        d.snapshot = true
      }
      const delta=Math.max(-d.earliest,this.snapTime(d.anchor+dt,e)-d.anchor)
      for (const {ref,key,start} of d.items) {
        ref.time=key.time=Math.round((start+delta)*1e7)/1e7
      }
      for (const [keys,points] of d.tracks) {
        for (const [i,{key,start,handles}] of points.entries()) {
          if (!handles) continue
          const next=points[i+1]
          const shift=(key.time||0)-start
          const endShift=next ? (next.key.time||0)-next.start : shift
          key.curveAbsolute=handles.map(h=>h && [h[0]+shift,h[1],h[2]+endShift,h[3]])
        }
        keys.sort((a, b) => (a.time || 0) - (b.time || 0))
      }
      d.moved=true
      s.skel.dynamics=null
      s.applyPose()
      s.emit('keys')
      this.draw()
      return
    }
    // hover 光标
    const hit = this.mode==='graph'?this.graphHit(p.x,p.y):this.hitKey(p.x, p.y)
    const track=hit?.tr, row=hit?.row||track?.row
    const info=hit?.key?[row?.name,track?.label||row?.label,this.formatPosition(hit.key.time||0),
      track ? fmt(track.read(hit.key)) : ''].filter(Boolean).join(' · '):''
    if(this.canvas.title!==info)this.canvas.title=info
    this.canvas.style.cursor = p.x < LABEL_W ? 'default' : hit ? 'ew-resize' : p.y < RULER_H ? 'col-resize' : 'text'
  }

  onUp() {
    if (!this.drag) return
    if (this.drag && this.drag.snapshot) this.state.endEdit()
    this.drag = null
    this.draw()
  }

  onWheel(e) {
    e.preventDefault()
    const p = this.local(e)
    if (this.mode==='graph' && p.x<LABEL_W && this.graph) {
      this.channelScroll=(this.channelScroll||0)+Math.sign(e.deltaY)
    } else if (e.ctrlKey || e.metaKey) {
      const tAt = this.x2t(p.x)
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15
      this.pxPerSec = clamp(this.pxPerSec * f, Math.min(20, this.fitDurationScale()), 4000)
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
    if (this.mode==='graph') return
    const p = this.local(e)
    const idx = this.rowAt(p.y)
    const r = this.rows[idx]
    if (!r || p.x < LABEL_W) return
    const s = this.state
    const t = this.snapTime(this.x2t(p.x), e)
    if (r.kind === 'bone' && r.name) {
      s.beginEdit("插入关键帧")
      for (const prop of fieldsForTrack(r.track)) s.keyBoneField(r.name,prop,t)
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
    const hit = this.mode==='graph'?this.graphHit(p.x,p.y):this.hitKey(p.x,p.y)
    const items = []
    items.push({ label: t("全选关键帧"), shortcut: 'Ctrl+A', action: () => { const n = s.selectAllKeys(); this.draw(); s.emit('toast', { text: t("已选中 {count} 个关键帧", { count: n }) }) } })
    items.push({ label: t("复制关键帧"), shortcut: 'Ctrl+C', action: () => { const n = s.copyKeys(); s.emit('toast', { text: n ? t("已复制 {count} 个关键帧", { count: n }) : t("没有选中关键帧"), type: n ? 'ok' : 'err' }) } })
    items.push({ label: t("粘贴到 {position}", { position: this.formatPosition(s.time) }), shortcut: 'Ctrl+V', action: () => { const n = s.pasteKeys(s.time); if (n) this.draw(); s.emit('toast', { text: n ? t("已粘贴 {count} 个关键帧", { count: n }) : t("剪贴板为空"), type: n ? 'ok' : 'err' }) } })
    items.push({ sep: true })
    if (hit) {
      const ref=keyRef(hit.row||hit.tr.row,hit.key)
      if (!s.sel.keys.some(k=>sameKey(k,ref))) s.sel.keys=[ref]
      items.push({ label: t("删除关键帧"), danger: true, action: () => s.deleteSelectedKeys() })
      items.push({ sep: true })
      for (const [label, curve] of [[t("线性"), null], [t("阶梯"), 'stepped'], [t("缓入缓出"), [0.25, 0, 0.75, 1]], [t("缓入"), [0.42, 0, 1, 1]], [t("缓出"), [0, 0, 0.58, 1]]]) {
        items.push({
          label: t("曲线：") + label,
          action: () => {
            s.beginEdit("修改曲线")
            for (const ref of s.sel.keys) {
              const keys = s.trackKeys(ref) || []
              const k = keys.find((x) => Math.abs((x.time || 0) - ref.time) < 1e-4)
              if (!k) continue
              delete k.curveAbsolute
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
      items.push({ label: t("时间轴适配"), action: () => this.fitDuration() })
    }
    this.onMenu(items, e.clientX, e.clientY)
  }
}

function matchesObject(row, scope) {
  return scope && row.name === scope.name &&
    (row.kind === scope.kind || row.kind === scope.kind + 'Head' || (scope.kind === 'slot' && row.kind === 'deform'))
}

function fieldsForTrack(track) {
  return {rotate:['rotation'],translate:['x','y'],scale:['scaleX','scaleY'],shear:['shearX','shearY'],
    translatex:['x'],translatey:['y'],scalex:['scaleX'],scaley:['scaleY'],shearx:['shearX'],sheary:['shearY']}[track] || []
}

function fmt(t) { return formatDecimal(Math.round(t * 1000) / 1000) }
function round4(v) { return Math.round(v * 10000) / 10000 }
function clipText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text
  let s = text
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1)
  return s + '…'
}
