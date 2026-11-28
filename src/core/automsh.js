// 骨匠 OSSA — 按 alpha 轮廓自动生成网格
// 流程：区域图 → 降采样 alpha 掩码 → 边界追踪 → 简化 → 三角化

/** 把图集区域画到独立 canvas（处理 rotate=90/180/270 与 trim） */
export function regionToCanvas(region, page) {
  const deg = region.degrees || 0
  const w = region.originalWidth || region.width
  const h = region.originalHeight || region.height
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  const ctx = c.getContext('2d')
  const sx = region.x, sy = region.y, sw = region.width, sh = region.height
  const ox = region.offsetX || 0, oy = region.offsetY || 0
  const top = h - oy - sh
  const quarterTurn = deg === 90 || deg === 270
  // 与渲染器的 regionUV 互逆，图集偏移的 y 从原图底部起算。
  if (deg === 90) {
    ctx.translate(ox + sw, top)
    ctx.rotate(Math.PI / 2)
  } else if (deg === 180) {
    ctx.translate(ox + sw, top + sh)
    ctx.rotate(Math.PI)
  } else if (deg === 270) {
    ctx.translate(ox, top + sh)
    ctx.rotate(-Math.PI / 2)
  } else ctx.translate(ox, top)
  const packedWidth = quarterTurn ? sh : sw
  const packedHeight = quarterTurn ? sw : sh
  ctx.drawImage(page.image, sx, sy, packedWidth, packedHeight, 0, 0, packedWidth, packedHeight)
  return { canvas: c, width: c.width, height: c.height }
}

/** alpha 掩码（降采样） */
function alphaMask(canvas, maxSide = 128) {
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height))
  const w = Math.max(3, Math.round(canvas.width * scale))
  const h = Math.max(3, Math.round(canvas.height * scale))
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 24 ? 1 : 0
  return { mask, w, h, scaleX: canvas.width / w, scaleY: canvas.height / h }
}

/** 边界追踪（Moore 邻域）：返回若干条轮廓（掩码坐标） */
function traceContours(mask, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0)
  const visited = new Uint8Array(w * h)
  const contours = []
  const neigh = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!at(x, y) || visited[y * w + x]) continue
      // 必然是某个连通块的起点：只要左/上都为空
      if (at(x - 1, y) || at(x, y - 1)) continue
      const contour = []
      let cx = x, cy = y, dir = 0
      const start = [x, y]
      let guard = 0
      while (guard++ < w * h * 8) {
        visited[cy * w + cx] = 1
        contour.push([cx, cy])
        // 逆时针找下一个边界点（Moore）
        let found = false
        for (let k = 0; k < 8; k++) {
          const di = (dir + 6 + k) % 8
          const nx = cx + neigh[di][0], ny = cy + neigh[di][1]
          if (at(nx, ny)) {
            cx = nx; cy = ny; dir = di
            found = true
            break
          }
        }
        if (!found) break
        if (cx === start[0] && cy === start[1]) break
      }
      if (contour.length > 6) contours.push(contour)
    }
  }
  return contours
}

function polygonAreaPoly(pts) {
  let a = 0
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % n]
    a += x1 * y2 - x2 * y1
  }
  return Math.abs(a) / 2
}

/** Ramer–Douglas–Peucker */
function simplify(points, eps) {
  if (points.length <= 4) return points
  const sq = eps * eps
  const segDist = (p, a, b) => {
    let x = a[0], y = a[1]
    let dx = b[0] - x, dy = b[1] - y
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)
      if (t > 1) { x = b[0]; y = b[1] } else if (t > 0) { x += dx * t; y += dy * t }
    }
    dx = p[0] - x; dy = p[1] - y
    return dx * dx + dy * dy
  }
  const rdp = (pts) => {
    if (pts.length < 3) return pts
    let maxD = 0, idx = 0
    const a = pts[0], b = pts[pts.length - 1]
    for (let i = 1; i < pts.length - 1; i++) {
      const d = segDist(pts[i], a, b)
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > sq) {
      const left = rdp(pts.slice(0, idx + 1))
      const right = rdp(pts.slice(idx))
      return left.slice(0, -1).concat(right)
    }
    return [a, b]
  }
  return rdp(points)
}

function earClip(poly) {
  // poly: [[x,y],...] -> indices
  const n = poly.length
  if (n < 3) return []
  const idx = poly.map((_, i) => i)
  const area2 = (a, b, c) => (poly[b][0] - poly[a][0]) * (poly[c][1] - poly[a][1]) - (poly[b][1] - poly[a][1]) * (poly[c][0] - poly[a][0])
  let ccw = 0
  for (let i = 0; i < n; i++) ccw += poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1]
  ccw = ccw > 0
  const out = []
  let guard = 0
  const inside = (p, a, b, c) => {
    const d1 = area2(a, b, p), d2 = area2(b, c, p), d3 = area2(c, a, p)
    const neg = d1 < 0 || d2 < 0 || d3 < 0
    const pos = d1 > 0 || d2 > 0 || d3 > 0
    return !(neg && pos)
  }
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length]
      const cr = area2(a, b, c)
      if (ccw ? cr <= 1e-9 : cr >= -1e-9) continue
      let ok = true
      for (const j of idx) {
        if (j === a || j === b || j === c) continue
        if (inside(j, a, b, c)) { ok = false; break }
      }
      if (!ok) continue
      out.push(a, b, c)
      idx.splice(i, 1)
      cut = true
      break
    }
    if (!cut) break
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2])
  return out
}

/**
 * 从图片生成轮廓网格。
 * 返回 { points:[[x,y]...] 像素坐标（左上原点）, triangles:[i,i,i], contourCount, coverage }
 */
export function buildAlphaMesh(canvas, opts = {}) {
  const maxSide = opts.maxSide || 128
  const maskInfo = alphaMask(canvas, maxSide)
  const { mask, w, h, scaleX, scaleY } = maskInfo
  let inside = 0
  for (let i = 0; i < mask.length; i++) inside += mask[i]
  const contours = traceContours(mask, w, h)
  if (!contours.length) return null
  contours.sort((a, b) => polygonAreaPoly(b) - polygonAreaPoly(a))
  const main = contours[0]
  const eps = (opts.simplify || 1.15)
  const simplified = simplify(main, eps)
  // 掩码坐标 → 图片像素坐标
  let pts = simplified.map(([x, y]) => [x * scaleX, y * scaleY])
  // 去重 + 保证至少有三角面
  pts = pts.filter((p, i) => {
    const q = pts[(i + 1) % pts.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.8
  })
  if (pts.length < 3) return null
  let tris = earClip(pts)
  if (!tris.length) {
    // 兜底：按质心扇形三角化
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length
    const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length
    pts.push([cx, cy])
    const c = pts.length - 1
    for (let i = 0; i < c; i++) tris.push(i, (i + 1) % c, c)
  }
  // 覆盖率估算：三角面栅格化 vs 掩码
  const cov = coverage(pts, tris, maskInfo, canvas.width, canvas.height)
  return { points: pts, triangles: tris, contourCount: contours.length, coverage: cov, maskInside: inside / (w * h) }
}

function coverage(pts, tris, maskInfo, imgW, imgH) {
  const { mask, w, h } = maskInfo
  const inside = new Uint8Array(w * h)
  const toMask = (p) => [p[0] / imgW * w, p[1] / imgH * h]
  for (let t = 0; t < tris.length; t += 3) {
    const a = toMask(pts[tris[t]]), b = toMask(pts[tris[t + 1]]), c = toMask(pts[tris[t + 2]])
    const minx = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])))
    const maxx = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const miny = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])))
    const maxy = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
    const sign = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry)
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const p1 = sign(x + 0.5, y + 0.5, a[0], a[1], b[0], b[1])
        const p2 = sign(x + 0.5, y + 0.5, b[0], b[1], c[0], c[1])
        const p3 = sign(x + 0.5, y + 0.5, c[0], c[1], a[0], a[1])
        if (!((p1 < 0 || p2 < 0 || p3 < 0) && (p1 > 0 || p2 > 0 || p3 > 0))) inside[y * w + x] = 1
      }
    }
  }
  let inter = 0, union = 0
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && inside[i]) inter++
    if (mask[i] || inside[i]) union++
  }
  return union ? inter / union : 0
}
