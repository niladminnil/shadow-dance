// SWF 结构探针：读头部、解压 CWS、逐 tag 列出（不做渲染）
// 用法：node tools/swf_probe.mjs <file.swf>
import fs from 'node:fs'
import zlib from 'node:zlib'

const TAGS = {
  0: 'End', 1: 'ShowFrame', 2: 'DefineShape', 4: 'PlaceObject', 5: 'RemoveObject',
  6: 'DefineBits', 9: 'SetBackgroundColor', 10: 'DefineFont', 11: 'DefineText',
  12: 'DoAction', 14: 'DefineSound', 15: 'StartSound', 18: 'SoundStreamHead',
  20: 'DefineBitsLossless', 21: 'DefineBitsJPEG2', 22: 'DefineShape2', 24: 'Protect',
  26: 'PlaceObject2', 28: 'RemoveObject2', 32: 'DefineShape3', 35: 'DefineBitsJPEG3',
  36: 'DefineBitsLossless2', 39: 'DefineSprite', 43: 'FrameLabel', 45: 'SoundStreamBlock',
  48: 'DefineFont2', 56: 'ExportAssets', 57: 'ImportAssets', 59: 'DoInitAction',
  70: 'PlaceObject3', 76: 'SymbolClass', 83: 'DefineShape4', 88: 'DefineFontName',
}

class Bits {
  constructor(buf, pos = 0) { this.b = buf; this.p = pos; this.bit = 0 }
  ub(n) {
    let v = 0
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.p]
      const bit = (byte >> (7 - this.bit)) & 1
      v = (v << 1) | bit
      if (++this.bit === 8) { this.bit = 0; this.p++ }
    }
    return v
  }
  sb(n) {
    const v = this.ub(n)
    const sign = 1 << (n - 1)
    return v & sign ? v - (1 << n) : v
  }
  align() { if (this.bit) { this.bit = 0; this.p++ } }
}

function readRect(bits) {
  bits.align()
  const nbits = bits.ub(5)
  const xmin = bits.sb(nbits), xmax = bits.sb(nbits), ymin = bits.sb(nbits), ymax = bits.sb(nbits)
  bits.align()
  return { xmin, xmax, ymin, ymax, w: xmax - xmin, h: ymax - ymin }
}

const file = process.argv[2]
if (!file) { console.error('usage: node tools/swf_probe.mjs <file.swf>'); process.exit(2) }
const raw = fs.readFileSync(file)
const sig = raw.subarray(0, 3).toString('latin1')
const version = raw[3]
const len = raw.readUInt32LE(4)
let body = raw.subarray(8)
let compressed = ''
if (sig === 'CWS') { body = zlib.inflateSync(body); compressed = '（zlib）' }
if (sig === 'ZWS') { console.log('ZWS/LZMA 压缩暂不支持'); process.exit(1) }
if (sig !== 'FWS' && sig !== 'CWS') { console.log('不是 SWF 文件'); process.exit(1) }

const bits = new Bits(body, 0)
const rect = readRect(bits)
const frameRate = (body[bits.p] | (body[bits.p + 1] << 8)) / 256
bits.p += 2
const frames = body.readUInt16LE(bits.p)
bits.p += 2

const counts = {}
const sections = []
let p = bits.p
let guard = 0
while (p + 2 <= body.length && guard++ < 200000) {
  const codeLen = body.readUInt16LE(p); p += 2
  const code = codeLen >> 6
  let length = codeLen & 0x3f
  if (length === 0x3f) { length = body.readUInt32LE(p); p += 4 }
  const name = TAGS[code] || ('Tag' + code)
  counts[name] = (counts[name] || 0) + 1
  if (code === 39) { // DefineSprite header: id + frameCount
    const id = body.readUInt16LE(p)
    const fc = body.readUInt16LE(p + 2)
    sections.push(`DefineSprite #${id} frames=${fc} bytes=${length}`)
  }
  if (code === 22 || code === 32 || code === 83 || code === 2) {
    const id = body.readUInt16LE(p)
    sections.push(`${name} #${id} bytes=${length}`)
  }
  p += length
  if (code === 0) break
}

console.log(`文件: ${file}`)
console.log(`签名: ${sig}${compressed}  版本: ${version}  文件长度: ${len}  实际: ${raw.length}`)
console.log(`舞台: ${rect.w}×${rect.h}  帧率: ${frameRate}  帧数: ${frames}`)
console.log('标签统计:', JSON.stringify(counts))
if (sections.length) console.log('资源:\n  ' + sections.join('\n  '))
