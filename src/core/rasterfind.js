// 从二进制文件里找内嵌位图（CDR/SWF 等常带预览图或位图素材）
export function findEmbeddedRaster(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const found = []
  // PNG
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i + 8 < u8.length; i++) {
    let ok = true
    for (let k = 0; k < 8; k++) if (u8[i + k] !== pngSig[k]) { ok = false; break }
    if (!ok) continue
    let j = i + 8
    let stop = -1
    while (j + 12 <= u8.length) {
      const len = (((u8[j] << 24) | (u8[j + 1] << 16) | (u8[j + 2] << 8) | u8[j + 3]) >>> 0)
      const type = String.fromCharCode(u8[j + 4], u8[j + 5], u8[j + 6], u8[j + 7])
      const next = j + 12 + len
      if (type === 'IEND') { stop = next; break }
      if (next <= j || next > u8.length) break
      j = next
    }
    if (stop > i) found.push({ mime: 'image/png', data: u8.slice(i, stop) })
    if (stop > i) i = stop
  }
  // JPEG
  for (let i = 0; i + 3 < u8.length; i++) {
    if (u8[i] === 0xff && u8[i + 1] === 0xd8 && u8[i + 2] === 0xff) {
      let j = i + 2
      while (j + 1 < u8.length) {
        if (u8[j] === 0xff && u8[j + 1] === 0xd9) { j += 2; break }
        j++
      }
      if (j > i + 3 && j - i > 2000) found.push({ mime: 'image/jpeg', data: u8.slice(i, j) })
      i = j
    }
  }
  if (!found.length) return null
  found.sort((a, b) => b.data.length - a.data.length)
  return found[0]
}
