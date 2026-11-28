// 极简 PNG 解码 + 图像差异统计（只支持 8bit、非隔行的 RGBA/RGB，足够我们自己的出帧用）
// 用途：打包/重绘类改动做「容差」比对，别用哈希一刀切（重排图集后边缘像素会有 ±1 的采样差异）
import fs from 'node:fs'
import zlib from 'node:zlib'

export function decodePng(fileOrBuffer) {
  const buf = Buffer.isBuffer(fileOrBuffer) ? fileOrBuffer : fs.readFileSync(fileOrBuffer)
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
  let off = 8
  let w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4)
      bitDepth = data[8]; colorType = data[9]; interlace = data[12]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    off += 12 + len
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`不支持的 PNG：depth=${bitDepth} interlace=${interlace}`)
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : null
  if (!ch) throw new Error('只支持 RGB/RGBA')
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = w * ch
  const out = Buffer.alloc(w * h * 4)
  let prev = Buffer.alloc(stride)
  let p = 0
  for (let y = 0; y < h; y++) {
    const filter = raw[p++]
    const line = Buffer.from(raw.subarray(p, p + stride))
    p += stride
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0
      const b = prev[i]
      const c = i >= ch ? prev[i - ch] : 0
      if (filter === 1) line[i] = (line[i] + a) & 0xff
      else if (filter === 2) line[i] = (line[i] + b) & 0xff
      else if (filter === 3) line[i] = (line[i] + ((a + b) >> 1)) & 0xff
      else if (filter === 4) {
        const pp = a + b - c
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c)
        line[i] = (line[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
      }
    }
    for (let x = 0; x < w; x++) {
      const si = x * ch, di = (y * w + x) * 4
      out[di] = line[si]; out[di + 1] = line[si + 1]; out[di + 2] = line[si + 2]
      out[di + 3] = ch === 4 ? line[si + 3] : 255
    }
    prev = line
  }
  return { width: w, height: h, data: out }
}

/** @returns {{total:number, diff:number, ratio:number, maxDelta:number, box:object|null}} */
export function diffPng(a, b, { tolerance = 1 } = {}) {
  const A = decodePng(a)
  const B = decodePng(b)
  if (A.width !== B.width || A.height !== B.height) throw new Error('尺寸不同，无法比较')
  let diff = 0, maxDelta = 0
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let y = 0; y < A.height; y++) {
    for (let x = 0; x < A.width; x++) {
      const i = (y * A.width + x) * 4
      let hit = false
      for (let k = 0; k < 4; k++) {
        const d = Math.abs(A.data[i + k] - B.data[i + k])
        if (d > maxDelta) maxDelta = d
        if (d > tolerance) hit = true
      }
      if (hit) {
        diff++
        if (x < minx) minx = x
        if (x > maxx) maxx = x
        if (y < miny) miny = y
        if (y > maxy) maxy = y
      }
    }
  }
  return {
    total: A.width * A.height,
    diff,
    ratio: diff / (A.width * A.height),
    maxDelta,
    box: diff ? { x: minx, y: miny, w: maxx - minx + 1, h: maxy - miny + 1 } : null,
  }
}
