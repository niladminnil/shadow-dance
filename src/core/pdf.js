// 骨匠 OSSA — 原生 PDF / AI 矢量解析（最小实现）
// 思路：扫描 PDF 对象 → 找第一页 → 解压内容流 → 解释路径/颜色/变换 → 输出 SVG 字符串（交给 SVG 导入）
// 支持：FlateDecode、路径（m/l/c/v/y/re）、填充/描边、灰度/RGB/CMYK、q/Q/cm
// AI：页面内容流常常只有几张图/几行字，真正的矢量在 PieceInfo → AIPrivateData 的 PostScript 里；
//     这里会跟进去解压，交给 core/postscript.js 解释。
// 不支持：文字、Form XObject 递归、渐变（会被忽略）

import { postscriptToSvg } from './postscript.js'

function latin1(bytes) {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return s
}

async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前环境不支持解压 PDF 流')
  const ds = new DecompressionStream('deflate')
  const stream = new Blob([bytes]).stream().pipeThrough(ds)
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

function findObjects(str) {
  const objs = new Map()
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  let m
  while ((m = re.exec(str))) {
    const num = +m[1]
    const start = m.index + m[0].length
    const end = str.indexOf('endobj', start)
    if (end < 0) continue
    const body = str.slice(start, end)
    const si = body.indexOf('stream')
    let dict = body
    let streamStart = -1, streamEnd = -1
    if (si >= 0) {
      dict = body.slice(0, si)
      let s0 = start + si + 6
      if (str[s0] === '\r') s0++
      if (str[s0] === '\n') s0++
      streamStart = s0
      const e = str.indexOf('endstream', s0)
      streamEnd = e >= 0 ? e : end
    }
    objs.set(num, { dict, streamStart, streamEnd })
  }
  return objs
}

function dictGet(dict, key) {
  const i = dict.indexOf('/' + key)
  if (i < 0) return null
  return dict.slice(i + key.length + 1, i + key.length + 80)
}

/** 解析 /Filter，既支持单个名字也支持 [ /A /B ] 数组 */
function filterNames(dict) {
  const raw = dictGet(dict, 'Filter')
  if (!raw) return []
  const arr = raw.match(/\[([^\]]*)\]/)
  const src = arr ? arr[1] : raw
  return (src.match(/\/[A-Za-z0-9]+/g) || []).map((s) => s.slice(1))
}

function asciiHex(data) {
  let s = ''
  for (let i = 0; i < data.length; i++) {
    const c = data[i]
    if (c === 0x3e) break // >
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) continue
    s += String.fromCharCode(c)
  }
  if (s.length % 2) s += '0'
  const out = new Uint8Array(s.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16) || 0
  return out
}

function ascii85(data) {
  const out = []
  let group = []
  const flush = (n) => {
    let v = 0
    for (let i = 0; i < 5; i++) v = v * 85 + (i < group.length ? group[i] : 84)
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
    for (let i = 0; i < n; i++) out.push(bytes[i])
    group = []
  }
  for (let i = 0; i < data.length; i++) {
    const c = data[i]
    if (c === 0x7e) break // ~>
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) continue
    if (c === 0x7a && group.length === 0) { out.push(0, 0, 0, 0); continue } // z
    group.push(c - 33)
    if (group.length === 5) flush(4)
  }
  if (group.length) flush(group.length - 1)
  return new Uint8Array(out)
}

async function decodeStream(str, bytes, obj) {
  const dict = obj.dict
  let data = bytes.subarray(obj.streamStart, obj.streamEnd)
  for (const name of filterNames(dict)) {
    if (name === 'ASCIIHexDecode' || name === 'AHx') data = asciiHex(data)
    else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data)
    else if (name === 'FlateDecode' || name === 'Fl') {
      // 去掉 stream 末尾的换行/空白，DecompressionStream 不接受尾随字节
      let end = data.length
      while (end > 0 && (data[end - 1] === 10 || data[end - 1] === 13 || data[end - 1] === 32)) end--
      data = await inflate(data.subarray(0, end))
    } else if (name === 'DCTDecode' || name === 'JPXDecode' || name === 'CCITTFaxDecode' || name === 'JBIG2Decode') {
      break // 图像编码，别当文本解
    }
  }
  return latin1(data)
}

function toBase64(u8) {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk))
  return btoa(s)
}

async function decodePdfImage(obj, bytes) {
  const dict = obj.dict
  if (!/\/Subtype\s*\/Image/.test(dict)) return null
  const wn = (dictGet(dict, 'Width') || '').match(/-?\d+/)
  const hn = (dictGet(dict, 'Height') || '').match(/-?\d+/)
  const w = wn ? Math.abs(+wn[0]) : 0
  const h = hn ? Math.abs(+hn[0]) : 0
  if (!w || !h) return null
  const filter = dictGet(dict, 'Filter') || ''
  let data = bytes.subarray(obj.streamStart, obj.streamEnd)
  let end = data.length
  while (end > 0 && (data[end - 1] === 10 || data[end - 1] === 13 || data[end - 1] === 32)) end--
  data = data.subarray(0, end)
  if (/DCTDecode/.test(filter)) {
    return { href: 'data:image/jpeg;base64,' + toBase64(data), w, h }
  }
  if (/FlateDecode/.test(filter)) {
    if (/Predictor/.test(dictGet(dict, 'DecodeParms') || '')) return null // PNG 预测器暂不支持
    let raw
    try { raw = await inflate(data) } catch { return null }
    const cs = dictGet(dict, 'ColorSpace') || ''
    const gray = /DeviceGray/.test(cs)
    const ch = gray ? 1 : 3
    if (raw.length < w * h * ch) return null
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const ctx = c.getContext('2d')
    const img = ctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      const r = raw[i * ch]
      img.data[i * 4] = r
      img.data[i * 4 + 1] = gray ? r : raw[i * ch + 1]
      img.data[i * 4 + 2] = gray ? r : raw[i * ch + 2]
      img.data[i * 4 + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    return { href: c.toDataURL('image/png'), w, h }
  }
  return null
}

function imageXObjectNames(objs, pageDict) {
  const names = new Map()
  let resText = dictGet(pageDict, 'Resources')
  if (!resText) return names
  const ref = resText.match(/^\s*(\d+)\s+\d+\s+R/)
  if (ref) {
    const o = objs.get(+ref[1])
    if (o) resText = o.dict
  }
  const xi = resText.indexOf('/XObject')
  if (xi < 0) return names
  let sub = resText.slice(xi + 8)
  const refX = sub.match(/^\s*(\d+)\s+\d+\s+R/)
  if (refX) {
    const o = objs.get(+refX[1])
    if (o) sub = o.dict
  }
  const open = sub.indexOf('<<')
  if (open < 0) return names
  // 取到匹配的 >>
  let depth = 0, i = open, end = -1
  while (i < sub.length) {
    if (sub[i] === '<' && sub[i + 1] === '<') { depth++; i += 2; continue }
    if (sub[i] === '>' && sub[i + 1] === '>') { depth--; i += 2; if (!depth) { end = i; break } continue }
    i++
  }
  if (end < 0) return names
  const body = sub.slice(open + 2, end - 2)
  const re = /\/([A-Za-z0-9#._-]+)\s+(\d+)\s+\d+\s+R/g
  let m
  while ((m = re.exec(body))) names.set(m[1], +m[2])
  return names
}

async function decodePageImages(objs, bytes, pageDict) {
  const out = new Map()
  for (const [name, num] of imageXObjectNames(objs, pageDict)) {
    const o = objs.get(num)
    if (!o || o.streamStart < 0) continue
    try {
      const img = await decodePdfImage(o, bytes)
      if (img) out.set(name, img)
    } catch { /* 单张图片失败不影响整体 */ }
  }
  return out
}

/**
 * 从 AI 容器里取出 AIPrivateData 的 PostScript。
 * 位置不固定：可能在页面字典的 /PieceInfo，也可能在独立的 /Private 对象里，
 * 所以直接在全文里找 /AIPrivateData(N) 引用，解压后挑最大的一段 %!PS。
 */
async function aiPrivatePostScript(str, bytes, objs) {
  const seen = new Set()
  const cands = []
  const re = /\/AIPrivateData\d*\s+(\d+)\s+\d+\s+R/g
  let m
  while ((m = re.exec(str))) {
    const num = +m[1]
    if (seen.has(num)) continue
    seen.add(num)
    const o = objs.get(num)
    if (!o || o.streamStart < 0) continue
    try {
      const text = await decodeStream(str, bytes, o)
      if (text && text.length > 200) cands.push(text)
    } catch { /* 单个块失败就换下一个 */ }
  }
  if (!cands.length) return ''
  // AIPrivateData 有多块时，正文（含 moveto/fill）往往在最大的一块
  cands.sort((a, b) => b.length - a.length)
  return cands.find((t) => t.includes('%!PS')) || cands[0]
}

function mul(a, b) {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ]
}
function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] }

function parseContent(s, pageH, imageMap) {
  const paths = []
  const images = []
  let ctm = [1, 0, 0, 1, 0, 0]
  let stack = []
  let fill = '#000000', stroke = '#000000', lw = 1
  let path = []
  let cur = null
  let x0 = 0, y0 = 0
  let op = []
  let i = 0

  const num = (v) => (v == null ? 0 : Number(v))
  const toSvg = ([x, y]) => `${(x).toFixed(2)},${(pageH - y).toFixed(2)}`

  const flush = (paintOp) => {
    if (!path.length) { path = []; return }
    const d = path.map((sp) => {
      const pts = sp.cmds
      let s2 = ''
      for (const c of pts) {
        if (c[0] === 'M') s2 += `M${toSvg(c[1])} `
        else if (c[0] === 'L') s2 += `L${toSvg(c[1])} `
        else if (c[0] === 'C') s2 += `C${toSvg(c[1])} ${toSvg(c[2])} ${toSvg(c[3])} `
      }
      if (sp.closed) s2 += 'Z '
      return s2
    }).join('')
    const isStroke = paintOp === 'S' || paintOp === 's' || paintOp === 'B' || paintOp === 'B*' || paintOp === 'b' || paintOp === 'b*'
    const isFill = paintOp === 'f' || paintOp === 'F' || paintOp === 'f*' || paintOp === 'B' || paintOp === 'B*' || paintOp === 'b' || paintOp === 'b*'
    if (isFill || isStroke) {
      paths.push({
        d,
        fill: isFill ? fill : 'none',
        stroke: isStroke ? stroke : 'none',
        lw: Math.max(0.2, lw * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1),
        evenodd: paintOp === 'f*' || paintOp === 'B*' || paintOp === 'b*',
      })
    }
    path = []
  }

  const parseColor = (n, args, isStroke) => {
    if (n === 1) { const g = Math.round(num(args[0]) * 255); const c = `rgb(${g},${g},${g})`; isStroke ? (stroke = c) : (fill = c) }
    else if (n === 3) { const c = `rgb(${Math.round(num(args[0]) * 255)},${Math.round(num(args[1]) * 255)},${Math.round(num(args[2]) * 255)})`; isStroke ? (stroke = c) : (fill = c) }
    else if (n === 4) {
      const [cc, m, y, k] = args.map(num)
      const r = Math.round(255 * (1 - cc) * (1 - k))
      const g = Math.round(255 * (1 - m) * (1 - k))
      const b = Math.round(255 * (1 - y) * (1 - k))
      const c = `rgb(${r},${g},${b})`
      isStroke ? (stroke = c) : (fill = c)
    }
  }

  const readToken = () => {
    while (i < s.length) {
      const ch = s[i]
      if (ch === '%') { while (i < s.length && s[i] !== '\n') i++; continue }
      if (ch <= ' ') { i++; continue }
      break
    }
    if (i >= s.length) return null
    const ch = s[i]
    if (ch === '/') {
      i++
      let name = ''
      while (i < s.length && !/[\s\/\[\]<>()%]/.test(s[i])) name += s[i++]
      return { t: 'name', v: name }
    }
    if (ch === '[') {
      i++
      const arr = []
      while (i < s.length && s[i] !== ']') {
        const tok = readToken()
        if (!tok) break
        if (tok.t === 'num') arr.push(tok.v)
        else if (tok.t === 'name') arr.push(tok.v)
      }
      i++
      return { t: 'array', v: arr }
    }
    if (ch === '(') {
      let depth = 1, str = ''
      i++
      while (i < s.length && depth > 0) {
        const c = s[i++]
        if (c === '\\') { str += s[i++] || ''; continue }
        if (c === '(') depth++
        else if (c === ')') { depth--; if (!depth) break }
        str += c
      }
      return { t: 'string', v: str }
    }
    if (ch === '<' && s[i + 1] === '<') {
      i += 2
      let depth = 1
      const start = i
      while (i < s.length && depth > 0) {
        if (s[i] === '<' && s[i + 1] === '<') { depth++; i += 2; continue }
        if (s[i] === '>' && s[i + 1] === '>') { depth--; i += 2; continue }
        i++
      }
      return { t: 'dict', v: s.slice(start, i - 2) }
    }
    if (ch === '<') {
      i++
      let hex = ''
      while (i < s.length && s[i] !== '>') hex += s[i++]
      i++
      return { t: 'string', v: hex }
    }
    if (/[+\-.\d]/.test(ch)) {
      let n = ''
      while (i < s.length && /[+\-.\d]/.test(s[i])) n += s[i++]
      return { t: 'num', v: parseFloat(n) }
    }
    let word = ''
    while (i < s.length && !/[\s\/\[\]<>()%]/.test(s[i])) word += s[i++]
    if (!word) { i++; return readToken() }
    return { t: 'op', v: word }
  }

  let tok
  while ((tok = readToken())) {
    if (tok.t === 'op') {
      const o = tok.v
      if (o === 'q') stack.push({ ctm: ctm.slice(), fill, stroke, lw })
      else if (o === 'Q') { const s2 = stack.pop(); if (s2) ({ ctm, fill, stroke, lw } = s2) }
      else if (o === 'cm' && op.length >= 6) ctm = mul(op.slice(-6), ctm)
      else if (o === 'w' && op.length) lw = num(op[op.length - 1])
      else if (o === 'rg' || o === 'RG') parseColor(3, op.slice(-3), o === 'RG')
      else if (o === 'g' || o === 'G') parseColor(1, op.slice(-1), o === 'G')
      else if (o === 'k' || o === 'K') parseColor(4, op.slice(-4), o === 'K')
      else if (o === 'm' && op.length >= 2) {
        const p = apply(ctm, num(op[op.length - 2]), num(op[op.length - 1]))
        cur = { cmds: [['M', p]], closed: false }
        path.push(cur)
        x0 = p[0]; y0 = p[1]
      } else if (o === 'l' && op.length >= 2 && cur) {
        const p = apply(ctm, num(op[op.length - 2]), num(op[op.length - 1]))
        cur.cmds.push(['L', p])
      } else if (o === 'c' && op.length >= 6 && cur) {
        const p1 = apply(ctm, num(op[op.length - 6]), num(op[op.length - 5]))
        const p2 = apply(ctm, num(op[op.length - 4]), num(op[op.length - 3]))
        const p3 = apply(ctm, num(op[op.length - 2]), num(op[op.length - 1]))
        cur.cmds.push(['C', p1, p2, p3])
      } else if (o === 'h' && cur) cur.closed = true
      else if (o === 're' && op.length >= 4) {
        const x = num(op[op.length - 4]), y = num(op[op.length - 3])
        const w = num(op[op.length - 2]), h = num(op[op.length - 1])
        const p1 = apply(ctm, x, y), p2 = apply(ctm, x + w, y), p3 = apply(ctm, x + w, y + h), p4 = apply(ctm, x, y + h)
        const sp = { cmds: [['M', p1], ['L', p2], ['L', p3], ['L', p4]], closed: true }
        path.push(sp)
      } else if (o === 'Do' && op.length && imageMap && imageMap.has(String(op[op.length - 1]))) {
        const nm = String(op[op.length - 1])
        const im = imageMap.get(nm)
        // 单位正方形经 CTM 变换；只处理轴对齐的放置（旋转图片暂跳过）
        if (Math.abs(ctm[1]) < 1e-6 && Math.abs(ctm[2]) < 1e-6) {
          const p0 = apply(ctm, 0, 0), p1 = apply(ctm, 1, 0), p3 = apply(ctm, 0, 1)
          const x = Math.min(p0[0], p1[0])
          const yTop = Math.max(p0[1], p3[1])
          const w = Math.abs(p1[0] - p0[0])
          const h = Math.abs(p3[1] - p0[1])
          if (w > 0.5 && h > 0.5) images.push({ x, y: pageH - yTop, w, h, href: im.href })
        }
      } else if (o === 'S' || o === 's' || o === 'f' || o === 'F' || o === 'f*' || o === 'B' || o === 'B*' || o === 'b' || o === 'b*' || o === 'n') {
        if (o === 's' || o === 'b' || o === 'b*') { if (cur) cur.closed = true }
        flush(o === 'n' ? '' : o)
      }
      op = []
    } else if (tok.t === 'array' || tok.t === 'dict' || tok.t === 'string') {
      op.push(tok.v)
    } else op.push(tok.v)
  }
  return { paths, images }
}

/**
 * 只取 AI 容器里的 PostScript（调试/测试用）
 * @param {Uint8Array} bytes
 */
export async function aiPostScriptOf(bytes) {
  const str = latin1(bytes)
  if (!str.startsWith('%PDF')) return ''
  return await aiPrivatePostScript(str, bytes, findObjects(str))
}

/** 解析 PDF/AI 字节，返回 {svg, width, height, paths} */
export async function pdfToSvg(bytes) {
  const str = latin1(bytes)
  if (!str.startsWith('%PDF')) throw new Error('不是 PDF/AI 文件（缺少 %PDF 头）')
  const objs = findObjects(str)
  if (!objs.size) throw new Error('没有解析到 PDF 对象')
  // 找第一个 Page
  let pageObj = null, pageNum = 0
  for (const [num, o] of objs) {
    if (/\/Type\s*\/Page\b/.test(o.dict)) { pageObj = o; pageNum = num; break }
  }
  if (!pageObj) throw new Error('PDF 里没有页面对象')
  const mb = dictGet(pageObj.dict, 'MediaBox') || '[0 0 612 792]'
  const nums = (mb.match(/-?\d+(\.\d+)?/g) || []).map(Number)
  const x0 = nums[0] || 0, y0 = nums[1] || 0, x1 = nums[2] || 612, y1 = nums[3] || 792
  const width = Math.max(1, x1 - x0)
  const height = Math.max(1, y1 - y0)

  // Contents（可能是引用或数组）
  const contentsRaw = dictGet(pageObj.dict, 'Contents') || ''
  const refs = [...contentsRaw.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => +m[1])
  const parts = []
  for (const r of refs) {
    const o = objs.get(r)
    if (!o || o.streamStart < 0) continue
    parts.push(await decodeStream(str, bytes, o))
  }
  if (!parts.length) throw new Error('页面没有可解析的内容流')
  const content = parts.join('\n')
  const imageMap = await decodePageImages(objs, bytes, pageObj.dict)
  const parsed = parseContent(content, y1, imageMap)
  const paths = parsed.paths

  // AI：页面内容流通常只有占位图形，真矢量在 AIPrivateData 的 PostScript 里。
  // 有私有块就优先解释；解释出的路径更多时用它替换页面内容。
  const psText = await aiPrivatePostScript(str, bytes, objs)
  if (psText) {
    try {
      const ps = postscriptToSvg(psText)
      if (ps.paths > paths.length) {
        // AI 的私有 PostScript 可能只描述矢量，页面资源里的位图要补进来；
        // PDF 图像坐标是左上原点，PS 是左下原点，这里按页面高度换算。
        if (parsed.images.length && ps.bbox) {
          const embeds = parsed.images.map((im) => {
            const X = im.x - ps.bbox.x
            const Y = (height - im.y - im.h) - ps.bbox.y
            const svgY = ps.bbox.h - Y - im.h
            return `<image x="${X.toFixed(2)}" y="${svgY.toFixed(2)}" width="${im.w.toFixed(2)}" height="${im.h.toFixed(2)}" preserveAspectRatio="none" href="${im.href}"/>`
          }).join('')
          ps.svg = ps.svg.replace('</svg>', embeds + '</svg>')
          ps.images = (ps.images || 0) + parsed.images.length
        }
        return { ...ps, page: pageNum, images: ps.images || 0 }
      }
    } catch (e) {
      // 私有块存在但解释不出东西：保留原内容流结果；若也没有路径，给出明确提示
      if (!paths.length && !parsed.images.length) {
        throw new Error(`AI 的 AIPrivateData 解析失败：${e.message}`)
      }
    }
  }

  if (!paths.length && !parsed.images.length) throw new Error('内容流里没有解析到矢量路径（可能只有文字）')
  const body = paths.map((p) => {
    const fill = p.fill === 'none' ? 'none' : p.fill
    const stroke = p.stroke === 'none' ? 'none' : p.stroke
    return `<path d="${p.d.trim()}" fill="${fill}"${p.evenodd ? ' fill-rule="evenodd"' : ''} stroke="${stroke}" stroke-width="${p.lw.toFixed(2)}"/>`
  }).join('')
  const imgBody = parsed.images.map((im) => `<image x="${im.x.toFixed(2)}" y="${im.y.toFixed(2)}" width="${im.w.toFixed(2)}" height="${im.h.toFixed(2)}" href="${im.href}"/>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}${imgBody}</svg>`
  return { svg, width, height, paths: paths.length, images: parsed.images.length, page: pageNum }
}
