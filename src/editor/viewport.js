import { createWeightBrush, brushMeshes, brushPatch, brushText } from './weight-brush.js'
// 骨匠 OSSA — 视口：渲染循环、骨骼叠加层、选择与变换操作
import { RAD } from '../core/math.js'
import { decodeMesh } from '../core/mesh.js'
import { previewWeightIsland } from './weight-island.js'
import { editorPalette } from './theme-palette.js'
import { boneDisplay, boneRadius, paintBone, ringRadius } from './bone-display.js'
import { canvasBackgroundAppearance, normalizeCanvasBackground, THEME_CANVAS_BACKGROUND } from './canvas-background.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'

const t = createTranslator(editorMessages)
const CHECKER_CELL_SIZE = 16
const BONE_GUIDES = { dark:'rgba(183,211,235,.39)', light:'rgba(46,79,107,.52)' }

export class Viewport {
  constructor(state, glCanvas, overlay) {
    this.state = state
    this.glCanvas = glCanvas
    this.overlay = overlay
    this.ctx = overlay.getContext('2d')
    this.drag = null
    this.hover = null
    this.mouse = { x: 0, y: 0, wx: 0, wy: 0 }
    this._bind()
    this._resize()
    const resize = () => {
      // Theme changes can resize the stage without a window resize. Setting
      // canvas.width clears the overlay, even when a panned camera stays put.
      if (this.w === this.viewW && this.h === this.viewH && this.dpr === Math.min(2, window.devicePixelRatio || 1)) return
      this._resize()
      if (this.renderer && this.w && this.h) this.draw()
    }
    window.addEventListener('resize', resize)
    if (typeof ResizeObserver === 'function') {
      this.stageResize = new ResizeObserver(resize)
      this.stageResize.observe(this.overlay.parentElement)
    }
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
    const { cleanPreview, showGrid, showImages } = this.state.view
    this.drawScene(background.clear, {
      showImages: cleanPreview || showImages,
      onion: true,
      checker: background.checker,
      grid: showGrid && !cleanPreview ? background.gridColors : null,
    })
    this.monitorFrame?.()
    if (cleanPreview !== this.previewing) {
      this.previewing = cleanPreview
      this.overlay.style.cursor = cleanPreview ? 'grab' : ''
      this.overlay.style.opacity = cleanPreview ? '0' : ''
    }
    const showBrush = !cleanPreview && this.state.tool === 'weight'
    if (showBrush && !this.weightBrush) this.weightBrush = createWeightBrush(this)
    if (this.weightBrush && this.weightBrush.box.hidden === showBrush) this.weightBrush.box.hidden = !showBrush
    if (cleanPreview) this.clearOverlay()
    else this.drawOverlay(background)
  }

  drawScene(clearColor, { showImages = this.state.view.showImages, checker = null, grid = null, onion = false } = {}) {
    const s = this.state
    if (this.renderer) {
      this.renderer.begin(s.cam, undefined, clearColor)
      if (checker) this.renderer.drawCheckerBackground(checker, CHECKER_CELL_SIZE)
      if (grid) this.drawGrid(grid)
      if (onion && showImages && s.onion && !s.view.cleanPreview && !s.playing) this.onionPass?.()
      this.renderer.drawSkeleton(s.skel, s.assets, {
        showImages,
        meshFlipV: s.meshFlipV,
        hidden: s.hiddenSlots,
      })
    }
  }

  canvasBackground() {
    const selected = this.state.view.canvasBackground
    const palette = editorPalette()
    if (this.background?.palette === palette && this.background.selected === selected) return this.background
    const stage = this.overlay.parentElement
    const color = selected || normalizeCanvasBackground(globalThis.getComputedStyle?.(stage).getPropertyValue('--stage')) || THEME_CANVAS_BACKGROUND
    const appearance = canvasBackgroundAppearance(color)
    // A saved custom color or checkerboard owns its grid and clear color.
    if (!selected && appearance.light && palette.gridColors) appearance.gridColors = palette.gridColors
    this.background = { selected, palette, ...appearance }
    stage.style.backgroundColor = selected ? this.background.color : ''
    stage.dataset.canvasLight = String(this.background.light)
    return this.background
  }

  clearOverlay() {
    this.ctx.clearRect(0, 0, this.overlay.width / this.dpr, this.overlay.height / this.dpr)
  }

  drawOverlay(background = this.canvasBackground()) {
    const ctx = this.ctx
    this.tools = background.light ? background.palette.light : background.palette.dark
    const s = this.state
    this.clearOverlay()

    // 附件轮廓 / 网格
    const editingSlot = ['deform', 'weight', 'paint'].includes(s.tool)
    if (s.sel.slot && (editingSlot || s.sel.activeObject !== 'bone')) {
      const slot = s.skel.slotByName.get(s.sel.slot)
      if (slot) this.drawSlotHighlight(ctx, slot)
    }
    if (s.view.showMesh) this.drawMeshes(ctx)
    if (s.tool === 'deform') this.drawDeformVerts(ctx)
    if (s.tool === 'weight') this.drawWeightHeat(ctx)
    if (s.view.showBones && s.view.boneMode!=='none') {
      this.drawBones(ctx)
      this.drawConstraints(ctx)
      this.drawGizmo(ctx)
    }
    this.drawMaskOverlay(ctx)
    if (this.drag?.type==='createbone' && this.drag.endW && !s.view.cleanPreview) {
      const {startW,endW}=this.drag
      const head=this.w2s(startW.x,startW.y),tail=this.w2s(endW.x,endW.y)
      const length=Math.hypot(tail.x-head.x,tail.y-head.y)
      paintBone(ctx,{head,tail,length},'selected',boneDisplay(s.view.boneDisplay))
    }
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
    ctx.strokeStyle = this.tools.slot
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
    ctx.strokeStyle = this.tools.mesh
    ctx.fillStyle = this.tools.vertex
    ctx.lineWidth = 1
    for (const slot of s.skel.slots) {
      const att = s.skel.currentAttachment(slot)
      if (!att || !['mesh', 'linkedmesh'].includes(att.type)) continue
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
    const { x, y, a, c } = bone.world
    return { x: x + a * bone.length, y: y + c * bone.length }
  }

  displayTip(bone) {
    const s=this.state
    const child=s.view.boneDisplay?.links && bone.children.length===1 && s.skel.bones[bone.children[0]]
    return child && Math.hypot(child.world.x-bone.world.x,child.world.y-bone.world.y)>1e-3 ? child.world : this.boneTip(bone)
  }

  focusSelection({ preferSlot = this.state.sel.activeObject === 'slot' } = {}) {
    const s = this.state
    const slot = s.skel.slotByName.get(s.sel.slot)
    const bone = s.skel.boneByName.get(s.sel.bone)
    const width = this.viewW, height = this.viewH
    if (width <= 0 || height <= 0) return false

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    const include = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
    }
    if (slot?.bone && (preferSlot || !bone)) {
      const attachment = s.skel.currentAttachment(slot)
      if (attachment?.type === 'clipping') {
        for (const point of s.maskWorldPoints(slot.name)) include(point.x, point.y)
      } else if (attachment) {
        const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
        const vertices = s.skel.computeWorldVertices(slot, attachment, deform)
        for (let i = 0; i < (vertices?.length || 0); i += 2) include(vertices[i], vertices[i + 1])
      }
    }

    if (!Number.isFinite(minX)) {
      const target = (preferSlot && slot?.bone) || bone || slot?.bone
      if (!target) return false
      include(target.world.x, target.world.y)
      if (!(preferSlot && slot?.bone)) {
        const tip = this.displayTip(target)
        include(tip.x, tip.y)
      }
    }
    if (!Number.isFinite(minX)) return false

    const dx = maxX - minX, dy = maxY - minY
    const padding = Math.min(56, Math.min(width, height) * .17)
    const zoom = Math.min((width - padding * 2) / Math.max(32, dx),
      (height - padding * 2) / Math.max(32, dy))
    // A lone joint is a pan target. Cap its zoom so the surrounding rig stays visible.
    const targetZoom = dx < 1 && dy < 1 ? Math.min(s.cam.zoom, 8, zoom) : Math.min(12, zoom)
    s.cam.x = minX + dx / 2
    s.cam.y = minY + dy / 2
    s.cam.zoom = Math.max(.02, targetZoom)
    s.emit('cam')
    return true
  }

  visibleBoneGeometry() {
    const s = this.state
    const mode = s.view.boneMode || 'all'
    if (!s.view.showBones || mode === 'none' || s.view.cleanPreview) return []
    const active = s.skel.boneByName.get(s.sel.bone)
    let chain = null
    if (mode === 'sel' && active) {
      chain = new Set()
      for (let p = active.parent; p; p = p.parent) chain.add(p)
      const next = [active]
      while (next.length) {
        const bone = next.pop()
        chain.add(bone)
        for (const child of bone.children) next.push(s.skel.bones[child])
      }
    }
    const width = this.viewW, height = this.viewH
    const screen = (x, y) => s.worldToScreen(x, y, width, height)
    const out = []
    for (const bone of s.skel.bones) {
      const selected = bone === active
      if (chain && !chain.has(bone)) continue
      if (!chain && !selected && bone.depth > 6 && s.cam.zoom < .25) continue
      const head = screen(bone.world.x, bone.world.y)
      const tip = this.displayTip(bone)
      const tail = screen(tip.x, tip.y)
      const length = Math.hypot(tail.x - head.x, tail.y - head.y)
      if (Number.isFinite(length)) out.push({ bone, head, tail, length, selected })
    }
    return out
  }

  drawBones(ctx) {
    const shapes = this.visibleBoneGeometry()
    if (!shapes.length) return
    const guide = BONE_GUIDES[this.background.light ? 'light' : 'dark']
    const selected = shapes.find((shape) => shape.selected)
    const hovered = shapes.find((shape) => shape.bone.name === this.hover?.name)
    const chain = this.state.view.boneMode === 'sel' && selected
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'

    // Draw only meaningful offsets, behind the joints. A faint dash denotes hierarchy rather than a bone.
    if (selected) {
      const byBone = new Map(shapes.map((shape) => [shape.bone, shape]))
      ctx.setLineDash([3, 5])
      ctx.lineWidth = 1.25
      ctx.strokeStyle = guide
      ctx.beginPath()
      for (const shape of shapes) {
        const parent = byBone.get(shape.bone.parent)
        if (!parent || (!chain && shape !== selected && parent !== selected)) continue
        if (Math.hypot(parent.tail.x - shape.head.x, parent.tail.y - shape.head.y) < 12) continue
        ctx.moveTo(parent.tail.x, parent.tail.y)
        ctx.lineTo(shape.head.x, shape.head.y)
      }
      ctx.stroke()
      ctx.setLineDash([])
    }

    const display=boneDisplay(this.state.view.boneDisplay)
    if(display.outline==='ring'){
      // Stop before an adjoining joint. Keep the actual tip for picking, labels and offsets.
      const index=new Map(shapes.map(s=>[s.bone,s]))
      for(const child of shapes){
        const parent=index.get(child.bone.parent)
        if(!parent||Math.hypot(parent.tail.x-child.head.x,parent.tail.y-child.head.y)>1)continue
        const gap=ringRadius(display,child===selected||child===hovered)*1.22+display.edge
        parent.clearance=Math.max(parent.clearance||0,gap)
      }
    }
    const paint=(shape,role)=>{
      const passive=role==='passive'
      const related=passive && selected && (shape.bone===selected.bone.parent || shape.bone.parent===selected.bone)
      ctx.globalAlpha=passive ? display.alpha*(display.focus && selected && !related ? .68 : 1) : 1
      paintBone(ctx,shape,role,display)
    }
    for(const shape of shapes) if(shape!==selected && shape!==hovered) paint(shape,'passive')
    if(hovered && hovered!==selected) paint(hovered,'hover')
    if(selected) paint(selected,'selected')
    ctx.globalAlpha=1
    const labeled = hovered || selected
    if (labeled && display.labels && this.drag?.type!=='createbone') this.drawBoneLabel(ctx, labeled,shapes)
    ctx.restore()
  }

  drawBoneLabel(ctx, { bone, head, tail, selected },shapes) {
    const width = this.viewW, height = this.viewH
    if (width < 36 || height < 30 || head.x < -6 || head.y < -6 || head.x > width + 6 || head.y > height + 6) return
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    const maxTextWidth = Math.min(232, width - 24)
    const name = String(bone.name ?? '')
    if (!name) return
    let label = name.length > 80 ? name.slice(0, 79) + '…' : name
    if (ctx.measureText(label).width > maxTextWidth) {
      for (const chars = Array.from(label); chars.length > 1;) {
        chars.pop()
        label = chars.join('') + '…'
        if (ctx.measureText(label).width <= maxTextWidth) break
      }
    }
    const pillWidth = Math.ceil(ctx.measureText(label).width) + 16
    // Choose a vacant corner around the joint. Prefer a stable position over a
    // moving label in playback, where the pose changes on every frame.
    const offsets=[[16,-29],[-pillWidth-16,-29],[16,9],[-pillWidth-16,9],[-pillWidth/2,-40],[-pillWidth/2,20],[24,-10],[-pillWidth-24,-10]]
    let x,y,best=Infinity
    for(const [dx,dy] of offsets) {
      const left=Math.max(4,Math.min(width-pillWidth-4,head.x+dx))
      const top=Math.max(4,Math.min(height-24,head.y+dy))
      const cx=left+pillWidth/2,cy=top+10
      const inside=p=>Math.abs(p.x-cx)<pillWidth/2+7 && Math.abs(p.y-cy)<17
      let score=inside(head)?100:0
      if(segmentTouchesBox(head,tail,left-6,top-6,left+pillWidth+6,top+26))score+=80
      for(const other of shapes){
        if(inside(other.head))score+=3
        if(inside(other.tail))score++
        if(distToSegment(cx,cy,other.head.x,other.head.y,other.tail.x,other.tail.y)<14)score+=2
        if(score>=best)break
      }
      if(score<best){best=score;x=left;y=top}
      if(!score || (this.state.playing && score<80))break
    }
    const colors = selected ? this.background.palette.selectedLabel : this.background.palette.label
    ctx.beginPath()
    ctx.roundRect(x, y, pillWidth, 20, 5)
    ctx.fillStyle = colors.fill
    ctx.fill()
    ctx.strokeStyle = colors.border
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = colors.text
    ctx.textBaseline = 'middle'
    ctx.fillText(label, x + 8, y + 10)
  }

  drawConstraints(ctx) {
    const s = this.state
    ctx.save()
    for (const c of s.skel.iks) {
      if (!c.target) continue
      const p = this.w2s(c.target.world.x, c.target.world.y)
      ctx.strokeStyle = this.tools.ik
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
    ctx.strokeStyle = this.tools.gizmo
    ctx.fillStyle = this.tools.knob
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
    }
    ctx.restore()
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
    ctx.strokeStyle = this.tools.mask
    ctx.fillStyle = this.tools.maskFill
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
      ctx.fillStyle = hover ? this.tools.hover : this.tools.point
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
    if (!att || !['mesh', 'linkedmesh'].includes(att.type)) return null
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
      ctx.fillStyle = isHover ? this.tools.hover : this.tools.deform
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,.6)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.restore()
  }

  // ---------------------------------------------------------------- 权重刷
  startWeight(p, e) {
    if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) return previewWeightIsland(this, p)
    const s = this.state
    const brush = this.weightBrush
    if (!brush?.scope.size && !this.deformTarget()) {
      const hit = this.pickAttachment(p.x, p.y)
      if (hit?.attachment?.type === 'mesh') s.selectSlot(hit.slot.name)
    }
    const meshes = brushMeshes(s,brush,true)
    if (!meshes.length) { s.emit('toast',{text:brushText('没有可刷的网格，请检查笔刷范围'), type:'err'}); return }
    const mode = brush?.mode || 'paint'
    if (mode === 'paint' && !s.sel.bone) {
      const b = this.pickBone(p.x, p.y)
      if (!b) { s.emit('toast', { text: t("权重工具：先在层级里选一根目标骨骼"), type: 'err' }); return }
      s.selectBone(b.name)
    }
    const bone = s.doc.bones.findIndex(b=>b.name===s.sel.bone)
    this.drag = {type:'weight', meshes, mode, bone, radius:brush?.radius || 22, edited:false, doc:s.doc}
    this.updateWeight(p,e,0.35)
  }

  updateWeight(p,e,amount=0.12) {
    const s = this.state, d = this.drag
    if (d.doc !== s.doc) return
    const patches = []
    for (const {slot,att} of d.meshes) {
      if (s.isSlotHidden(slot.name) || s.skel.currentAttachment(slot) !== att) continue
      const sv = this.meshScreenVerts(slot,att)
      if (!sv) continue
      const targets = []
      for (let vi=0; vi<sv.length; vi++) {
        const r = Math.hypot(sv[vi].x-p.x,sv[vi].y-p.y)/d.radius
        if (r<1) targets.push({vi,strength:(1-r)**2})
      }
      if (!targets.length) continue
      const delta = e?.altKey ? -amount : amount
      const patch = brushPatch(att,targets,d.mode,delta,s.skel.setupWorldByIndex,slot.boneIndex,d.bone)
      if (patch) patches.push({att,data:patch.data})
    }
    if (!patches.length) return
    if (!d.edited) { s.beginEdit('刷权重'); d.edited = true }
    for (const {att,data} of patches) Object.assign(att,data)
    if (d.mode === 'paint' || d.mode === 'smooth') {
      s.skel.clearAttachmentCache()
      s.applyPose()
      s.emit('keys')
    }
  }

  drawWeightHeat(ctx) {
    for (const m of brushMeshes(this.state,this.weightBrush)) this.drawMeshWeights(ctx,m)
    ctx.save()
    ctx.strokeStyle = this.tools.hover
    ctx.beginPath()
    ctx.arc(this.mouse.x,this.mouse.y,this.weightBrush?.radius || 22,0,Math.PI*2)
    ctx.stroke()
    ctx.restore()
  }

  drawMeshWeights(ctx,t) {
    const s = this.state
    const sv = this.meshScreenVerts(t.slot, t.att)
    if (!sv) return
    const boneIdx = s.doc.bones.findIndex((b) => b.name === s.sel.bone)
    const att = s.meshAttachment(t.slot.name, t.slot.attachmentName)
    if (!att) return
    const mesh = decodeMesh(att)
    const locks = new Set(att.locks || [])
    const marks = this.weightPreview?.att === att ? this.weightPreview.changed : null
    ctx.save()
    for (let i = 0; i < sv.length; i++) {
      const w = mesh.weighted
        ? (mesh.verts[i]?.infl.find(x => x.boneIndex === boneIdx)?.w ?? 0)
        : Number(t.slot.bone.index === boneIdx)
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
      if (locks.has(i)) {
        ctx.fillStyle = '#152331'
        ctx.fillRect(p.x-4,p.y-4,8,8)
        ctx.strokeStyle = '#fff'
        ctx.strokeRect(p.x-4,p.y-4,8,8)
      }
      if (marks?.has(i)) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2)
        ctx.lineWidth = 4
        ctx.strokeStyle = '#101724'
        ctx.stroke()
        ctx.lineWidth = 2
        ctx.strokeStyle = this.tools.hover
        ctx.stroke()
      }
      if (w > 0.01 && s.cam.zoom > 0.9) {
        ctx.fillStyle = this.tools.weightText
        ctx.font = '9px Consolas, monospace'
        ctx.fillText(Math.round(w * 100) + '%', p.x + 6, p.y - 5)
      }
    }
    ctx.restore()
  }

  // ---------------------------------------------------------------- 拾取
  pickBone(sx, sy, cycle=false) {
    const hits=[]
    const display=boneDisplay(this.state.view.boneDisplay),scale=display.scale
    let bestJoint = null, bestShaft = null
    let jointDistance = Infinity, shaftDistance = Infinity
    const active = this.state.sel.bone
    for (const shape of this.visibleBoneGeometry()) {
      const { head, tail, length, selected } = shape
      const pivotDistance = Math.hypot(sx - head.x, sy - head.y)
      const r=boneRadius(length,scale,selected)
      const radius=Math.max(selected?10:8,r+2,display.outline==='ring'?ringRadius(display,selected)*1.25+2:0)
      const shaftRadius=Math.max(selected?8:6,r*(1-pivotDistance/Math.max(length,1))+2)
      const distance=length>2?distToSegment(sx,sy,head.x,head.y,tail.x,tail.y):Infinity
      if (cycle && (pivotDistance<=radius || distance<=shaftRadius)) hits.push(shape.bone)
      if (pivotDistance <= radius
        && (pivotDistance < jointDistance || (pivotDistance === jointDistance && (selected || bestJoint?.name !== active)))) {
        bestJoint = shape.bone
        jointDistance = pivotDistance
      }
      if (length > 2) {
        if (distance <= shaftRadius
          && (distance < shaftDistance || (distance === shaftDistance && (selected || bestShaft?.name !== active)))) {
          bestShaft = shape.bone
          shaftDistance = distance
        }
      }
    }
    if(hits.length>1 && hits.some(b=>b.name===active)) return hits[(hits.findIndex(b=>b.name===active)+1)%hits.length]
    return bestJoint || bestShaft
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
    const target = s.ensurePaintTarget(s.sel.slot, w)
    if (!target || target.error) { s.emit('toast', { text: (target && target.error) || t("这张图不能直接绘制"), type: 'err' }); return }
    if (target.outside) return
    const px = target.pixel
    s.stampPaint(target, px.x, px.y, e.pressure || 1)
    s.dirty = true
    if (this.renderer) this.renderer.invalidateImage(target.att.path)
    this.drag = { type: 'paint', target, last: px }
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
    const isPan = e.button === 1 || e.button === 2 || (e.altKey && s.tool !== 'weight') || (s.view.cleanPreview && e.button === 0)
    if (isPan) {
      this.drag = { type: 'pan', sx: p.x, sy: p.y, camX: s.cam.x, camY: s.cam.y }
      this.overlay.style.cursor = 'grabbing'
      return
    }
    if (e.button !== 0 || s.view.cleanPreview) return
    const bone = this.pickBone(p.x, p.y, e.ctrlKey && s.tool==='select')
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
    const savePose = !s.animName || s.autoKey
    if (savePose) s.beginEdit({ rotate: "旋转骨骼", translate: "平移骨骼", scale: "缩放骨骼", shear: "剪切骨骼" }[s.tool] || "编辑骨骼")
    this.drag = {
      type: s.tool, savePose, bone: b, startW: w, startX: p.x, startY: p.y,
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
    const d = this.drag
    if (d) {
      if (d.type === 'pan') {
        s.cam.x = d.camX - (p.x - d.sx) / s.cam.zoom
        s.cam.y = d.camY + (p.y - d.sy) / s.cam.zoom
        s.emit('cam')
        return
      }
      if (s.view.cleanPreview) return
      if (d.type === 'createbone') {
        d.endW=w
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
        s.setBonePose(b.name, field, d.pose[field] + delta)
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
        s.setBonePose(b.name, 'x', nx)
        s.setBonePose(b.name, 'y', ny)
      } else if (d.type === 'scale') {
        const dist = Math.hypot(w.x - d.worldStart.x, w.y - d.worldStart.y)
        let f = Math.max(0.01, dist / d.startDist)
        if (e.shiftKey) f = Math.round(f * 10) / 10
        const sx = d.pose.scaleX * f
        s.setBonePose(b.name, 'scaleX', sx)
        if (e.shiftKey) s.setBonePose(b.name, 'scaleY', d.pose.scaleY * f)
      } else if (d.type === 'shear') {
        const a = Math.atan2(w.y - d.worldStart.y, w.x - d.worldStart.x)
        let delta = (a - d.startAngle) * RAD
        s.setBonePose(b.name, 'shearX', d.pose.shearX + delta)
      }
      return
    }
    const inside = e.target === this.overlay
    if (!inside || s.view.cleanPreview) {
      this.hover = null
      this.hoverVertex = -1
      this.overlay.style.cursor = s.view.cleanPreview ? 'grab' : ''
      return
    }
    const selectsBone = !s.tool || s.tool === 'select' || (!s.sel.bone
      && !['bone', 'deform', 'paint'].includes(s.tool))
    const bone = selectsBone ? this.pickBone(p.x, p.y) : null
    this.hover = bone ? { name: bone.name } : null
    if (s.tool === 'deform') {
      const hit = this.nearestVertex(p)
      this.hoverVertex = hit ? hit.vi : -1
    } else this.hoverVertex = -1
    s.emit('cursor', { wx: w.x, wy: w.y })
    this.overlay.style.cursor = ['bone', 'paint'].includes(s.tool) ? 'crosshair' : bone ? 'pointer' : 'default'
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
    if (d.type === 'createbone' && s.view.cleanPreview) {
      this.drag = null
      return
    }
    if (d.type === 'createbone') {
      const p = this.local(e)
      const w = this.s2w(p.x, p.y)
      const parentName = s.sel.bone || (s.skel.bones[0] && s.skel.bones[0].name)
      const parent = parentName ? s.skel.boneByName.get(parentName) : null
      const inv=parent && invert(parent.world)
      const local=v=>inv?applyM(inv,v.x,v.y):v
      const {x:lx,y:ly}=local(d.startW)
      const end=local(w)
      const rot=Math.atan2(end.y-ly,end.x-lx)*RAD
      const len=Math.hypot(end.x-lx,end.y-ly)
      if (len>.005 && Math.hypot(w.x-d.startW.x,w.y-d.startW.y)*s.cam.zoom>2) {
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
      if (d.edited) s.endEdit()
      s.emit('sel')
    } else if (d.type === 'pan') {
      this.overlay.style.cursor = s.view.cleanPreview ? 'grab' : ''
    } else if (d.savePose) {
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
    if (s.view.cleanPreview || e.ctrlKey) return
    const p = this.local(e)
    const att = this.pickAttachment(p.x, p.y)
    if (att) {
      s.selectSlot(att.slot.name)
      s.emit('focus-attachment', { slot: att.slot.name, att: att.attachment })
    }
  }

  emitSel() { this.state.emit('sel') }
}

// Intersect the parameter intervals where the segment is inside each slab.
function segmentTouchesBox(a,b,left,top,right,bottom) {
  let lo=0,hi=1
  for(const [start,end,min,max] of [[a.x,b.x,left,right],[a.y,b.y,top,bottom]]){
    if(start===end){
      if(start<min || start>max)return false
      continue
    }
    const u=(min-start)/(end-start),v=(max-start)/(end-start)
    lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v))
    if(lo>hi)return false
  }
  return true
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
