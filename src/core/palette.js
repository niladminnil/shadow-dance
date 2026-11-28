// 骨匠 OSSA — Photoshop 色板（.aco）读取
// ACO: uint16 version, uint16 count；每条 2 bytes 色彩空间 + 4×uint16 分量；
// version 2 额外带 UTF-16BE 名称。这里只做 RGB/HSB/CMYK/灰度到 sRGB 的近似转换。
function be16(view, off) { return view.getUint16(off, false) }
function be32(view, off) { return view.getUint32(off, false) }

function hsbToRgb(h, s, v) {
  h = ((h % 360) + 360) % 360
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0, g = 0, b = 0
  if (h < 60) { r = c; g = x }
  else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x }
  else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c }
  else { r = c; b = x }
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}

function entryToRgb(space, vals) {
  const n = vals.map((v) => Math.max(0, Math.min(1, v / 65535)))
  if (space === 0) return [n[0] * 255, n[1] * 255, n[2] * 255]
  if (space === 1) return hsbToRgb(n[0] * 360, n[1], n[2])
  // Photoshop 以 0 表示 100% 墨量；灰度另用 0..10000。
  if (space === 2) return [n[0] * n[3] * 255, n[1] * n[3] * 255, n[2] * n[3] * 255]
  if (space === 8) return new Array(3).fill(Math.min(1, vals[0] / 10000) * 255)
  return null
}

export function parseAco(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (buf.length < 4) throw new Error('不是有效的 .aco 色板')
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let off = 0
  const decoder = new TextDecoder('utf-16be')
  const need = (size) => { if (size > buf.length - off) throw new Error('.aco 色板数据不完整') }
  const readSection = () => {
    need(4)
    const version = be16(view, off)
    const count = be16(view, off + 2)
    off += 4
    if (version !== 1 && version !== 2) throw new Error('不支持的 .aco 版本')
    const colors = []
    for (let i = 0; i < count; i++) {
      need(10)
      const space = be16(view, off)
      const vals = [2, 4, 6, 8].map((delta) => be16(view, off + delta))
      off += 10
      let name = ''
      if (version === 2) {
        need(4)
        const bytesLen = be32(view, off) * 2
        off += 4
        need(bytesLen)
        name = decoder.decode(buf.subarray(off, off + bytesLen)).replace(/\0/g, '').trim()
        off += bytesLen
      }
      const rgb = entryToRgb(space, vals)
      if (!rgb) continue
      colors.push({ r: Math.round(rgb[0]), g: Math.round(rgb[1]), b: Math.round(rgb[2]), name: name || `Color ${i + 1}` })
    }
    return { version, colors }
  }
  const first = readSection()
  // Photoshop 通常先写兼容的 v1 段，再写包含色名的 v2 段。
  const palette = first.version === 1 && off + 2 <= buf.length && be16(view, off) === 2 ? readSection() : first
  if (!palette.colors.length) throw new Error('.aco 里没有可读取的 RGB 颜色')
  return palette
}

export function rgbToHex(c) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return '#' + h(c.r) + h(c.g) + h(c.b)
}

/** 从图片里提取一组有代表性的颜色，作为切片编辑器默认色板 */
export function paletteFromCanvas(canvas, max = 16) {
  const out = []
  try {
    const ctx = canvas.getContext('2d')
    const w = canvas.width, h = canvas.height
    const data = ctx.getImageData(0, 0, w, h).data
    const buckets = new Map()
    for (let y = 0; y < h; y += Math.max(1, Math.round(h / 48))) {
      for (let x = 0; x < w; x += Math.max(1, Math.round(w / 48))) {
        const i = (y * w + x) * 4
        if (data[i + 3] < 24) continue
        const r = data[i], g = data[i + 1], b = data[i + 2]
        const key = `${r >> 4},${g >> 4},${b >> 4}`
        const b0 = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 }
        b0.r += r; b0.g += g; b0.b += b; b0.n++
        buckets.set(key, b0)
      }
    }
    const list = [...buckets.values()].sort((a, b) => b.n - a.n)
    for (const b0 of list) {
      out.push({ r: Math.round(b0.r / b0.n), g: Math.round(b0.g / b0.n), b: Math.round(b0.b / b0.n) })
      if (out.length >= max) break
    }
  } catch { /* 跨域图片或空图 */ }
  return out
}
