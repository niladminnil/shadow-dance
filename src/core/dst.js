// 骨匠 OSSA — 《饥荒：联机版》动画格式（anim.bin / build.bin / atlas-*.tex）
// 二进制布局按 ktools（krane）的实现；TEX 支持 DXT1/3/5 与 RGBA/RGB。
import { Assets, imageFromBlob } from './assets.js'
import { createEmptyDoc, animationDuration } from './spine.js'
import { pngFromRGBA } from './postscript.js'
import { Skeleton, regionCorners } from './skeleton.js'
import { regionUV } from '../render/renderer.js'
import { zip } from './zip.js'

const BILD_MAGIC = 'BILD'
const ANIM_MAGIC = 'ANIM'

class Reader {
  constructor(bytes) {
    this.b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    this.v = new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength)
    this.p = 0
  }
  eof() { return this.p >= this.b.length }
  u8() { const x = this.v.getUint8(this.p); this.p += 1; return x }
  u32() { const x = this.v.getUint32(this.p, true); this.p += 4; return x }
  i32() { const x = this.v.getInt32(this.p, true); this.p += 4; return x }
  f32() { const x = this.v.getFloat32(this.p, true); this.p += 4; return x }
  str() { const n = this.u32(); const s = new TextDecoder().decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s }
}

/** Klei 的字符串哈希（tolower + h = c + (h<<6) + (h<<16) - h） */
export function dstHash(name) {
  let h = 0
  const s = String(name || '')
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h = ((c >= 65 && c <= 90 ? c + 32 : c) + (h << 6) + (h << 16) - h) | 0
  }
  return h >>> 0
}

// ---------------------------------------------------------------- 读 build.bin
export function parseBuildBin(bytes) {
  const r = new Reader(bytes)
  if (String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8()) !== BILD_MAGIC) throw new Error('不是饥荒 build.bin（缺少 BILD 头）')
  const version = r.i32()
  const numsymbols = r.u32()
  const numframes = r.u32()
  const name = r.str()
  const numatlases = r.u32()
  const atlasNames = []
  for (let i = 0; i < numatlases; i++) atlasNames.push(r.str())
  if (!numatlases) throw new Error('build.bin 里没有图集')

  const symbols = []
  let expectedAlpha = 0
  // 先读所有符号与帧头（顶点数据在末尾统一存放）
  for (let i = 0; i < numsymbols; i++) {
    const hash = r.u32()
    const nframes = r.u32()
    const frames = []
    for (let j = 0; j < nframes; j++) {
      const framenum = r.u32()
      const duration = r.u32()
      const x = r.f32(), y = r.f32(), w = r.f32(), h = r.f32()
      const alphaidx = r.u32()
      const alphacount = r.u32()
      if (alphacount % 6 !== 0) throw new Error('build.bin 顶点数不是 6 的倍数')
      expectedAlpha += alphacount
      frames.push({ framenum, duration, x, y, w, h, alphaidx, alphacount, xy: [], uv: [], triangles: [] })
    }
    symbols.push({ hash, frames })
  }
  const declaredAlpha = r.u32()
  if (declaredAlpha !== expectedAlpha && declaredAlpha !== 0) {
    throw new Error(`build.bin 顶点总数不一致（声明 ${declaredAlpha}，实际 ${expectedAlpha}）`)
  }
  const vertexStart = r.p
  const vertexEnd = vertexStart + expectedAlpha * 24
  if (vertexEnd > r.b.length) throw new Error('build.bin 顶点数据不完整')
  const frames = symbols.flatMap((symbol) => symbol.frames)
  let cursor = 0
  const globalOffsets = frames.filter((frame) => frame.alphacount).sort((a, b) => a.alphaidx - b.alphaidx)
  const validOffsets = globalOffsets.every((frame) => {
    const valid = frame.alphaidx === cursor
    cursor += frame.alphacount
    return valid
  })
  // Older OSSA exports restarted alphaidx per symbol, but stored the full vertex table in order.
  if (!validOffsets && !symbols.every((symbol) => {
    let index = 0
    return symbol.frames.every((frame) => {
      const valid = frame.alphaidx === index
      index += frame.alphacount
      return valid
    })
  })) throw new Error('build.bin 帧顶点偏移无效')
  let sequentialIndex = 0
  for (const frame of frames) {
    r.p = vertexStart + (validOffsets ? frame.alphaidx : sequentialIndex) * 24
    for (let i = 0; i < frame.alphacount; i++) {
      frame.xy.push(r.f32(), r.f32(), r.f32())
      frame.uv.push(r.f32(), r.f32(), r.f32())
      frame.triangles.push(i)
    }
    sequentialIndex += frame.alphacount
  }
  r.p = vertexEnd

  const names = new Map()
  if (version >= 6 && !r.eof()) {
    const n = r.u32()
    for (let i = 0; i < n; i++) names.set(r.u32(), r.str())
  }
  for (const s of symbols) s.name = names.get(s.hash) || `symbol_${(s.hash >>> 0).toString(16)}`
  return { version, numsymbols, numframes, name, atlasNames, symbols }
}

// ---------------------------------------------------------------- 读 anim.bin
export function parseAnimBin(bytes) {
  const r = new Reader(bytes)
  if (String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8()) !== ANIM_MAGIC) throw new Error('不是饥荒 anim.bin（缺少 ANIM 头）')
  const version = r.i32()
  const numelements = r.u32()
  const numframes = r.u32()
  const numevents = r.u32()
  const numanims = r.u32()
  const anims = []
  let elementTotal = 0, frameTotal = 0, eventTotal = 0
  for (let a = 0; a < numanims; a++) {
    const name = r.str()
    const facing = r.u8()
    const bankHash = r.u32()
    const frameRate = r.f32()
    const nframes = r.u32()
    const frames = []
    for (let f = 0; f < nframes; f++) {
      const x = r.f32(), y = r.f32(), w = r.f32(), h = r.f32()
      const nevents = r.u32()
      const events = []
      for (let e = 0; e < nevents; e++) events.push(r.u32())
      const nel = r.u32()
      const elements = []
      for (let e = 0; e < nel; e++) {
        elements.push({
          hash: r.u32(), buildFrame: r.u32(), layerHash: r.u32(),
          m: [r.f32(), r.f32(), r.f32(), r.f32(), r.f32(), r.f32()], z: r.f32(),
        })
      }
      frameTotal++; elementTotal += nel; eventTotal += nevents
      frames.push({ bbox: { x, y, w, h }, events, elements })
    }
    anims.push({ name, facing, bankHash, frameRate, frames })
  }
  if (elementTotal !== numelements) throw new Error('anim.bin 元素总数不一致')
  if (frameTotal !== numframes) throw new Error('anim.bin 帧总数不一致')
  if (eventTotal !== numevents) throw new Error('anim.bin 事件总数不一致')

  const names = new Map()
  if (version >= 4 && !r.eof()) {
    const n = r.u32()
    for (let i = 0; i < n; i++) names.set(r.u32(), r.str())
  }
  for (const a of anims) {
    a.bank = names.get(a.bankHash) || `bank_${(a.bankHash >>> 0).toString(16)}`
    for (const f of a.frames) {
      for (const e of f.elements) {
        e.name = names.get(e.hash) || `element_${(e.hash >>> 0).toString(16)}`
        e.layer = names.get(e.layerHash) || `layer_${(e.layerHash >>> 0).toString(16)}`
      }
    }
  }
  return { version, numelements, numframes, numevents, anims, names }
}

// ---------------------------------------------------------------- KTEX
function rgb565(v) {
  return [Math.round((((v >> 11) & 31) * 255) / 31), Math.round((((v >> 5) & 63) * 255) / 63), Math.round(((v & 31) * 255) / 31), 255]
}

function decodeDxtColor(block, out, w, h, ox, oy, dxt1) {
  const c0 = block[0] | (block[1] << 8)
  const c1 = block[2] | (block[3] << 8)
  const colors = [rgb565(c0), rgb565(c1)]
  const idx = (block[4] | (block[5] << 8) | (block[6] << 16) | (block[7] << 24)) >>> 0
  if (!dxt1 || c0 > c1) {
    colors[2] = [Math.round((2 * colors[0][0] + colors[1][0]) / 3), Math.round((2 * colors[0][1] + colors[1][1]) / 3), Math.round((2 * colors[0][2] + colors[1][2]) / 3), 255]
    colors[3] = [Math.round((colors[0][0] + 2 * colors[1][0]) / 3), Math.round((colors[0][1] + 2 * colors[1][1]) / 3), Math.round((colors[0][2] + 2 * colors[1][2]) / 3), 255]
  } else {
    colors[2] = [Math.round((colors[0][0] + colors[1][0]) / 2), Math.round((colors[0][1] + colors[1][1]) / 2), Math.round((colors[0][2] + colors[1][2]) / 2), 255]
    colors[3] = [0, 0, 0, 0]
  }
  for (let py = 0; py < 4; py++) for (let px = 0; px < 4; px++) {
    const x = ox + px, y = oy + py
    if (x >= w || y >= h) continue
    const c = colors[(idx >>> (2 * (py * 4 + px))) & 3]
    const o = (y * w + x) * 4
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = c[3]
  }
}

function decodeDxt5Alpha(block, out, w, h, ox, oy) {
  const a0 = block[0], a1 = block[1]
  // 16 个 3bit 索引共 48 位：按两个 24 位小端块读，不能用 32 位移位（超过 32 会取模）
  const lo = (block[2] | (block[3] << 8) | (block[4] << 16)) >>> 0
  const hi = (block[5] | (block[6] << 8) | (block[7] << 16)) >>> 0
  const table = [a0, a1]
  if (a0 > a1) for (let i = 1; i <= 6; i++) table.push(Math.round(((7 - i) * a0 + i * a1) / 7))
  else {
    for (let i = 1; i <= 4; i++) table.push(Math.round(((5 - i) * a0 + i * a1) / 5))
    table.push(0, 255)
  }
  for (let py = 0; py < 4; py++) for (let px = 0; px < 4; px++) {
    const x = ox + px, y = oy + py
    if (x >= w || y >= h) continue
    const bit = (py * 4 + px) * 3
    const code = bit < 24 ? (lo >>> bit) & 7 : (hi >>> (bit - 24)) & 7
    out[(y * w + x) * 4 + 3] = table[code]
  }
}

function decodeDxt3Alpha(block, out, w, h, ox, oy) {
  for (let py = 0; py < 4; py++) for (let px = 0; px < 4; px++) {
    const x = ox + px, y = oy + py
    if (x >= w || y >= h) continue
    const byte = block[(py * 4 + px) >> 1]
    const nib = ((px + py * 4) % 2) ? byte >> 4 : byte & 15
    out[(y * w + x) * 4 + 3] = nib * 17
  }
}

/** 检查 KTEX 的图集尺寸、mipmap 表与像素数据长度。 */
export function parseKtexHeader(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'KTEX') throw new Error('不是 KTEX 纹理')
  const data = v.getUint32(4, true)
  const compression = (data >> 4) & 31
  const mipCount = (data >> 13) & 31
  if (!mipCount) throw new Error('KTEX 没有 mipmap')
  let p = 8
  const mips = []
  for (let i = 0; i < mipCount; i++) {
    const width = v.getUint16(p, true), height = v.getUint16(p + 2, true)
    const pitch = v.getUint16(p + 4, true), datasz = v.getUint32(p + 6, true)
    p += 10
    mips.push({ width, height, pitch, datasz, offset: 0 })
  }
  let off = p
  for (const m of mips) { m.offset = off; off += m.datasz }
  const m = mips[0], w = m.width, h = m.height
  if (!w || !h || w * h > 4096 * 4096) throw new Error('KTEX 图集尺寸非法')
  const blockSize = compression === 0 ? 8 : 16
  const blocksW = Math.ceil(w / 4), blocksH = Math.ceil(h / 4)
  let minBytes
  if (compression <= 2) minBytes = blocksW * blocksH * blockSize
  else if (compression === 4 || compression === 5) minBytes = w * h * (compression === 4 ? 4 : 3)
  else throw new Error('暂不支持 KTEX 压缩类型 ' + compression)
  if (m.datasz < minBytes || off > b.length) throw new Error('KTEX 纹理数据不完整')
  return { width: w, height: h, compression, mipmaps: mips }
}

/** 解析 KTEX；rgba 为自上而下 */
export function parseKtex(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const header = parseKtexHeader(b)
  const { width: w, height: h, compression, mipmaps } = header
  const m = mipmaps[0]
  const src = b.subarray(m.offset, m.offset + m.datasz)
  const rgba = new Uint8Array(w * h * 4)
  if (compression === 4) {
    rgba.set(src.subarray(0, w * h * 4))
  } else if (compression === 5) {
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = src[i * 3]; rgba[i * 4 + 1] = src[i * 3 + 1]; rgba[i * 4 + 2] = src[i * 3 + 2]; rgba[i * 4 + 3] = 255
    }
  } else if (compression === 0 || compression === 1 || compression === 2) {
    const blockSize = compression === 0 ? 8 : 16
    const blocksW = Math.ceil(w / 4), blocksH = Math.ceil(h / 4)
    for (let by = 0; by < blocksH; by++) for (let bx = 0; bx < blocksW; bx++) {
      const bo = (by * blocksW + bx) * blockSize
      const block = src.subarray(bo, bo + blockSize)
      if (compression === 2) {
        decodeDxtColor(block.subarray(8), rgba, w, h, bx * 4, by * 4, false)
        decodeDxt5Alpha(block, rgba, w, h, bx * 4, by * 4)
      } else if (compression === 1) {
        decodeDxtColor(block.subarray(8), rgba, w, h, bx * 4, by * 4, false)
        decodeDxt3Alpha(block, rgba, w, h, bx * 4, by * 4)
      } else decodeDxtColor(block, rgba, w, h, bx * 4, by * 4, true)
    }
  }
  return { ...header, rgba }
}

/** 生成 KTEX；默认 DXT5（BC3），format:'rgba8888' 可退回未压缩 */
export function encodeKtex(rgba, width, height, opts = {}) {
  const w = Math.round(width), h = Math.round(height)
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) throw new Error('KTEX 尺寸非法')
  const format = opts.format || 'dxt5'
  const header = new Uint8Array(8)
  header.set([0x4b, 0x54, 0x45, 0x58], 0)
  const compression = format === 'rgba8888' ? 4 : 2
  const data = (compression << 4) | (1 << 9) | (1 << 13) | (3 << 18) | (4095 << 20)
  new DataView(header.buffer).setUint32(4, data >>> 0, true)
  if (compression === 2) {
    const blocksW = Math.ceil(w / 4), blocksH = Math.ceil(h / 4)
    const dataSize = blocksW * blocksH * 16
    const mip = new Uint8Array(10 + dataSize)
    const mv = new DataView(mip.buffer)
    mv.setUint16(0, w, true); mv.setUint16(2, h, true)
    mv.setUint16(4, Math.min(65535, w * 4), true); mv.setUint32(6, dataSize, true)
    encodeDxt5(rgba, w, h, mip.subarray(10), opts.flipY !== false)
    const out = new Uint8Array(header.length + mip.length)
    out.set(header, 0); out.set(mip, header.length)
    return out
  }
  const mip = new Uint8Array(10 + w * h * 4)
  const mv = new DataView(mip.buffer)
  mv.setUint16(0, w, true); mv.setUint16(2, h, true); mv.setUint16(4, Math.min(65535, w * 4), true); mv.setUint32(6, w * h * 4, true)
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4
    mip.set(rgba.subarray(src, src + w * 4), 10 + y * w * 4)
  }
  const out = new Uint8Array(header.length + mip.length)
  out.set(header, 0); out.set(mip, header.length)
  return out
}

function pack565(r, g, b) { return (((r >> 3) & 31) << 11) | (((g >> 2) & 63) << 5) | ((b >> 3) & 31) }

/** DXT5/BC3 编码：每块 8 字节 alpha + 8 字节颜色；flipY 时按 KTEX 的自下而上存储 */
function encodeDxt5(rgba, w, h, out, flipY = true) {
  const blocksW = Math.ceil(w / 4), blocksH = Math.ceil(h / 4)
  for (let by = 0; by < blocksH; by++) {
    for (let bx = 0; bx < blocksW; bx++) {
      const a = new Uint8Array(16)
      const rgb = new Array(16)
      let maxA = -1, minA = 256
      let maxR = 0, maxG = 0, maxB = 0, minR = 255, minG = 255, minB = 255
      let hasColor = false
      for (let py = 0; py < 4; py++) for (let px = 0; px < 4; px++) {
        const i = py * 4 + px
        const x = bx * 4 + px
        const y = flipY ? h - 1 - (by * 4 + py) : by * 4 + py
        if (x >= w || y < 0 || y >= h) { a[i] = 0; rgb[i] = [0, 0, 0]; continue }
        const o = (y * w + x) * 4
        const av = rgba[o + 3]
        a[i] = av
        if (av > maxA) maxA = av
        if (av < minA) minA = av
        const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2]
        rgb[i] = [r, g, b]
        if (av > 8) {
          hasColor = true
          if (r > maxR) maxR = r; if (r < minR) minR = r
          if (g > maxG) maxG = g; if (g < minG) minG = g
          if (b > maxB) maxB = b; if (b < minB) minB = b
        }
      }
      if (maxA < 0) maxA = 0
      if (minA > 255) minA = 255
      if (!hasColor) { maxR = maxG = maxB = 0; minR = minG = minB = 0 }
      const bo = (by * blocksW + bx) * 16
      // alpha 端点 + 16 个 3bit 索引
      const a0 = maxA, a1 = minA
      out[bo] = a0; out[bo + 1] = a1
      const aTable = [a0, a1]
      if (a0 > a1) for (let i = 1; i <= 6; i++) aTable.push(Math.round(((7 - i) * a0 + i * a1) / 7))
      else {
        for (let i = 1; i <= 4; i++) aTable.push(Math.round(((5 - i) * a0 + i * a1) / 5))
        aTable.push(0, 255)
      }
      let lo = 0, hi = 0
      for (let i = 0; i < 16; i++) {
        let best = 0, bd = Infinity
        for (let k = 0; k < 8; k++) {
          const d = Math.abs(a[i] - aTable[k])
          if (d < bd) { bd = d; best = k }
        }
        const bit = i * 3
        if (bit < 24) lo = (lo | (best << bit)) >>> 0
        else hi = (hi | (best << (bit - 24))) >>> 0
      }
      out[bo + 2] = lo & 255; out[bo + 3] = (lo >>> 8) & 255; out[bo + 4] = (lo >>> 16) & 255
      out[bo + 5] = hi & 255; out[bo + 6] = (hi >>> 8) & 255; out[bo + 7] = (hi >>> 16) & 255
      // 颜色端点 + 16 个 2bit 索引
      const ce0 = pack565(maxR, maxG, maxB)
      const ce1 = pack565(minR, minG, minB)
      out[bo + 8] = ce0 & 255; out[bo + 9] = (ce0 >>> 8) & 255
      out[bo + 10] = ce1 & 255; out[bo + 11] = (ce1 >>> 8) & 255
      const p0 = rgb565(ce0), p1 = rgb565(ce1)
      const pal = [p0, p1,
        [Math.round((2 * p0[0] + p1[0]) / 3), Math.round((2 * p0[1] + p1[1]) / 3), Math.round((2 * p0[2] + p1[2]) / 3)],
        [Math.round((p0[0] + 2 * p1[0]) / 3), Math.round((p0[1] + 2 * p1[1]) / 3), Math.round((p0[2] + 2 * p1[2]) / 3)]]
      let idx = 0
      for (let i = 0; i < 16; i++) {
        let best = 0, bd = Infinity
        for (let k = 0; k < 4; k++) {
          const dr = rgb[i][0] - pal[k][0], dg = rgb[i][1] - pal[k][1], db = rgb[i][2] - pal[k][2]
          const d = dr * dr + dg * dg + db * db
          if (d < bd) { bd = d; best = k }
        }
        idx = (idx | (best << (i * 2))) >>> 0
      }
      out[bo + 12] = idx & 255; out[bo + 13] = (idx >>> 8) & 255; out[bo + 14] = (idx >>> 16) & 255; out[bo + 15] = (idx >>> 24) & 255
    }
  }
}

// ---------------------------------------------------------------- 导入

function frameTextureRect(uvs, page, stride = 3) {
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity
  for (let i = 0; i < uvs.length; i += stride) {
    u0 = Math.min(u0, uvs[i]); v0 = Math.min(v0, uvs[i + 1])
    u1 = Math.max(u1, uvs[i]); v1 = Math.max(v1, uvs[i + 1])
  }
  if (![u0, v0, u1, v1].every(Number.isFinite) || u1 <= u0 || v1 <= v0) return null
  // Build UVs are float32. Keep pixel-aligned rects from gaining a stray row on every export.
  const snap = (n) => Math.abs(n - Math.round(n)) < 0.001 ? Math.round(n) : n
  const x = Math.max(0, Math.floor(snap(u0 * page.width)))
  const y = Math.max(0, Math.floor(snap(v0 * page.height)))
  const right = Math.min(page.width, Math.ceil(snap(u1 * page.width)))
  const bottom = Math.min(page.height, Math.ceil(snap(v1 * page.height)))
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null
}

function nativeFrameAttachment(frame, regionName, pageName, rect) {
  const vertices = [], uvs = [], dstVertexZ = []
  for (let i = 0; i < frame.xy.length; i += 3) {
    vertices.push(frame.xy[i] - frame.x, -(frame.xy[i + 1] - frame.y))
    uvs.push(frame.uv[i], frame.uv[i + 1])
    dstVertexZ.push(frame.xy[i + 2])
  }
  return {
    type: 'mesh', path: pageName, width: frame.w, height: frame.h,
    dstRegion: regionName, dstFrame: frame.framenum, dstFrameDuration: frame.duration,
    dstFrameBox: { x: frame.x, y: frame.y, w: frame.w, h: frame.h },
    dstExportRect: rect,
    ...(dstVertexZ.some((z) => z !== 0) ? { dstVertexZ } : {}),
    uvs, vertices, triangles: frame.triangles, hull: vertices.length / 2,
  }
}

function nativeBonePose(matrix, box) {
  const [a, b, c, d, tx, ty] = matrix
  const degrees = 180 / Math.PI
  const scaleX = Math.hypot(a, b)
  const scaleY = Math.hypot(c, d)
  const rotation = scaleX ? Math.atan2(-b, a) * degrees : 0
  const yAngle = scaleY ? Math.atan2(d, -c) * degrees : rotation + 90
  const shearY = ((yAngle - rotation + 450) % 360) - 180
  // DST uses a downwards Y axis and absolute build vertices. Our mesh is local to its frame pivot.
  return {
    x: a * box.x + c * box.y + tx, y: -(b * box.x + d * box.y + ty),
    rotation, scaleX, scaleY, shearY,
  }
}

function appendNativeBoneKey(clip, bone, matrix, box, time) {
  const pose = nativeBonePose(matrix, box)
  if (bone.x == null) {
    Object.assign(bone, pose, { scaleX: pose.scaleX || 1, scaleY: pose.scaleY || 1 })
  }
  const tracks = (clip.bones[bone.name] ||= { translate: [], rotate: [], scale: [], shear: [] })
  const key = { time, curve: 'stepped' }
  tracks.translate.push({ ...key, x: pose.x - bone.x, y: pose.y - bone.y })
  tracks.rotate.push({ ...key, angle: pose.rotation - bone.rotation })
  tracks.scale.push({ ...key, x: pose.scaleX / bone.scaleX, y: pose.scaleY / bone.scaleY })
  tracks.shear.push({ ...key, x: 0, y: pose.shearY - bone.shearY })
}

function nativeDrawOrderKey(slots, prior, visible, time) {
  const visibleSlots = new Set(visible)
  const current = prior.filter((i) => visibleSlots.has(i))
  if (current.every((i, index) => i === visible[index])) return null
  const order = [...visible, ...prior.filter((i) => !visibleSlots.has(i))]
  const positions = new Map(order.map((index, position) => [index, position]))
  const offsets = slots.flatMap((slot, index) => {
    const offset = positions.get(index) - index
    return offset ? [{ slot: slot.name, offset }] : []
  })
  return { order, key: { time, offsets } }
}

const DST_ORIGIN = { x: 0, y: 0 }

function arrangeBuildSlots(records) {
  const columns = Math.ceil(Math.sqrt(records.length))
  const rows = Math.ceil(records.length / columns)
  let cellWidth = 0, cellHeight = 0
  for (const { attachment } of records) {
    cellWidth = Math.max(cellWidth, attachment.width, attachment.dstExportRect.w)
    cellHeight = Math.max(cellHeight, attachment.height, attachment.dstExportRect.h)
  }
  const gap = 16
  for (const [index, { record, attachment }] of records.entries()) {
    record.slot.attachment = attachment.dstRegion
    record.bone.x = (index % columns - (columns - 1) / 2) * (cellWidth + gap)
    record.bone.y = ((rows - 1) / 2 - Math.floor(index / columns)) * (cellHeight + gap)
  }
}

/** 读取一组饥荒 anim/build/KTEX 成员，返回可编辑 OSSA 文档。 */
export async function importDstZip(entries, name = 'dst') {
  const byName = new Map()
  for (const [path, bytes] of Object.entries(entries)) {
    const key = path.replaceAll('\\', '/').toLowerCase()
    byName.set(key, bytes)
    const basename = key.split('/').pop()
    if (!byName.has(basename)) byName.set(basename, bytes)
  }
  const find = (path) => {
    const key = path.replaceAll('\\', '/').toLowerCase()
    return byName.get(key) || byName.get(key.split('/').pop())
  }
  const buildBytes = find('build.bin'), animBytes = find('anim.bin')
  if (!buildBytes || !animBytes) throw new Error('饥荒动画需要 anim.bin、build.bin 和配套图集')
  const build = parseBuildBin(buildBytes)
  const anim = parseAnimBin(animBytes)
  return buildDstDocument({ anim, build, textures: build.atlasNames.map(find) }, name, true)
}

/** 由已解析的 ANIM/BILD 与按 BILD 页序排列的 TEX 构建工程，允许缺少任一成员。 */
export async function importDstParts({ anim, build, textures = [] }, name = 'dst') {
  return buildDstDocument({ anim, build, textures }, name, false)
}

async function buildDstDocument({ anim, build, textures }, name, strict) {
  const sourceClips = anim?.anims || []
  const animNames = anim?.names || new Map()
  const sourceSymbols = build?.symbols || []
  const atlasNames = build?.atlasNames || []
  const assets = new Assets()
  const pages = new Array(atlasNames.length)
  const missingTextures = [], invalidTextures = []
  for (const [index, filename] of atlasNames.entries()) {
    const bytes = textures[index]
    if (!bytes) {
      if (strict) throw new Error('缺少饥荒动画图集 ' + filename)
      missingTextures.push(filename)
      continue
    }
    let decoded
    try {
      const tex = parseKtex(bytes)
      decoded = await imageFromBlob(new Blob([
        pngFromRGBA(tex.rgba, tex.width, tex.height),
      ], { type: 'image/png' }))
    } catch (error) {
      if (strict) throw error
      invalidTextures.push(filename)
      continue
    }
    const { image, width, height } = decoded
    const page = { name: 'atlas-' + index + '.png', width, height, image }
    pages[index] = page
    assets.addRegions([{
      name: '__page' + index, page: page.name, x: 0, y: 0, width, height,
      originalWidth: width, originalHeight: height, offsetX: 0, offsetY: 0,
      rotate: false, degrees: 0, u: 0, v: 0, u2: 1, v2: 1,
    }], [page])
  }

  const symbols = new Map(sourceSymbols.map((symbol) => [symbol.hash, symbol]))
  const frameAssets = new Map()
  let regions = 0, invalidFrames = 0
  for (const symbol of sourceSymbols) {
    const frames = new Map()
    frameAssets.set(symbol.hash, frames)
    for (const frame of symbol.frames) {
      if (!frame.alphacount) continue
      const pageIndex = Math.round(frame.uv[2])
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages.length) {
        if (strict) throw new Error('无效的饥荒图集页序号 ' + pageIndex + '（' + symbol.name + '）')
        invalidFrames++
        continue
      }
      let spansPages = false
      for (let i = 2; i < frame.uv.length; i += 3) {
        if (Math.round(frame.uv[i]) !== pageIndex) {
          spansPages = true
          break
        }
      }
      if (spansPages) {
        if (strict) throw new Error('暂不支持一个饥荒图形帧跨多张图集')
        invalidFrames++
        continue
      }
      const page = pages[pageIndex]
      if (!page) continue
      const rect = frameTextureRect(frame.uv, page)
      if (!strict && (!rect || ![frame.x, frame.y, frame.w, frame.h].every(Number.isFinite) ||
          !frame.xy.every(Number.isFinite))) {
        invalidFrames++
        continue
      }
      if (!rect) continue
      const regionName = symbol.name + '#' + frame.framenum
      assets.addRegions([{
        name: regionName, page: page.name, x: rect.x, y: rect.y, width: rect.w, height: rect.h,
        originalWidth: rect.w, originalHeight: rect.h, offsetX: 0, offsetY: 0, rotate: false, degrees: 0,
        u: rect.x / page.width, v: rect.y / page.height,
        u2: (rect.x + rect.w) / page.width, v2: (rect.y + rect.h) / page.height,
      }])
      const attachment = nativeFrameAttachment(frame, regionName, '__page' + pageIndex, rect)
      frames.set(frame.framenum, attachment)
      regions++
    }
  }

  const hasAnimation = sourceClips.some((clip) => clip.frames.length)
  if (!strict && !hasAnimation && !regions) throw new Error('饥荒文件中没有可导入的动画或图集素材')
  const availablePages = pages.filter(Boolean)
  const firstPage = availablePages[0]
  const doc = createEmptyDoc(firstPage?.width, firstPage?.height)
  doc.skeleton.fps = sourceClips.find((clip) => Number.isFinite(clip.frameRate) && clip.frameRate > 0)?.frameRate || 30
  doc.__editor = { version: 1, source: 'dst', dstName: build?.name || name }
  doc.dstSymbolOrder = sourceSymbols.map((symbol) => symbol.hash)
  const attachments = doc.skins[0].attachments
  const slotRecords = new Map()
  const usedNames = new Set(['root', '__proto__', 'constructor', 'prototype'])
  const unique = (base) => {
    let value = base, i = 2
    while (usedNames.has(value)) value = base + '_' + i++
    usedNames.add(value)
    return value
  }
  const findAttachment = (element) => {
    const frames = frameAssets.get(element.hash)
    if (!frames) return null
    if (frames.has(element.buildFrame)) return frames.get(element.buildFrame)
    for (const [start, att] of frames) {
      if (element.buildFrame >= start && element.buildFrame < start + att.dstFrameDuration) return att
    }
    return null
  }
  const createSlot = (symbol, element = {}) => {
    const slotName = unique(String(symbol.name).replace(/[\\/]+/g, '_') || 'symbol')
    const bone = { name: unique(slotName + '_b'), parent: 'root' }
    const slot = {
      name: slotName, bone: bone.name, attachment: null, color: 'ffffffff', blend: 'normal',
      dst: { slotName, symbol: symbol.name, hash: symbol.hash, layer: element.layer, layerHash: element.layerHash },
    }
    const record = { bone, slot, index: doc.slots.length }
    doc.bones.push(bone)
    doc.slots.push(slot)
    const availableFrames = frameAssets.get(symbol.hash)?.values() || []
    attachments[slotName] = Object.fromEntries(Array.from(availableFrames, (att) => [
      att.dstRegion, {
        ...att, dstFrameBox: { ...att.dstFrameBox }, dstExportRect: { ...att.dstExportRect },
        vertices: att.vertices.slice(), uvs: att.uvs.slice(), triangles: att.triangles.slice(),
      },
    ]))
    return record
  }

  let unresolved = 0
  const usedSymbols = new Set()
  const clips = sourceClips.map((clip) => clip.frames.map((frame) => {
    const occurrences = new Map()
    return {
      bbox: frame.bbox, events: frame.events,
      elements: frame.elements.map((element) => {
        const attachment = findAttachment(element)
        let foreign = null
        if (!attachment) {
          unresolved++
          foreign = { ...element, name: animNames.get(element.hash), layer: animNames.get(element.layerHash) }
          if (strict) return { foreign }
        }
        const pair = element.hash + ':' + element.layerHash
        const occurrence = occurrences.get(pair) || 0
        occurrences.set(pair, occurrence + 1)
        const key = pair + ':' + occurrence
        const symbol = symbols.get(element.hash)
        let record = slotRecords.get(key)
        if (!record) {
          usedSymbols.add(element.hash)
          record = createSlot(symbol || element, element)
          slotRecords.set(key, record)
        }
        if (foreign) {
          const frames = symbol?.frames || []
          const box = frames.find((frame) => frame.framenum === element.buildFrame) ||
            frames.find((frame) => element.buildFrame >= frame.framenum && element.buildFrame < frame.framenum + frame.duration)
          const pivot = box && Number.isFinite(box.x) && Number.isFinite(box.y) ? box : DST_ORIGIN
          return { record, element, foreign, box: pivot }
        }
        record.slot.attachment ||= attachment.dstRegion
        return { record, attachment, element }
      }),
    }
  }))
  const staticRecords = []
  for (const symbol of sourceSymbols) {
    const attachment = frameAssets.get(symbol.hash).values().next().value
    if (attachment && !usedSymbols.has(symbol.hash)) {
      const record = createSlot(symbol)
      if (!strict && !hasAnimation) staticRecords.push({ record, attachment })
    }
  }
  if (staticRecords.length) arrangeBuildSlots(staticRecords)

  const bankCounts = new Map()
  for (const clip of sourceClips) bankCounts.set(clip.bank, (bankCounts.get(clip.bank) || 0) + 1)
  for (const [index, sourceClip] of sourceClips.entries()) {
    const baseName = bankCounts.get(sourceClip.bank) > 1 ? sourceClip.bank + '/' + sourceClip.name : sourceClip.name
    let clipName = baseName, suffix = 2
    while (Object.hasOwn(doc.animations, clipName) || !clipName || clipName === '__proto__') clipName = baseName + '_' + suffix++
    const fps = Number.isFinite(sourceClip.frameRate) && sourceClip.frameRate > 0 ? sourceClip.frameRate : 30
    const clip = { bones: Object.create(null), slots: Object.create(null) }
    const active = new Map()
    let order = doc.slots.map((_, i) => i)
    const metadata = clips[index].map((frame, frameIndex) => {
      const time = frameIndex / fps
      const visible = new Map()
      const elements = frame.elements.map((value) => {
        const { record, attachment, element, foreign, box } = value
        if (record) appendNativeBoneKey(clip, record.bone, element.m, attachment?.dstFrameBox || box, time)
        if (foreign) return { foreign }
        visible.set(record.index, { name: attachment.dstRegion, z: element.z })
        return { slot: record.slot.name, buildFrame: element.buildFrame, z: element.z }
      })
      for (const [slotIndex, slot] of doc.slots.entries()) {
        const attachment = visible.get(slotIndex)?.name || null
        if (!active.has(slotIndex) || active.get(slotIndex) !== attachment) {
          const tracks = (clip.slots[slot.name] ||= { attachment: [] })
          tracks.attachment.push({ time, name: attachment })
          active.set(slotIndex, attachment)
        }
      }
      const backToFront = [...visible].reverse().sort((a, b) => b[1].z - a[1].z).map(([i]) => i)
      const reordered = nativeDrawOrderKey(doc.slots, order, backToFront, time)
      if (reordered) {
        order = reordered.order
        const drawOrder = (clip.drawOrder ||= [])
        drawOrder.push(reordered.key)
      }
      return { bbox: frame.bbox, events: frame.events, elements }
    })
    clip.dst = {
      clipName, name: sourceClip.name, bank: animNames.get(sourceClip.bankHash), bankHash: sourceClip.bankHash,
      facing: sourceClip.facing, fps, frames: metadata,
    }
    doc.animations[clipName] = clip
  }
  const eventNames = {}
  for (const clip of sourceClips) for (const frame of clip.frames) for (const hash of frame.events) {
    if (animNames.has(hash)) eventNames[hash] = animNames.get(hash)
  }
  if (Object.keys(eventNames).length) doc.dstEventNames = eventNames
  return {
    doc, assets,
    stats: {
      build: build?.name || '', symbols: sourceSymbols.length, animations: sourceClips.length,
      atlases: availablePages.length, regions, bones: doc.bones.length, slots: doc.slots.length, unresolved,
      ...(missingTextures.length ? { missingTextures } : {}),
      ...(invalidTextures.length ? { invalidTextures } : {}),
      ...(invalidFrames ? { invalidFrames } : {}),
    },
  }
}

// ---------------------------------------------------------------- 导出
function canvasOf(w, h, createCanvas) {
  if (createCanvas) return createCanvas(w, h)
  // 无头环境里 OffscreenCanvas 的 9 参数 drawImage 会忽略源矩形，导致图集被斜切
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  throw new Error('当前环境没有 canvas')
}


const QUAD_TRIANGLES = [0, 1, 2, 2, 3, 0]
const QUAD_UVS = [0, 1, 0, 0, 1, 0, 1, 1]

function exportTexture(assets, att, attachmentName, localUVs) {
  const name = att.path || attachmentName
  const region = assets.findRegion(name)
  const page = region && assets.pages.get(region.page)
  if (page?.image) {
    const uvs = []
    for (let i = 0; i < localUVs.length; i += 2) {
      uvs.push(...regionUV(region, page.width, page.height, localUVs[i], localUVs[i + 1]))
    }
    const rect = att.dstExportRect || frameTextureRect(uvs, page, 2)
    if (!rect) return null
    return { image: page.image, pageW: page.width, pageH: page.height, rect, uvs }
  }
  const image = assets.findImage(name)
  if (!image?.image) return null
  return {
    image: image.image, pageW: image.width, pageH: image.height,
    rect: { x: 0, y: 0, w: image.width, h: image.height }, uvs: localUVs,
  }
}

function setupMeshVertices(skeleton, slot, att) {
  if (!att.bones) return att.vertices
  const matrix = slot.bone.world
  const det = matrix.a * matrix.d - matrix.b * matrix.c
  if (!det) return null
  const world = skeleton.computeMeshVertices(slot, att, null)
  const vertices = []
  for (let i = 0; i < world.length; i += 2) {
    const x = world[i] - matrix.x, y = world[i + 1] - matrix.y
    vertices.push((matrix.d * x - matrix.b * y) / det, (matrix.a * y - matrix.c * x) / det)
  }
  return vertices
}

function exportAttachment(assets, skeleton, slot, att, attName) {
  if (!att || (att.type && !['region', 'mesh', 'linkedmesh'].includes(att.type))) return null
  const isMesh = att.type === 'mesh' || att.type === 'linkedmesh'
  const texture = exportTexture(assets, att, attName, isMesh ? att.uvs || [] : QUAD_UVS)
  if (!texture) return null
  const vertices = isMesh ? setupMeshVertices(skeleton, slot, att) : regionCorners({
    ...att, width: att.width || texture.rect.w, height: att.height || texture.rect.h,
  })
  const triangles = isMesh ? att.triangles : QUAD_TRIANGLES
  if (!vertices?.length || !triangles?.length || !texture.uvs.length) return null
  const box = att.dstFrameBox || {
    x: 0, y: 0, w: att.width || texture.rect.w, h: att.height || texture.rect.h,
  }
  return {
    attName, box, vertices, triangles, texture,
    sourceFrame: att.dstFrame, duration: att.dstFrameDuration ?? 1, vertexZ: att.dstVertexZ,
    w: texture.rect.w, h: texture.rect.h,
  }
}

function sameArray(a, b) {
  return a === b || (!!a && !!b && a.length === b.length && a.every((value, i) => value === b[i]))
}

function sameBuildFrame(a, b) {
  return a.texture.image === b.texture.image &&
    ['x', 'y', 'w', 'h'].every((key) => a.texture.rect[key] === b.texture.rect[key] && a.box[key] === b.box[key]) &&
    sameArray(a.texture.uvs, b.texture.uvs) && sameArray(a.vertices, b.vertices) &&
    sameArray(a.triangles, b.triangles) && sameArray(a.vertexZ, b.vertexZ) && a.duration === b.duration
}

function collectExportSymbols(doc, assets, skeleton) {
  const groups = new Map()
  const slots = new Map()
  const skin = (doc.skins || []).find((s) => s.name === 'default') || (doc.skins || [])[0]
  for (const slot of skeleton.slots) {
    if (!slot.bone) continue
    const source = slot.data.dst
    const unchangedName = source?.slotName === slot.name
    const name = unchangedName ? source.symbol : slot.name
    const hash = unchangedName ? source.hash : dstHash(name)
    const layer = source?.layer || slot.name + '_layer'
    const layerHash = source?.layerHash ?? dstHash(layer)
    const names = new Set()
    if (source) for (const n of Object.keys(skin?.attachments?.[slot.name] || {})) names.add(n)
    if (slot.attachmentName) names.add(slot.attachmentName)
    for (const anim of Object.values(doc.animations || {})) {
      const keys = anim.slots?.[slot.name]?.attachment || []
      for (const key of keys) if (key.name) names.add(key.name)
    }
    const attachments = new Map()
    for (const n of names) {
      const item = exportAttachment(assets, skeleton, slot, skeleton.getAttachment(slot.index, n), n)
      if (item) attachments.set(n, item)
    }
    if (!attachments.size) continue
    let group = groups.get(hash)
    if (!group) {
      group = { name, hash, bindings: [], frames: new Map() }
      groups.set(hash, group)
    }
    if (group.name !== name) throw new Error('饥荒符号名哈希冲突：' + group.name + ' / ' + name)
    const binding = { name, hash, layer, layerHash, attachments }
    group.bindings.push(binding)
    slots.set(slot.index, binding)
  }
  for (const group of groups.values()) {
    let next = 0
    for (const binding of group.bindings) for (const item of binding.attachments.values()) {
      if (item.sourceFrame != null) next = Math.max(next, item.sourceFrame + Math.max(1, item.duration))
    }
    for (const binding of group.bindings) for (const [name, item] of binding.attachments) {
      const previous = item.sourceFrame == null ? null : group.frames.get(item.sourceFrame)
      if (previous && sameBuildFrame(previous, item)) {
        binding.attachments.set(name, previous)
        continue
      }
      item.frameNumber = item.sourceFrame != null && !previous ? item.sourceFrame : next
      if (item.frameNumber === next) next += Math.max(1, item.duration)
      group.frames.set(item.frameNumber, item)
    }
  }
  const order = new Map((doc.dstSymbolOrder || []).map((hash, i) => [hash, i]))
  const ordered = [...groups.values()].sort((a, b) => (order.get(a.hash) ?? order.size) - (order.get(b.hash) ?? order.size))
  return { groups: ordered, slots }
}

function packItems(items, maxSize, padding) {
  items.sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.h - a.h)
  const sheets = []
  let sheet = null, x = padding, y = padding, rowHeight = 0
  const newSheet = () => {
    sheet = { items: [], width: 4, height: 4 }
    sheets.push(sheet)
    x = padding; y = padding; rowHeight = 0
  }
  newSheet()
  for (const item of items) {
    if (item.w + padding * 2 > maxSize || item.h + padding * 2 > maxSize) {
      throw new Error('贴图 ' + item.attName + ' 加边距后超过图集页上限 ' + maxSize)
    }
    if (x + item.w + padding > maxSize) { x = padding; y += rowHeight + padding; rowHeight = 0 }
    if (y + item.h + padding > maxSize) newSheet()
    item.pageIndex = sheets.length - 1
    item.x = x; item.y = y
    sheet.items.push(item)
    sheet.width = Math.max(sheet.width, Math.ceil((x + item.w + padding) / 4) * 4)
    sheet.height = Math.max(sheet.height, Math.ceil((y + item.h + padding) / 4) * 4)
    x += item.w + padding
    rowHeight = Math.max(rowHeight, item.h)
  }
  return sheets
}

function buildExportFrames(group, sheets) {
  const frames = []
  for (const [frameNumber, item] of [...group.frames].sort((a, b) => a[0] - b[0])) {
    const { vertices, vertexZ, triangles, texture, box } = item
    const sheet = sheets[item.pageIndex]
    const xy = [], uv = []
    const append = (i) => {
      const x = vertices[i * 2], y = vertices[i * 2 + 1]
      const u = texture.uvs[i * 2], v = texture.uvs[i * 2 + 1]
      if (![x, y, u, v].every(Number.isFinite)) throw new Error('无效的饥荒网格顶点或 UV：' + item.attName)
      xy.push(x + box.x, -y + box.y, vertexZ?.[i] || 0)
      uv.push(
        (item.x + u * texture.pageW - texture.rect.x) / sheet.width,
        1 - (item.y + v * texture.pageH - texture.rect.y) / sheet.height,
        item.pageIndex,
      )
    }
    if (triangles.length % 3) throw new Error('无效的饥荒网格三角面：' + item.attName)
    for (const i of triangles) append(i)
    // DST Build stores alpha rectangles as pairs of triangles. Pad an odd triangulation with a degenerate face.
    if (triangles.length % 6) for (let i = 0; i < 3; i++) append(triangles[0])
    const alphacount = xy.length / 3
    frames.push({ framenum: frameNumber, duration: item.duration, ...box, alphacount, xy, uv })
  }
  return frames
}

function exportElementMatrix(world, pivot) {
  const a = world.a, b = -world.c, c = -world.b, d = world.d
  return [a, b, c, d, world.x - a * pivot.x - c * pivot.y, -world.y - b * pivot.x - d * pivot.y]
}

function sampleExportFrame(skeleton, bindings, source) {
  const original = new Map()
  const foreign = []
  const nativeElements = source?.elements || []
  for (const [index, value] of nativeElements.entries()) {
    if (value.foreign) foreign.push({ ...value.foreign, index })
    else original.set(value.slot, { ...value, index })
  }
  const elements = []
  // The editor draws back to front. DST uses the reverse ordering, with ascending Z.
  for (const slotIndex of [...skeleton.drawOrder].reverse()) {
    const slot = skeleton.slots[slotIndex]
    const binding = bindings.get(slotIndex)
    const item = binding?.attachments.get(slot.attachmentName)
    if (!item || slot.color.a <= 0.0001) continue
    const previous = original.get(slot.data.dst?.slotName || slot.name)
    const frame = previous?.buildFrame
    const buildFrame = frame >= item.frameNumber && frame < item.frameNumber + item.duration ? frame : item.frameNumber
    elements.push({
      hash: binding.hash, name: binding.name, layerHash: binding.layerHash, layer: binding.layer,
      buildFrame, m: exportElementMatrix(slot.bone.world, item.box),
      z: previous?.z, index: previous?.index,
    })
  }
  const ordered = elements.every((element, i) => element.z != null && (
    i === 0 || element.z > elements[i - 1].z ||
    (element.z === elements[i - 1].z && element.index > elements[i - 1].index)
  ))
  if (!ordered) {
    const depths = elements.map((element) => element.z).filter(Number.isFinite).sort((a, b) => a - b)
    for (const [index, element] of elements.entries()) {
      element.z = depths.length === elements.length ? depths[index] : index - elements.length
      element.index = index
    }
  }
  return [...elements, ...foreign].sort((a, b) => a.z - b.z || a.index - b.index)
}

const EMPTY_BBOX = { x: 0, y: 0, w: 0, h: 0 }

function sampleExportAnimation(skeleton, bindings, name, clip, defaultBank, requestedFps, defaultFps) {
  const native = clip.dst
  const frameRate = requestedFps || native?.fps || defaultFps
  const originalFrames = native?.frames || []
  // Use the exact native count before considering edit keys extending past the source clip.
  const nativeCount = originalFrames.length && frameRate === native.fps ? originalFrames.length : 0
  const count = Math.max(1, nativeCount, Math.round(animationDuration(clip) * frameRate))
  const events = new Map()
  for (const [index, frame] of originalFrames.entries()) {
    if (!frame.events.length) continue
    const output = Math.min(count - 1, Math.round(index * frameRate / native.fps))
    const existing = events.get(output) || []
    events.set(output, [...existing, ...frame.events])
  }
  const frames = []
  for (let i = 0; i < count; i++) {
    const time = i / frameRate
    skeleton.applyAnimationAtTime(name, time)
    const source = native && originalFrames[Math.floor(time * native.fps + 1e-7)]
    frames.push({
      bbox: source?.bbox || EMPTY_BBOX, events: events.get(i) || [],
      elements: sampleExportFrame(skeleton, bindings, source),
    })
  }
  return {
    name: native?.clipName === name ? native.name : String(name).split('/').pop(),
    facing: native?.facing ?? 255,
    bank: native ? native.bank : defaultBank, bankHash: native?.bankHash ?? dstHash(defaultBank),
    frameRate, frames,
  }
}

function positiveFps(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** 把工程导出为饥荒 zip，原生素材保留网格与动作元数据。 */
export async function exportDstZip(doc, assets, opts = {}) {
  const requestedFps = positiveFps(opts.fps, null)
  const defaultFps = positiveFps(doc.skeleton?.fps, 30)
  const maxSize = Math.min(4096, Math.max(128, Math.floor((opts.maxSize || 2048) / 4) * 4))
  const padding = Number.isFinite(opts.padding) ? Math.max(0, Math.floor(opts.padding)) : 1
  const name = opts.name
    ? String(opts.name).replace(/[^\w.-]+/g, '_')
    : String(doc.__editor?.dstName || 'build')
  const clips = Object.entries(doc.animations || {})
  if (!clips.length) throw new Error('没有动画可导出')

  const skeleton = new Skeleton(doc)
  skeleton.updateWorldTransform()
  const { groups, slots } = collectExportSymbols(doc, assets, skeleton)
  if (!groups.length) throw new Error('没有可导出的区域贴图')
  const allItems = groups.flatMap((group) => [...group.frames.values()])
  const sheets = packItems(allItems, maxSize, padding)
  if (sheets.length > 16) throw new Error('图集页超过 16 张，饥荒不支持')

  const pages = sheets.map((sheet) => {
    const canvas = canvasOf(sheet.width, sheet.height, opts.createCanvas)
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, sheet.width, sheet.height)
    for (const item of sheet.items) {
      const { image, rect } = item.texture
      ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, item.x, item.y, item.w, item.h)
    }
    const image = ctx.getImageData(0, 0, sheet.width, sheet.height)
    return { width: sheet.width, height: sheet.height, image, canvas }
  })

  const symbols = groups.map((group) => ({
    name: group.name, hash: group.hash, frames: buildExportFrames(group, sheets),
  }))
  const anims = clips.map(([clipName, clip]) => sampleExportAnimation(
    skeleton, slots, clipName, clip, name, requestedFps, defaultFps,
  ))
  const pageNames = pages.map((_, i) => 'atlas-' + i + '.tex')
  const files = [
    { name: 'anim.bin', data: writeAnimBin(anims, name, doc.dstEventNames) },
    { name: 'build.bin', data: writeBuildBin(name, symbols, pageNames) },
  ]
  for (const [index, page] of pages.entries()) {
    files.push({ name: pageNames[index], data: encodeKtex(page.image.data, page.width, page.height) })
  }
  let preview0 = null
  try { preview0 = pages[0].canvas.toDataURL?.('image/png') || null } catch {}
  const frameRates = [...new Set(anims.map((clip) => clip.frameRate))]
  return {
    data: zip(files), pages: pages.length, symbols: symbols.length, animations: anims.length,
    frames: symbols.reduce((n, s) => n + s.frames.length, 0),
    fps: frameRates.length === 1 ? frameRates[0] : null, frameRates, preview0,
    debug: {
      pageSize: pages.map((p) => [p.width, p.height, p.image.width, p.image.height, p.image.data.length]),
      items: allItems.slice(0, 5).map(({ attName, texture, x, y, w, h }) => ({
        att: attName, sx: texture.rect.x, sy: texture.rect.y, sw: texture.rect.w, sh: texture.rect.h, x, y, w, h,
      })),
    },
  }
}

// ---------------------------------------------------------------- 写二进制
function wU32(a, v) { a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255) }
function wI32(a, v) { wU32(a, v >>> 0) }
function wF32(a, v) {
  const b = new ArrayBuffer(4); new DataView(b).setFloat32(0, v, true)
  const u = new Uint8Array(b); a.push(u[0], u[1], u[2], u[3])
}
function wStr(a, s) { const u = new TextEncoder().encode(String(s)); wU32(a, u.length); for (const x of u) a.push(x) }

export function writeBuildBin(name, symbols, atlasNames) {
  const a = []
  for (const c of 'BILD') a.push(c.charCodeAt(0))
  wI32(a, 6)
  wU32(a, symbols.length)
  wU32(a, symbols.reduce((n, s) => n + s.frames.length, 0))
  wStr(a, name)
  wU32(a, atlasNames.length)
  for (const n of atlasNames) wStr(a, n)
  let alphaTotal = 0
  for (const s of symbols) {
    wU32(a, s.hash)
    wU32(a, s.frames.length)
    for (const f of s.frames) {
      wU32(a, f.framenum); wU32(a, f.duration)
      wF32(a, f.x); wF32(a, f.y); wF32(a, f.w); wF32(a, f.h)
      wU32(a, alphaTotal); wU32(a, f.alphacount)
      alphaTotal += f.alphacount
    }
  }
  wU32(a, alphaTotal)
  for (const s of symbols) {
    for (const f of s.frames) {
      const vcount = f.alphacount
      for (let i = 0; i < vcount; i++) {
        wF32(a, f.xy[i * 3]); wF32(a, f.xy[i * 3 + 1]); wF32(a, f.xy[i * 3 + 2])
        wF32(a, f.uv[i * 3]); wF32(a, f.uv[i * 3 + 1]); wF32(a, f.uv[i * 3 + 2])
      }
    }
  }
  wU32(a, symbols.length)
  for (const s of symbols) { wU32(a, s.hash); wStr(a, s.name) }
  return new Uint8Array(a)
}

export function writeAnimBin(anims, bankName, eventNames = {}) {
  const a = []
  for (const c of 'ANIM') a.push(c.charCodeAt(0))
  wU32(a, 4)
  const totalElements = anims.reduce((n, x) => n + x.frames.reduce((m, f) => m + f.elements.length, 0), 0)
  const totalFrames = anims.reduce((n, x) => n + x.frames.length, 0)
  const totalEvents = anims.reduce((n, x) => n + x.frames.reduce((m, f) => m + f.events.length, 0), 0)
  wU32(a, totalElements); wU32(a, totalFrames); wU32(a, totalEvents); wU32(a, anims.length)
  const names = new Map(Object.entries(eventNames).map(([hash, name]) => [Number(hash), name]))
  names.set(dstHash(bankName), bankName)
  for (const an of anims) {
    wStr(a, an.name); a.push(an.facing & 255)
    wU32(a, an.bankHash); wF32(a, an.frameRate); wU32(a, an.frames.length)
    if (an.bank) names.set(an.bankHash, an.bank)
    names.set(dstHash(an.name), an.name)
    for (const f of an.frames) {
      wF32(a, f.bbox.x); wF32(a, f.bbox.y); wF32(a, f.bbox.w); wF32(a, f.bbox.h)
      wU32(a, f.events.length)
      for (const e of f.events) wU32(a, e)
      wU32(a, f.elements.length)
      for (const e of f.elements) {
        if (e.name) names.set(e.hash, e.name)
        if (e.layer) names.set(e.layerHash, e.layer)
        wU32(a, e.hash); wU32(a, e.buildFrame); wU32(a, e.layerHash)
        for (const v of e.m) wF32(a, v)
        wF32(a, e.z)
      }
    }
  }
  wU32(a, names.size)
  for (const [h, s] of names) { wU32(a, h); wStr(a, s) }
  return new Uint8Array(a)
}
