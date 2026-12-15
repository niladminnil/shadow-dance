// 骨匠 OSSA — 资源库：图集页面、区域、独立图片
import { parseAtlas } from './atlas.js'

export function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/\.[a-z0-9]{2,4}$/, '')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Keep compressed directory sources drawable synchronously. Unlike ImageBitmap,
// a detached Image lets the browser defer decoding and evict cold pixel buffers.
const archives = new WeakMap()
const sources = new WeakMap()

export function archivePng(blob, refs) {
  archives.set(blob, { refs: Object.freeze([...refs]) })
  return blob
}

export function originalPng(image) {
  const source = sources.get(image)
  if (source && image.complete && image.src === source.url && image.currentSrc === source.url &&
      image.width === image.naturalWidth && image.height === image.naturalHeight) return source
  return null
}

async function loadElement(blob, archive) {
  const img = new Image()
  const url = URL.createObjectURL(blob)
  try {
    img.decoding = 'async'
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = () => reject(new Error('无法读取贴图'))
      img.src = url
    })
    if (archive) sources.set(img, Object.freeze({ blob, refs: archive.refs, url }))
    return { image: img, width: img.naturalWidth, height: img.naturalHeight }
  } finally {
    img.onload = img.onerror = null
    URL.revokeObjectURL(url)
  }
}

export async function imageFromBlob(blob) {
  const archive = archives.get(blob)
  if (archive && typeof Image !== 'undefined') {
    archive.ready ??= loadElement(blob, archive)
    return { ...await archive.ready }
  }
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob)
      return { image: bmp, width: bmp.width, height: bmp.height }
    } catch { /* fall through */ }
  }
  return loadElement(blob)
}

export async function imageFromUrl(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`加载失败 ${url} (${res.status})`)
  const blob = await res.blob()
  return imageFromBlob(blob)
}

export class Assets {
  constructor() {
    this.pages = new Map()      // pageName -> {name,width,height,image,filter}
    this.regions = new Map()    // regionName -> region
    this.regionList = []
    this.images = new Map()     // key -> {name, image, width, height}
    this.imageList = []
    this._normRegions = new Map()
    this._normImages = new Map()
  }

  clone({ cloneImage = (image) => image } = {}) {
    const copy = new Assets()
    const regions = new Map()
    const images = new Map()
    const copyRegion = (region) => {
      if (!regions.has(region)) regions.set(region, { ...region })
      return regions.get(region)
    }
    const copyImageRecord = (record) => {
      if (!images.has(record)) images.set(record, { ...record, image: cloneImage(record.image) })
      return images.get(record)
    }
    copy.pages = new Map(Array.from(this.pages, ([key, page]) => [key, copyImageRecord(page)]))
    copy.regions = new Map(Array.from(this.regions, ([key, region]) => [key, copyRegion(region)]))
    copy._normRegions = new Map(Array.from(this._normRegions, ([key, region]) => [key, copyRegion(region)]))
    copy.regionList = this.regionList.map(copyRegion)
    copy.images = new Map(Array.from(this.images, ([key, record]) => [key, copyImageRecord(record)]))
    copy._normImages = new Map(Array.from(this._normImages, ([key, record]) => [key, copyImageRecord(record)]))
    copy.imageList = this.imageList.map(copyImageRecord)
    return copy
  }

  clear() {
    this.pages.clear(); this.regions.clear(); this.regionList = []
    this.images.clear(); this.imageList = []
    this._normRegions.clear(); this._normImages.clear()
  }

  /** text: atlas 内容；pageImages: {pageName: {image,width,height}} */
  addAtlas(text, pageImages = {}) {
    const { pages, regions } = parseAtlas(text, pageImages)
    for (const p of pages) {
      const img = Object.hasOwn(pageImages, p.name) ? pageImages[p.name] : null
      const rec = {
        name: p.name, width: p.width || (img && img.width) || 1,
        height: p.height || (img && img.height) || 1,
        image: img ? img.image : null, filter: p.filter, repeat: p.repeat, pma: p.pma,
      }
      this.pages.set(p.name, rec)
    }
    for (const r of regions) {
      this.regions.set(r.name, r)
      this.regionList.push(r)
      this._normRegions.set(normName(r.name), r)
    }
    return { pages, regions }
  }

  /** 直接注入外部格式（DragonBones 图集 JSON 等）解析出的区域与页面 */
  addRegions(regions, pages = []) {
    for (const p of pages) {
      if (!p || !p.name) continue
      this.pages.set(p.name, {
        name: p.name, width: p.width || 1, height: p.height || 1,
        image: p.image || null, filter: p.filter, repeat: p.repeat, pma: p.pma,
      })
    }
    for (const r of regions || []) {
      this.regions.set(r.name, r)
      this.regionList.push(r)
      this._normRegions.set(normName(r.name), r)
    }
  }

  addImage(name, imageRec) {
    const key = String(name)
    const rec = { name: key, image: imageRec.image, width: imageRec.width, height: imageRec.height }
    this.images.set(key, rec)
    this.imageList.push(rec)
    this._normImages.set(normName(key), rec)
    return rec
  }

  removeImage(name) {
    const rec = this.images.get(name)
    if (!rec) return
    this.images.delete(name)
    this.imageList = this.imageList.filter((x) => x !== rec)
    this._normImages.delete(normName(name))
  }

  findRegion(name) {
    if (!name) return null
    if (this.regions.has(name)) return this.regions.get(name)
    const n = normName(name)
    if (this._normRegions.has(n)) return this._normRegions.get(n)
    // 附件指向已知的独立图时，不能让图集区域的模糊匹配抢占路径。
    if (this.images.has(name) || this._normImages.has(n)) return null
    // 去掉尾部编号: L_shou_3 -> l shou
    const stripped = n.replace(/\s+\d+$/, '')
    if (this._normRegions.has(stripped)) return this._normRegions.get(stripped)
    // 前缀/包含匹配
    for (const [k, r] of this._normRegions) {
      if (k.startsWith(n + ' ') || n.startsWith(k + ' ')) return r
    }
    for (const [k, r] of this._normRegions) {
      if (k.includes(n) || n.includes(k)) return r
    }
    return null
  }

  findImage(name) {
    if (!name) return null
    if (this.images.has(name)) return this.images.get(name)
    const base = String(name).split('/').pop()
    if (this.images.has(base)) return this.images.get(base)
    const n = normName(name)
    if (this._normImages.has(n)) return this._normImages.get(n)
    const stripped = n.replace(/\s+\d+$/, '')
    if (this._normImages.has(stripped)) return this._normImages.get(stripped)
    for (const [k, r] of this._normImages) {
      if (k.endsWith(n) || n.endsWith(k) || k.includes(n)) return r
    }
    return null
  }

  /** 附件纹理解析：优先图集区域，其次独立图片 */
  resolve(name) {
    const r = this.findRegion(name)
    if (r) return { kind: 'region', region: r }
    const img = this.findImage(name)
    if (img) return { kind: 'image', image: img.image, name: img.name }
    // 单区域图集（整张图一个区域）时的兜底：名称对不上也用它
    if (this.regionList.length === 1) return { kind: 'region', region: this.regionList[0] }
    return null
  }

  hasRegions() { return this.regionList.length > 0 }
  hasImages() { return this.imageList.length > 0 }
  pageFor(region) { return this.pages.get(region.page) }
}
