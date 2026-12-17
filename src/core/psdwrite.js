// 骨匠 OSSA — 极简 PSD 写出（8 位 RGB + A，RLE 压缩，图层位置/名称）
// 只写 Photoshop 打开所需的最小结构：header + 图层与蒙版信息 + 合成图

function packBitsRow(bytes) {
  const out = []
  let i = 0
  const n = bytes.length
  while (i < n) {
    // 找重复
    let run = 1
    while (i + run < n && bytes[i + run] === bytes[i] && run < 128) run++
    if (run >= 3) {
      out.push(257 - run, bytes[i])
      i += run
      continue
    }
    // 字面量
    let lit = 0
    const start = i
    while (i < n && lit < 128) {
      if (i + 2 < n && bytes[i] === bytes[i + 1] && bytes[i] === bytes[i + 2]) break
      i++
      lit++
    }
    out.push(lit - 1)
    for (let k = 0; k < lit; k++) out.push(bytes[start + k])
  }
  return out
}

function rleChannel(data, w, h) {
  const rows = []
  let total = 0
  for (let y = 0; y < h; y++) {
    const row = data.subarray(y * w, y * w + w)
    const enc = packBitsRow(row)
    rows.push(enc)
    total += enc.length
  }
  const out = new Uint8Array(2 + h * 2 + total)
  out[0] = 0; out[1] = 1 // compression = 1 (RLE)，大端
  let p = 2
  for (const enc of rows) { out[p++] = (enc.length >> 8) & 255; out[p++] = enc.length & 255 }
  for (const enc of rows) { for (const v of enc) out[p++] = v }
  return out
}

function u16(v) { return [(v >> 8) & 255, v & 255] }
function u32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255] }
function i32(v) { const x = v < 0 ? v + 4294967296 : v; return u32(x) }

function pascalPadded(name) {
  const b = []
  for (const ch of String(name)) {
    const c = ch.charCodeAt(0)
    b.push(c < 128 ? c : 63)
  }
  const s = b.slice(0, 255)
  const out = [s.length, ...s]
  while (out.length % 4 !== 0) out.push(0)
  return out
}

function luniBlock(name) {
  const chars = String(name).split('')
  const data = [0, 0, 0, 0] // 长度占位
  const enc = []
  for (const ch of chars) {
    const c = ch.codePointAt(0)
    if (c > 0xffff) {
      const v = c - 0x10000
      enc.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff))
    } else enc.push(c)
  }
  data[0] = (chars.length >> 24) & 255; data[1] = (chars.length >> 16) & 255
  data[2] = (chars.length >> 8) & 255; data[3] = chars.length & 255
  for (const c of enc) data.push((c >> 8) & 255, c & 255)
  if (data.length % 2) data.push(0)
  return [...'8BIM'].map((x) => x.charCodeAt(0)).concat([0x6c, 0x75, 0x6e, 0x69], u32(data.length), data)
}

function pad4(arr) { while (arr.length % 4) arr.push(0); return arr }

/**
 * layers: [{name, x, y, w, h, rgba: Uint8ClampedArray}]（x/y 为左上角，RGBA 直通）
 */
export function encodePsd({ width, height, layers }) {
  const W = Math.max(1, width | 0)
  const H = Math.max(1, height | 0)
  // 合成图
  const comp = document.createElement('canvas')
  comp.width = W; comp.height = H
  const cctx = comp.getContext('2d')
  for (const L of layers) {
    const c = document.createElement('canvas')
    c.width = L.w; c.height = L.h
    const id = c.getContext('2d').createImageData(L.w, L.h)
    id.data.set(L.rgba)
    c.getContext('2d').putImageData(id, 0, 0)
    cctx.globalAlpha=L.visible===false?0:(L.opacity??255)/255
    cctx.drawImage(c, L.x, L.y)
  }
  const compData = cctx.getImageData(0, 0, W, H).data
  const planes = [0, 1, 2, 3].map((ch) => {
    const p = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) p[i] = compData[i * 4 + ch]
    return p
  })
  const compRle = planes.map((p) => rleChannel(p, W, H))

  // 图层记录与通道数据
  const records = []
  const channelData = []
  for (const L of layers) {
    const w = Math.max(1, L.w | 0)
    const h = Math.max(1, L.h | 0)
    const chans = [0, 1, 2, 3].map((ch) => {
      const p = new Uint8Array(w * h)
      for (let i = 0; i < w * h; i++) p[i] = L.rgba[i * 4 + ch]
      return rleChannel(p, w, h)
    })
    const lens = chans.map((c) => c.length)
    const rec = []
    rec.push(...i32(L.y), ...i32(L.x), ...i32(L.y + h), ...i32(L.x + w))
    rec.push(...u16(4))
    rec.push(...u16(0), ...u32(lens[0]))
    rec.push(...u16(1), ...u32(lens[1]))
    rec.push(...u16(2), ...u32(lens[2]))
    rec.push(255, 255, ...u32(lens[3])) // channel id -1
    rec.push(0x38, 0x42, 0x49, 0x4d) // '8BIM'
    rec.push(0x6e, 0x6f, 0x72, 0x6d) // 'norm'
    rec.push(L.opacity??255, 0, (L.visible===false?2:0)|(L.alphaLock?1:0), 0) // opacity, clipping, flags, filler
    const extra = []
    extra.push(...u32(0)) // mask
    extra.push(...u32(0)) // blending ranges
    extra.push(...pascalPadded(L.name))
    extra.push(...luniBlock(L.name))
    rec.push(...u32(extra.length), ...extra)
    records.push(rec)
    channelData.push(...chans)
  }
  let recLen = 0
  for (const r of records) recLen += r.length
  const layerBytes=2+recLen+channelData.reduce((n,c)=>n+c.length,0)
  const layerInfoLen=layerBytes+(layerBytes%2)

  const out = []
  out.push(0x38, 0x42, 0x50, 0x53) // 8BPS
  out.push(...u16(1), 0, 0, 0, 0, 0, 0)
  out.push(...u16(4), ...u32(H), ...u32(W), ...u16(8), ...u16(3))
  out.push(...u32(0)) // color mode data
  out.push(...u32(0)) // image resources
  out.push(...u32(4 + layerInfoLen + 4))
  out.push(...u32(layerInfoLen))
  // The fourth merged channel represents transparency, not a spot channel.
  out.push(...u16(-layers.length))
  for (const r of records) for (const v of r) out.push(v)
  // The merged image has one compression id and one row-count table for all planes.
  const parts=[out,...channelData,new Uint8Array(layerInfoLen-layerBytes),u32(0),u16(1),
    ...compRle.map(c=>c.subarray(2,2+H*2)),...compRle.map(c=>c.subarray(2+H*2))]
  const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0))
  let offset=0
  for(const p of parts){result.set(p,offset);offset+=p.length}
  return result
}
