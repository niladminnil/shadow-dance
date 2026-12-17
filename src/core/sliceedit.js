// 骨匠 OSSA — 切片编辑会话
// 编辑单个图集区域/独立图片；支持中心锁定、透明画布外扩、画笔/橡皮。
// 提交时：选中切片独立成页，原页其他区域不动；饥荒帧同步回写帧矩形/顶点/UV。
import { buildAlphaMesh, regionToCanvas } from './automsh.js'
import { normName } from './assets.js'
import { composePaint, growPaint, loadPaint, paintSnapshot, paintTarget, restorePaint, savePaint, writable } from './paint-layers.js'
import { DEG } from './math.js'

const MAX_SIDE = 4096
// 编辑器最大笔尖为 300 像素。只保留一份用于绘制的蒙版与着色结果。
const MAX_TIP_RASTER_SIDE = 640
let tipRaster = null

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)) }

function canvasOf(w, h) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

function copyCanvas(src) {
  const c = canvasOf(src.width, src.height)
  c.getContext('2d').drawImage(src, 0, 0)
  return c
}

export function sliceSourceForAttachment(assets, att, preferredMode) {
  if (!att) return null
  const attName = att.__name || att.path || ''
  // 饥荒单符号：dstExportRect 是原始帧整块纹理（含透明边），优先用它
  if (!preferredMode && att.dstRegion && att.dstExportRect) {
    const region = assets.findRegion(att.dstRegion)
    const page = region && assets.pages.get(region.page)
    if (region && page && page.image) {
      const r = att.dstExportRect
      return { mode: 'dst', region, page, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, attName }
    }
  }
  const region = preferredMode === 'image' ? null : assets.findRegion(att.path || attName)
  if (region && !String(region.name).startsWith('__page')) {
    const page = assets.pages.get(region.page)
    if (page && page.image) {
      return {
        mode: 'region', region, page,
        rect: { x: region.x, y: region.y, w: region.originalWidth || region.width, h: region.originalHeight || region.height },
        attName,
      }
    }
  }
  const image = preferredMode === 'region' ? null : assets.findImage(att.path || attName)
  if (image && image.image) {
    return {
      mode: 'image', image, page: null, region: null,
      rect: { x: 0, y: 0, w: image.width, h: image.height },
      attName,
    }
  }
  return null
}

/** 创建切片编辑会话：原图像素 + 四周可绘制透明区。 */
export function createSliceSession(assets, att, opts = {}) {
  const src = sliceSourceForAttachment(assets, att, opts.mode)
  if (!src) return { error: '找不到可编辑的切片纹理' }
  if (![src.rect.w, src.rect.h].every((v) => Number.isFinite(v) && v >= 1)) return { error: '切片尺寸无效' }

  const w = Math.round(src.rect.w)
  const h = Math.round(src.rect.h)
  if (w > MAX_SIDE || h > MAX_SIDE) return { error: `切片宽度和高度不能超过 ${MAX_SIDE} 像素` }
  const pad = opts.fixedSize ? 0 : Math.max(16, Math.min(128, Math.round(Math.max(w, h) * 0.35)))
  const canvasW = Math.min(MAX_SIDE, w + pad * 2)
  const canvasH = Math.min(MAX_SIDE, h + pad * 2)
  const left = Math.round((canvasW - w) / 2)
  const top = Math.round((canvasH - h) / 2)

  const canvas = canvasOf(canvasW, canvasH)
  const ctx = canvas.getContext('2d',{willReadFrequently:true})
  const sourceSurface = (src.page || src.image).image
  try {
    if (src.mode === 'region') ctx.drawImage(regionToCanvas(src.region, src.page).canvas, left, top)
    else ctx.drawImage(sourceSurface, src.rect.x, src.rect.y, w, h, left, top, w, h)
  } catch { return { error: '无法读取切片像素' } }

  const session = {
    mode: src.mode,
    assets,
    att,
    attName: src.attName,
    regionName: src.region ? src.region.name : null,
    pageName: src.page ? src.page.name : null,
    imageName: src.image ? src.image.name : null,
    sourcePage: src.page,
    sourceRegion: src.region,
    sourceImage: src.image,
    sourceSurface,
    oldRect: { ...src.rect },
    original: { x: left, y: top, w, h },
    pivot: { x: left + w / 2, y: top + h / 2 },
    canvas,
    used: { x: left, y: top, w, h },
    history: [],
    redo: [],
    base: null,
    dirty: false,
    grew: false,
    maxSide: MAX_SIDE,
    fixedSize: !!opts.fixedSize,
  }
  loadPaint(session,(src.image||src.page).paint)
  try { session.base = snapshot(session) } catch { return { error: '无法读取切片像素' } }
  return session
}

export function snapshot(session,pixelStroke=false) {
  const ctx = session.canvas.getContext('2d')
  return {
    width: session.canvas.width,
    height: session.canvas.height,
    ...(session.layers ? paintSnapshot(session,pixelStroke) : {data: ctx.getImageData(0, 0, session.canvas.width, session.canvas.height)}),
    original: { ...session.original },
    pivot: { ...session.pivot },
    used: { ...session.used },
    dirty: session.dirty,
  }
}

function restore(session, snap) {
  session.sampledStroke = null
  if(snap.layers)restorePaint(session,snap)
  else {
    if(session.layers){session.layers=null;session.canvas=canvasOf(snap.width,snap.height)}
    session.canvas.width = snap.width
    session.canvas.height = snap.height
    session.canvas.getContext('2d').putImageData(snap.data, 0, 0)
  }
  session.original = { ...snap.original }
  session.pivot = { ...snap.pivot }
  session.used = { ...snap.used }
  session.dirty = snap.dirty
}

export function beginStroke(session,pixelStroke=false) {
  session.sampledStroke = null
  session.history.push(snapshot(session,pixelStroke))
  const area=session.canvas.width*session.canvas.height
  const max=session.layers ? Math.max(2, Math.min(16, Math.floor(48*1024*1024/area))) : area > 1024 * 1024 ? 4 : 12
  if (session.history.length > max) session.history.shift()
  session.redo.length = 0
}

export function endStroke(session) {
  session.sampledStroke = null
  composePaint(session)
  session.dirty = true
}

export function undoStroke(session) {
  const snap = session.history.pop()
  if (!snap) return false
  session.redo.push(snapshot(session))
  restore(session, snap)
  return true
}

export function redoStroke(session) {
  const snap = session.redo.pop()
  if (!snap) return false
  session.history.push(snapshot(session))
  restore(session, snap)
  return true
}

export function resetSession(session) {
  session.history.push(snapshot(session))
  session.redo.length = 0
  restore(session, session.base)
  session.grew = false
}

/** 画布向某方向扩展，返回是否扩展成功 */
function expandCanvas(session, dl, dt, dr, db) {
  if (session.fixedSize) return null
  dl = Math.max(0, Math.round(dl)); dt = Math.max(0, Math.round(dt))
  dr = Math.max(0, Math.round(dr)); db = Math.max(0, Math.round(db))
  if (!dl && !dt && !dr && !db) return null
  const nw = session.canvas.width + dl + dr
  const nh = session.canvas.height + dt + db
  if (nw > session.maxSide || nh > session.maxSide) return null
  if(session.layers){
    if(!growPaint(session,nw,nh,dl,dt))return null
  }else{
    const old = copyCanvas(session.canvas)
    session.canvas.width = nw
    session.canvas.height = nh
    const ctx = session.canvas.getContext('2d')
    ctx.drawImage(old, dl, dt)
  }
  session.original.x += dl; session.original.y += dt
  session.pivot.x += dl; session.pivot.y += dt
  session.used.x += dl; session.used.y += dt
  if (session.base && !session.layers) {
    session.base.width = nw
    session.base.height = nh
    // base 的 ImageData 需要同步平移，恢复原始时保持位置
    const bc = canvasOf(nw, nh)
    const bctx = bc.getContext('2d')
    bctx.putImageData(session.base.data, dl, dt)
    session.base.data = bctx.getImageData(0, 0, nw, nh)
    session.base.original.x += dl; session.base.original.y += dt
    session.base.pivot.x += dl; session.base.pivot.y += dt
    session.base.used.x += dl; session.base.used.y += dt
  }
  session.grew = true
  session.lastShift = { x: dl, y: dt }
  return { dl, dt, dr, db, x: dl, y: dt }
}

function ensureRoom(session, x, y, radius) {
  if(session.selection||session.editMask||session.layers?.[session.active].alphaLock)return null
  const margin = 6
  let dl = 0, dt = 0, dr = 0, db = 0
  if (x - radius < margin) dl = Math.max(32, Math.ceil(margin + radius - x))
  if (y - radius < margin) dt = Math.max(32, Math.ceil(margin + radius - y))
  if (x + radius > session.canvas.width - margin) dr = Math.max(32, Math.ceil(x + radius + margin - session.canvas.width))
  if (y + radius > session.canvas.height - margin) db = Math.max(32, Math.ceil(y + radius + margin - session.canvas.height))
  return expandCanvas(session, dl, dt, dr, db)
}

/** 一次把整条笔画的包围盒扩够，避免逐点扩边时坐标反复错位。 */
function ensureBox(session, x0, y0, x1, y1, halfWidth, halfHeight = halfWidth) {
  if(session.selection||session.editMask||session.layers?.[session.active].alphaLock)return null
  const margin = 6
  const minX = Math.min(x0, x1) - halfWidth, maxX = Math.max(x0, x1) + halfWidth
  const minY = Math.min(y0, y1) - halfHeight, maxY = Math.max(y0, y1) + halfHeight
  let dl = 0, dt = 0, dr = 0, db = 0
  if (minX < margin) dl = Math.max(32, Math.ceil(margin - minX))
  if (minY < margin) dt = Math.max(32, Math.ceil(margin - minY))
  if (maxX > session.canvas.width - margin) dr = Math.max(32, Math.ceil(maxX + margin - session.canvas.width))
  if (maxY > session.canvas.height - margin) db = Math.max(32, Math.ceil(maxY + margin - session.canvas.height))
  return expandCanvas(session, dl, dt, dr, db)
}

function colorAlpha(hex, alpha) {
  const s = String(hex || '#ffffff').replace('#', '')
  const n = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.padEnd(6, '0').slice(0, 6)
  const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`
}

export function brushRadius(brush, pressure) {
  const p = clamp(pressure, 0.05, 1)
  const base = Math.max(1, brush.size || 32)
  return Math.max(0.5, (base * (brush.pressureSize === false ? 1 : 0.18 + 0.82 * p)) / 2)
}

function sampledTip(brush) {
  const tip = brush.tip
  if (brush.effect || brush.eraser || !tip || !(tip.mask instanceof Uint8Array)) return null
  const { width, height } = tip
  if (!Number.isInteger(width) || width < 1 || width > MAX_SIDE ||
      !Number.isInteger(height) || height < 1 || height > MAX_SIDE || tip.mask.length !== width * height) return null
  return tip
}

function tipFootprint(tip, size) {
  const scale = size / Math.max(tip.width, tip.height)
  return { width: tip.width * scale, height: tip.height * scale }
}

export function brushFootprint(brush, pressure) {
  const size = brushRadius(brush, pressure) * 2
  const tip = sampledTip(brush)
  return tip ? tipFootprint(tip, size) : { width: size, height: size }
}

function sampledSurface(tip, color) {
  const { mask, width, height } = tip
  // 导入的蒙版只读。一次缩样限制缓存的画布尺寸。
  if (!tipRaster || tipRaster.mask !== mask || tipRaster.width !== width || tipRaster.height !== height) {
    const size = tipFootprint(tip, Math.min(MAX_TIP_RASTER_SIDE, Math.max(width, height)))
    const canvas = canvasOf(size.width, size.height)
    const ctx = canvas.getContext('2d')
    const pixels = ctx.createImageData(canvas.width, canvas.height)
    if (canvas.width === width && canvas.height === height) {
      for (let i = 0; i < mask.length; i++) pixels.data[i * 4 + 3] = mask[i]
    } else {
      // 按块平均透明度，避免缩小时跳过细纹。
      for (let y = 0; y < canvas.height; y++) {
        const top = Math.floor(y * height / canvas.height)
        const bottom = Math.floor((y + 1) * height / canvas.height)
        for (let x = 0; x < canvas.width; x++) {
          const left = Math.floor(x * width / canvas.width)
          const right = Math.floor((x + 1) * width / canvas.width)
          let total = 0
          for (let row = top; row < bottom; row++) {
            for (let col = left; col < right; col++) total += mask[row * width + col]
          }
          pixels.data[(y * canvas.width + x) * 4 + 3] = total / ((right - left) * (bottom - top))
        }
      }
    }
    tipRaster = { mask, width, height, canvas, ctx, pixels, color: null }
  }
  if (tipRaster.color !== color) {
    const { canvas, ctx, pixels } = tipRaster
    ctx.putImageData(pixels, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = colorAlpha(color, 1)
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    tipRaster.color = color
  }
  return tipRaster.canvas
}

function brushAlpha(brush, pressure) {
  const p = clamp(pressure, 0.05, 1)
  const op = brush.opacity == null ? 0.95 : brush.opacity
  const flow = brush.flow == null ? 0.9 : brush.flow
  return clamp(op * flow * (brush.pressureOpacity === false ? 1 : 0.15 + 0.85 * p), 0, 1)
}

function startDab(session,eraser){
  const ctx=paintTarget(session).getContext('2d')
  ctx.save()
  if(session.selection){
    const {x,y,w,h}=session.selection
    ctx.beginPath()
    ctx.rect(x,y,w,h)
    ctx.clip()
  }
  ctx.globalCompositeOperation=eraser?'destination-out':!session.editMask&&session.layers?.[session.active].alphaLock?'source-atop':'source-over'
  return ctx
}
function canPaint(s,brush){
  return writable(s)&&!(brush.eraser&&s.layers?.[s.active].alphaLock&&!s.editMask)
}
function drawSampledDab(session, ctx, tip, surface, brush, x, y, pressure) {
  const { width, height } = tipFootprint(tip, brushRadius(brush, pressure) * 2)
  const left = x - width / 2, top = y - height / 2
  ctx.globalAlpha = brushAlpha(brush, pressure)
  ctx.drawImage(surface, left, top, width, height)
  unionUsed(session, left - 2, top - 2, left + width + 2, top + height + 2)
}

function stampSampledLine(session, x0, y0, x1, y1, p0, p1, brush, tip) {
  if (![x0, y0, x1, y1, p0, p1].every(Number.isFinite)) return false
  p0 = clamp(p0, 0.05, 1); p1 = clamp(p1, 0.05, 1)
  const { width, height } = tipFootprint(tip, brushRadius(brush, Math.max(p0, p1)) * 2)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false
  const halfWidth = width / 2, halfHeight = height / 2
  const shift = ensureBox(session, x0, y0, x1, y1, halfWidth, halfHeight)
  if (shift) { x0 += shift.dl; y0 += shift.dt; x1 += shift.dl; y1 += shift.dt }
  // 画布到达上限后，仅对可见范围落笔。
  const span = clippedSpan(session, x0, y0, x1, y1, halfWidth, halfHeight)
  if (!span) { session.sampledStroke = null; return false }
  const dx = x1 - x0, dy = y1 - y0, dp = p1 - p0
  const startX = clamp(x0 + dx * span.from, -halfWidth, session.canvas.width + halfWidth)
  const startY = clamp(y0 + dy * span.from, -halfHeight, session.canvas.height + halfHeight)
  const endX = clamp(x0 + dx * span.to, -halfWidth, session.canvas.width + halfWidth)
  const endY = clamp(y0 + dy * span.to, -halfHeight, session.canvas.height + halfHeight)
  const startPressure = p0 + dp * span.from, endPressure = p0 + dp * span.to
  const distance = Math.hypot(endX - startX, endY - startY)
  const previous = session.sampledStroke
  const continuous = span.from === 0 && previous?.brush === brush &&
    Math.abs(x0 - session.original.x - previous.x) < 1e-6 && Math.abs(y0 - session.original.y - previous.y) < 1e-6
  let traveled = continuous ? previous.traveled : 0
  let dabPressure = continuous ? previous.dabPressure : startPressure
  const surface = sampledSurface(tip, brush.color)
  const ctx=startDab(session,false)
  ctx.imageSmoothingEnabled = true
  if (!continuous) drawSampledDab(session, ctx, tip, surface, brush, startX, startY, startPressure)
  if (distance > 0) {
    const aspect = tipFootprint(tip, 1)
    const directionalSize = 1 / Math.hypot((endX - startX) / distance / aspect.width, (endY - startY) / distance / aspect.height)
    const spacing = brush.spacing ?? tip.spacing
    // 沿着细长笔尖的短轴移动时，缩短实际间距。
    const fraction = (Number.isFinite(spacing) ? clamp(spacing, 0.01, 10) : 0.12) * Math.min(1, 2 * directionalSize)
    const step = () => Math.max(0.5, brushRadius(brush, dabPressure) * 2 * fraction)
    let lastDab = 0
    for (let along = Math.max(0, step() - traveled); along <= distance + 1e-6; along += step()) {
      lastDab = Math.min(along, distance)
      const t = lastDab / distance
      dabPressure = startPressure + (endPressure - startPressure) * t
      drawSampledDab(session, ctx, tip, surface, brush, startX + (endX - startX) * t, startY + (endY - startY) * t, dabPressure)
      traveled = 0
    }
    traveled += distance - lastDab
  }
  ctx.restore()
  session.sampledStroke = span.to === 1 ? { brush, x: x1 - session.original.x, y: y1 - session.original.y, traveled, dabPressure } : null
  return true
}

function stamp(session, x, y, pressure, brush) {
  const radius = brushRadius(brush, pressure)
  const shift = brush.eraser ? null : ensureRoom(session, x, y, radius)
  if (shift) { x += shift.dl; y += shift.dt }
  else {
    // 到达画布上限仍然画，避免手感断掉
    if (x < -radius || y < -radius || x > session.canvas.width + radius || y > session.canvas.height + radius) return false
  }
  const ctx=startDab(session,brush.eraser)
  const alpha = brushAlpha(brush, pressure)
  const eraser = !!brush.eraser
  const hardness = clamp(brush.hardness == null ? 0.65 : brush.hardness, 0, 1)
  if(brush.tiltScale&&brush.tiltScale<1){
    ctx.translate(x,y)
    ctx.rotate(brush.tiltAngle)
    ctx.scale(1,brush.tiltScale)
    ctx.translate(-x,-y)
  }
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  if(brush.effect){
    const extent=Math.ceil(radius),size=extent*2+4
    if(!brush.patch||brush.patch.width!==size)brush.patch=canvasOf(size,size)
    const c=brush.patch.getContext('2d')
    const previous=brush.effect==='smudge'&&brush.previous||{x:x-session.original.x,y:y-session.original.y}
    c.clearRect(0,0,size,size)
    c.drawImage(ctx.canvas,size/2-previous.x-session.original.x,size/2-previous.y-session.original.y)
    brush.previous={x:x-session.original.x,y:y-session.original.y}
    if(brush.effect==='blend'){
      c.fillStyle=colorAlpha(brush.color,.32)
      c.fillRect(0,0,size,size)
    }
    ctx.clip()
    ctx.globalAlpha=alpha
    if(brush.effect==='blur')ctx.filter='blur('+Math.max(.6,radius/6)+'px)'
    ctx.drawImage(brush.patch,x-size/2,y-size/2)
    ctx.restore()
    unionUsed(session,x-extent-2,y-extent-2,x+extent+2,y+extent+2)
    return true
  }
  if (hardness >= 0.98) {
    ctx.fillStyle = eraser ? `rgba(0,0,0,${alpha})` : colorAlpha(brush.color, alpha)
  } else {
    const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(0.6, radius))
    const solid = eraser ? `rgba(0,0,0,${alpha})` : colorAlpha(brush.color, alpha)
    const soft = eraser ? 'rgba(0,0,0,0)' : colorAlpha(brush.color, 0)
    g.addColorStop(0, solid)
    g.addColorStop(Math.min(0.98, Math.max(0.01, hardness)), solid)
    g.addColorStop(1, soft)
    ctx.fillStyle = g
  }
  ctx.fill()
  ctx.restore()
  const ext = radius + 2
  unionUsed(session, x - ext, y - ext, x + ext, y + ext)
  return true
}

function unionUsed(session, x0, y0, x1, y1) {
  if(session.layers){
    if(!session.damage)session.damage={x0,y0,x1,y1}
    else{
      const d=session.damage
      d.x0=Math.min(d.x0,x0);d.y0=Math.min(d.y0,y0)
      d.x1=Math.max(d.x1,x1);d.y1=Math.max(d.y1,y1)
    }
  }
  const u = session.used
  const nx0 = Math.min(u.x, x0), ny0 = Math.min(u.y, y0)
  const nx1 = Math.max(u.x + u.w, x1), ny1 = Math.max(u.y + u.h, y1)
  u.x = nx0; u.y = ny0; u.w = nx1 - nx0; u.h = ny1 - ny0
}

export function stampAt(session, x, y, pressure, brush) {
  if(!canPaint(session,brush))return false
  session.lastShift = null
  session.sampledStroke = null
  const tip = sampledTip(brush)
  const ok=tip?stampSampledLine(session,x,y,x,y,pressure,pressure,brush,tip):stamp(session,x,y,pressure,brush)
  flushPaint(session)
  return ok
}

/** 一笔里的多段点一次扩够画布，避免逐段重复扩边导致画布暴涨。 */
export function stampPath(session, points, brush) {
  if(!canPaint(session,brush))throw Error('Paint layer is hidden, locked or alpha protected')
  const pts = (points || []).map((p) => Array.isArray(p) ? { x: +p[0], y: +p[1], p: p.length > 2 ? +p[2] : 1 } : { x: +p.x, y: +p.y, p: p.p == null ? 1 : +p.p })
  if (!pts.length || pts.some(({ x, y, p }) => !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(p))) return false
  const origin = { ...session.original }
  if (!brush.eraser) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, pressure = 0
    for (const point of pts) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
      pressure = Math.max(pressure, point.p)
    }
    const { width, height } = brushFootprint(brush, pressure)
    ensureBox(session, minX, minY, maxX, maxY, width / 2, height / 2)
  }
  const first = pts[0]
  stampAt(session, first.x + (session.original.x - origin.x), first.y + (session.original.y - origin.y), first.p, brush)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const dx = session.original.x - origin.x, dy = session.original.y - origin.y
    stampLine(session, a.x + dx, a.y + dy, b.x + dx, b.y + dy, a.p, b.p, brush)
  }
  return true
}

function clippedSpan(session, x0, y0, x1, y1, halfWidth, halfHeight = halfWidth) {
  let from = 0, to = 1
  for (const [start, delta, limit, radius] of [[x0, x1 - x0, session.canvas.width, halfWidth], [y0, y1 - y0, session.canvas.height, halfHeight]]) {
    if (!Number.isFinite(delta)) return null
    if (delta === 0) {
      if (start < -radius || start > limit + radius) return null
      continue
    }
    const a = (-radius - start) / delta, b = (limit + radius - start) / delta
    from = Math.max(from, Math.min(a, b))
    to = Math.min(to, Math.max(a, b))
  }
  return from <= to ? { from, to } : null
}

/** 沿线段按笔刷间距连续落点；pressure 可传起止两端的压力。 */
export function stampLine(session, x0, y0, x1, y1, p0, p1, brush) {
  if(!canPaint(session,brush))return false
  const ok=drawLine(session,x0,y0,x1,y1,p0,p1,brush)
  flushPaint(session)
  return ok
}
function flushPaint(session){
  const d=session.damage
  if(!d)return
  const x=Math.floor(d.x0), y=Math.floor(d.y0)
  composePaint(session,{x,y,w:Math.ceil(d.x1)-x,h:Math.ceil(d.y1)-y})
  session.damage=null
}
function drawLine(session,x0,y0,x1,y1,p0,p1,brush){
  session.lastShift = null
  const tip = sampledTip(brush)
  if (tip) return stampSampledLine(session, x0, y0, x1, y1, p0, p1, brush, tip)
  const radius = brushRadius(brush, Math.max(p0, p1))
  const shift = brush.eraser ? null : ensureBox(session, x0, y0, x1, y1, radius)
  if (shift) { x0 += shift.dl; y0 += shift.dt; x1 += shift.dl; y1 += shift.dt }
  if (brush.eraser || !shift) {
    const span = clippedSpan(session, x0, y0, x1, y1, radius)
    if (!span) return false
    const dx = x1 - x0, dy = y1 - y0, dp = p1 - p0
    x1 = x0 + dx * span.to; y1 = y0 + dy * span.to; p1 = p0 + dp * span.to
    x0 += dx * span.from; y0 += dy * span.from; p0 += dp * span.from
  }
  const dist = Math.hypot(x1 - x0, y1 - y0)
  const size = brushRadius(brush, Math.max(p0, p1)) * 2
  const step = Math.max(0.7, size * (brush.spacing == null ? 0.12 : brush.spacing))
  const n = Math.max(1, Math.ceil(dist / step))
  for (let i = 1; i <= n; i++) {
    const t = i / n
    if (!stamp(session, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, p0 + (p1 - p0) * t, brush) && !brush.eraser) break
  }
  return true
}

/** 只统计有像素的包围盒，并与原始切片取并集；提交时只裁掉真正没用到的透明边。 */
export function usedBounds(session) {
  const w = session.canvas.width, h = session.canvas.height
  const data = session.canvas.getContext('2d').getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return { ...session.original }
  const o = session.original
  return {
    x: Math.min(o.x, x0), y: Math.min(o.y, y0),
    w: Math.max(o.x + o.w, x1 + 1) - Math.min(o.x, x0),
    h: Math.max(o.y + o.h, y1 + 1) - Math.min(o.y, y0),
  }
}

function cropSession(session) {
  const used = usedBounds(session)
  const c = canvasOf(used.w, used.h)
  c.getContext('2d').drawImage(session.canvas, used.x, used.y, used.w, used.h, 0, 0, used.w, used.h)
  return { canvas: c, used }
}

function uniquePageName(assets, base) {
  let n = base + '~slice'
  let i = 2
  while (assets.pages.has(n)) n = base + '~slice' + i++
  return n
}

function setNewRegion(assets, oldRegion, pageName, w, h) {
  const newRegion = {
    ...oldRegion,
    page: pageName,
    x: 0, y: 0, width: w, height: h,
    originalWidth: w, originalHeight: h,
    offsetX: 0, offsetY: 0,
    rotate: false, degrees: 0,
    u: 0, v: 0, u2: 1, v2: 1,
    __sliceEdited: true,
  }
  assets.regionList = assets.regionList.filter((r) => r !== oldRegion)
  assets.regions.delete(oldRegion.name)
  assets._normRegions.delete(normName(oldRegion.name))
  assets.addRegions([newRegion], [])
  return newRegion
}

function hasDeformForAttachment(state, skinName, slotName, attName) {
  return Object.values(state.doc.animations || {}).some((anim) => anim.deform?.[skinName]?.[slotName]?.[attName]?.length)
}

/** 从 UV 面积最大的三角形取得纹理坐标到骨骼局部坐标的关系。 */
function textureToVertices(att) {
  const { uvs, vertices, triangles } = att
  if (!Array.isArray(uvs) || !Array.isArray(vertices) || !Array.isArray(triangles)) return null
  let best = null
  let bestArea = 1e-12
  for (let i = 0; i + 2 < triangles.length; i += 3) {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2
    const u = uvs[a], v = uvs[a + 1]
    const bu = uvs[b] - u, bv = uvs[b + 1] - v
    const cu = uvs[c] - u, cv = uvs[c + 1] - v
    const det = bu * cv - bv * cu
    if (!Number.isFinite(det) || Math.abs(det) <= bestArea) continue
    const x = vertices[a], y = vertices[a + 1]
    const bx = vertices[b] - x, by = vertices[b + 1] - y
    const cx = vertices[c] - x, cy = vertices[c + 1] - y
    best = (uu, vv) => {
      const du = uu - u, dv = vv - v
      const f = (du * cv - dv * cu) / det, g = (bu * dv - bv * du) / det
      return [x + f * bx + g * cx, y + f * by + g * cy]
    }
    // 取 UV 面积最大的三角形，避免细碎的原生轮廓三角形放大坐标量化误差。
    bestArea = Math.abs(det)
  }
  if (!best) return null
  // 只在原网格确实使用同一套映射时，才用它来生成外扩部分。
  for (let i = 0; i < vertices.length; i += 2) {
    const [x, y] = best(uvs[i], uvs[i + 1])
    if (!(Math.abs(x - vertices[i]) < 0.01 && Math.abs(y - vertices[i + 1]) < 0.01)) return null
  }
  return best
}

function dstAttachmentPatch(att, session, newW, newH, add) {
  if (!Array.isArray(att.uvs)) return null
  const { width: pageW, height: pageH } = session.sourcePage
  const rect = session.oldRect
  const box = att.dstFrameBox
  const width = (box?.w || att.width || rect.w) + add.left + add.right
  const height = (box?.h || att.height || rect.h) + add.top + add.bottom
  const patch = {
    path: session.regionName, width, height,
    dstExportRect: { x: 0, y: 0, w: newW, h: newH },
  }
  if (box) patch.dstFrameBox = { ...box, w: width, h: height }
  if (!add.any) {
    patch.uvs = att.uvs.map((value, i) => i % 2 ? (value * pageH - rect.y) / newH : (value * pageW - rect.x) / newW)
    return patch
  }
  const project = textureToVertices(att)
  if (!project) return null
  const quadUV = [0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]
  const vertices = []
  for (let i = 0; i < quadUV.length; i += 2) {
    const u = (quadUV[i] * newW + rect.x - add.left) / pageW
    const v = (quadUV[i + 1] * newH + rect.y - add.top) / pageH
    vertices.push(...project(u, v))
  }
  return { ...patch, vertices, uvs: quadUV, triangles: [0, 1, 2, 3, 4, 5], hull: 6, edges: undefined, locks: undefined }
}

function genericAttachmentPatch(att, session, crop, newW, newH, add) {
  if (!add.any || att.type === 'linkedmesh') return {}
  const oldW = session.original.w, oldH = session.original.h
  const unitW = (att.width || oldW) / oldW, unitH = (att.height || oldH) / oldH
  const patch = { width: newW * unitW, height: newH * unitH }
  if (att.type === 'mesh') {
    const project = textureToVertices(att)
    const mesh = project && buildAlphaMesh(crop.canvas, { maxSide: 256 })
    if (!mesh?.points.length) return null
    const vertices = [], uvs = []
    for (const [x, y] of mesh.points) {
      vertices.push(...project((x - add.left) / oldW, (y - add.top) / oldH))
      uvs.push(x / newW, y / newH)
    }
    return { ...patch, vertices, uvs, triangles: mesh.triangles, hull: mesh.points.length, edges: undefined, locks: undefined }
  }
  const dx = (add.left + oldW / 2 - newW / 2) * unitW * (att.scaleX ?? 1)
  const dy = (newH / 2 - add.top - oldH / 2) * unitH * (att.scaleY ?? 1)
  const angle = (att.rotation || 0) * DEG
  const cos = Math.cos(angle), sin = Math.sin(angle)
  return { ...patch, x: (att.x || 0) - (dx * cos - dy * sin), y: (att.y || 0) - (dx * sin + dy * cos) }
}

function forEachAttachment(state, fn) {
  for (const skin of state.doc.skins || []) {
    for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
      for (const [attName, att] of Object.entries(atts || {})) fn(slotName, attName, att, skin.name)
    }
  }
}

/** 提交切片编辑：独立成页、回写所有引用该区域的附件。 */
export function commitSliceSession(state, session) {
  if (!session || !session.dirty) return { ok: false, error: '没有修改' }
  const crop = cropSession(session)
  const newW = crop.canvas.width, newH = crop.canvas.height
  const add = {
    left: Math.max(0, session.original.x - crop.used.x),
    top: Math.max(0, session.original.y - crop.used.y),
    right: Math.max(0, (crop.used.x + crop.used.w) - (session.original.x + session.original.w)),
    bottom: Math.max(0, (crop.used.y + crop.used.h) - (session.original.y + session.original.h)),
  }
  add.any = !!(add.left || add.top || add.right || add.bottom)
  const targets = []
  forEachAttachment(state, (slotName, attName, att, skinName) => {
    if (!att || !['region', 'mesh', 'linkedmesh'].includes(att.type || 'region')) return
    const source = sliceSourceForAttachment(state.assets, { ...att, __name: attName })
    const matches = source?.mode === session.mode && (session.mode === 'image'
      ? source.image === session.sourceImage : source.region === session.sourceRegion)
    if (att === session.att || matches) targets.push({ slotName, attName, att, skinName })
  })
  const patches = []
  for (const { slotName, attName, att, skinName } of targets) {
    if (add.any && att.type === 'mesh' && (att.bones || hasDeformForAttachment(state, skinName, slotName, attName))) {
      return { ok: false, error: '这个切片有带权重或变形关键帧的网格引用，当前只能在原边界内编辑' }
    }
    const patch = session.mode === 'dst'
      ? dstAttachmentPatch(att, session, newW, newH, add)
      : genericAttachmentPatch(att, session, crop, newW, newH, add)
    if (!patch) return { ok: false, error: '这个网格的纹理坐标无法保留原形状，当前只能在原边界内编辑' }
    patches.push(patch)
  }

  const assets = state.assets.clone()
  let pageName = null
  if (session.mode === 'image') {
    const rec = assets.images.get(session.imageName)
    if (!rec) return { ok: false, error: '独立图片已不存在' }
    rec.image = crop.canvas
    rec.width = newW
    rec.height = newH
  } else {
    pageName = uniquePageName(assets, session.pageName)
    const oldRegion = assets.regions.get(session.regionName)
    if (!oldRegion) return { ok: false, error: '原图集区域已不存在' }
    setNewRegion(assets, oldRegion, pageName, newW, newH)
    assets.pages.set(pageName, {
      name: pageName, width: newW, height: newH, image: crop.canvas,
      filter: session.sourcePage && session.sourcePage.filter,
      repeat: session.sourcePage && session.sourcePage.repeat,
      pma: session.sourcePage && session.sourcePage.pma,
    })
    // 原页没有其他区域时回收，避免工程里留下空页
    const oldPageName = session.pageName
    if (oldPageName && !assets.regionList.some((r) => r.page === oldPageName)) {
      assets.pages.delete(oldPageName)
    }
  }

  if(session.layers){
    const record=session.mode==='image'?assets.images.get(session.imageName):assets.pages.get(pageName)
    record.paint=savePaint(session,crop.used)
  }
  state.beginEdit('编辑切片', { assets: true })
  state.assets = assets
  targets.forEach(({ att }, i) => Object.assign(att, patches[i]))
  state.rebuild()
  state.endEdit()
  state.emit('assets')
  state.emit('toast', {
    text: `切片已更新：${newW}×${newH}${add.any ? '（向外扩展）' : ''}`,
    type: 'ok',
  })
  return {
    ok: true, width: newW, height: newH, left: add.left, top: add.top, right: add.right, bottom: add.bottom, expanded: add.any,
    pageName, regionName: session.regionName || session.imageName,
    changed: targets.map(({ slotName, attName, att }) => ({ slotName, attName, type: att.type })), canvas: crop.canvas,
  }
}

export function sessionSummary(session) {
  return {
    mode: session.mode,
    regionName: session.regionName,
    imageName: session.imageName,
    oldSize: { w: session.original.w, h: session.original.h },
    originalSize: { w: session.original.w, h: session.original.h },
    currentSize: { w: session.canvas.width, h: session.canvas.height },
    used: usedBounds(session),
  }
}

export { canvasOf, copyCanvas, MAX_SIDE }
