// 骨匠 OSSA — SVG 导入：每个图形 → 骨骼 + 插槽 + 贴图区域（beta）
import { imageFromBlob } from './assets.js'

const NS = 'http://www.w3.org/2000/svg'

const XLINK = 'http://www.w3.org/1999/xlink'
const XML = 'http://www.w3.org/XML/1998/namespace'
const DRAWABLE = new Set('svg g path rect circle ellipse polygon polyline line image text use'.split(' '))
const STATIC_ELEMENTS = new Set([
  ...DRAWABLE,
  ...'a defs symbol tspan textPath clipPath mask pattern linearGradient radialGradient stop marker filter'.split(' '),
  ...'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence'.split(' '),
])
const PAINT = new Set([
  ...'color fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity visibility display paint-order vector-effect'.split(' '),
  ...'clip-path clip-rule mask filter marker-start marker-mid marker-end stop-color stop-opacity flood-color flood-opacity lighting-color color-interpolation color-interpolation-filters'.split(' '),
  ...'font-family font-size font-style font-weight font-stretch text-anchor dominant-baseline alignment-baseline baseline-shift direction writing-mode letter-spacing word-spacing text-decoration shape-rendering text-rendering image-rendering'.split(' '),
])
const GEOMETRY = new Set([
  ...'viewBox preserveAspectRatio transform x y x1 x2 y1 y2 cx cy fx fy fr r rx ry width height d points pathLength dx dy rotate textLength lengthAdjust startOffset'.split(' '),
  ...'gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits markerWidth markerHeight markerUnits orient refX refY offset'.split(' '),
  ...'filterUnits primitiveUnits in in2 result type values mode operator k1 k2 k3 k4 kernelMatrix order divisor bias targetX targetY edgeMode kernelUnitLength preserveAlpha surfaceScale diffuseConstant specularConstant specularExponent scale xChannelSelector yChannelSelector stdDeviation radius baseFrequency numOctaves seed stitchTiles tableValues slope intercept amplitude exponent azimuth elevation pointsAtX pointsAtY pointsAtZ limitingConeAngle z'.split(' '),
])
const FRAGMENT_HREF = new Set(['use', 'textPath', 'linearGradient', 'radialGradient', 'pattern', 'feImage'])
const RASTER_HREF = /^data:image\/(?:png|jpeg|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i
let svgSequence = 0

function fragment(value, ids) {
  return value.startsWith('#') && ids.has(value.slice(1)) ? '#' + ids.get(value.slice(1)) : null
}

function paintValue(value, ids) {
  // CSS escapes, custom properties and substitutions are unnecessary for static artwork.
  if (/\\|\b(?:var|attr|env)\s*\(|\/\*/i.test(value)) return null
  if (!/\burl\s*\(/i.test(value)) return value
  const match = /^url\(\s*(?:(['"])(#[^'"()\s]+)\1|(#[^'"()\s]+))\s*\)\s*([^()]*)$/i.exec(value.trim())
  const ref = match && fragment(match[2] || match[3], ids)
  return ref ? ('url(' + ref + ') ' + match[4]).trimEnd() : null
}

function copyPaint(style, target, ids) {
  if (!style) return
  for (const key of style) {
    if (!PAINT.has(key)) continue
    const value = paintValue(style.getPropertyValue(key), ids)
    if (value != null) target.setProperty(key, value, style.getPropertyPriority(key))
  }
}

export function sanitizedSvg(text) {
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = parsed.documentElement
  const allowed = (node) => STATIC_ELEMENTS.has(node.localName) && (node.namespaceURI === NS || !node.namespaceURI)
  if (parsed.querySelector('parsererror') || root.localName !== 'svg' || !allowed(root)) throw new Error('SVG 解析失败')

  const ids = new Map()
  const prefix = 'ossa-svg-' + ++svgSequence + '-'
  const collectIds = (node) => {
    if (!allowed(node)) return
    const id = node.getAttribute('id')
    if (id && !ids.has(id)) ids.set(id, prefix + ids.size)
    for (const child of node.children) collectIds(child)
  }
  collectIds(root)

  // Read ordinary style rules while detached, then inline only approved paint properties.
  const rules = []
  if (typeof CSSStyleSheet === 'function') {
    for (const style of root.querySelectorAll('style')) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(style.textContent)
      for (const rule of sheet.cssRules) {
        if (rule.type === 1 && /^[\w\s.#,>+~*-]+$/u.test(rule.selectorText)) rules.push(rule)
      }
    }
  }
  const sourceLabels = new WeakMap()
  const usedIds = new Set()
  const copy = (node) => {
    const tag = node.localName === 'a' ? 'g' : node.localName
    const safe = document.createElementNS(NS, tag)
    const originalId = node.getAttribute('id')
    if (originalId && !usedIds.has(originalId)) {
      safe.setAttribute('id', ids.get(originalId))
      usedIds.add(originalId)
    }
    sourceLabels.set(safe, originalId || node.getAttribute('inkscape:label') || '')
    for (const attr of node.attributes) {
      if ((attr.namespaceURI === XLINK || !attr.namespaceURI) && attr.localName === 'href') {
        if ((tag === 'image' || tag === 'feImage') && RASTER_HREF.test(attr.value)) safe.setAttribute('href', attr.value)
        else if (FRAGMENT_HREF.has(tag)) {
          const ref = fragment(attr.value.trim(), ids)
          if (ref) safe.setAttribute('href', ref)
        }
      } else if (attr.namespaceURI === XML && attr.localName === 'space') {
        safe.setAttributeNS(XML, 'xml:space', attr.value === 'preserve' ? 'preserve' : 'default')
      } else if (!attr.namespaceURI && GEOMETRY.has(attr.name)) {
        safe.setAttribute(attr.name, attr.value)
      } else if (!attr.namespaceURI && PAINT.has(attr.name)) {
        const value = paintValue(attr.value, ids)
        if (value != null) safe.setAttribute(attr.name, value)
      }
    }
    for (const rule of rules) if (node.matches(rule.selectorText)) copyPaint(rule.style, safe.style, ids)
    copyPaint(node.style, safe.style, ids)
    for (const child of node.childNodes) {
      if (child.nodeType === 1 && allowed(child)) safe.appendChild(copy(child))
      else if (child.nodeType === 3 || child.nodeType === 4) safe.appendChild(document.createTextNode(child.textContent))
    }
    return safe
  }
  return { svg: copy(root), sourceLabels }
}

function attachDefs(svg, element, layer) {
  for (const defs of svg.querySelectorAll('defs')) {
    if (element.contains(defs) || defs.parentElement.closest('defs')) continue
    layer.appendChild(defs.cloneNode(true))
  }
}

function detachedLayer(svg, element, viewBox, width, height) {
  const layer = document.createElementNS(NS, 'svg')
  layer.setAttribute('viewBox', viewBox)
  layer.setAttribute('width', String(width))
  layer.setAttribute('height', String(height))
  attachDefs(svg, element, layer)
  let branch = element.cloneNode(true)
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const wrapper = document.createElementNS(NS, 'g')
    for (const attr of parent.attributes) {
      if (PAINT.has(attr.name) || attr.name === 'transform' || attr.name === 'style') wrapper.setAttribute(attr.name, attr.value)
    }
    wrapper.appendChild(branch)
    branch = wrapper
    if (parent === svg) break
  }
  const content = document.createElementNS(NS, 'g')
  content.appendChild(branch)
  layer.appendChild(content)
  return { layer, content }
}

function measuredBounds(host, svg, element, viewBox, width, height) {
  const { layer, content } = detachedLayer(svg, element, viewBox, width, height)
  host.appendChild(layer)
  try { return content.getBBox() } catch { return null } finally { layer.remove() }
}


export async function importSvg(text, name, assets, opts = {}) {
  const { svg, sourceLabels } = sanitizedSvg(text)
  const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number)
  const W = vb.length === 4 ? vb[2] : parseFloat(svg.getAttribute('width')) || 300
  const H = vb.length === 4 ? vb[3] : parseFloat(svg.getAttribute('height')) || 300
  const vbX = vb.length === 4 ? vb[0] : 0
  const vbY = vb.length === 4 ? vb[1] : 0

  const doc = opts.merge || {
    skeleton: { spine: '3.8.75', width: W, height: H, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
    __source: 'svg',
  }
  const els = []
  const walk = (node, parentName) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase()
      if (tag === 'g' || tag === 'svg') {
        const bname = sourceLabels.get(child) || 'group'
        const gb = addBone(doc, bname, parentName)
        walk(child, gb)
      } else if (['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'image', 'text', 'use'].includes(tag)) {
        els.push({ el: child, parent: parentName })
      }
    }
  }
  walk(svg, 'root')

  // 逐个栅格化
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden'
  const sandbox = host.attachShadow({ mode: 'closed' })
  document.body.appendChild(host)
  try {
    let i = 0
    for (const { el, parent } of els) {
      const bbox = measuredBounds(sandbox, svg, el, `${vbX} ${vbY} ${W} ${H}`, W, H)
      if (!bbox || !(bbox.width > 0.01) || !(bbox.height > 0.01)) continue
      const pad = 2
      const bw = Math.max(1, Math.ceil(bbox.width + pad * 2))
      const bh = Math.max(1, Math.ceil(bbox.height + pad * 2))
      const { layer } = detachedLayer(svg, el, `${bbox.x - pad} ${bbox.y - pad} ${bw} ${bh}`, bw, bh)
      const svgText = new XMLSerializer().serializeToString(layer)
      const blob = new Blob([svgText], { type: 'image/svg+xml' })
      let png
      try {
        const img = await imageFromBlob(blob)
        const canvas = document.createElement('canvas')
        canvas.width = bw
        canvas.height = bh
        canvas.getContext('2d').drawImage(img.image, 0, 0, bw, bh)
        const pngBlob = await new Promise((res) => canvas.toBlob(res, 'image/png'))
        png = await imageFromBlob(pngBlob)
      } catch (e) {
        console.warn('SVG 栅格化失败', el.getAttribute('id'), e)
        continue
      }
      const key = `${name}_${i++}`
      assets.addImage(key, { image: png.image, width: bw, height: bh })
      const bname = addBone(doc, (sourceLabels.get(el) || el.tagName.toLowerCase()) + '_' + i, parent)
      const bone = doc.bones.find((b) => b.name === bname)
      // 元素在 svg 坐标系里的中心 → 骨架坐标（y 翻转）
      bone.x = (bbox.x + bbox.width / 2) - W / 2
      bone.y = H / 2 - (bbox.y + bbox.height / 2)
      const slotName = uniqueSlot(doc, key)
      const attName = key
      doc.slots.push({ name: slotName, bone: bname, attachment: attName, color: 'ffffffff' })
      doc.skins[0].attachments[slotName] = {
        [attName]: { type: 'region', path: key, x: 0, y: 0, width: bw, height: bh },
      }
    }
  } finally {
    host.remove()
  }
  if (!doc.animations.imported) {
    doc.animations.imported = { duration: 1, bones: {}, slots: {} }
  }
  return doc
}

/** 整张 SVG → 一张位图（默认用；不做拆分，方便导出位图/PSD/工程） */
export async function importSvgAsImage(text, name, assets, opts = {}) {
  const outer = new DOMParser().parseFromString(text, 'image/svg+xml')
  if (outer.querySelector('parsererror')) throw new Error('SVG 解析失败')
  const svg = outer.documentElement
  const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number)
  const W = vb.length === 4 ? vb[2] : parseFloat(svg.getAttribute('width')) || 300
  const H = vb.length === 4 ? vb[3] : parseFloat(svg.getAttribute('height')) || 300
  const maxSide = 4096
  let scale = opts.scale || 2
  scale = Math.min(scale, maxSide / Math.max(W, H))
  if (!(scale > 0.05)) scale = 1
  const cw = Math.max(1, Math.round(W * scale))
  const ch = Math.max(1, Math.round(H * scale))
  const blob = new Blob([text], { type: 'image/svg+xml' })
  const img = await imageFromBlob(blob)
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img.image, 0, 0, cw, ch)
  const png = await new Promise((res) => canvas.toBlob(res, 'image/png'))
  const raster = await imageFromBlob(png)
  const key = String(name || 'svg').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40) || 'svg'
  assets.addImage(key, { image: raster.image, width: cw, height: ch })
  return {
    skeleton: { spine: '3.8.75', width: cw, height: ch, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [{ name: 'image', bone: 'root', attachment: key }],
    skins: [{ name: 'default', attachments: { image: { [key]: { type: 'region', path: key, x: 0, y: 0, width: cw, height: ch } } } }],
    animations: { imported: { duration: 1, bones: {}, slots: {} } },
    drawOrder: ['image'],
    __source: 'svg',
  }
}

/** 按组导入：每层（CorelDRAW 的组/对象）一张图 + 一根骨骼 */
export async function importSvgAsGroups(text, name, assets) {
  const { svg, sourceLabels } = sanitizedSvg(text)
  const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number)
  const W = vb.length === 4 ? vb[2] : parseFloat(svg.getAttribute('width')) || 300
  const H = vb.length === 4 ? vb[3] : parseFloat(svg.getAttribute('height')) || 300
  const vbX = vb.length === 4 ? vb[0] : 0
  const vbY = vb.length === 4 ? vb[1] : 0
  let container = svg
  for (const child of Array.from(svg.children)) {
    if (child.tagName.toLowerCase() === 'g' && /layer/i.test(sourceLabels.get(child) || '')) { container = child; break }
  }
  const items = Array.from(container.children).filter((el) => DRAWABLE.has(el.localName))
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden'
  const sandbox = host.attachShadow({ mode: 'closed' })
  document.body.appendChild(host)
  const doc = {
    skeleton: { spine: '3.8.75', width: W, height: H, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: { imported: { duration: 1, bones: {}, slots: {} } },
    drawOrder: [],
    __source: 'svg',
  }
  try {
    let i = 0
    for (const el of items) {
      const bbox = measuredBounds(sandbox, svg, el, `${vbX} ${vbY} ${W} ${H}`, W, H)
      if (!bbox || !(bbox.width > 0.01) || !(bbox.height > 0.01)) continue
      const pad = 2
      const bw = Math.max(1, Math.ceil(bbox.width + pad * 2))
      const bh = Math.max(1, Math.ceil(bbox.height + pad * 2))
      const { layer } = detachedLayer(svg, el, `${bbox.x - pad} ${bbox.y - pad} ${bw} ${bh}`, bw, bh)
      const svgText = new XMLSerializer().serializeToString(layer)
      let png
      try {
        const img = await imageFromBlob(new Blob([svgText], { type: 'image/svg+xml' }))
        const canvas = document.createElement('canvas')
        canvas.width = bw
        canvas.height = bh
        canvas.getContext('2d').drawImage(img.image, 0, 0, bw, bh)
        png = await imageFromBlob(await new Promise((r) => canvas.toBlob(r, 'image/png')))
      } catch (e) { continue }
      const key = `${name}_${i++}`
      assets.addImage(key, { image: png.image, width: bw, height: bh })
      const bname = `group_${i}`
      doc.bones.push({ name: bname, parent: 'root', x: (bbox.x + bbox.width / 2) - W / 2, y: H / 2 - (bbox.y + bbox.height / 2) })
      const sname = `layer_${i}`
      doc.slots.push({ name: sname, bone: bname, attachment: key })
      doc.skins[0].attachments[sname] = { [key]: { type: 'region', path: key, x: 0, y: 0, width: bw, height: bh } }
      doc.drawOrder.push(sname)
    }
  } finally {
    host.remove()
  }
  return doc
}

function addBone(doc, base, parent) {
  const names = new Set(doc.bones.map((b) => b.name))
  let n = String(base || 'bone').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  let i = 1
  let out = n
  while (names.has(out)) out = n + '_' + i++
  doc.bones.push({ name: out, parent: parent || 'root' })
  return out
}

function uniqueSlot(doc, base) {
  const used = new Set(doc.slots.map((s) => s.name))
  let n = String(base || 'slot')
  let i = 1
  let out = n
  while (used.has(out)) out = n + '_' + i++
  return out
}
