// 骨匠 OSSA — Spine .atlas 解析 / 生成
export function parseAtlas(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const pages = []
  const regions = []
  let page = null
  let i = 0
  const isIndented = (l) => /^[ \t]/.test(l)
  const kv = (l) => {
    const c = l.indexOf(':')
    if (c < 0) return null
    return { k: l.slice(0, c).trim(), v: l.slice(c + 1).trim() }
  }
  const tuple = (v) => v.split(',').map((s) => parseFloat(s.trim()))

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { page = null; i++; continue }
    // 页面名：非缩进且不含冒号
    if (!isIndented(line) && !page) {
      page = { name: line.trim(), regions: [] }
      pages.push(page)
      i++
      // 页面属性同样是「非缩进 + key: value」
      while (i < lines.length && !isIndented(lines[i])) {
        const p = kv(lines[i])
        if (!p) break
        if (p.k === 'size') { const t = tuple(p.v); page.width = t[0]; page.height = t[1] }
        else if (p.k === 'format') page.format = p.v
        else if (p.k === 'filter') page.filter = p.v
        else if (p.k === 'repeat') page.repeat = p.v
        else if (p.k === 'pma') page.pma = p.v === 'true'
        else if (p.k === 'scale') page.scale = parseFloat(p.v)
        i++
      }
      continue
    }
    if (!isIndented(line) && page) {
      const region = {
        name: line.trim(), page: page.name, rotate: false, degrees: 0, index: -1,
      }
      i++
      while (i < lines.length && isIndented(lines[i])) {
        const p = kv(lines[i])
        if (!p) { i++; continue }
        if (p.k === 'rotate') {
          const v = p.v.toLowerCase()
          if (v === 'true') { region.rotate = true; region.degrees = 90 }
          else if (v === 'false') { region.rotate = false; region.degrees = 0 }
          else { region.degrees = parseFloat(v) || 0; region.rotate = region.degrees === 90 }
        } else if (p.k === 'xy') { const t = tuple(p.v); region.x = t[0]; region.y = t[1] }
        else if (p.k === 'size') { const t = tuple(p.v); region.width = t[0]; region.height = t[1] }
        else if (p.k === 'orig') { const t = tuple(p.v); region.originalWidth = t[0]; region.originalHeight = t[1] }
        else if (p.k === 'offset') { const t = tuple(p.v); region.offsetX = t[0]; region.offsetY = t[1] }
        else if (p.k === 'index') region.index = parseInt(p.v, 10)
        else if (p.k === 'split' || p.k === 'pad') region[p.k] = tuple(p.v)
        else if (p.k === 'bounds') { const t = tuple(p.v); region.bx = t[0]; region.by = t[1]; region.bw = t[2]; region.bh = t[3] }
        i++
      }
      if (region.width == null) { region.width = region.originalWidth || 0; region.height = region.originalHeight || 0 }
      if (region.originalWidth == null) { region.originalWidth = region.width; region.originalHeight = region.height }
      if (region.offsetX == null) region.offsetX = 0
      if (region.offsetY == null) region.offsetY = 0
      regions.push(region)
      page.regions.push(region)
      continue
    }
    i++
  }

  for (const r of regions) {
    const p = pages.find((x) => x.name === r.page)
    const pw = (p && p.width) || r.x + r.width || 1
    const ph = (p && p.height) || r.y + r.height || 1
    r.u = r.x / pw
    r.v = r.y / ph
    if (r.rotate) { r.u2 = (r.x + r.height) / pw; r.v2 = (r.y + r.width) / ph }
    else { r.u2 = (r.x + r.width) / pw; r.v2 = (r.y + r.height) / ph }
  }
  return { pages, regions }
}

/** 生成 atlas 文本：每个页面一张图 */
export function buildAtlas(pages) {
  const out = []
  for (const page of pages) {
    out.push('')
    out.push(page.name)
    out.push(`size: ${Math.round(page.width)},${Math.round(page.height)}`)
    out.push(`format: ${page.format || 'RGBA8888'}`)
    out.push(`filter: ${page.filter || 'Linear,Linear'}`)
    out.push(`repeat: ${page.repeat || 'none'}`)
    if (page.pma) out.push('pma: true')
    for (const r of page.regions || []) {
      out.push(r.name)
      out.push(`  rotate: ${r.rotate ? 'true' : r.degrees && r.degrees !== 90 ? r.degrees : 'false'}`)
      out.push(`  xy: ${Math.round(r.x)}, ${Math.round(r.y)}`)
      out.push(`  size: ${Math.round(r.width)}, ${Math.round(r.height)}`)
      out.push(`  orig: ${Math.round(r.originalWidth == null ? r.width : r.originalWidth)}, ${Math.round(r.originalHeight == null ? r.height : r.originalHeight)}`)
      out.push(`  offset: ${Math.round(r.offsetX || 0)}, ${Math.round(r.offsetY || 0)}`)
      out.push(`  index: ${r.index == null ? -1 : r.index}`)
    }
  }
  return out.join('\n') + '\n'
}
