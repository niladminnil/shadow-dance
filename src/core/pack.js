// 骨匠 OSSA — 图集打包（shelf 装箱）
// 输出：新页面（canvas + regions）与 remap 表（供网格 UV 重映射）

const POT = (n) => {
  let p = 1
  while (p < n) p <<= 1
  return p
}

// 「独立页」= 整页就是一张不透明图：要么是一图一页的导入图，要么是单区域且区域铺满整页（无裁剪偏移）
// 真正多区域、带裁剪/旋转的手术式图集页保持原样，避免破坏原始 UV 与网格
function isLoosePage(p) {
  if (!p || !p.image || !(p.width > 0) || !(p.height > 0)) return false
  const regs = p.regions || []
  if (!regs.length) return true
  if (regs.length > 1) return false
  const r = regs[0]
  return r.x === 0 && r.y === 0 && !r.offsetX && !r.offsetY && !r.rotate && !r.degrees
    && r.width === p.width && r.height === p.height
}

/**
 * 标准 shelf 装箱：按最长边降序，逐行摆放，行高 = 行内最高
 * @param {Array} pages atlasPagesFromAssets() 的结果
 * @param {object} opts {maxSize=2048, padding=1, rotate=false, pot=false, name='atlas', filter}
 * @returns {{pages:Array, remap:Array, packed:number, skipped:Array}}
 */
export function packLoosePages(pages, opts = {}) {
  const maxSize = Math.max(128, opts.maxSize || 2048)
  const padding = opts.padding == null ? 1 : Math.max(0, opts.padding)
  const allowRotate = opts.rotate !== false
  const baseName = String(opts.name || 'atlas').replace(/\.png$/i, '')

  const loose = pages.filter(isLoosePage)
  const keep = pages.filter((p) => !isLoosePage(p))
  const skipped = []
  if (!loose.length) return { pages, remap: [], packed: 0, skipped }

  const items = []
  for (const page of loose) {
    const w = Math.round(page.width)
    const h = Math.round(page.height)
    if (w > maxSize || h > maxSize) { skipped.push(page); continue }
    items.push({ page, w, h })
  }
  if (!items.length) return { pages, remap: [], packed: 0, skipped }

  items.sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.h - a.h)

  const sheets = []
  let cur = null
  let rowY = 0
  let rowH = 0
  let cursorX = 0
  const startSheet = () => {
    cur = { name: baseName + (sheets.length ? sheets.length + 1 : '') + '.png', items: [], w: 0, h: 0 }
    sheets.push(cur)
    rowY = 0; rowH = 0; cursorX = 0
  }
  startSheet()

  for (const it of items) {
    const variants = [{ w: it.w, h: it.h, rot: false }]
    if (allowRotate && it.w !== it.h) variants.push({ w: it.h, h: it.w, rot: true })
    let placed = null
    for (const v of variants) {
      if (cursorX + v.w + padding <= maxSize && rowY + v.h + padding <= maxSize) { placed = { ...v, x: cursorX, y: rowY }; break }
    }
    if (!placed) {
      rowY += rowH
      rowH = 0
      cursorX = 0
      for (const v of variants) {
        if (v.w + padding <= maxSize && rowY + v.h + padding <= maxSize) { placed = { ...v, x: 0, y: rowY }; break }
      }
      if (!placed) {
        startSheet()
        for (const v of variants) {
          if (v.w + padding <= maxSize && v.h + padding <= maxSize) { placed = { ...v, x: 0, y: 0 }; break }
        }
      }
      if (!placed) { skipped.push(it.page); continue }
    }
    cur.items.push({ it, ...placed })
    cursorX = placed.x + placed.w + padding
    rowH = Math.max(rowH, placed.h + padding)
    cur.w = Math.max(cur.w, placed.x + placed.w + padding)
    cur.h = Math.max(cur.h, placed.y + placed.h + padding)
  }

  const remap = []
  const outPages = []
  for (const sh of sheets) {
    if (!sh.items.length) continue
    let W = Math.max(1, Math.min(maxSize, Math.ceil(sh.w)))
    let H = Math.max(1, Math.min(maxSize, Math.ceil(sh.h)))
    if (opts.pot) { W = POT(W); H = POT(H) }
    const canvas = opts.createCanvas ? opts.createCanvas(W, H) : document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    const regions = []
    for (const cell of sh.items) {
      const it = cell.it
      const src = it.page.regions[0] || {
        name: it.page.name.replace(/\.png$/i, ''), page: it.page.name, index: -1, rotate: false, degrees: 0,
        x: 0, y: 0, width: it.w, height: it.h, originalWidth: it.w, originalHeight: it.h, offsetX: 0, offsetY: 0,
      }
      const footW = cell.rot ? it.h : it.w
      const footH = cell.rot ? it.w : it.h
      ctx.save()
      if (cell.rot) {
        // 逆时针转 90°：源图 (w×h) 在页面上占 (h×w)
        ctx.translate(cell.x, cell.y + footH)
        ctx.rotate(-Math.PI / 2)
        ctx.drawImage(it.page.image, 0, 0, it.w, it.h)
      } else {
        ctx.drawImage(it.page.image, 0, 0, it.w, it.h, cell.x, cell.y, it.w, it.h)
      }
      ctx.restore()
      const region = {
        ...src,
        page: sh.name,
        index: 0,
        rotate: !!cell.rot,
        degrees: cell.rot ? 90 : 0,
        x: cell.x,
        y: cell.y,
        // Spine atlas 的 size 记的是「未旋转」的尺寸，页面上占的是 (h×w)
        width: it.w,
        height: it.h,
        originalWidth: it.w,
        originalHeight: it.h,
        offsetX: 0,
        offsetY: 0,
        u: cell.x / W,
        // v 用「自下而上」的页面坐标（与 renderer.regionUV 一致），整页时退化为 0
        v: (H - cell.y - footH) / H,
        u2: (cell.x + footW) / W,
        v2: (H - cell.y) / H,
      }
      regions.push(region)
      remap.push({
        name: src.name,
        oldPage: src.page, oldPageW: it.page.width, oldPageH: it.page.height,
        oldRect: { x: 0, y: 0, w: it.w, h: it.h },
        newPage: sh.name, newPageW: W, newPageH: H,
        newRect: { x: cell.x, y: cell.y, w: footW, h: footH },
        rot: !!cell.rot,
      })
    }
    outPages.push({
      name: sh.name, width: W, height: H, image: canvas,
      filter: opts.filter || 'Linear', repeat: 'none', regions,
    })
  }
  return {
    pages: [...keep, ...outPages, ...skipped],
    remap,
    packed: outPages.reduce((a, p) => a + p.regions.length, 0),
    skipped,
  }
}

/** 网格 UV（旧页归一化坐标）→ 新页。v 与 regionUV 一致：自下而上 */
export function remapMeshUvs(uvs, remap) {
  if (!uvs || !remap) return uvs
  const out = uvs.slice()
  for (let i = 0; i + 1 < out.length; i += 2) {
    const u = out[i]
    const v = out[i + 1]
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue
    const px = u * remap.oldPageW
    const pyTop = (1 - v) * remap.oldPageH
    if (remap.rot) {
      // 与 regionUV(degrees=90) 同一套公式：u' = x + ry*imgH，v' = v0 + (1-rx)*imgW
      out[i] = (remap.newRect.x + (1 - v) * remap.oldPageH) / remap.newPageW
      out[i + 1] = (remap.newPageH - remap.newRect.y - remap.newRect.h + (1 - u) * remap.oldPageW) / remap.newPageH
    } else {
      out[i] = (remap.newRect.x + px) / remap.newPageW
      out[i + 1] = 1 - (remap.newRect.y + pyTop) / remap.newPageH
    }
  }
  return out
}

/**
 * 就地改写序列化文档里网格附件的 uvs（只作用于导出的副本，不动工程本身）
 * @param {object} doc serializeDoc 的产物
 * @param {Array} remap packLoosePages 返回的 remap 表
 */
export function applyMeshUvRemap(doc, remap) {
  if (!doc || !remap || !remap.length) return doc
  const byName = new Map()
  for (const r of remap) if (!byName.has(r.name)) byName.set(r.name, r)
  for (const skin of doc.skins || []) {
    for (const slotName of Object.keys(skin.attachments || {})) {
      const atts = skin.attachments[slotName]
      for (const key of Object.keys(atts || {})) {
        const att = atts[key]
        if (!att || (att.type !== 'mesh' && att.type !== 'linkedmesh')) continue
        if (!att.uvs || !att.uvs.length) continue
        const r = byName.get(att.path || key) || byName.get(key)
        if (r) att.uvs = remapMeshUvs(att.uvs, r)
      }
    }
  }
  return doc
}
