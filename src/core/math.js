// 骨匠 OSSA — 基础数学、颜色、贝塞尔曲线
export const DEG = Math.PI / 180
export const RAD = 180 / Math.PI
export const cosD = (a) => Math.cos(a * DEG)
export const sinD = (a) => Math.sin(a * DEG)
export const atan2D = (y, x) => Math.atan2(y, x) * RAD

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
export const lerp = (a, b, t) => a + (b - a) * t
export const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

export function normalizeAngle(deg) {
  deg = deg % 360
  if (deg > 180) deg -= 360
  else if (deg < -180) deg += 360
  return deg
}

let _uid = 0
export const uid = (p = 'id') => `${p}${(++_uid).toString(36)}`

export const deepClone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)))

// ---------------------------------------------------------------- color
/** Spine 颜色字符串: "rrggbbaa" 或 "#rrggbbaa" -> {r,g,b,a} 0..1 */
export function parseColor(str) {
  const c = { r: 1, g: 1, b: 1, a: 1 }
  if (!str) return c
  let s = String(str).trim().replace(/^#/, '')
  if (s.length === 3) s = s.split('').map((x) => x + x).join('') + 'ff'
  if (s.length === 6) s += 'ff'
  const n = parseInt(s.slice(0, 8), 16)
  if (Number.isNaN(n)) return c
  c.r = ((n >>> 24) & 255) / 255
  c.g = ((n >>> 16) & 255) / 255
  c.b = ((n >>> 8) & 255) / 255
  c.a = (n & 255) / 255
  return c
}

const hex2 = (v) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0')
export function formatColor(c, withAlpha = true) {
  return hex2(c.r) + hex2(c.g) + hex2(c.b) + (withAlpha ? hex2(c.a) : '')
}
export function colorCss(c) {
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`
}
export function colorToHexInput(c) {
  return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b)
}
export function hexInputToColor(hex, alpha = 1) {
  const s = String(hex).replace('#', '')
  const c = parseColor(s.length === 3 ? s.split('').map((x) => x + x).join('') : s)
  c.a = alpha
  return c
}
export function mulColor(a, b) {
  return { r: a.r * b.r, g: a.g * b.g, b: a.b * b.b, a: a.a * b.a }
}

// ---------------------------------------------------------------- curves
// Spine 关键帧曲线: [cx1, cy1, cx2, cy2]，端点固定 (0,0)->(1,1)
const bezierCache = new Map()
export function curveFn(cx1, cy1, cx2, cy2) {
  cx1 = clamp(cx1, 0, 1)
  cx2 = clamp(cx2, 0, 1)
  const key = `${cx1},${cy1},${cx2},${cy2}`
  let fn = bezierCache.get(key)
  if (fn) return fn
  const cx = 3 * cx1, bx = 3 * (cx2 - cx1) - cx, ax = 1 - cx - bx
  const cy = 3 * cy1, by = 3 * (cy2 - cy1) - cy, ay = 1 - cy - by
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t) => ((ay * t + by) * t + cy) * t
  const dX = (t) => (3 * ax * t + 2 * bx) * t + cx
  fn = (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    // 牛顿迭代，回退二分
    for (let i = 0; i < 8; i++) {
      const d = dX(t)
      if (Math.abs(d) < 1e-6) break
      const e = sampleX(t) - x
      if (Math.abs(e) < 1e-6) return sampleY(t)
      t -= e / d
      if (t < 0 || t > 1) { t = x; break }
    }
    let lo = 0, hi = 1
    t = x
    for (let i = 0; i < 24; i++) {
      const v = sampleX(t)
      if (Math.abs(v - x) < 1e-6) break
      if (v < x) lo = t; else hi = t
      t = (lo + hi) / 2
    }
    return sampleY(t)
  }
  bezierCache.set(key, fn)
  return fn
}

/** 把 spine 的 curve 字段（数组 / 数组的数组 / "stepped" / 缺省）标准化为数组 */
export function curveOf(key, channel = 0) {
  const c = key.curve
  if (c == null) return null
  if (c === 'stepped') return 'stepped'
  if (Array.isArray(c)) {
    if (typeof c[0] === 'number') return c.length >= 4 ? c : null
    const sub = c[channel] || c[0]
    return Array.isArray(sub) && sub.length >= 4 ? sub : null
  }
  return null
}

export function applyCurve(key, channel, t) {
  const c = curveOf(key, channel)
  if (c === 'stepped') return 0
  if (!c) return t
  return curveFn(c[0], c[1], c[2], c[3])(t)
}

/** 采样关键帧数组: 返回 {i, k0, k1, f}；f 已应用曲线 */
export function locateKey(keys, time) {
  const n = keys.length
  if (n === 0) return null
  let i = 0
  // 二分
  let lo = 0, hi = n - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const t = keys[mid].time ?? 0
    if (t <= time) { i = mid; lo = mid + 1 } else hi = mid - 1
  }
  const k0 = keys[i]
  if (i >= n - 1) return { i, k0, k1: null, f: 0 }
  const k1 = keys[i + 1]
  const t0 = k0.time ?? 0, t1 = k1.time ?? 0
  if (t1 <= t0) return { i, k0, k1, f: 0 }
  const raw = clamp((time - t0) / (t1 - t0), 0, 1)
  return { i, k0, k1, f: applyCurve(k0, 0, raw) }
}

// ---------------------------------------------------------------- 多边形
export function polygonArea(poly) {
  let a = 0
  for (let i = 0, n = poly.length; i < n; i += 2) {
    const j = (i + 2) % n
    a += poly[i] * poly[j + 1] - poly[j] * poly[i + 1]
  }
  return a / 2
}

export function pointInPoly(poly, x, y) {
  let inside = false
  for (let i = 0, n = poly.length; i < n; i += 2) {
    const j = i === 0 ? n - 2 : i - 2
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 耳切三角化：poly = [x0,y0,x1,y1,...]，返回索引数组。支持简单多边形（可凹）。 */
export function triangulate(poly) {
  const n = poly.length / 2
  if (n < 3) return []
  const idx = []
  const ccw = polygonArea(poly) > 0
  for (let i = 0; i < n; i++) idx.push(i)
  const out = []
  let guard = 0
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length]
      const ax = poly[a * 2], ay = poly[a * 2 + 1]
      const bx = poly[b * 2], by = poly[b * 2 + 1]
      const cx = poly[c * 2], cy = poly[c * 2 + 1]
      const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (ccw ? cross <= 1e-9 : cross >= -1e-9) continue
      let ok = true
      for (const j of idx) {
        if (j === a || j === b || j === c) continue
        if (pointInTri(poly[j * 2], poly[j * 2 + 1], ax, ay, bx, by, cx, cy)) { ok = false; break }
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

function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
  const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
  const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
  const neg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9
  const pos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9
  return !(neg && pos)
}

// ---------------------------------------------------------------- misc
export function bbox(points) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let i = 0; i < points.length; i += 2) {
    minx = Math.min(minx, points[i]); maxx = Math.max(maxx, points[i])
    miny = Math.min(miny, points[i + 1]); maxy = Math.max(maxy, points[i + 1])
  }
  return { x: minx, y: miny, w: maxx - minx, h: maxy - miny }
}

export function fmtNum(v, digits = 2) {
  if (!Number.isFinite(v)) return '0'
  const s = v.toFixed(digits)
  return s.replace(/\.?0+$/, '') || '0'
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
