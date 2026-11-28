// 骨匠 OSSA — PSD（8BPS）解析：图层、组、偏移、不透明度、可见性、混合模式
// 只支持 8 位/通道的 RGB / RGBA（绝大多数 PSD），16/32 位与 CMYK 会明确报错

function u16(b, o) { return (b[o] << 8) | b[o + 1] }
function u32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0 }
function i32(b, o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3] }
function sig(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]) }

const BLEND = {
  norm: 'normal', mul: 'multiply', scrn: 'screen', over: 'overlay', dark: 'darken',
  lite: 'lighten', hLit: 'add', diff: 'difference', smud: 'exclusion', hue: 'hue',
  sat: 'saturation', colr: 'color', lum: 'luminosity',
}

function decodeRle(data, width, height, channels) {
  const out = new Uint8Array(width * height * channels)
  let p = 0
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < height; y++) {
      let x = 0
      while (x < width && p < data.length) {
        const n = data[p++]
        if (n > 127) {
          const count = 257 - n
          const v = data[p++]
          for (let i = 0; i < count && x < width; i++) out[(y * width + x++) * channels + c] = v
        } else {
          const count = n + 1
          for (let i = 0; i < count && x < width; i++) out[(y * width + x++) * channels + c] = data[p++]
        }
      }
    }
  }
  return out
}

/** 解析 PSD，返回 { width, height, layers:[{name,group,rect,opacity,visible,blend,rgba,width,height}] } */
export function parsePsd(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  if (sig(b, 0) !== '8BPS') throw new Error('不是 PSD 文件（缺少 8BPS 签名）')
  const version = u16(b, 4)
  if (version !== 1) throw new Error('不支持 PSB（版本 2），请另存为 PSD')
  const channels = u16(b, 12)
  const height = u32(b, 14)
  const width = u32(b, 18)
  const depth = u16(b, 22)
  const mode = u16(b, 24)
  if (depth !== 8) throw new Error(`只支持 8 位/通道，当前 ${depth} 位`)
  if (mode !== 3 && mode !== 1) throw new Error('只支持 RGB / 灰度 PSD')
  let p = 26
  p += 4 + u32(b, p)          // color mode data
  p += 4 + u32(b, p)          // image resources
  const layerMaskLen = u32(b, p); p += 4
  if (!layerMaskLen) return { width, height, layers: [] }
  const layerInfoLen = u32(b, p); p += 4
  const layerInfoEnd = p + layerInfoLen
  let count = (b[p] << 8) | b[p + 1]; p += 2
  const records = []
  for (let i = 0; i < Math.abs(count); i++) {
    const top = i32(b, p); const left = i32(b, p + 4)
    const bottom = i32(b, p + 8); const right = i32(b, p + 12)
    p += 16
    const chCount = u16(b, p); p += 2
    const chans = []
    for (let c = 0; c < chCount; c++) {
      const id = (b[p] << 8) | b[p + 1]
      const len = u32(b, p + 2)
      p += 6
      chans.push({ id: id > 32767 ? id - 65536 : id, len })
    }
    if (sig(b, p) !== '8BIM') throw new Error('图层记录损坏（缺 8BIM）')
    p += 4
    const blendKey = b.slice(p, p + 4).reduce((s, v) => s + String.fromCharCode(v), '')
    p += 4
    const opacity = b[p]; const clipping = b[p + 1]; const flags = b[p + 2]
    p += 4
    const extraLen = u32(b, p); p += 4
    const extraEnd = p + extraLen
    p += 4 + u32(b, p)          // mask
    p += 4 + u32(b, p)          // blending ranges
    // Pascal 名字（4 字节对齐）
    const nameLen = b[p]
    let name = ''
    for (let k = 0; k < nameLen; k++) name += String.fromCharCode(b[p + 1 + k])
    p += 1 + nameLen
    while ((p - (extraEnd - extraLen + 4)) % 4 !== 0) p++
    let group = null
    let sectionType = 0
    let groupEnd = false
    while (p + 12 <= extraEnd) {
      const s = sig(b, p)
      p += 4
      const key = sig(b, p); p += 4
      const len = u32(b, p); p += 4
      const dataStart = p
      if (key === 'luni') {
        const chars = Math.floor((len - 4) / 2)
        let un = ''
        for (let k = 0; k < chars; k++) un += String.fromCharCode(u16(b, dataStart + 4 + k * 2))
        name = un
      } else if (key === 'lsct') {
        sectionType = u32(b, dataStart)
        if (sectionType === 3) groupEnd = true
      }
      p = dataStart + len
      if (p % 2) p++
    }
    p = extraEnd
    records.push({ name, rect: { x: left, y: top, w: right - left, h: bottom - top }, opacity, visible: (flags & 2) === 0, blend: BLEND[blendKey] || 'normal', chans, sectionType, groupEnd, clipping })
  }
  // 通道像素数据
  const layers = []
  const stack = []
  for (const rec of records) {
    if (rec.sectionType === 1 || rec.sectionType === 2) { stack.push(rec.name); continue }
    if (rec.groupEnd || rec.sectionType === 3) { stack.pop(); continue }
    const w = rec.rect.w, h = rec.rect.h
    const rgba = new Uint8Array(w * h * 4)
    const chData = {}
    for (const ch of rec.chans) {
      const comp = u16(b, p); p += 2
      let data
      if (comp === 0) { data = b.subarray(p, p + w * h); p += w * h }
      else if (comp === 1) {
        const rowLens = []
        for (let y = 0; y < h; y++) { rowLens.push(u16(b, p)); p += 2 }
        const start = p
        const total = rowLens.reduce((a, x) => a + x, 0)
        data = decodeRle(b.subarray(start, start + total), w, h, 1)
        p += total
      } else {
        throw new Error('不支持的通道压缩方式 ' + comp)
      }
      chData[ch.id] = data
    }
    if (rec.chans.length) {
      for (let i = 0; i < w * h; i++) {
        const r = chData[0] ? chData[0][i] : 0
        const g = chData[1] ? chData[1][i] : r
        const bl = chData[2] ? chData[2][i] : r
        const a = chData[-1] ? chData[-1][i] : 255
        rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = bl
        rgba[i * 4 + 3] = Math.round(a * (rec.opacity / 255))
      }
    }
    layers.push({
      name: rec.name, group: stack.length ? stack[stack.length - 1] : null, groups: stack.slice(),
      x: rec.rect.x, y: rec.rect.y, width: w, height: h, rgba,
      visible: rec.visible, blend: rec.blend, opacity: rec.opacity,
    })
    void layerInfoEnd; void channels
  }
  return { width, height, layers }
}
