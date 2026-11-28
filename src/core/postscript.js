// 骨匠 OSSA — 最小 PostScript 解释器（用于 .ai 的 AIPrivateData）
// 只做“能画出图”所需的那一层：栈机 + 过程/变量 + 路径算子 + 颜色 + CTM。
// 不实现：字体/文字、图像、渐变、图案、色彩管理、裁剪的几何求交（裁剪只记录不生效）。
// 设计口径：AI5/AI8 导出的短算子（m / L / C / f / Xa / O / XR / *u）按 Illustrator 约定解释；
// 无法识别的算子一律跳过并计数，不让单个扩展算子毁掉整份文件。

const NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/
const WS = ' \t\r\n\f\0'

/** 把 PostScript 源码切成 token；{ } 组成过程，[ ] 组成数组 */
export function tokenizePS(src) {
  let i = 0
  const n = src.length

  const skip = () => {
    while (i < n) {
      const c = src[i]
      if (c === '%') { while (i < n && src[i] !== '\n' && src[i] !== '\r') i++; continue }
      if (WS.includes(c)) { i++; continue }
      break
    }
  }

  const parseString = () => {
    // 已位于 '('
    i++
    let depth = 1, out = ''
    while (i < n && depth > 0) {
      const c = src[i++]
      if (c === '\\') {
        const e = src[i++]
        if (e === 'n') out += '\n'
        else if (e === 'r') out += '\r'
        else if (e === 't') out += '\t'
        else if (e === 'b') out += '\b'
        else if (e === 'f') out += '\f'
        else if (e >= '0' && e <= '7') {
          let oct = e
          while (oct.length < 3 && src[i] >= '0' && src[i] <= '7') oct += src[i++]
          out += String.fromCharCode(parseInt(oct, 8))
        } else if (e === '\n') { /* 续行 */ }
        else out += (e || '')
        continue
      }
      if (c === '(') depth++
      else if (c === ')') { depth--; if (!depth) break }
      out += c
    }
    return out
  }

  const parseArray = () => {
    i++
    const arr = []
    while (i < n) {
      skip()
      if (i >= n) break
      if (src[i] === ']') { i++; break }
      arr.push(parseOne())
    }
    return arr
  }

  const parseOne = () => {
    skip()
    const c = src[i]
    if (c === '{') {
      i++
      const body = []
      while (i < n) {
        skip()
        if (i >= n) break
        if (src[i] === '}') { i++; break }
        body.push(parseOne())
      }
      return { t: 'proc', v: body }
    }
    if (c === '[') return { t: 'array', v: parseArray() }
    if (c === '(') return { t: 'str', v: parseString() }
    if (c === '<' && src[i + 1] === '<') {
      // 字典：跳过配对 >>
      i += 2
      let depth = 1
      const start = i
      while (i < n && depth > 0) {
        if (src[i] === '<' && src[i + 1] === '<') { depth++; i += 2; continue }
        if (src[i] === '>' && src[i + 1] === '>') { depth--; i += 2; continue }
        i++
      }
      return { t: 'dict', v: src.slice(start, Math.max(start, i - 2)) }
    }
    if (c === '<') {
      i++
      let hex = ''
      while (i < n && src[i] !== '>') hex += src[i++]
      i++
      return { t: 'hex', v: hex }
    }
    if (c === '/') {
      i++
      let name = ''
      while (i < n && !WS.includes(src[i]) && !'/[]<>(){}%'.includes(src[i])) name += src[i++]
      return { t: 'lit', v: name }
    }
    if (c === '>' || c === ']' || c === '}') { i++; return { t: 'op', v: c } }
    const m = src.slice(i).match(NUM_RE)
    if (m) {
      i += m[0].length
      return { t: 'num', v: parseFloat(m[0]) }
    }
    let word = ''
    while (i < n && !WS.includes(src[i]) && !'/[]<>(){}%'.includes(src[i])) word += src[i++]
    if (!word) { i++; return { t: 'op', v: '' } }

    // 内联图：BI <键值对> ID <二进制/ASCII 数据> EI
    if (word === 'BI') {
      const rest = src.slice(i)
      const idm = rest.match(/\sID[\s]/)
      if (idm) {
        const dictText = rest.slice(0, idm.index)
        const dataStart = idm.index + idm[0].length
        const eim = rest.slice(dataStart).match(/\sEI(?=\s|$)/)
        const dataText = eim ? rest.slice(dataStart, dataStart + eim.index) : rest.slice(dataStart)
        const consumed = dataStart + (eim ? eim.index + eim[0].length : rest.length - dataStart)
        i += consumed
        return { t: 'inline', dict: tokenizePS(dictText), data: dataText }
      }
    }
    return { t: 'op', v: word }
  }

  const out = []
  while (true) {
    skip()
    if (i >= n) break
    out.push(parseOne())
  }
  return out
}

function mtxMul(m, t) {
  // 先应用 t 再应用 m（m∘t），与 PostScript 的 CTM 前置拼接一致
  return [
    m[0] * t[0] + m[2] * t[1],
    m[1] * t[0] + m[3] * t[1],
    m[0] * t[2] + m[2] * t[3],
    m[1] * t[2] + m[3] * t[3],
    m[0] * t[4] + m[2] * t[5] + m[4],
    m[1] * t[4] + m[3] * t[5] + m[5],
  ]
}
const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
const rgbHex = (r, g, b) => {
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')
  return '#' + f(r) + f(g) + f(b)
}

// ---------------------------------------------------------------------------
// 图像：PostScript image / colorimage / imagemask / 内联 BI…ID…EI
// ---------------------------------------------------------------------------

/** token → 可用的 JS 值（名字保留前导 /，便于识别 DeviceRGB、Filter 等） */
function tokValue(tk) {
  if (!tk) return null
  if (tk.t === 'num') return tk.v
  if (tk.t === 'str') return tk.v
  if (tk.t === 'hex') return { hex: tk.v }
  if (tk.t === 'lit') return '/' + tk.v
  if (tk.t === 'array') return tk.v.map(tokValue)
  if (tk.t === 'dict') return tokensToDict(tokenizePS(tk.v))
  if (tk.t === 'proc') return { proc: tk.v }
  return tk.v
}

function tokensToDict(tokens) {
  const map = new Map()
  for (let k = 0; k < tokens.length; k++) {
    const tk = tokens[k]
    if (tk.t !== 'lit') continue
    const v = tokens[k + 1] ? tokValue(tokens[k + 1]) : null
    map.set(tk.v, v)
    k++
  }
  return map
}

function hexToBytes(hex) {
  const s = String(hex).replace(/[^0-9a-fA-F]/g, '')
  const out = new Uint8Array(Math.floor(s.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16)
  return out
}

function strToBytes(str) {
  const out = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff
  return out
}

/** ASCII85 数据（内联图常用） */
function a85ToBytes(text) {
  let s = String(text).replace(/\s+/g, '')
  if (s.startsWith('<~')) s = s.slice(2)
  const end = s.indexOf('~')
  if (end >= 0) s = s.slice(0, end)
  const out = []
  let grp = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === 'z' && !grp.length) { out.push(0, 0, 0, 0); continue }
    grp.push(c.charCodeAt(0) - 33)
    if (grp.length === 5) {
      let v = 0
      for (let k = 0; k < 5; k++) v = v * 85 + grp[k]
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)
      grp = []
    }
  }
  if (grp.length) {
    let v = 0
    for (let k = 0; k < 5; k++) v = v * 85 + (k < grp.length ? grp[k] : 84)
    const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
    for (let k = 0; k < grp.length - 1; k++) out.push(b[k])
  }
  return new Uint8Array(out)
}

function imageBytes(data, filter) {
  let v = data
  if (v && typeof v === 'object' && v.__hex != null) v = v.__hex
  else if (v && typeof v === 'object' && v.hex != null) v = v.hex
  if (v && typeof v === 'object' && v.bytes != null) return v.bytes
  if (typeof v !== 'string') return new Uint8Array(0)
  // 内联图常见 `ID <...> EI`，尖括号只是分隔符，不是数据
  let s = v.trim()
  if (s.startsWith('<') && s.endsWith('>')) s = s.slice(1, -1)
  if (filter === '/ASCII85Decode' || filter === '/A85Decode' || filter === '/A85') return a85ToBytes(s)
  if (filter === '/ASCIIHexDecode' || filter === '/AHxDecode' || filter === '/AHx') return hexToBytes(s)
  // 没有 Filter 时：`<...>` 令牌一定是十六进制；`(...)` 里若是纯十六进制也可容错
  if (data && typeof data === 'object' && (data.hex != null || data.__hex != null)) return hexToBytes(s)
  if (/^[0-9a-fA-F\s]+$/.test(s)) return hexToBytes(s)
  return strToBytes(s)
}

/** 取第 i 个样本（bits = 1/2/4/8/16），MSB 在前，行不额外对齐 */
function sampleAt(bytes, index, bpc) {
  if (bpc === 8) return bytes[index] == null ? 0 : bytes[index]
  if (bpc === 16) {
    const b = (bytes[index * 2] || 0) << 8 | (bytes[index * 2 + 1] || 0)
    return b / 65535
  }
  const perByte = 8 / bpc
  const byte = bytes[Math.floor(index / perByte)] || 0
  const shift = 8 - bpc * ((index % perByte) + 1)
  const mask = (1 << bpc) - 1
  return (byte >> shift) & mask
}

function decodeColorSpace(cs) {
  if (!cs) return { kind: 'gray', n: 1 }
  if (Array.isArray(cs)) {
    const head = String(cs[0] || '').replace('/', '')
    if (head === 'Indexed' || head === 'I') {
      const base = decodeColorSpace(cs[1])
      return { kind: 'indexed', n: 1, base, hival: Number(cs[2]) || 255, palette: cs[3] }
    }
    if (head === 'Separation' || head === 'DeviceN') return { kind: 'gray', n: 1 }
    return decodeColorSpace(cs[0])
  }
  const name = String(cs).replace('/', '')
  if (name === 'DeviceRGB' || name === 'RGB') return { kind: 'rgb', n: 3 }
  if (name === 'DeviceCMYK' || name === 'CMYK') return { kind: 'cmyk', n: 4 }
  if (name === 'DeviceGray' || name === 'G') return { kind: 'gray', n: 1 }
  return { kind: 'gray', n: 1 }
}

// ---------------------------------------------------------------------------
// 渐变：shading（轴向 / 径向）+ Function（指数 / 采样 / 拼接）
// ---------------------------------------------------------------------------

function colorFromComps(comps, cs) {
  const kind = cs && cs.kind || 'gray'
  if (kind === 'cmyk') {
    const [c = 0, m = 0, y = 0, k = 0] = comps
    return rgbHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
  }
  if (kind === 'rgb') return rgbHex(comps[0] || 0, comps[1] || 0, comps[2] || 0)
  const g = comps[0] == null ? 0 : comps[0]
  return rgbHex(g, g, g)
}

function sampleFunction0(fn, t) {
  const sizeArr = fn.get('Size') || [2]
  const size = Math.max(1, Number(sizeArr[0]) || 2)
  const bps = Number(fn.get('BitsPerSample') || fn.get('BPC') || 8)
  const data = imageBytes(fn.get('DataSource'), String(fn.get('Filter') || ''))
  const ncomp = Math.max(1, Math.floor(data.length / size / (bps === 16 ? 2 : 1)))
  const pos = Math.max(0, Math.min(size - 1, t * (size - 1)))
  const i0 = Math.floor(pos), i1 = Math.min(size - 1, i0 + 1), f = pos - i0
  const at = (i, c) => {
    if (bps === 16) {
      const off = (i * ncomp + c) * 2
      return ((data[off] || 0) << 8 | (data[off + 1] || 0)) / 65535
    }
    return (data[i * ncomp + c] || 0) / 255
  }
  const out = []
  for (let c = 0; c < ncomp; c++) out.push(at(i0, c) + (at(i1, c) - at(i0, c)) * f)
  return out
}

/** FunctionType 0/2/3；其余（含 4 计算器）返回灰阶近似 */
function sampleShadingFunction(fn, t) {
  if (!(fn instanceof Map)) return [t]
  const ft = Number(fn.get('FunctionType') || 0)
  if (ft === 2) {
    const c0 = fn.get('C0') || [0]
    const c1 = fn.get('C1') || [1]
    const n = Number(fn.get('N') || 1)
    const k = n === 1 ? t : Math.pow(t, n)
    return c0.map((v, i) => Number(v) + (Number(c1[i] == null ? 1 : c1[i]) - Number(v)) * k)
  }
  if (ft === 0) return sampleFunction0(fn, t)
  if (ft === 3) {
    const funcs = fn.get('Functions') || []
    const bounds = (fn.get('Bounds') || []).map(Number)
    const enc = (fn.get('Encode') || []).map(Number)
    let k = 0
    while (k < bounds.length && t > bounds[k]) k++
    const f2 = funcs[Math.min(k, funcs.length - 1)]
    const e0 = enc[k * 2] == null ? 0 : enc[k * 2]
    const e1 = enc[k * 2 + 1] == null ? 1 : enc[k * 2 + 1]
    const lo = k === 0 ? 0 : bounds[k - 1]
    const hi = k === bounds.length ? 1 : bounds[k]
    const u = hi > lo ? (t - lo) / (hi - lo) : 0
    return sampleShadingFunction(f2, e0 + (e1 - e0) * u)
  }
  return [t]
}

function shadingGradient(dict, st) {
  const get = (k) => dict.get(k)
  const type = Number(get('ShadingType') || get('Sh') || 2)
  const cs = decodeColorSpace(get('ColorSpace') || get('CS') || '/DeviceGray')
  const coords = (get('Coords') || []).map(Number)
  const fn = get('Function') || get('F')
  const stops = []
  const N = 8
  for (let i = 0; i <= N; i++) {
    const t = i / N
    const comps = sampleShadingFunction(fn, t)
    stops.push({ offset: t, color: colorFromComps(comps, cs) })
  }
  const scale = Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2])) || 1
  if (type === 2 && coords.length >= 4) {
    const p0 = applyM(st.ctm, coords[0], coords[1])
    const p1 = applyM(st.ctm, coords[2], coords[3])
    return { kind: 'linear', p0, p1, stops, extend: get('Extend') || [] }
  }
  if (type === 3 && coords.length >= 6) {
    const c0 = applyM(st.ctm, coords[0], coords[1])
    const c1 = applyM(st.ctm, coords[3], coords[4])
    return {
      kind: 'radial', p0: c0, p1: c1,
      r0: Math.abs(coords[2]) * scale, r: Math.abs(coords[5]) * scale,
      stops, extend: get('Extend') || [],
    }
  }
  // 其它类型：用第一个坐标点做纯色兜底
  const p = applyM(st.ctm, coords[0] || 0, coords[1] || 0)
  return { kind: 'solid', p, color: stops[stops.length - 1].color }
}


export function pngFromRGBA(rgba, w, h) {
  const crcTable = (() => {
    const t = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c >>> 0
    }
    return t
  })()
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const adler32 = (buf) => {
    let a = 1, b = 0
    for (let i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521 }
    return ((b << 16) | a) >>> 0
  }
  const u32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  const cat = (arrs) => {
    const total = arrs.reduce((a, x) => a + x.length, 0)
    const out = new Uint8Array(total)
    let off = 0
    for (const a of arrs) { out.set(a, off); off += a.length }
    return out
  }
  const chunk = (type, data) => {
    const body = cat([new Uint8Array([...type].map((c) => c.charCodeAt(0))), data])
    return cat([u32(data.length), body, u32(crc32(body))])
  }

  // 原始扫描线：每行前置 filter=0
  const raw = new Uint8Array((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w * 4; x++) raw[y * (w * 4 + 1) + 1 + x] = rgba[y * w * 4 + x]
  }
  // zlib：stored deflate 块，长度 ≤ 65535
  const blocks = [new Uint8Array([0x78, 0x01])]
  for (let off = 0; off < raw.length; off += 65535) {
    const len = Math.min(65535, raw.length - off)
    const final = off + len >= raw.length ? 1 : 0
    const head = new Uint8Array([final, len & 255, (len >>> 8) & 255, (~len) & 255, ((~len) >>> 8) & 255])
    blocks.push(head, raw.subarray(off, off + len))
  }
  blocks.push(u32(adler32(raw)))
  const zlib = cat(blocks)
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, w)
  view.setUint32(4, h)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return cat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array(0)),
  ])
}

function bytesToBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

function rgbaToDataUri(rgba, w, h) {
  return 'data:image/png;base64,' + bytesToBase64(pngFromRGBA(rgba, w, h))
}

/**
 * 解释一个图像字典，返回 RGBA 光栅与放置矩阵。
 * 兼容：DeviceGray/RGB/CMYK/Indexed、1/2/4/8/16 位、Decode 数组、imagemask、
 * ASCIIHex/ASCII85 数据、二进制字符串数据。
 */
function rasterFromImageDict(dict, st, opts) {
  const get = (k) => dict.get(k)
  const w = Math.max(1, Math.round(Number(get('Width') || get('W') || 1)))
  const h = Math.max(1, Math.round(Number(get('Height') || get('H') || 1)))
  const bpc = Number(get('BitsPerComponent') || get('BPC') || 8)
  const csRaw = get('ColorSpace') || get('CS')
  const cs = decodeColorSpace(csRaw)
  const isMask = opts.mask === true
  const filter = String(get('Filter') || get('F') || '')

  let dataTok = get('DataSource') || get('DataSource0') || get('D')
  if (!dataTok && opts.data != null) dataTok = opts.data
  if (opts.sources && opts.sources.length) dataTok = opts.sources[0]

  let bytes
  let planes = null
  if (isMask && opts.maskData != null) bytes = imageBytes(opts.maskData, filter)
  else if (opts.sources && opts.sources.length > 1) {
    // colorimage：每个分量一条数据源（分平面，不是交错）
    planes = opts.sources.map((s2) => imageBytes(s2, filter))
    bytes = planes[0]
  } else if (opts.sources && opts.sources.length === 1) bytes = imageBytes(opts.sources[0], filter)
  else bytes = imageBytes(dataTok, filter)

  const ncomp = isMask ? 1 : cs.n
  const decode = get('Decode')
  const dec = (ci) => {
    if (Array.isArray(decode) && decode.length >= (ci + 1) * 2) {
      return [Number(decode[ci * 2]), Number(decode[ci * 2 + 1])]
    }
    return [0, 1]
  }
  // 每分量字节数（16 位按 2 字节；其余按位打包）
  const stride = bpc === 16 ? 2 : bpc / 8
  const compBytes = stride * ncomp * w
  const rowBytes = Math.ceil(compBytes)
  const palette = cs.kind === 'indexed' && cs.palette && cs.palette.hex ? hexToBytes(cs.palette.hex) : null

  const rgba = new Uint8Array(w * h * 4)
  const fg = opts.color || st.fill
  const fgRGB = fg && fg[0] === '#' ? [parseInt(fg.slice(1, 3), 16), parseInt(fg.slice(3, 5), 16), parseInt(fg.slice(5, 7), 16)] : [0, 0, 0]
  const samplesPerRow = rowBytes * 8 / bpc
  const planePerRow = Math.ceil(w * bpc / 8) * 8 / bpc

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const base = y * rowBytes + x * stride * ncomp
      let r = 0, g = 0, b = 0, a = 255
      if (isMask) {
        const bit = sampleAt(bytes, y * samplesPerRow + x, bpc)
        const [d0, d1] = dec(0)
        const v = d0 + (d1 - d0) * (bpc === 1 ? bit : bit / ((1 << bpc) - 1))
        a = v >= 0.5 ? 255 : 0
        r = fgRGB[0]; g = fgRGB[1]; b = fgRGB[2]
      } else if (cs.kind === 'indexed') {
        const idx = Math.min(255, Math.round(sampleAt(bytes, y * samplesPerRow + x, bpc)))
        if (palette) {
          r = palette[idx * 3] || 0; g = palette[idx * 3 + 1] || 0; b = palette[idx * 3 + 2] || 0
        } else { r = g = b = idx }
      } else {
        const comps = []
        for (let c = 0; c < ncomp; c++) {
          const s2 = planes
            ? (bpc === 8 ? (planes[c][y * w + x] || 0) : sampleAt(planes[c], y * planePerRow + x, bpc))
            : (bpc === 8 ? (bytes[base + c] || 0)
              : bpc === 16 ? (bytes[base + c * 2] || 0)
                : sampleAt(bytes, y * samplesPerRow + x * ncomp + c, bpc))
          const [d0, d1] = dec(c)
          comps.push(d0 + (d1 - d0) * (bpc === 8 ? s2 / 255 : bpc === 16 ? s2 / 255 : s2 / ((1 << bpc) - 1)))
        }
        if (cs.kind === 'rgb') { r = comps[0] * 255; g = comps[1] * 255; b = comps[2] * 255 }
        else if (cs.kind === 'cmyk') {
          const [c, m, yk, k] = comps
          r = 255 * (1 - c) * (1 - k); g = 255 * (1 - m) * (1 - k); b = 255 * (1 - yk) * (1 - k)
        } else { r = g = b = comps[0] * 255 }
      }
      const o = (y * w + x) * 4
      rgba[o] = Math.max(0, Math.min(255, Math.round(r)))
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g)))
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b)))
      rgba[o + 3] = a
    }
  }

  // 放置：ImageMatrix（单位正方形 → 用户空间）再乘 CTM
  const im = get('ImageMatrix') || get('IM') || [w, 0, 0, h, 0, 0]
  const m = Array.isArray(im) && im.length >= 6 ? im.slice(0, 6).map(Number) : [w, 0, 0, h, 0, 0]
  const dev = mtxMul(st.ctm, m)
  // d>0 时图像空间 y 向上，SVG 里要再翻一次，保证数据第 0 行仍是顶行
  const flipV = m[3] > 0
  return { rgba, width: w, height: h, matrix: dev, flipV, uri: rgbaToDataUri(rgba, w, h) }
}

/**
 * 解释 PostScript，返回路径集合（坐标仍为 PS 用户空间，y 向上）。
 * @param {string} src
 * @param {{maxSteps?:number}} [opts]
 */
export function interpretPostScript(src, opts = {}) {
  const toks = tokenizePS(src)
  const dict = new Map()
  const warnings = []
  const opCount = Object.create(null)
  const paths = []

  const st = {
    stack: [],
    path: [],
    cur: null,
    cx: 0,
    cy: 0,
    ctm: [1, 0, 0, 1, 0, 0],
    fill: '#000000',
    stroke: '#000000',
    lw: 1,
    gs: [],
    steps: 0,
    maxSteps: opts.maxSteps || 8e6,
    textOps: 0,
    imageOps: 0,
    clipOps: 0,
    clips: [],
    images: [],
    gradients: [],
    items: [],
  }

  const push = (v) => st.stack.push(v)
  const pop = () => (st.stack.length ? st.stack.pop() : null)
  const popN = () => {
    const v = pop()
    return typeof v === 'number' && Number.isFinite(v) ? v : 0
  }
  const popName = () => {
    const v = pop()
    return v && v.__name ? v.v : ''
  }

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
  const isImageData = (v) => typeof v === 'string' || (v && typeof v === 'object' && v.__hex != null)
  const numericRun = () => {
    let k = 0
    while (k < st.stack.length && isNum(st.stack[st.stack.length - 1 - k])) k++
    return k
  }

  const closeSub = () => {
    if (st.cur) { st.cur.closed = true; st.cur = null }
  }

  const moveTo = (x, y) => {
    const p = applyM(st.ctm, x, y)
    st.cur = { cmds: [['M', p]], closed: false }
    st.path.push(st.cur)
    st.cx = p[0]; st.cy = p[1]
  }
  const lineTo = (x, y) => {
    const p = applyM(st.ctm, x, y)
    if (!st.cur) { moveTo(x, y); return }
    st.cur.cmds.push(['L', p])
    st.cx = p[0]; st.cy = p[1]
  }
  const curveTo = (x1, y1, x2, y2, x3, y3) => {
    const p1 = applyM(st.ctm, x1, y1)
    const p2 = applyM(st.ctm, x2, y2)
    const p3 = applyM(st.ctm, x3, y3)
    if (!st.cur) moveTo(x1, y1)
    st.cur.cmds.push(['C', p1, p2, p3])
    st.cx = p3[0]; st.cy = p3[1]
  }
  const rect = (x, y, w, h) => {
    const p1 = applyM(st.ctm, x, y)
    const p2 = applyM(st.ctm, x + w, y)
    const p3 = applyM(st.ctm, x + w, y + h)
    const p4 = applyM(st.ctm, x, y + h)
    st.path.push({ cmds: [['M', p1], ['L', p2], ['L', p3], ['L', p4], ['M', p1]], closed: true })
    st.cur = null
    st.cx = p1[0]; st.cy = p1[1]
  }

  const paint = (fill, stroke, evenodd, closeFirst) => {
    if (closeFirst) closeSub()
    if (!st.path.length) return
    const scale = Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2])) || 1
    const kept = st.path.filter((sp) => sp.cmds.length > 1 || sp.closed)
    if (kept.length) {
      const entry = {
        subpaths: kept.map((sp) => ({ cmds: sp.cmds.slice(), closed: sp.closed })),
        fill: fill ? st.fill : 'none',
        stroke: stroke ? st.stroke : 'none',
        lw: Math.max(0.2, st.lw * scale),
        evenodd: !!evenodd,
        clips: st.clips.slice(),
      }
      paths.push(entry)
      st.items.push({ kind: 'path', v: entry })
    }
    st.path = []
    st.cur = null
  }

  const addImage = (img) => {
    img.clips = st.clips.slice()
    st.images.push(img)
    st.items.push({ kind: 'image', v: img })
  }

  const setColor = (args, target) => {    if (args.length >= 4) {
      const [c, m, y, k] = args.slice(-4)
      const col = rgbHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
      if (target === 'stroke') st.stroke = col; else st.fill = col
    } else if (args.length === 3) {
      const col = rgbHex(args[0], args[1], args[2])
      if (target === 'stroke') st.stroke = col; else st.fill = col
    } else if (args.length === 1) {
      const col = rgbHex(args[0], args[0], args[0])
      if (target === 'stroke') st.stroke = col; else st.fill = col
    }
  }

  const run = (list) => {
    for (const tk of list) {
      if (++st.steps > st.maxSteps) throw new Error('PostScript 执行步数超限（可能存在死循环）')
      if (tk.t === 'num') { push(tk.v); continue }
      if (tk.t === 'str') { push(tk.v); continue }
      if (tk.t === 'hex') { push({ __hex: tk.v }); continue }
      if (tk.t === 'dict') { push({ __dict: tk.v, map: tokensToDict(tokenizePS(tk.v)) }); continue }
      if (tk.t === 'inline') {
        addImage(rasterFromImageDict(tokensToDict(tk.dict), st, { data: tk.data }))
        continue
      }
      if (tk.t === 'array') { push(tk.v.map(tokValue)); continue }
      if (tk.t === 'proc') { push({ __proc: tk.v }); continue }
      if (tk.t === 'lit') { push({ __name: tk.v, v: tk.v }); continue }

      const op = tk.v
      if (!op) continue
      opCount[op] = (opCount[op] || 0) + 1

      // 变量：已定义的过程会自执行，其余值压栈
      if (dict.has(op)) {
        const v = dict.get(op)
        if (v && v.__proc) run(v.__proc)
        else push(v)
        continue
      }

      switch (op) {
        // —— 栈操作 ——
        case 'dup': { const a = pop(); push(a); push(a); break }
        case 'exch': { const b = pop(), a = pop(); push(b); push(a); break }
        case 'pop': pop(); break
        case 'copy': { const k = Math.max(0, Math.min(32, popN())); const arr = st.stack.slice(-k); for (const v of arr) push(v); break }
        case 'index': { const k = Math.max(0, popN()); const v = st.stack[st.stack.length - 1 - k]; push(v); break }
        case 'roll': {
          const j = popN(), k = Math.max(0, popN())
          if (k > 1 && st.stack.length >= k) {
            const seg = st.stack.splice(st.stack.length - k, k)
            const shift = ((j % k) + k) % k
            st.stack.push(...seg.slice(k - shift), ...seg.slice(0, k - shift))
          }
          break
        }
        case 'clear': st.stack.length = 0; break
        case 'def': { const name = popName(); const v = pop(); if (name) dict.set(name, v); break }
        case 'exec': {
          const v = pop()
          if (v && v.__proc) run(v.__proc)
          break
        }
        case 'get': {
          const key = pop(); const obj = pop()
          const keyName = String(key && key.v || key || '').replace(/^\//, '')
          if (obj && obj.map instanceof Map) push(obj.map.get(keyName) ?? null)
          else if (obj && obj.__dictMap instanceof Map) push(obj.__dictMap.get(keyName) ?? null)
          else if (Array.isArray(obj)) push(obj[Number(key && key.v) || 0])
          else push(null)
          break
        }
        case 'load': { const nm = popName(); push(dict.get(nm) || null); break }

        // —— 算术/逻辑（供过程体使用） ——
        case 'add': { const b = popN(), a = popN(); push(a + b); break }
        case 'sub': { const b = popN(), a = popN(); push(a - b); break }
        case 'mul': { const b = popN(), a = popN(); push(a * b); break }
        case 'div': { const b = popN(), a = popN(); push(b === 0 ? 0 : a / b); break }
        case 'idiv': { const b = popN(), a = popN(); push(b === 0 ? 0 : Math.trunc(a / b)); break }
        case 'mod': { const b = popN(), a = popN(); push(b === 0 ? 0 : a % b); break }
        case 'neg': push(-popN()); break
        case 'abs': push(Math.abs(popN())); break
        case 'sqrt': push(Math.sqrt(Math.abs(popN()))); break
        case 'round': push(Math.round(popN())); break
        case 'floor': push(Math.floor(popN())); break
        case 'ceiling': push(Math.ceil(popN())); break
        case 'truncate': push(Math.trunc(popN())); break
        case 'eq': { const b = pop(), a = pop(); push(a === b ? 1 : 0); break }
        case 'ne': { const b = pop(), a = pop(); push(a !== b ? 1 : 0); break }
        case 'gt': { const b = popN(), a = popN(); push(a > b ? 1 : 0); break }
        case 'lt': { const b = popN(), a = popN(); push(a < b ? 1 : 0); break }
        case 'ge': { const b = popN(), a = popN(); push(a >= b ? 1 : 0); break }
        case 'le': { const b = popN(), a = popN(); push(a <= b ? 1 : 0); break }
        case 'and': { const b = popN(), a = popN(); push(a && b ? 1 : 0); break }
        case 'or': { const b = popN(), a = popN(); push(a || b ? 1 : 0); break }
        case 'not': push(popN() ? 0 : 1); break
        case 'if': { const p = pop(); const proc = pop(); if (p && proc && proc.__proc) run(proc.__proc); break }
        case 'ifelse': { const f = pop(), t = pop(), c = pop(); const proc = c ? t : f; if (proc && proc.__proc) run(proc.__proc); break }
        case 'repeat': {
          const proc = pop(); const k = Math.max(0, Math.min(1e5, popN()))
          if (proc && proc.__proc) for (let i = 0; i < k; i++) run(proc.__proc)
          break
        }
        case 'for': {
          const proc = pop(), inc = popN(), limit = popN(), start = popN()
          if (proc && proc.__proc && inc !== 0) {
            const cnt = Math.min(1e5, Math.floor(Math.abs((limit - start) / inc)) + 1)
            for (let i = 0; i < cnt; i++) { push(start + inc * i); run(proc.__proc) }
          }
          break
        }

        // —— 图形状态 ——
        case 'gsave': st.gs.push({ ctm: st.ctm.slice(), fill: st.fill, stroke: st.stroke, lw: st.lw, clips: st.clips.slice() }); break
        case 'grestore': {
          const g = st.gs.pop()
          if (g) { st.ctm = g.ctm; st.fill = g.fill; st.stroke = g.stroke; st.lw = g.lw; st.clips = g.clips }
          break
        }
        case 'cm': { const t = [popN(), popN(), popN(), popN(), popN(), popN()].reverse(); st.ctm = mtxMul(st.ctm, t); break }
        case 'translate': { const y = popN(), x = popN(); st.ctm = mtxMul(st.ctm, [1, 0, 0, 1, x, y]); break }
        case 'scale': { const y = popN(), x = popN(); st.ctm = mtxMul(st.ctm, [x, 0, 0, y, 0, 0]); break }
        case 'rotate': { const a = (popN() * Math.PI) / 180; const c = Math.cos(a), s2 = Math.sin(a); st.ctm = mtxMul(st.ctm, [c, s2, -s2, c, 0, 0]); break }
        case 'concat': { const t = [popN(), popN(), popN(), popN(), popN(), popN()].reverse(); st.ctm = mtxMul(st.ctm, t); break }

        // —— 颜色/线宽（标准算子 + AI 短算子） ——
        case 'rg': case 'RG': {
          const b = popN(), g = popN(), r = popN()
          const col = rgbHex(r, g, b)
          if (op === 'RG') st.stroke = col; else st.fill = col
          break
        }
        case 'g': case 'G': {
          const v = popN(); const col = rgbHex(v, v, v)
          if (op === 'G') st.stroke = col; else st.fill = col
          break
        }
        case 'k': case 'K': {
          const k = popN(), y = popN(), m = popN(), c = popN()
          const col = rgbHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
          if (op === 'K') st.stroke = col; else st.fill = col
          break
        }
        case 'Xa': case 'XA': {
          // Illustrator 的填充/描边色：RGB 3 个参数或 CMYK 4 个参数，靠栈顶连续数字判定
          const k = numericRun()
          const args = st.stack.slice(st.stack.length - Math.min(k, 4))
          st.stack.length -= args.length
          setColor(args, op === 'XA' ? 'stroke' : 'fill')
          break
        }
        case 'w': st.lw = popN(); break

        // —— 路径构造：标准名 + Illustrator 短名 ——
        case 'moveto': case 'm': { const y = popN(), x = popN(); moveTo(x, y); break }
        case 'lineto': case 'l': case 'L': { const y = popN(), x = popN(); lineTo(x, y); break }
        case 'curveto': case 'c': case 'C': {
          const y3 = popN(), x3 = popN(), y2 = popN(), x2 = popN(), y1 = popN(), x1 = popN()
          curveTo(x1, y1, x2, y2, x3, y3)
          break
        }
        case 'v': { // 当前点作为第一控制点
          const y3 = popN(), x3 = popN(), y2 = popN(), x2 = popN()
          curveTo(st.cx, st.cy, x2, y2, x3, y3)
          break
        }
        case 'y': { // 终点作为第二控制点
          const y3 = popN(), x3 = popN(), y1 = popN(), x1 = popN()
          curveTo(x1, y1, x3, y3, x3, y3)
          break
        }
        case 'rmoveto': { const y = popN(), x = popN(); moveTo(st.cx + x, st.cy + y); break }
        case 'rlineto': { const y = popN(), x = popN(); lineTo(st.cx + x, st.cy + y); break }
        case 'rcurveto': {
          const y3 = popN(), x3 = popN(), y2 = popN(), x2 = popN(), y1 = popN(), x1 = popN()
          curveTo(st.cx + x1, st.cy + y1, st.cx + x2, st.cy + y2, st.cx + x3, st.cy + y3)
          break
        }
        case 're': { const h = popN(), w = popN(), y = popN(), x = popN(); rect(x, y, w, h); break }
        case 'rectfill': { const h = popN(), w = popN(), y = popN(), x = popN(); rect(x, y, w, h); paint(true, false, false, false); break }
        case 'closepath': case 'h': closeSub(); break
        case 'newpath': st.path = []; st.cur = null; break

        case 'fill': case 'f': paint(true, false, false, false); break
        case 'eofill': case 'f*': case 'F': paint(true, false, true, false); break
        case 'stroke': case 'S': paint(false, true, false, true); break
        case 's': paint(false, true, false, true); break
        case 'B': case 'b': paint(true, true, false, false); break
        case 'B*': case 'b*': paint(true, true, true, false); break
        case 'n': st.path = []; st.cur = null; break
        case 'W': case 'W*': case 'clip': {
          if (st.path.length) {
            st.clips.push({
              subpaths: st.path.map((sp) => ({ cmds: sp.cmds.slice(), closed: sp.closed })),
              evenodd: op === 'W*',
            })
          }
          st.clipOps++
          break
        }
        case 'rectclip': {
          const hh = popN(), ww = popN(), yy = popN(), xx = popN()
          rect(xx, yy, ww, hh)
          st.clips.push({ subpaths: st.path.map((sp) => ({ cmds: sp.cmds.slice(), closed: sp.closed })), evenodd: false })
          st.path = []
          st.cur = null
          st.clipOps++
          break
        }
        case 'currentpoint': push(st.cx); push(st.cy); break

        // —— 文字/图像：不画，但记账，避免误当路径 ——
        case 'show': case 'Tj': case 'TJ': case 'Tf': case 'Td': case 'TD': case 'Tm': case 'T*':
        case 'BT': case 'ET': case 'Tc': case 'Tw': case 'Tz': case 'TL': case 'Ts':
          st.textOps++
          // 这些算子带参数，按已知元数弹栈，防止污染后续颜色判定
          if (op === 'Tf') { pop(); popName() }
          else if (op === 'Td' || op === 'TD' || op === 'T*') { popN(); popN() }
          else if (op === 'Tm') { for (let q = 0; q < 6; q++) popN() }
          else if (op === 'Tc' || op === 'Tw' || op === 'Tz' || op === 'TL' || op === 'Ts') popN()
          else pop()
          break
        case 'sh': {
          const d = pop()
          if (d && d.map) {
            const g = shadingGradient(d.map, st)
            g.clips = st.clips.slice()
            st.gradients.push(g)
            st.items.push({ kind: 'shading', v: g })
          }
          break
        }
        case 'colorimage': {
          st.imageOps++
          const sources = []
          while (sources.length < 4 && st.stack.length && isImageData(st.stack[st.stack.length - 1])) {
            sources.unshift(pop())
          }
          const topMat = st.stack[st.stack.length - 1]; const m6 = Array.isArray(topMat) ? pop().slice(0, 6) : [popN(), popN(), popN(), popN(), popN(), popN()].reverse()
          const bpc = popN(), hh = popN(), ww = popN()
          const ncomp = sources.length >= 4 ? 4 : 3
          const map = new Map([
            ['Width', ww], ['Height', hh], ['BitsPerComponent', bpc],
            ['ImageMatrix', m6], ['ColorSpace', ncomp === 4 ? '/DeviceCMYK' : '/DeviceRGB'],
          ])
          if (sources.length) addImage(rasterFromImageDict(map, st, { sources }))
          break
        }
        case 'image': case 'imagemask': {
          st.imageOps++
          const d = pop()
          if (d && d.map) {
            const data = d.__inlineData != null ? d.__inlineData : undefined
            addImage(rasterFromImageDict(d.map, st, { mask: op === 'imagemask', data }))
          }
          break
        }

        // —— AI 扩展标记：分组/图层/透明度/标记，只保持栈平衡 ——
        case '*u': case '*U': case 'showpage': case 'LB': case 'annotatepage': break
        case 'Lb': for (let q = 0; q < 9; q++) pop(); break
        case 'Ln': pop(); break
        case 'O': popN(); break
        case 'XR': pop(); break

        case 'stop': return
        case 'save': case 'restore': case 'setdash': case 'setlinejoin': case 'setlinecap':
        case 'setmiterlimit': case 'setflat': case 'setgray': case 'setrgbcolor': case 'setcmykcolor':
          if (op === 'setgray') setColor([popN()], 'fill')
          else if (op === 'setrgbcolor') setColor([popN(), popN(), popN()].reverse(), 'fill')
          else if (op === 'setcmykcolor') setColor([popN(), popN(), popN(), popN()].reverse(), 'fill')
          else if (op === 'setdash') { pop(); popN() }
          else if (op === 'setlinejoin' || op === 'setlinecap' || op === 'setmiterlimit' || op === 'setflat') popN()
          break

        default:
          if (dict.has(op)) break
          warnings.push(op)
          break
      }
    }
  }

  try {
    run(toks)
  } catch (e) {
    warnings.push('执行中断：' + e.message)
  }

  // 悬空路径（没写填充/描边算子就当黑色填充，AI 里极少见）
  if (st.path.length) paint(true, false, false, false)

  return {
    paths,
    ops: opCount,
    warnings: [...new Set(warnings)],
    textOps: st.textOps,
    imageOps: st.imageOps,
    images: st.images,
    gradients: st.gradients,
    items: st.items,
    clipOps: st.clipOps,
    steps: st.steps,
  }
}

/** 计算路径包围盒（含控制点，偏保守） */
export function psBBox(paths) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of paths) {
    for (const sp of p.subpaths) {
      for (const c of sp.cmds) {
        const pts = c[0] === 'C' ? [c[1], c[2], c[3]] : [c[1]]
        for (const pt of pts) {
          if (!pt) continue
          if (pt[0] < minX) minX = pt[0]
          if (pt[0] > maxX) maxX = pt[0]
          if (pt[1] < minY) minY = pt[1]
          if (pt[1] > maxY) maxY = pt[1]
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 1, h: 1 }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
}

/**
 * 把 PS 路径转成 SVG。PS 原点左下、y 向上；SVG 原点左上，所以要整体翻转。
 */
export function postscriptToSvg(src, opts = {}) {
  const res = interpretPostScript(src, opts)
  if (!res.paths.length && !res.images.length && !(res.gradients && res.gradients.length)) {
    throw new Error('PostScript 里没有可绘制的路径/图像/渐变' + (res.textOps ? `（只有文字 ${res.textOps} 处）` : ''))
  }

  const bb = res.paths.length ? psBBox(res.paths) : { x: Infinity, y: Infinity, w: 0, h: 0 }
  // 图像按单位正方形四个角乘放置矩阵，纳入包围盒
  let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity
  for (const im of res.images) {
    for (const [ux, uy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const px = im.matrix[0] * ux + im.matrix[2] * uy + im.matrix[4]
      const py = im.matrix[1] * ux + im.matrix[3] * uy + im.matrix[5]
      if (px < ix0) ix0 = px
      if (px > ix1) ix1 = px
      if (py < iy0) iy0 = py
      if (py > iy1) iy1 = py
    }
  }
  let x0 = res.paths.length ? bb.x : Infinity
  let y0 = res.paths.length ? bb.y : Infinity
  let x1 = res.paths.length ? bb.x + bb.w : -Infinity
  let y1 = res.paths.length ? bb.y + bb.h : -Infinity
  if (Number.isFinite(ix0)) {
    x0 = Math.min(x0, ix0); y0 = Math.min(y0, iy0)
    x1 = Math.max(x1, ix1); y1 = Math.max(y1, iy1)
  }
  // 渐变：至少覆盖两个端点（径向再加半径）
  for (const g of res.gradients || []) {
    if (!g.p0 || !g.p1) continue
    const r = g.kind === 'radial' ? Math.max(g.r0 || 0, g.r || 0) : 0
    for (const p of [g.p0, g.p1]) {
      x0 = Math.min(x0, p[0] - r); y0 = Math.min(y0, p[1] - r)
      x1 = Math.max(x1, p[0] + r); y1 = Math.max(y1, p[1] + r)
    }
  }
  // 裁剪区也要算进画布（渐变/图像可能只由裁剪区限定范围）
  for (const it of res.items || []) {
    for (const c of it.v && it.v.clips || []) {
      for (const sp of c.subpaths) {
        for (const cmd of sp.cmds) {
          const pts = cmd[0] === 'C' ? [cmd[1], cmd[2], cmd[3]] : [cmd[1]]
          for (const p of pts) {
            if (!p) continue
            x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1])
            x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1])
          }
        }
      }
    }
  }
  if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 1; y1 = 1 }
  const pad = 1
  const minX = x0 - pad, minY = y0 - pad
  const w = Math.max(1, x1 - x0 + pad * 2), h = Math.max(1, y1 - y0 + pad * 2)
  const top = minY + h // 翻转基准
  const f = (v) => (Math.abs(v) < 0.005 ? '0' : v.toFixed(2))

  const pathD = (p) => p.subpaths.map((sp) => {
    let s = ''
    for (const c of sp.cmds) {
      if (c[0] === 'M') s += `M${f(c[1][0] - minX)} ${f(top - c[1][1])} `
      else if (c[0] === 'L') s += `L${f(c[1][0] - minX)} ${f(top - c[1][1])} `
      else if (c[0] === 'C') {
        s += `C${f(c[1][0] - minX)} ${f(top - c[1][1])} ${f(c[2][0] - minX)} ${f(top - c[2][1])} ${f(c[3][0] - minX)} ${f(top - c[3][1])} `
      }
    }
    if (sp.closed) s += 'Z '
    return s
  }).join('').trim()

  const pathEl = (p) => `<path d="${pathD(p)}" fill="${p.fill}"${p.evenodd ? ' fill-rule="evenodd"' : ''} stroke="${p.stroke}" stroke-width="${p.lw.toFixed(2)}"/>`

  const imageEl = (im) => {
    // 图像空间若 y 向上（d>0），先乘 V=[1,0,0,-1,0,1] 把 SVG 的顶行对回数据第 0 行
    const D = im.flipV ? mtxMul(im.matrix, [1, 0, 0, -1, 0, 1]) : im.matrix
    // 设备矩阵 → SVG 左上坐标：先减去 minX，再上下翻转
    const a = D[0], b = -D[1], c = -D[2], d = -D[3]
    const e = D[4] - minX, f2 = top - D[5]
    return `<image x="0" y="0" width="1" height="1" preserveAspectRatio="none" transform="matrix(${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(e)} ${f(f2)})" href="${im.uri}"/>`
  }

  // 按绘制顺序输出（图像与路径可能交错）
  const sequence = (res.items && res.items.length)
    ? res.items
    : [...res.paths.map((v) => ({ kind: 'path', v })), ...res.images.map((v) => ({ kind: 'image', v }))]

  // 裁剪：不做事先的几何求交，直接输出成 SVG clipPath，由渲染器求交（嵌套即交集）
  const clipIds = new Map()
  let clipSeq = 0
  const clipId = (c) => {
    if (!clipIds.has(c)) clipIds.set(c, 'clip' + (++clipSeq))
    return clipIds.get(c)
  }
  const gradIds = new Map()
  let gradSeq = 0
  const gradId = (g) => {
    if (!gradIds.has(g)) gradIds.set(g, 'grad' + (++gradSeq))
    return gradIds.get(g)
  }
  for (const it of sequence) {
    if (it.v && it.v.clips) for (const c of it.v.clips) clipId(c)
    if (it.kind === 'shading' && it.v.kind !== 'solid') gradId(it.v)
  }
  const stopsEl = (g) => g.stops.map((s) => `<stop offset="${f(s.offset)}" stop-color="${s.color}"/>`).join('')
  const sx = (x) => f(x - minX)
  const sy = (y) => f(top - y)
  const gradDefs = [...gradIds.entries()].map(([g, id]) => {
    if (g.kind === 'linear') {
      return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${sx(g.p0[0])}" y1="${sy(g.p0[1])}" x2="${sx(g.p1[0])}" y2="${sy(g.p1[1])}" spreadMethod="pad">${stopsEl(g)}</linearGradient>`
    }
    const r = Math.max(0.01, g.r || 0)
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${sx(g.p1[0])}" cy="${sy(g.p1[1])}" r="${f(r)}" fx="${sx(g.p0[0])}" fy="${sy(g.p0[1])}" spreadMethod="pad">${stopsEl(g)}</radialGradient>`
  }).join('')
  const clipDefs = [...clipIds.entries()].map(([c, id]) =>
    `<clipPath id="${id}"${c.evenodd ? ' clip-rule="evenodd"' : ''}><path d="${pathD(c)}"/></clipPath>`,
  ).join('')
  const defsEl = (gradDefs || clipDefs) ? `<defs>${gradDefs}${clipDefs}</defs>` : ''
  const withClip = (el, clips) => {
    let out = el
    if (clips) for (let i = clips.length - 1; i >= 0; i--) out = `<g clip-path="url(#${clipIds.get(clips[i])})">${out}</g>`
    return out
  }

  const body = sequence.map((it) => {
    let el
    if (it.kind === 'image') el = imageEl(it.v)
    else if (it.kind === 'shading') {
      const rect = `<rect x="0" y="0" width="${f(w)}" height="${f(h)}" fill="${it.v.kind === 'solid' ? it.v.color : 'url(#' + gradIds.get(it.v) + ')'}"/>`
      el = rect
    } else el = pathEl(it.v)
    return withClip(el, it.v && it.v.clips)
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}" viewBox="0 0 ${f(w)} ${f(h)}">${defsEl}${body}</svg>`
  return {
    svg,
    width: Math.round(w),
    height: Math.round(h),
    paths: res.paths.length,
    images: res.images.length,
    bbox: { x: minX, y: minY, w, h },
    ops: res.ops,
    warnings: res.warnings,
    textOps: res.textOps,
    imageOps: res.imageOps,
    clipOps: res.clipOps,
    source: 'ai-postscript',
  }
}
