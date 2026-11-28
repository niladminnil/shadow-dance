import fs from 'node:fs'
import { parseBuildBin, parseAnimBin, parseKtex, writeBuildBin, writeAnimBin } from '../src/core/dst.js'

// 这里只测二进制读写，不碰 DOM
const zpath = process.argv[2] || process.env.ANIMCLI_TEST_DST_MOD_SAMPLE
if (!zpath) {
  console.log('跳过：未设置 ANIMCLI_TEST_DST_MOD_SAMPLE 或包路径')
  process.exit(0)
}
const zipBuf = fs.readFileSync(zpath)
// 最小 zip 读取（store/deflate 都可，这里复用 node zlib）
import zlib from 'node:zlib'

function unzip(buf) {
  const out = {}
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const localOff = buf.readUInt32LE(off + 42)
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString()
    off += 46 + nameLen + extraLen + commentLen
    const lName = buf.readUInt16LE(localOff + 26)
    const lExtra = buf.readUInt16LE(localOff + 28)
    const data = buf.subarray(localOff + 30 + lName + lExtra, localOff + 30 + lName + lExtra + compSize)
    out[name] = method === 0 ? data : zlib.inflateRawSync(data)
  }
  return out
}

const e = unzip(zipBuf)
const build = parseBuildBin(e['build.bin'])
const anim = parseAnimBin(e['anim.bin'])
const tex = parseKtex(e['atlas-0.tex'])
console.log('build', build.name, build.symbols.length, build.atlasNames, build.symbols.map(s => [s.name, s.frames.length]))
console.log('anim', anim.anims.map(a => [a.name, a.bank, a.frameRate, a.frames.length, a.frames[0].elements.length]))
console.log('tex', tex.width, tex.height, tex.compression, tex.rgba.slice(0, 8))

const b2 = parseBuildBin(writeBuildBin(build.name, build.symbols, build.atlasNames))
const a2 = parseAnimBin(writeAnimBin(anim.anims, 'ltw_guidebead'))
console.log('roundtrip', b2.symbols.length, b2.symbols[0].frames[0].alphacount, a2.anims.length, a2.anims[0].frames.length)
if (b2.symbols[0].frames[0].xy.join() !== build.symbols[0].frames[0].xy.join()) throw new Error('build geometry mismatch')
