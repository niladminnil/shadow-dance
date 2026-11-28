// 骨匠 OSSA — 视口：渲染循环、骨骼叠加层、选择与变换操作
import { regionCorners } from '../core/skeleton.js'
import { RAD } from '../core/math.js'
import { canvasBackgroundAppearance, normalizeCanvasBackground, THEME_CANVAS_BACKGROUND } from './canvas-background.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'

const t = createTranslator(editorMessages)
const CHECKER_CELL_SIZE = 16

export class Viewport {
  constructor(state, glCanvas, overlay) {
    this.state = state
    this.glCanvas = glCanvas
    this.overlay = overlay
    this.ctx = overlay.getContext('2d')
    this.drag = null
    this.hover = null
    this.mouse = { x: 0, y: 0, wx: 0, wy: 0 }
    this.boneRects = []
    this._bind()
    this._resize()
    window.addEventListener('resize', () => this._resize())
  }

  setRenderer(r) { this.renderer = r; this._resize() }

  _resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const p = this.overlay.parentElement
    const w = p.clientWidth, h = p.clientHeight
    this.overlay.width = Math.round(w * dpr)
    this.overlay.height = Math.round(h * dpr)
    this.dpr = dpr
    this.w = w; this.h = h
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (this.renderer) this.renderer.resize()
  }

  get viewW() { return this.overlay.parentElement.clientWidth }
  get viewH() { return this.overlay.parentElement.clientHeight }

  s2w(x, y) { return this.state.screenToWorld(x, y, this.viewW, this.viewH) }
  w2s(x, y) { return this.state.worldToScreen(x, y, this.viewW, this.viewH) }

  // ---------------------------------------------------------------- 绘制
  draw() {
    const background = this.canvasBackground()
    this.drawScene(background.clear, {
      checker: background.checker,
      grid: this.state.view.showGrid ? background.gridColors : null,
    })
    this.drawOverlay()
  }

  drawScene(clearColor, { showImages = this.state.view.showImages, checker = null, grid = null } = {}) {
    const s = this.state
    if (this.renderer) {
      this.renderer.begin(s.cam, undefined, clearColor)
      if (checker) this.renderer.drawCheckerBackground(checker, CHECKER_CELL_SIZE)
      if (grid) this.drawGrid(grid)
      this.renderer.drawSkeleton(s.skel, s.assets, {
        showImages,
        meshFlipV: s.meshFlipV,
        hidden: s.hiddenSlots,
      })
    }
  }

  canvasBackground() {
    const selected = this.state.view.canvasBackground
    if (this.background && this.background.selected === selected) return this.background
    const stage = this.overlay.parentElement
    const theme = normalizeCanvasBackground(getComputedStyle(stage).getPropertyValue('--stage')) || THEME_CANVAS_BACKGROUND
    this.background = { selected, ...canvasBackgroundAppearance(selected || theme) }
    stage.style.backgroundColor = selected ? this.background.color : ''
    stage.dataset.canvasLight = String(this.background.light)
    return this.background
  }

  drawOverlay() {
    const ctx = this.ctx
    const s = this.state
    const W = this.viewW, H = this.viewH
    ctx.clearRect(0, 0, W, H)

    // 附件轮廓 / 网格
    if (s.sel.slot) {
      const slot = s.skel.slotByName.get(s.sel.slot)
      if (slot) this.drawSlotHighlight(ctx, slot)
    }
    if (s.view.showMesh) this.drawMeshes(ctx)
    if (s.tool === 'deform') this.drawDeformVerts(ctx)
    if (s.tool === 'weight') this.drawWeightHeat(ctx)
    if (s.view.showBones) this.drawBones(ctx)
    this.drawConstraints(ctx)
    this.drawGizmo(ctx)
  }

  drawGrid(colors) {
    const zoom = this.state.cam.zoom
    if (!Number.isFinite(zoom) || zoom <= 0) return
    let spacing = 50 * zoom
    while (spacing < 26) spacing *= 5
    this.renderer.drawGrid(this.w2s(0, 0), spacing, colors)
  }

  drawSlotHighlight(ctx, slot) {
    const s = this.state
    const att = s.skel.currentAttachment(slot)
    if (!att) return
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    const verts = s.skel.computeWorldVertices(slot, att, deform)
    if (!verts) return
    const tris = att.triangles && (att.type === 'mesh' || att.type === 'linkedmesh') ? att.triangles : [0, 1, 2, 2, 3, 0]
    ctx.save()
    ctx.strokeStyle = 'rgba(77,159,224,0.9)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (let i = 0; i < tris.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = tris[i + k]
        const p = this.w2s(verts[v * 2], verts[v * 2 + 1])
        if (k === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y)
      }
      ctx.closePath()
    }
    ctx.stroke()
    ctx.restore()
  }

  drawMeshes(ctx) {
    const s = this.state
    ctx.save()
    ctx.strokeStyle = 'rgba(232,163,61,0.55)'
    ctx.fillStyle = 'rgba(232,163,61,0.9)'
    ctx.lineWidth = 1
    for (const slot of s.skel.slots) {
      const att = s.skel.currentAttachment(slot)
      if (!att || att.type !== 'mesh') continue
      const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
      const verts = s.skel.computeMeshVertices(slot, att, deform)
      if (!verts) continue
      ctx.beginPath()
      for (let i = 0; i < att.triangles.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = att.triangles[i + k]
          const p = this.w2s(verts[v * 2], verts[v * 2 + 1])
          if (k === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y)
        }
        ctx.closePath()
      }
      ctx.stroke()
      if (s.cam.zoom > 1.2) {
        for (let i = 0; i < verts.length; i += 2) {
          const p = this.w2s(verts[i], verts[i + 1])
          ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3)
        }
      }
    }
    ctx.restore()
  }

  boneTip(bone) {
    const w = bone.world
    const ang = (w.rot + (bone.pose.shearY ? 0 : 0)) * Math.PI / 180
    const len = bone.length * Math.abs(bone.pose.scaleX)
    // 用局部 X 轴方向
    const a = Math.atan2(w.c, w.a)
    return { x: w.x + Math.cos(a) * len, y: w.y + Math.sin(a) * len, a }
  }

  drawBones(ctx) {
    const s = this.state
    const sel = s.sel.bone
    const mode = s.view.boneMode || 'all'
    if (mode === 'none') return
    const light = this.canvasBackground().light
    const colors = light
      ? { selected: '#8a4d09', hover: '#155e95', bone: '#3e688c', joint: '#41749b', label: '#243e57' }
      : { selected: '#ffd479', hover: '#8fd0ff', bone: 'rgba(150,190,230,0.65)', joint: '#7fb2dd', label: 'rgba(190,210,230,0.75)' }
    let allow = null
    if (mode === 'sel' && sel) {
      allow = new Set()
      const selBone = s.skel.boneByName.get(sel)
      let cur = selBone
      while (cur) { allow.add(cur.name); cur = cur.parent }
      const walk = (b) => { for (const ci of b.children) { const ch = s.skel.bones[ci]; if (!ch) continue; allow.add(ch.name); walk(ch) } }
      if (selBone) walk(selBone)
    }
    ctx.save()
    for (const b of s.skel.bones) {
      if (allow && !allow.has(b.name)) continue
      const d = b.depth || 0
      if (d > 6 && s.cam.zoom < 0.25) continue
      const p = this.w2s(b.world.x, b.world.y)
      const tip = this.boneTip(b)
      const q = this.w2s(tip.x, tip.y)
      const isSel = b.name === sel
      const isHover = this.hover && this.hover.type === 'bone' && this.hover.name === b.name
      // 骨骼线
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(q.x, q.y)
      ctx.strokeStyle = isSel ? colors.selected : isHover ? colors.hover : colors.bone
      ctx.lineWidth = isSel ? 2.5 : 1.3
      ctx.stroke()
      // 关节
      ctx.beginPath()
      const r = isSel ? 4.5 : 2.6
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fillStyle = isSel ? colors.selected : colors.joint
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'
      ctx.lineWidth = 1
      ctx.stroke()
      // 名字
      if (s.cam.zoom > 0.32 && (isSel || b.depth <= 4)) {
        ctx.font = '10px "Consolas", monospace'
        ctx.fillStyle = isSel ? colors.selected : colors.label
        ctx.fillText(b.name, p.x + 6, p.y - 5)
      }
      this.boneRects.push({ name: b.name, x: p.x, y: p.y, tx: q.x, ty: q.y })
    }
    ctx.restore()
  }

  drawConstraints(ctx) {
    const s = this.state
    ctx.save()
    for (const c of s.skel.iks) {
      if (!c.target) continue
      const p = this.w2s(c.target.world.x, c.target.world.y)
      ctx.strokeStyle = 'rgba(120,220,180,0.8)'
      ctx.beginPath()
      ctx.moveTo(p.x - 5, p.y - 5); ctx.lineTo(p.x + 5, p.y + 5)
      ctx.moveTo(p.x + 5, p.y - 5); ctx.lineTo(p.x - 5, p.y + 5)
      ctx.stroke()
      for (const b of c.bones) {
        const q = this.w2s(b.world.x, b.world.y)
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke()
      }
    }
    ctx.restore()
  }

  drawGizmo(ctx) {
    const s = this.state
    if (!s.sel.bone) return
    const b = s.skel.boneByName.get(s.sel.bone)
    if (!b) return
    const p = this.w2s(b.world.x, b.world.y)
    ctx.save()
    ctx.strokeStyle = 'rgba(255,212,121,0.9)'
    ctx.fillStyle = 'rgba(255,212,121,0.95)'
    ctx.lineWidth = 1
    if (s.tool === 'rotate') {
      ctx.beginPath(); ctx.arc(p.x, p.y, 34, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath()
      ctx.arc(p.x, p.y, 34, -0.3, 0.3); ctx.stroke()
    } else if (s.tool === 'translate') {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const L = 26
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + dx * L, p.y + dy * L); ctx.stroke()
        ctx.beginPath()
        ctx.arc(p.x + dx * L, p.y + dy * L, 3, 0, Math.PI * 2); ctx.fill()
      }
    } else if (s.tool === 'scale') {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.strokeRect(p.x + dx * 24 - 3, p.y + dy * 24 - 3, 6, 6)
      }
    } else if (s.tool === 'bone') {
      ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.stroke()
    }
    ctx.restore()
    this.drawMaskOverlay(ctx)
  }

  // ---------------------------------------------------------------- 蒙版（clipping）编辑
  maskEditTarget() {
    const s = this.state
    if (!s.sel.slot) return null
    const c = s.clippingOf(s.sel.slot)
    if (!c) return null
    return { slotName: s.sel.slot, attName: c.name, points: s.maskWorldPoints(s.sel.slot) }
  }

  drawMaskOverlay(ctx) {
    const t = this.maskEditTarget()
    if (!t || !t.points.length) return
    const pts = t.points.map((p) => this.w2s(p.x, p.y))
    ctx.save()
    ctx.strokeStyle = 'rgba(120,220,180,0.9)'
    ctx.fillStyle = 'rgba(120,220,180,0.08)'
    ctx.lineWidth = 1.5
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y) })
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      const hover = this.hoverMask === i
      ctx.beginPath()
      ctx.arc(p.x, p.y, hover ? 5.5 : 4, 0, Math.PI * 2)
      ctx.fillStyle = hover ? '#ffd479' : '#78dcb4'
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,.6)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.restore()
  }

  pickMaskPoint(sx, sy) {
    const t = this.maskEditTarget()
    if (!t) return null
    for (let i = 0; i < t.points.length; i++) {
      const p = this.w2s(t.points[i].x, t.points[i].y)
      if (Math.hypot(p.x - sx, p.y - sy) <= 8) return { slotName: t.slotName, attName: t.attName, index: i }
    }
    return null
  }

  // ---------------------------------------------------------------- 变形（FFD）
  deformTarget() {
    const s = this.state
    if (!s.sel.slot) return null
    const slot = s.skel.slotByName.get(s.sel.slot)
    if (!slot) return null
    const att = s.skel.currentAttachment(slot)
    if (!att || att.type !== 'mesh') return null
    return { slot, att }
  }

  meshScreenVerts(slot, att) {
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    const verts = this.state.skel.computeMeshVertices(slot, att, deform)
    if (!verts) return null
    const out = []
    for (let i = 0; i < verts.length; i += 2) out.push(this.w2s(verts[i], verts[i + 1]))
    return out
  }

  nearestVertex(p) {
    const t = this.deformTarget()
    if (!t) return null
    const sv = this.meshScreenVerts(t.slot, t.att)
    if (!sv) return null
    let best = -1, bestD = 14
    for (let i = 0; i < sv.length; i++) {
      const d = Math.hypot(sv[i].x - p.x, sv[i].y - p.y)
      if (d < bestD) { bestD = d; best = i }
    }
    return best >= 0 ? { ...t, vi: best } : null
  }

  /** 顶点对应的 deform 数组下标（每个影响一对 x,y） */
  vertexDeformInfo(att, vi) {
    if (!att.bones) return { weighted: false, pairs: [{ di: vi * 2, boneIndex: -1 }] }
    let bi = 0, count = 0
    for (let v = 0; v < vi; v++) { const n = att.bones[bi++]; bi += n; count += n }
    const n = att.bones[bi++]
    const pairs = []
    for (let k = 0; k < n; k++) {
      pairs.push({ di: (count + k) * 2, boneIndex: att.bones[bi++] })
    }
    return { weighted: true, pairs }
  }

  startDeform(p, w) {
    const s = this.state
    if (!s.animName) { s.emit('toast', { text: t("变形需要在某个动画里做（先选/新建动画）"), type: 'err' }); return }
    const hit = this.nearestVertex(p)
    if (!hit) { s.emit('toast', { text: t("没点到网格顶点：先选中带网格的插槽，用「变形」工具点顶点拖动"), type: 'err' }); return }
    const { slot, att, vi } = hit
    s.beginEdit("变形网格")
    const info = this.vertexDeformInfo(att, vi)
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    const start = info.pairs.map((pr) => ({
      di: pr.di,
      dx: deform ? deform[pr.di] || 0 : 0,
      dy: deform ? deform[pr.di + 1] || 0 : 0,
    }))
    this.drag = { type: 'deform', slot, att, vi, startW: w, info, start }
  }

  updateDeform(w) {
    const d = this.drag
    const s = this.state
    const dx = w.x - d.startW.x, dy = w.y - d.startW.y
    for (let i = 0; i < d.info.pairs.length; i++) {
      const pr = d.info.pairs[i]
      const st = d.start[i]
      let lx = dx, ly = dy
      const bone = pr.boneIndex >= 0 ? s.skel.bones[pr.boneIndex] : d.slot.bone
      if (bone && bone.world) {
        const b = bone.world
        const det = b.a * b.d - b.b * b.c
        const id = det ? 1 / det : 0
        lx = (dx * b.d - dy * b.b) * id
        ly = (dy * b.a - dx * b.c) * id
      }
      s.setDeformPair(d.slot.name, d.slot.attachmentName, pr.di, st.dx + lx, st.dy + ly)
    }
    s.applyPose()
    s.emit('keys')
  }

  drawDeformVerts(ctx) {
    const t = this.deformTarget()
    if (!t) return
    const sv = this.meshScreenVerts(t.slot, t.att)
    if (!sv) return
    ctx.save()
    for (let i = 0; i < sv.length; i++) {
      const p = sv[i]
      const isHover = this.hoverVertex === i
      ctx.beginPath()
      ctx.arc(p.x, p.y, isHover ? 5.5 : 3.2, 0, Math.PI * 2)
      ctx.fillStyle = isHover ? '#ffd479' : 'rgba(120,220,180,0.85)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,.6)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.restore()
  }

  // ---------------------------------------------------------------- 权重刷
  weightTargets(p) {
    const t = this.deformTarget()
    if (!t) return null
    const sv = this.meshScreenVerts(t.slot, t.att)
    if (!sv) return null
    const R = 22
    const out = []
    for (let i = 0; i < sv.length; i++) {
      const d = Math.hypot(sv[i].x - p.x, sv[i].y - p.y)
      if (d <= R) out.push({ vi: i, strength: (1 - d / R) * (1 - d / R) })
    }
    return out.length ? { ...t, targets: out } : null
  }

  startWeight(p, e) {
    const s = this.state
    // 没有选中网格时，点一下选中它
    let t = this.deformTarget()
    if (!t) {
      const hit = this.pickAttachment(p.x, p.y)
      if (hit && hit.attachment && hit.attachment.type === 'mesh') {
        s.selectSlot(hit.slot.name)
        t = this.deformTarget()
      }
    }
    if (!t) { s.emit('toast', { text: t("权重工具：先选中一个网格插槽（或用选择工具点一下网格）"), type: 'err' }); return }
    if (!s.sel.bone) {
      const b = this.pickBone(p.x, p.y)
      if (!b) { s.emit('toast', { text: t("权重工具：先在层级里选一根目标骨骼"), type: 'err' }); return }
      s.selectBone(b.name)
    }
    const hit = this.weightTargets(p)
    if (!hit) { s.emit('toast', { text: t("离网格顶点太远，靠近顶点再刷"), type: 'err' }); return }
    s.beginEdit("刷权重")
    const sign = e.altKey ? -1 : 1
    s.paintWeights(t.slot.name, t.slot.attachmentName, hit.targets, s.sel.bone, sign * 0.35)
    this.drag = { type: 'weight', slot: t.slot.name, att: t.slot.attachmentName }
    s.emit('sel')
  }

  updateWeight(p, e) {
    const s = this.state
    if (!s.sel.bone) return
    const hit = this.weightTargets(p)
    if (!hit) return
    const sign = e && e.altKey ? -1 : 1
    s.paintWeights(hit.slot.name, hit.slot.attachmentName, hit.targets, s.sel.bone, sign * 0.12)
  }

  drawWeightHeat(ctx) {
    const t = this.deformTarget()
    if (!t) return
    const s = this.state
    const sv = this.meshScreenVerts(t.slot, t.att)
    if (!sv) return
    const boneIdx = s.doc.bones.findIndex((b) => b.name === s.sel.bone)
    ctx.save()
    for (let i = 0; i < sv.length; i++) {
      const ws = s.vertexWeights(t.slot.name, t.slot.attachmentName, i)
      const w = boneIdx >= 0 ? (ws.find((x) => x.boneIndex === boneIdx) || { w: 0 }).w : 0
      const p = sv[i]
      const r = 4 + w * 4
      // 蓝(0) → 绿(0.5) → 红(1)
      const hue = 220 - w * 220
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fillStyle = `hsla(${hue}, 85%, 55%, ${0.25 + w * 0.6})`
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,.5)'
      ctx.lineWidth = 1
      ctx.stroke()
      if (w > 0.01 && s.cam.zoom > 0.9) {
        ctx.fillStyle = 'rgba(255,255,255,.85)'
        ctx.font = '9px Consolas, monospace'
        ctx.fillText(Math.round(w * 100) + '%', p.x + 6, p.y - 5)
      }
    }
    ctx.restore()
  }

  // ---------------------------------------------------------------- 拾取
  pickBone(sx, sy) {
    const s = this.state
    let best = null, bestD = 12
    for (const b of s.skel.bones) {
      const p = this.w2s(b.world.x, b.world.y)
      const tip = this.boneTip(b)
      const q = this.w2s(tip.x, tip.y)
      const d = distToSegment(sx, sy, p.x, p.y, q.x, q.y)
      if (d < bestD) { bestD = d; best = b }
    }
    return best
  }

  pickAttachment(sx, sy) {
    const w = this.s2w(sx, sy)
    const hit = this.state.skel.hitTestAttachment(w.x, w.y)
    if (hit && this.state.hiddenSlots.has(hit.slot.name)) return null
    return hit
  }

  // ---------------------------------------------------------------- 画笔
  startPaint(w, e) {
    const s = this.state
    if (!s.sel.slot) { s.emit('toast', { text: t("先选一个插槽再画"), type: 'err' }); return }
    const t = s.ensurePaintTarget(s.sel.slot, w)
    if (!t || t.error) { s.emit('toast', { text: (t && t.error) || t("这张图不能直接绘制"), type: 'err' }); return }
    if (t.outside) return
    const px = t.pixel
    s.stampPaint(t, px.x, px.y, e.pressure || 1)
    s.dirty = true
    if (this.renderer) this.renderer.invalidateImage(t.att.path)
    this.drag = { type: 'paint', target: t, last: px }
    this.draw()
  }

  paintTo(w, e) {
    const s = this.state
    const d = this.drag
    if (!d || d.type !== 'paint') return
    const target = d.target
    if (target.doc !== s.doc || target.assets !== s.assets) return
    const px = s.worldToAttachmentPixel(target.slotName, target.att, w.x, w.y, target.width, target.height)
    if (!px) return
    const last = d.last
    const dist = Math.hypot(px.x - last.x, px.y - last.y)
    const steps = Math.max(1, Math.min(48, Math.round(dist / Math.max(1, (s.brush.size || 26) * 0.18))))
    const pressure = e.pressure || 1
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      s.stampPaint(target, last.x + (px.x - last.x) * t, last.y + (px.y - last.y) * t, pressure)
    }
    d.last = px
    s.dirty = true
    if (this.renderer) this.renderer.invalidateImage(target.att.path)
    this.draw()
  }

  // ---------------------------------------------------------------- 交互
  _bind() {
    const el = this.overlay
    el.addEventListener('mousedown', (e) => this.onMouseDown(e))
    window.addEventListener('mousemove', (e) => this.onMouseMove(e))
    window.addEventListener('mouseup', (e) => this.onMouseUp(e))
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    el.addEventListener('contextmenu', (e) => e.preventDefault())
    el.addEventListener('dblclick', (e) => this.onDoubleClick(e))
  }

  local(e) {
    const r = this.overlay.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  onMouseDown(e) {
    this.overlay.focus()
    const p = this.local(e)
    const s = this.state
    const w = this.s2w(p.x, p.y)
    const isPan = e.button === 1 || e.button === 2 || e.altKey
    if (isPan) {
      this.drag = { type: 'pan', sx: p.x, sy: p.y, camX: s.cam.x, camY: s.cam.y }
      return
    }
    if (e.button !== 0) return
    const bone = this.pickBone(p.x, p.y)
    const att = this.pickAttachment(p.x, p.y)

    if (s.tool === 'bone') {
      this.drag = { type: 'createbone', startW: w }
      return
    }
    if (s.tool === 'deform') {
      this.startDeform(p, w)
      return
    }
    if (s.tool === 'weight') {
      this.startWeight(p, e)
      return
    }
    if (s.tool === 'paint') {
      this.startPaint(w, e)
      return
    }
    if (s.tool === 'select' || !s.tool) {
      const mp = this.pickMaskPoint(p.x, p.y)
      if (mp) {
        if (e.ctrlKey) {
          s.beginEdit("删除蒙版点")
          s.deleteMaskPoint(mp.slotName, mp.index)
          s.endEdit()
          this.draw()
          return
        }
        s.beginEdit("编辑蒙版")
        this.drag = { type: 'mask', slotName: mp.slotName, index: mp.index }
        return
      }
      if (bone) s.selectBone(bone.name, e.shiftKey)
      else if (att) s.selectSlot(att.slot.name, e.shiftKey)
      else { s.selectBone(null); s.selectSlot(null) }
      this.emitSel()
      return
    }
    if (!s.sel.bone) {
      if (bone) { s.selectBone(bone.name, e.shiftKey); this.emitSel() }
      return
    }
    const b = s.skel.boneByName.get(s.sel.bone)
    if (!b) return
    s.beginEdit({ rotate: "旋转骨骼", translate: "平移骨骼", scale: "缩放骨骼", shear: "剪切骨骼" }[s.tool] || "编辑骨骼")
    this.drag = {
      type: s.tool, bone: b, startW: w, startX: p.x, startY: p.y,
      pose: { ...b.pose }, setup: { ...b.setup },
      startAngle: Math.atan2(w.y - b.world.y, w.x - b.world.x),
      startDist: Math.hypot(w.x - b.world.x, w.y - b.world.y) || 1,
      worldStart: { x: b.world.x, y: b.world.y },
    }
  }

  onMouseMove(e) {
    const p = this.local(e)
    const s = this.state
    const w = this.s2w(p.x, p.y)
    this.mouse = { x: p.x, y: p.y, wx: w.x, wy: w.y }
    this.boneRects.length = 0
    const d = this.drag
    if (d) {
      if (d.type === 'pan') {
        s.cam.x = d.camX - (p.x - d.sx) / s.cam.zoom
        s.cam.y = d.camY + (p.y - d.sy) / s.cam.zoom
        s.emit('cam')
        return
      }
      if (d.type === 'createbone') {
        s.emit('overlay')
        return
      }
      if (d.type === 'deform') {
        this.updateDeform(w)
        return
      }
      if (d.type === 'weight') {
        this.updateWeight(this.local(e), e)
        return
      }
      if (d.type === 'mask') {
        s.setMaskPoint(d.slotName, d.index, w.x, w.y)
        this.draw()
        return
      }
      if (d.type === 'paint') {
        this.paintTo(w, e)
        return
      }
      const b = d.bone
      if (d.type === 'rotate') {
        const a = Math.atan2(w.y - d.worldStart.y, w.x - d.worldStart.x)
        let delta = (a - d.startAngle) * RAD
        if (e.shiftKey) delta = Math.round(delta / 15) * 15
        const field = e.ctrlKey ? 'shearX' : 'rotation'
        s.setBonePose(b.name, field, d.pose[field] + delta, { key: true })
      } else if (d.type === 'translate') {
        const parent = b.parent
        let dx = w.x - d.startW.x, dy = w.y - d.startW.y
        if (parent) {
          const lin = invertLinear(parent.world)
          const tmp = { x: lin.a * dx + lin.b * dy, y: lin.c * dx + lin.d * dy }
          dx = tmp.x; dy = tmp.y
        }
        let nx = d.pose.x + dx, ny = d.pose.y + dy
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) ny = d.pose.y; else nx = d.pose.x
        }
        s.setBonePose(b.name, 'x', nx, { key: true })
        s.setBonePose(b.name, 'y', ny, { key: true })
      } else if (d.type === 'scale') {
        const dist = Math.hypot(w.x - d.worldStart.x, w.y - d.worldStart.y)
        let f = Math.max(0.01, dist / d.startDist)
        if (e.shiftKey) f = Math.round(f * 10) / 10
        const sx = d.pose.scaleX * f
        s.setBonePose(b.name, 'scaleX', sx, { key: true })
        if (e.shiftKey) s.setBonePose(b.name, 'scaleY', d.pose.scaleY * f, { key: true })
      } else if (d.type === 'shear') {
        const a = Math.atan2(w.y - d.worldStart.y, w.x - d.worldStart.x)
        let delta = (a - d.startAngle) * RAD
        s.setBonePose(b.name, 'shearX', d.pose.shearX + delta, { key: true })
      }
      return
    }
    // hover
    const bone = this.pickBone(p.x, p.y)
    this.hover = bone ? { type: 'bone', name: bone.name } : null
    if (s.tool === 'deform') {
      const hit = this.nearestVertex(p)
      this.hoverVertex = hit ? hit.vi : -1
    } else this.hoverVertex = -1
    s.emit('cursor', { wx: w.x, wy: w.y })
    this.overlay.style.cursor = s.tool === 'bone' ? 'crosshair' : bone ? 'pointer' : 'default'
  }

  onMouseUp(e) {
    const s = this.state
    const d = this.drag
    if (!d) return
    if (d.type === 'mask') {
      this.drag = null
      s.endEdit()
      this.draw()
      return
    }
    if (d.type === 'paint') {
      this.drag = null
      this.draw()
      return
    }
    if (d.type === 'createbone') {
      const p = this.local(e)
      const w = this.s2w(p.x, p.y)
      const parentName = s.sel.bone || (s.skel.bones[0] && s.skel.bones[0].name)
      const parent = parentName ? s.skel.boneByName.get(parentName) : null
      let lx = w.x, ly = w.y, rot = 0, len = 0
      if (parent) {
        const inv = invert(parent.world)
        const t = applyM(inv, w.x, w.y)
        lx = t.x; ly = t.y
        rot = Math.atan2(ly, lx) * RAD
        len = Math.hypot(lx, ly)
      }
      if (len > 2) {
        s.beginEdit("新建骨骼")
        const name = s.uniqueName('bone')
        s.doc.bones.push({ name, parent: parentName || undefined, x: round2(lx), y: round2(ly), rotation: round2(rot), length: round2(len) })
        s.endEdit()
        s.rebuild()
        s.selectBone(name)
      }
    } else if (d.type === 'deform') {
      s.endEdit()
      s.applyPose()
      s.emit('keys')
    } else if (d.type === 'weight') {
      s.endEdit()
      s.emit('sel')
    } else if (d.type !== 'pan') {
      s.endEdit()
      s.emit('keys')
    }
    this.drag = null
    s.emit('overlay')
  }

  onWheel(e) {
    e.preventDefault()
    const p = this.local(e)
    const s = this.state
    if (e.ctrlKey || e.metaKey) {
      s.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 1 / 1.12, this.viewW, this.viewH)
    } else if (e.shiftKey) {
      s.cam.x += e.deltaY / s.cam.zoom
      s.emit('cam')
    } else {
      s.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.1 : 1 / 1.1, this.viewW, this.viewH)
    }
  }

  onDoubleClick(e) {
    const s = this.state
    const p = this.local(e)
    const att = this.pickAttachment(p.x, p.y)
    if (att) {
      s.selectSlot(att.slot.name)
      s.selectBone(att.slot.bone ? att.slot.bone.name : null)
      s.emit('focus-attachment', { slot: att.slot.name, att: att.attachment })
    }
  }

  emitSel() { this.state.emit('sel') }
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1
  const l2 = dx * dx + dy * dy
  if (l2 === 0) return Math.hypot(px - x1, py - y1)
  let t = ((px - x1) * dx + (py - y1) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

function invertLinear(m) {
  const det = m.a * m.d - m.b * m.c
  const id = det ? 1 / det : 0
  return { a: m.d * id, b: -m.b * id, c: -m.c * id, d: m.a * id }
}

function invert(m) {
  const det = m.a * m.d - m.b * m.c
  const id = det ? 1 / det : 0
  return { a: m.d * id, b: -m.b * id, c: -m.c * id, d: m.a * id, x: -(m.d * id * m.x - m.b * id * m.y), y: -(-m.c * id * m.x + m.a * id * m.y) }
}

function applyM(m, x, y) { return { x: m.a * x + m.b * y + m.x, y: m.c * x + m.d * y + m.y } }
function round2(v) { return Math.round(v * 100) / 100 }
