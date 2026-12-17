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

export function decodeRle(data,width,rowLens) {
  const out=new Uint8Array(width*rowLens.length)
  let p=0
  for(let y=0;y<rowLens.length;y++){
    let x=0
    const end=p+rowLens[y]
    if(end>data.length)throw Error('Truncated PSD row')
    while(x<width&&p<end){
      const n=data[p++]
      if(n===128)continue
      const count=n>128?257-n:n+1
      if(x+count>width||p+(n>128?1:count)>end)throw Error('Invalid PSD run')
      if(n>128)out.fill(data[p++],y*width+x,y*width+x+count)
      else{
        out.set(data.subarray(p,p+count),y*width+x)
        p+=count
      }
      x+=count
    }
    if(x!==width)throw Error('Incomplete PSD row')
    p=end
  }
  return out
}

/** 解析 PSD，返回 { width, height, layers:[{name,group,rect,opacity,visible,blend,rgba,width,height}] } */
export function parsePsd(buf,{maxPixels=Infinity,maxLayers=Infinity,plainLayers=false}={}) {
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
  if(!layerInfoLen)return {width,height,layers:[]}
  const layerInfoEnd = p + layerInfoLen
  let count = (b[p] << 8) | b[p + 1]; p += 2
  if(count>32767)count-=65536
  if(Math.abs(count)>maxLayers||layerInfoEnd>b.length)throw Error('Invalid PSD layer table')
  let remaining=maxPixels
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
    if(extraEnd>layerInfoEnd||extraLen<12)throw Error('Invalid PSD layer metadata')
    p += 4 + u32(b, p)          // mask
    p += 4 + u32(b, p)          // blending ranges
    // Pascal 名字（4 字节对齐）
    if(p>=extraEnd)throw Error('Invalid PSD layer name')
    const nameLen = b[p]
    if(p+1+nameLen>extraEnd)throw Error('Invalid PSD layer name')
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
      if(dataStart+len>extraEnd)throw Error('Truncated PSD layer block')
      if (key === 'luni') {
        const chars=u32(b,dataStart)
        if(4+chars*2>len)throw Error('Truncated PSD layer name')
        let un = ''
        for (let k = 0; k < chars; k++) un += String.fromCharCode(u16(b, dataStart + 4 + k * 2))
        name = un.replace(/\0+$/,'')
      } else if (key === 'lsct') {
        sectionType = u32(b, dataStart)
        if (sectionType === 3) groupEnd = true
      }
      p = dataStart + len
      if (p % 2) p++
    }
    p = extraEnd
    if(plainLayers&&(blendKey!=='norm'||clipping||sectionType||chans.some(c=>c.id< -1)))throw Error('仅支持普通像素层，蒙版在 PSD 中合入透明度')
    records.push({ name, rect: { x: left, y: top, w: right - left, h: bottom - top }, opacity, visible: (flags & 2) === 0, alphaLock:!!(flags&1), blend: BLEND[blendKey] || 'normal', chans, sectionType, groupEnd, clipping })
  }
  // 通道像素数据
  const layers = []
  const stack = []
  for (const rec of records) {
    if(rec.sectionType)for(const ch of rec.chans)p+=ch.len
    if (rec.sectionType === 1 || rec.sectionType === 2) { stack.push(rec.name); continue }
    if (rec.groupEnd || rec.sectionType === 3) { stack.pop(); continue }
    const w = rec.rect.w, h = rec.rect.h
    if(w<0||h<0||w>30000||h>30000||w*h>remaining)throw Error('Invalid PSD layer size')
    remaining-=w*h
    const rgba = new Uint8Array(w * h * 4)
    const chData = {}
    for (const ch of rec.chans) {
      if(ch.len<2||p+ch.len>layerInfoEnd)throw Error('Invalid PSD channel size')
      if(ch.id< -1){p+=ch.len;continue}
      const channelEnd=p+ch.len
      const comp = u16(b, p); p += 2
      let data
      if (comp === 0) { data = b.subarray(p, p + w * h); p += w * h }
      else if (comp === 1) {
        if(p+h*2>channelEnd)throw Error('Truncated PSD row table')
        const rowLens = []
        for (let y = 0; y < h; y++) { rowLens.push(u16(b, p)); p += 2 }
        const start = p
        const total = rowLens.reduce((a, x) => a + x, 0)
        if(start+total>channelEnd)throw Error('Truncated PSD channel')
        data = decodeRle(b.subarray(start, start + total),w,rowLens)
        p += total
      } else {
        throw new Error('不支持的通道压缩方式 ' + comp)
      }
      if(p>channelEnd)throw Error('Truncated PSD channel')
      p=channelEnd
      chData[ch.id] = data
    }
    if (rec.chans.length) {
      for (let i = 0; i < w * h; i++) {
        const r = chData[0] ? chData[0][i] : 0
        const g = chData[1] ? chData[1][i] : r
        const bl = chData[2] ? chData[2][i] : r
        const a = chData[-1] ? chData[-1][i] : 255
        rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = bl
        rgba[i * 4 + 3] = plainLayers?a:Math.round(a * (rec.opacity / 255))
      }
    }
    layers.push({
      name: rec.name, group: stack.length ? stack[stack.length - 1] : null, groups: stack.slice(),
      x: rec.rect.x, y: rec.rect.y, width: w, height: h, rgba,
      ...(plainLayers?{alphaLock:rec.alphaLock}:{}),
      visible: rec.visible, blend: rec.blend, opacity: rec.opacity,
    })
    void layerInfoEnd; void channels
  }
  return { width, height, layers }
}
