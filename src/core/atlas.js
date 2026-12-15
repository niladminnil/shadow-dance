// Spine .atlas 的分页以空行分隔，属性行可以有或没有缩进。
function numbers(value, length) {
  const parts = value.split(',').map((part) => part.trim())
  const parsed = parts.map(Number)
  return parsed.length === length && parts.every(Boolean) && parsed.every(Number.isFinite) ? parsed : null
}

export function parseAtlas(text, pageImages = {}) {
  const pages = []
  const regions = []
  let page = null
  let region = null
  for (const raw of String(text).split(/\r\n?|\n/)) {
    const line = raw.trim()
    if (!line) {
      page = null
      region = null
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 1) {
      if (!page) {
        page = { name: line, regions: [] }
        pages.push(page)
      } else {
        region = { name: line, page: page.name, rotate: false, degrees: 0, index: -1, x: 0, y: 0 }
        page.regions.push(region)
        regions.push(region)
      }
      continue
    }
    if (!page) continue
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    if (!region) {
      if (key === 'size') {
        const size = numbers(value, 2)
        if (size) [page.width, page.height] = size
      } else if (key === 'format' || key === 'filter' || key === 'repeat') page[key] = value
      else if (key === 'pma') page.pma = value.toLowerCase() === 'true'
      else if (key === 'scale' && Number.isFinite(Number(value))) page.scale = Number(value)
      continue
    }
    if (key === 'rotate') {
      const degrees = value.toLowerCase() === 'true' ? 90 : Number(value)
      region.degrees = Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : 0
      region.rotate = region.degrees === 90
    } else if (key === 'index') {
      const index = Number(value)
      if (value && Number.isInteger(index)) region.index = index
    } else if (key === 'bounds' || key === 'offsets' || key === 'split' || key === 'pad') {
      const tuple = numbers(value, 4)
      if (!tuple) continue
      if (key === 'bounds') [region.x, region.y, region.width, region.height] = tuple
      else if (key === 'offsets') [region.offsetX, region.offsetY, region.originalWidth, region.originalHeight] = tuple
      else region[key] = tuple
    } else if (key === 'xy' || key === 'size' || key === 'orig' || key === 'offset') {
      const tuple = numbers(value, 2)
      if (!tuple) continue
      if (key === 'xy') [region.x, region.y] = tuple
      else if (key === 'size') [region.width, region.height] = tuple
      else if (key === 'orig') [region.originalWidth, region.originalHeight] = tuple
      else [region.offsetX, region.offsetY] = tuple
    }
  }

  for (const entry of pages) {
    const image = Object.hasOwn(pageImages, entry.name) ? pageImages[entry.name] : null
    let right = 1, bottom = 1
    for (const r of entry.regions) {
      r.width ??= r.originalWidth ?? 0
      r.height ??= r.originalHeight ?? 0
      r.originalWidth ||= r.width
      r.originalHeight ||= r.height
      r.offsetX ??= 0
      r.offsetY ??= 0
      const swapped = r.degrees === 90 || r.degrees === 270
      right = Math.max(right, r.x + (swapped ? r.height : r.width))
      bottom = Math.max(bottom, r.y + (swapped ? r.width : r.height))
    }
    entry.width = entry.width > 0 ? entry.width : image?.width || right
    entry.height = entry.height > 0 ? entry.height : image?.height || bottom
    for (const r of entry.regions) {
      const swapped = r.degrees === 90 || r.degrees === 270
      r.u = r.x / entry.width
      r.v = r.y / entry.height
      r.u2 = (r.x + (swapped ? r.height : r.width)) / entry.width
      r.v2 = (r.y + (swapped ? r.width : r.height)) / entry.height
    }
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
      out.push(`  rotate: ${r.degrees === 90 || (!r.degrees && r.rotate) ? 'true' : r.degrees || 'false'}`)
      out.push(`  xy: ${Math.round(r.x)}, ${Math.round(r.y)}`)
      out.push(`  size: ${Math.round(r.width)}, ${Math.round(r.height)}`)
      out.push(`  orig: ${Math.round(r.originalWidth == null ? r.width : r.originalWidth)}, ${Math.round(r.originalHeight == null ? r.height : r.originalHeight)}`)
      out.push(`  offset: ${Math.round(r.offsetX || 0)}, ${Math.round(r.offsetY || 0)}`)
      out.push(`  index: ${r.index == null ? -1 : r.index}`)
    }
  }
  return out.join('\n') + '\n'
}
