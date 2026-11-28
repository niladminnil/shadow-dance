// 萤火 — CDR（CorelDRAW）原生解析：zip/RIFF → cmpr 块表 → record 树 → 群组(grp)
// 不依赖 CorelDRAW。群组层级来自文件自身的 LIST grp 结构；图层用预览位图按群组包围盒裁切。
import { unzip } from './zip.js'

function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 }
function i32(b, o) { const v = u32(b, o); return v > 0x7fffffff ? v - 0x100000000 : v }

async function inflateOnce(bytes) {
  const ds = new DecompressionStream('deflate')
  const s = new Blob([bytes]).stream().pipeThrough(ds)
  return new Uint8Array(await new Response(s).arrayBuffer())
}

async function inflate(bytes) {
  try { return await inflateOnce(bytes) } catch (e) {
    // CPng 末尾常带对齐字节，浏览器解压流会报 trailing junk；逐字节裁尾重试
    for (let cut = 1; cut <= 32 && cut < bytes.length; cut++) {
      try { return await inflateOnce(bytes.subarray(0, bytes.length - cut)) } catch {}
    }
    throw e
  }
}

async function readContainer(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = await unzip(bytes)
    const riffName = Object.keys(entries).find((n) => /riffData\.cdr$/i.test(n))
    const previewName = Object.keys(entries).find((n) => /metadata\/thumbnails\/thumbnail\.bmp$/i.test(n)) ||
      Object.keys(entries).find((n) => /metadata\/thumbnails\/page\d+\.bmp$/i.test(n))
    if (!riffName) throw new Error('CDR zip 里没有 riffData.cdr')
    return { riff: entries[riffName], preview: previewName ? entries[previewName] : null, previewName }
  }
  return { riff: bytes, preview: null }
}

async function cmprStreams(riff) {
  const pos = []
  for (let i = 0; i + 4 <= riff.length; i++) if (riff[i] === 0x43 && riff[i + 1] === 0x50 && riff[i + 2] === 0x6e && riff[i + 3] === 0x67) pos.push(i)
  const out = []
  for (let i = 0; i < pos.length; i++) {
    const start = pos[i] + 8
    const end = i + 1 < pos.length ? pos[i + 1] : riff.length
    try { out.push(await inflate(riff.subarray(start, end))) } catch { out.push(new Uint8Array(0)) }
  }
  return out
}

function buildBlocksTable(raw) {
  const n = Math.floor(raw.length / 4)
  const arr = new Array(n)
  for (let i = 0; i < n; i++) arr[i] = u32(raw, i * 4)
  return arr
}

function parseRecords(buf, blocks, start, end, depth = 0) {
  const nodes = []
  let p = start
  while (p < end) {
    while (p < end && buf[p] === 0) p++
    if (p + 8 > end) break
    const tag = String.fromCharCode(buf[p], buf[p + 1], buf[p + 2], buf[p + 3])
    const idx = u32(buf, p + 4)
    const len = blocks[idx]
    const body = p + 8
    if (len == null || len > end - body) break
    if (tag === 'LIST' || tag === 'RIFF') {
      if (len < 4) break
      const form = String.fromCharCode(buf[body], buf[body + 1], buf[body + 2], buf[body + 3])
      nodes.push({ type: 'list', form, len, kids: parseRecords(buf, blocks, body + 4, body + len, depth + 1) })
    } else {
      nodes.push({ type: 'rec', tag, len, data: buf.subarray(body, body + len) })
    }
    p = body + len
  }
  return nodes
}

function readBBox(node) {
  if (!node || node.tag !== 'bbox' || node.data.length < 16) return null
  const d = node.data
  return { x0: i32(d, 0), y0: i32(d, 4), x1: i32(d, 8), y1: i32(d, 12) }
}

function collectGroups(pageNode) {
  const groups = []
  const objects = []
  const walk = (nodes, parent) => {
    for (const n of nodes) {
      if (n.type !== 'list') continue
      const form = n.form.trim()
      if (form === 'grp') {
        const bbox = readBBox(n.kids.find((k) => k.type === 'rec' && k.tag === 'bbox'))
        const g = { bbox, kids: [], parent, depth: parent ? parent.depth + 1 : 0 }
        groups.push(g)
        walk(n.kids, g)
        if (parent) parent.kids.push(g)
      } else if (form === 'obj') {
        const bbox = readBBox(n.kids.find((k) => k.type === 'rec' && k.tag === 'bbox'))
        const o = { bbox, kids: [], parent, depth: parent ? parent.depth + 1 : 0 }
        objects.push(o)
        if (parent) parent.kids.push(o)
      } else if (form === 'layr' || form === 'gobj' || form === 'lnkg' || form === 'lgob') {
        walk(n.kids, parent)
      }
    }
  }
  walk(pageNode.kids, null)
  return { groups, objects }
}

function findContentPage(nodes) {
  let best = null
  const visit = (list) => {
    for (const n of list) {
      if (n.type === 'list' && n.form === 'page' && (!best || n.len > best.len)) best = n
      if (n.type === 'list') visit(n.kids)
    }
  }
  visit(nodes)
  return best
}

/** 调试：返回解析统计 */
export async function parseCdrDebug(file) {
  const { riff } = await readContainer(file)
  const streams = (await cmprStreams(riff)).filter((s) => s.length).sort((a, b) => b.length - a.length)
  const data = streams[0]
  const blocks = buildBlocksTable(streams[1] || new Uint8Array(0))
  const nodes = parseRecords(data, blocks, 0, data.length)
  const forms = {}
  const count = (list) => {
    for (const n of list) {
      if (n.type === 'list') {
        forms[n.form] = (forms[n.form] || 0) + 1
        count(n.kids)
      } else forms['rec:' + n.tag] = (forms['rec:' + n.tag] || 0) + 1
    }
  }
  count(nodes)
  const page = findContentPage(nodes)
  return { streamLens: streams.map((s) => s.length), blockCount: blocks.length, topForms: forms, pageLen: page && page.len, pageKids: page ? page.kids.length : 0 }
}

/** 解析 CDR，返回 { groups: [{bbox,kids}], preview: Uint8Array|null } */
export async function parseCdrFile(file) {
  const { riff, preview } = await readContainer(file)
  const head = String.fromCharCode(riff[0], riff[1], riff[2], riff[3])
  if (head !== 'RIFF') throw new Error('不是 RIFF/CDR 文件')
  const streams = (await cmprStreams(riff)).filter((s) => s.length).sort((a, b) => b.length - a.length)
  if (streams.length < 2) throw new Error('CDR 压缩块不足')
  const data = streams[0]
  const blocks = buildBlocksTable(streams[1])
  const nodes = parseRecords(data, blocks, 0, data.length)
  const page = findContentPage(nodes)
  if (!page) throw new Error('CDR 里没有页面记录')
  const { groups, objects } = collectGroups(page)
  return { groups, objects, preview }
}

function walkNodes(nodes, fn) {
  for (const n of nodes) {
    fn(n)
    if (n.type === 'list') walkNodes(n.kids, fn)
  }
}

/** loda 参数表：0x9c40 为 CDR 13+ 的路径点集（uint32 点数 + int32 坐标对 + 点类型字节） */
function lodaPaths(data) {
  if (!data || data.length < 20) return null
  const len = u32(data, 0), count = u32(data, 4), startArgs = u32(data, 8), startTypes = u32(data, 12)
  if (!count || !startArgs || startArgs + count * 4 > data.length || startTypes + count * 4 > data.length) return null
  if (len && len < 20) return null
  const chunkType = u32(data, 16)
  if (chunkType !== 3 && chunkType !== 0 && chunkType !== 1) return null
  const offsets = [], types = []
  for (let i = 0; i < count; i++) {
    offsets.push(u32(data, startArgs + i * 4))
    types.push(u32(data, startTypes + i * 4))
  }
  const idx = types.indexOf(0x9c40)
  if (idx < 0) {
    // 旧版 CDR（chunkType 0/1）：0x1e 是矩形/椭圆的 x,y,w,h
    const i1e = types.indexOf(0x1e)
    if (i1e < 0 || (chunkType !== 0 && chunkType !== 1)) return null
    const o = offsets[i1e]
    if (o + 16 > data.length) return null
    const x = i32(data, o) / 254000, y = i32(data, o + 4) / 254000
    const w = i32(data, o + 8) / 254000, h = i32(data, o + 12) / 254000
    const pts = []
    if (chunkType === 0) {
      const x0 = Math.min(x, x + w), x1 = Math.max(x, x + w), y0 = Math.min(y, y + h), y1 = Math.max(y, y + h)
      pts.push([x0, y0], [x1, y0], [x1, y1], [x0, y1])
      return { points: pts, pointTypes: new Uint8Array([0x00, 0x40, 0x40, 0x48]) }
    }
    const cx = x + w / 2, cy = y + h / 2, rx = Math.abs(w / 2), ry = Math.abs(h / 2)
    for (let i = 0; i < 48; i++) {
      const a = Math.PI * 2 * i / 48
      pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
    }
    const t = new Uint8Array(48).fill(0x40)
    t[0] = 0x00
    t[47] = 0x48
    return { points: pts, pointTypes: t }
  }
  const off = offsets[idx]
  if (off + 4 > data.length) return null
  const n = u32(data, off)
  if (!n || n > 100000 || off + 4 + n * 9 > data.length) return null
  const points = []
  for (let i = 0; i < n; i++) {
    const o = off + 4 + i * 8
    points.push([i32(data, o) / 254000, i32(data, o + 4) / 254000])
  }
  const pointTypes = data.subarray(off + 4 + n * 8, off + 4 + n * 9)
  return { points, pointTypes }
}

const f2 = (n) => (Math.round(n * 100) / 100).toString()

/** 按 libcdr 的点类型重建 M/L/C/Z：0x08 闭合，0x40 直线，0x80 控制点 */
function pathToSvg(points, pointTypes, tx, ty) {
  const cmds = []
  let ctrl = []
  for (let i = 0; i < points.length; i++) {
    const t = pointTypes[i]
    const p = [tx(points[i][0]), ty(points[i][1])]
    if (!(t & 0x40) && !(t & 0x80)) {
      if (i > 0 && (pointTypes[i - 1] & 0x08)) cmds.push('Z')
      cmds.push(`M${f2(p[0])} ${f2(p[1])}`)
      ctrl = []
    } else if ((t & 0x40) && !(t & 0x80)) {
      cmds.push(`L${f2(p[0])} ${f2(p[1])}`)
      if (t & 0x08) cmds.push('Z')
    } else if (!(t & 0x40) && (t & 0x80)) {
      if (ctrl.length >= 2) {
        const a = [tx(ctrl[0][0]), ty(ctrl[0][1])]
        const b = [tx(ctrl[1][0]), ty(ctrl[1][1])]
        cmds.push(`C${f2(a[0])} ${f2(a[1])} ${f2(b[0])} ${f2(b[1])} ${f2(p[0])} ${f2(p[1])}`)
      } else cmds.push(`L${f2(p[0])} ${f2(p[1])}`)
      if (t & 0x08) cmds.push('Z')
      ctrl = []
    } else {
      ctrl.push(points[i])
    }
  }
  return cmds.join(' ')
}

/** CDR 原生矢量：扫全部 lgob.loda，取 0x9c40 点集，转 SVG path */
export async function parseCdrVector(file) {
  const { riff } = await readContainer(file)
  const head = String.fromCharCode(riff[0], riff[1], riff[2], riff[3])
  if (head !== 'RIFF') throw new Error('不是 RIFF/CDR 文件')
  const streams = (await cmprStreams(riff)).filter((s) => s.length).sort((a, b) => b.length - a.length)
  if (streams.length < 2) throw new Error('CDR 压缩块不足')
  const data = streams[0], blocks = buildBlocksTable(streams[1])
  const nodes = parseRecords(data, blocks, 0, data.length)
  const shapes = []
  walkNodes(nodes, (n) => {
    if (n.type !== 'list' || n.form.trim() !== 'lgob') return
    const loda = n.kids.find((k) => k.type === 'rec' && k.tag === 'loda')
    if (!loda) return
    const g = lodaPaths(loda.data)
    if (g && g.points.length >= 2) shapes.push(g)
  })
  if (!shapes.length) throw new Error('CDR 里没有可解析的矢量路径')
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of shapes) for (const [x, y] of s.points) {
    if (x < x0) x0 = x; if (x > x1) x1 = x
    if (y < y0) y0 = y; if (y > y1) y1 = y
  }
  const pad = Math.max(0.2, Math.max(x1 - x0, y1 - y0) * 0.01)
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad
  const w = 1000, h = Math.max(1, Math.round(w * (y1 - y0) / Math.max(1e-6, x1 - x0)))
  const sc = w / (x1 - x0)
  const tx = (x) => (x - x0) * sc
  const ty = (y) => (y - y0) * sc
  const stroke = Math.max(0.8, w / 900)
  const dpaths = []
  for (const s of shapes) {
    const d = pathToSvg(s.points, s.pointTypes, tx, ty)
    if (d) dpaths.push(d)
  }
  const svgHead = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
  const pathEl = (d) => `<path d="${d}" fill="none" stroke="#1a1a1a" stroke-width="${f2(stroke)}" stroke-linejoin="round" stroke-linecap="round"/>`
  const svg = [
    svgHead,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    ...dpaths.map(pathEl),
    '</svg>',
  ].join('\n')
  // 分组版：每个 CDR 对象一个 <g>，供 importSvgAsGroups 分拆为独立图层
  const groupedSvg = [
    svgHead,
    ...dpaths.map((d, i) => `<g id="cdr-${i + 1}" data-cdr-object="${i + 1}">${pathEl(d)}</g>`),
    '</svg>',
  ].join('\n')
  const points = shapes.reduce((a, s) => a + s.points.length, 0)
  return { svg, groupedSvg, width: w, height: h, paths: dpaths.length, points, bbox: { x0, y0, x1, y1 } }
}

/** 把群组包围盒映射到预览图并裁切 */export async function cropGroups(previewBytes, groups, opts = {}) {
  const blob = new Blob([previewBytes], { type: 'image/bmp' })
  const bmp = await createImageBitmap(blob)
  const W = bmp.width, H = bmp.height
  const leaves = []
  const collect = (g) => {
    if (g.bbox) leaves.push(g.bbox)
    for (const k of g.kids) if (k.bbox) leaves.push(k.bbox)
    for (const k of g.kids) if (k.kids && k.kids.length) collect(k)
  }
  groups.forEach(collect)
  if (!leaves.length) throw new Error('群组没有包围盒')
  const x0 = Math.min(...leaves.map((b) => Math.min(b.x0, b.x1)))
  const y0 = Math.min(...leaves.map((b) => Math.min(b.y0, b.y1)))
  const x1 = Math.max(...leaves.map((b) => Math.max(b.x0, b.x1)))
  const y1 = Math.max(...leaves.map((b) => Math.max(b.y0, b.y1)))
  const sw = Math.max(1, x1 - x0), sh = Math.max(1, y1 - y0)
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bmp, 0, 0)
  const src = ctx.getImageData(0, 0, W, H)
  // 去白底
  const d = src.data
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] >= 236 && d[i + 1] >= 236 && d[i + 2] >= 236) d[i + 3] = 0
  }
  const out = []
  for (const g of groups) {
    if (!g.bbox) continue
    const bx0 = Math.min(g.bbox.x0, g.bbox.x1), by0 = Math.min(g.bbox.y0, g.bbox.y1)
    const bx1 = Math.max(g.bbox.x0, g.bbox.x1), by1 = Math.max(g.bbox.y0, g.bbox.y1)
    const px = Math.floor((bx0 - x0) / sw * W)
    const py = Math.floor((by0 - y0) / sh * H)
    const pw = Math.max(1, Math.round((bx1 - bx0) / sw * W))
    const ph = Math.max(1, Math.round((by1 - by0) / sh * H))
    if (pw < 2 || ph < 2) continue
    const c = document.createElement('canvas')
    c.width = pw; c.height = ph
    const cd = c.getContext('2d').createImageData(pw, ph)
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const sx = Math.min(W - 1, Math.max(0, px + x))
        const sy = Math.min(H - 1, Math.max(0, py + y))
        const si = (sy * W + sx) * 4
        const di = (y * pw + x) * 4
        cd.data[di] = d[si]; cd.data[di + 1] = d[si + 1]; cd.data[di + 2] = d[si + 2]
        cd.data[di + 3] = d[si + 3]
      }
    }
    c.getContext('2d').putImageData(cd, 0, 0)
    out.push({ canvas: c, x: px, y: py, w: pw, h: ph, bbox: g.bbox, kids: g.kids.length, pageW: W, pageH: H })
  }
  return { layers: out, pageW: W, pageH: H }
}
