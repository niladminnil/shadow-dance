// 骨匠 OSSA — 极简 ZIP 读写（读：deflate-raw 通过 DecompressionStream；写：store 模式）
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 解压 zip：返回 { name: Uint8Array } */
export async function unzip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // 找 EOCD
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件')
  const count = view.getUint16(eocd + 10, true)
  let off = view.getUint32(eocd + 16, true)
  const out = {}
  for (let i = 0; i < count; i++) {
    if (view.getUint32(off, true) !== 0x02014b50) break
    const method = view.getUint16(off + 10, true)
    const compSize = view.getUint32(off + 20, true)
    const nameLen = view.getUint16(off + 28, true)
    const extraLen = view.getUint16(off + 30, true)
    const commentLen = view.getUint16(off + 32, true)
    const localOff = view.getUint32(off + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nameLen))
    off += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    // local header
    if (view.getUint32(localOff, true) !== 0x04034b50) continue
    const lNameLen = view.getUint16(localOff + 26, true)
    const lExtraLen = view.getUint16(localOff + 28, true)
    const dataStart = localOff + 30 + lNameLen + lExtraLen
    const data = bytes.subarray(dataStart, dataStart + compSize)
    if (method === 0) out[name] = data.slice()
    else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('此浏览器不支持 deflate 解压')
      const ds = new DecompressionStream('deflate-raw')
      const stream = new Blob([data]).stream().pipeThrough(ds)
      const buf = await new Response(stream).arrayBuffer()
      out[name] = new Uint8Array(buf)
    }
  }
  return out
}

/** 打包 zip（不压缩）：files = [{name, data: Uint8Array|string}] */
export function zip(files) {
  const enc = new TextEncoder()
  const entries = files.map((f) => {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data
    return { name: enc.encode(f.name), data, crc: crc32(data) }
  })
  let size = 0
  for (const e of entries) size += 30 + e.name.length + e.data.length + 46 + e.name.length
  size += 22
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  let p = 0
  const offsets = []
  for (const e of entries) {
    offsets.push(p)
    view.setUint32(p, 0x04034b50, true); p += 4
    view.setUint16(p, 20, true); p += 2
    view.setUint16(p, 0x0800, true); p += 2 // UTF-8
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint32(p, e.crc, true); p += 4
    view.setUint32(p, e.data.length, true); p += 4
    view.setUint32(p, e.data.length, true); p += 4
    view.setUint16(p, e.name.length, true); p += 2
    view.setUint16(p, 0, true); p += 2
    out.set(e.name, p); p += e.name.length
    out.set(e.data, p); p += e.data.length
  }
  const cdStart = p
  entries.forEach((e, i) => {
    view.setUint32(p, 0x02014b50, true); p += 4
    view.setUint16(p, 20, true); p += 2
    view.setUint16(p, 20, true); p += 2
    view.setUint16(p, 0x0800, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint32(p, e.crc, true); p += 4
    view.setUint32(p, e.data.length, true); p += 4
    view.setUint32(p, e.data.length, true); p += 4
    view.setUint16(p, e.name.length, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint16(p, 0, true); p += 2
    view.setUint32(p, 0, true); p += 4
    view.setUint32(p, offsets[i], true); p += 4
    out.set(e.name, p); p += e.name.length
  })
  const eocdStart = p
  view.setUint32(p, 0x06054b50, true); p += 4
  view.setUint16(p, 0, true); p += 2
  view.setUint16(p, 0, true); p += 2
  view.setUint16(p, entries.length, true); p += 2
  view.setUint16(p, entries.length, true); p += 2
  view.setUint32(p, eocdStart - cdStart, true); p += 4
  view.setUint32(p, cdStart, true); p += 4
  view.setUint16(p, 0, true); p += 2
  return out
}
