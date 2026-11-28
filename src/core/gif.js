// 骨匠 OSSA — GIF89a 编码器（无第三方依赖）
// 输入 RGBA 帧，中位切分量化到 255 色 + 1 个透明色，LZW 压缩

function medianCut(samples, maxColors) {
  // samples: Uint8Array RGBA
  const px = []
  for (let i = 0; i < samples.length; i += 4) {
    if (samples[i + 3] < 128) continue
    px.push([samples[i], samples[i + 1], samples[i + 2]])
  }
  if (!px.length) return [[0, 0, 0]]
  let boxes = [px]
  while (boxes.length < maxColors) {
    // 选通道跨度最大的盒子
    let best = -1, bestRange = 0, bestCh = 0
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b]
      if (box.length < 2) continue
      for (let ch = 0; ch < 3; ch++) {
        let mn = 255, mx = 0
        for (const p of box) { if (p[ch] < mn) mn = p[ch]; if (p[ch] > mx) mx = p[ch] }
        const range = mx - mn
        if (range > bestRange) { bestRange = range; best = b; bestCh = ch }
      }
    }
    if (best < 0 || bestRange === 0) break
    const box = boxes[best]
    box.sort((a, c) => a[bestCh] - c[bestCh])
    const mid = box.length >> 1
    boxes.splice(best, 1, box.slice(0, mid), box.slice(mid))
  }
  return boxes.map((box) => {
    let r = 0, g = 0, b = 0
    for (const p of box) { r += p[0]; g += p[1]; b += p[2] }
    const n = box.length || 1
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
  })
}

function buildLut(palette) {
  const lut = new Uint8Array(32768)
  for (let r = 0; r < 32; r++) {
    for (let g = 0; g < 32; g++) {
      for (let b = 0; b < 32; b++) {
        const rr = (r << 3) | 4, gg = (g << 3) | 4, bb = (b << 3) | 4
        let best = 1, bestD = Infinity
        for (let i = 1; i < palette.length; i++) {
          const p = palette[i]
          const d = (rr - p[0]) * (rr - p[0]) + (gg - p[1]) * (gg - p[1]) + (bb - p[2]) * (bb - p[2])
          if (d < bestD) { bestD = d; best = i }
        }
        lut[(r << 10) | (g << 5) | b] = best
      }
    }
  }
  return lut
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoiCode + 1
  const dict = new Map()
  const out = []
  let cur = 0, bits = 0
  const emit = (code) => {
    cur |= code << bits
    bits += codeSize
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8 }
  }
  emit(clearCode)
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]
    const key = (prefix << 12) | k
    const found = dict.get(key)
    if (found !== undefined) { prefix = found; continue }
    emit(prefix)
    if (nextCode < 4096) {
      dict.set(key, nextCode++)
      if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++
    } else {
      emit(clearCode)
      dict.clear()
      codeSize = minCodeSize + 1
      nextCode = eoiCode + 1
    }
    prefix = k
  }
  emit(prefix)
  emit(eoiCode)
  if (bits > 0) out.push(cur & 255)
  return out
}

function writeSubBlocks(bytes, out) {
  for (let i = 0; i < bytes.length; i += 255) {
    const n = Math.min(255, bytes.length - i)
    out.push(n)
    for (let k = 0; k < n; k++) out.push(bytes[i + k])
  }
  out.push(0)
}

/**
 * frames: [{ rgba: Uint8ClampedArray, width, height }]（同一尺寸）
 * opts: { loop = 0, fps = 12 }
 */
export function encodeGif(frames, opts = {}) {
  if (!frames.length) throw new Error('没有帧')
  const width = frames[0].width
  const height = frames[0].height
  const delay = Math.max(2, Math.round(100 / (opts.fps || 12)))
  const loop = opts.loop == null ? 0 : opts.loop

  // 采样像素做调色板
  const total = width * height * frames.length
  const step = Math.max(1, Math.floor(total / 200000))
  const samplePixels = Math.max(1, Math.floor(200000 / frames.length))
  const pick = Math.max(1, Math.floor((width * height) / samplePixels))
  const samples = []
  for (const f of frames) {
    for (let p = 0; p < width * height; p += pick) {
      const i = p * 4
      samples.push(f.rgba[i], f.rgba[i + 1], f.rgba[i + 2], f.rgba[i + 3])
    }
  }
  let palette = medianCut(new Uint8Array(samples), 255)
  if (palette.length > 255) palette = palette.slice(0, 255)
  // 索引 0 = 透明色，真实颜色从 1 开始
  palette.unshift([0, 0, 0])
  while (palette.length < 256) palette.push([0, 0, 0])
  const lut = buildLut(palette)

  const out = []
  const push = (...v) => { for (const x of v) out.push(x) }
  const le16 = (v) => { out.push(v & 255, (v >> 8) & 255) }
  // 头
  push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61) // GIF89a
  le16(width); le16(height)
  push(0xf7, 0, 0) // 全局色表 256 色
  for (let i = 0; i < 256; i++) { const p = palette[i]; push(p[0], p[1], p[2]) }
  // Netscape 循环
  push(0x21, 0xff, 0x0b)
  for (const ch of 'NETSCAPE2.0') push(ch.charCodeAt(0))
  push(0x03, 0x01); le16(loop); push(0x00)
  // 帧
  for (const f of frames) {
    const idx = new Uint8Array(width * height)
    for (let p = 0, i = 0; p < idx.length; p++, i += 4) {
      const a = f.rgba[i + 3]
      if (a < 128) { idx[p] = 0; continue }
      idx[p] = lut[((f.rgba[i] >> 3) << 10) | ((f.rgba[i + 1] >> 3) << 5) | (f.rgba[i + 2] >> 3)]
    }
    // 图形控制扩展：disposal=2（恢复到背景）、透明索引 0
    push(0x21, 0xf9, 0x04, (2 << 2) | 1)
    le16(delay)
    push(0, 0)
    // 图像描述
    push(0x2c); le16(0); le16(0); le16(width); le16(height); push(0)
    push(8) // min code size
    writeSubBlocks(lzwEncode(idx, 8), out)
    void total; void step
  }
  push(0x3b)
  return new Uint8Array(out)
}
