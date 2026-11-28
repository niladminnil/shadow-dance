// 骨匠 OSSA — GIF 拆帧（纯 JS 解析：GIF87a/89a + LZW + 处置方式）
// 不依赖浏览器的 ImageDecoder，保证任何内核/版本都能用。

function readSubBlocks(b, p) {
  const chunks = []
  for (;;) {
    const n = b[p++]
    if (n === 0 || p >= b.length) break
    chunks.push(b.subarray(p, p + n))
    p += n
  }
  const len = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Uint8Array(len)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return { data: out, next: p }
}

function lzwDecode(minCodeSize, data) {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let dict = []
  const reset = () => {
    dict = []
    for (let i = 0; i < clear; i++) dict.push([i])
    dict.push(null, null)
    codeSize = minCodeSize + 1
  }
  reset()
  const out = []
  let pos = 0, bitBuf = 0, bitCnt = 0
  let prev = null
  const readCode = () => {
    while (bitCnt < codeSize) {
      if (pos >= data.length) return -1
      bitBuf |= data[pos++] << bitCnt
      bitCnt += 8
    }
    const code = bitBuf & ((1 << codeSize) - 1)
    bitBuf >>= codeSize
    bitCnt -= codeSize
    return code
  }
  for (;;) {
    const code = readCode()
    if (code < 0 || code === eoi) break
    if (code === clear) { reset(); prev = null; continue }
    let entry
    if (code < dict.length && dict[code]) entry = dict[code]
    else if (prev) entry = prev.concat([prev[0]])
    else break
    for (let i = 0; i < entry.length; i++) out.push(entry[i])
    if (prev && dict.length < 4096) dict.push(prev.concat([entry[0]]))
    if (dict.length === (1 << codeSize) && codeSize < 12) codeSize++
    prev = entry
  }
  return out
}

/** 返回 [{canvas,width,height,duration}] */
export function decodeGifFrames(arrayBuffer, maxFrames = 400) {
  const b = new Uint8Array(arrayBuffer)
  const sig = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5])
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error('不是 GIF 文件')
  const W = b[6] | (b[7] << 8)
  const H = b[8] | (b[9] << 8)
  const packed = b[10]
  const gctFlag = (packed & 0x80) !== 0
  const gctSize = 2 << (packed & 7)
  let p = 13
  let gct = null
  if (gctFlag) { gct = b.subarray(p, p + gctSize * 3); p += gctSize * 3 }

  const screen = document.createElement('canvas')
  screen.width = W; screen.height = H
  const sctx = screen.getContext('2d')
  let prevImageData = null
  let lastRect = null
  let delay = 0.08
  let disposal = 0
  let transparentIndex = -1
  const frames = []

  while (p < b.length) {
    const block = b[p++]
    if (block === 0x3b) break
    if (block === 0x21) {
      const label = b[p++]
      if (label === 0xf9) {
        const size = b[p++]
        if (size >= 4) {
          const fl = b[p]
          disposal = (fl >> 2) & 7
          const hasTR = (fl & 1) !== 0
          const d = b[p + 1] | (b[p + 2] << 8)
          delay = Math.max(0.02, d / 100)
          transparentIndex = hasTR ? b[p + 3] : -1
        }
        p += size
        p++ // terminator
      } else {
        const { next } = readSubBlocks(b, p)
        p = next
      }
      continue
    }
    if (block === 0x2c) {
      const left = b[p] | (b[p + 1] << 8)
      const top = b[p + 2] | (b[p + 3] << 8)
      const fw = b[p + 4] | (b[p + 5] << 8)
      const fh = b[p + 6] | (b[p + 7] << 8)
      const ip = b[p + 8]
      p += 9
      const lctFlag = (ip & 0x80) !== 0
      const interlace = (ip & 0x40) !== 0
      const lctSize = 2 << (ip & 7)
      let table = gct
      if (lctFlag) { table = b.subarray(p, p + lctSize * 3); p += lctSize * 3 }
      const minCode = b[p++]
      const { data, next } = readSubBlocks(b, p)
      p = next
      const indices = lzwDecode(minCode, data)
      // 处置：先按上一帧的 disposal 处理屏幕
      if (lastRect && disposal === 2) sctx.clearRect(lastRect.x, lastRect.y, lastRect.w, lastRect.h)
      if (lastRect && disposal === 3 && prevImageData) sctx.putImageData(prevImageData, 0, 0)

      if (frames.length >= maxFrames) break
      const snap = sctx.getImageData(0, 0, W, H)
      prevImageData = new ImageData(new Uint8ClampedArray(snap.data), W, H)

      const imgData = sctx.getImageData(left, top, fw, fh)
      const dst = imgData.data
      const rowOrder = []
      if (!interlace) { for (let y = 0; y < fh; y++) rowOrder.push(y) }
      else {
        for (let y = 0; y < fh; y += 8) rowOrder.push(y)
        for (let y = 4; y < fh; y += 8) rowOrder.push(y)
        for (let y = 2; y < fh; y += 4) rowOrder.push(y)
        for (let y = 1; y < fh; y += 2) rowOrder.push(y)
      }
      let src = 0
      for (const y of rowOrder) {
        for (let x = 0; x < fw; x++) {
          const idx = indices[src++]
          if (idx === undefined) break
          if (idx === transparentIndex) continue
          const o = (y * fw + x) * 4
          dst[o] = table[idx * 3]
          dst[o + 1] = table[idx * 3 + 1]
          dst[o + 2] = table[idx * 3 + 2]
          dst[o + 3] = 255
        }
      }
      sctx.putImageData(imgData, left, top)
      lastRect = { x: left, y: top, w: fw, h: fh }

      const c = document.createElement('canvas')
      c.width = W; c.height = H
      c.getContext('2d').drawImage(screen, 0, 0)
      frames.push({ canvas: c, width: W, height: H, duration: delay })
      continue
    }
    // 未知块，停
    break
  }
  if (!frames.length) throw new Error('GIF 里没有可解码的帧')
  return frames
}
