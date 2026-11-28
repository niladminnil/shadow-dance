// 骨匠 OSSA — Adobe Animate .fla（XFL）导入（beta：位图图层 + 关键帧）
import { Assets, imageFromBlob } from './assets.js'
import { unzip } from './zip.js'

export async function importFla(bytes) {
  const entries = await unzip(bytes)
  const decoder = new TextDecoder()
  let domText = null
  let domName = null
  for (const [name, data] of Object.entries(entries)) {
    if (/(^|\/)DOMDocument\.xml$/i.test(name)) { domText = decoder.decode(data); domName = name; break }
  }
  if (!domText) throw new Error('没有找到 DOMDocument.xml（不是 XFL/FLA？）')
  const dir = domName.replace(/[^/]+$/, '')
  const xml = new DOMParser().parseFromString(domText, 'text/xml')
  if (xml.querySelector('parsererror')) throw new Error('DOMDocument.xml 解析失败')

  const fps = parseFloat(xml.querySelector('DOMDocument')?.getAttribute('frameRate')) || 24
  const W = parseFloat(xml.querySelector('DOMDocument')?.getAttribute('width')) || 400
  const H = parseFloat(xml.querySelector('DOMDocument')?.getAttribute('height')) || 400

  // 图库项
  const library = new Map()
  for (const item of Array.from(xml.querySelectorAll('LIBRARY > DOMBitmapItem, DOMDocument > LIBRARY DOMBitmapItem'))) {
    const href = item.getAttribute('href') || item.getAttribute('name')
    if (href) library.set(item.getAttribute('name'), href)
  }
  for (const item of Array.from(xml.querySelectorAll('DOMBitmapItem'))) {
    const href = item.getAttribute('href') || item.getAttribute('name')
    if (href) library.set(item.getAttribute('name'), href)
  }

  // 图片字节
  const images = new Map()
  for (const [name, data] of Object.entries(entries)) {
    if (!/\.(png|jpe?g|webp)$/i.test(name)) continue
    const base = name.split('/').pop().toLowerCase()
    try {
      const blob = new Blob([data], { type: name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' })
      const img = await imageFromBlob(blob)
      images.set(base, img)
      images.set(name.toLowerCase(), img)
    } catch { /* 忽略 */ }
  }

  const assets = new Assets()
  const doc = {
    skeleton: { spine: '3.8.75', width: W, height: H, fps: Math.round(fps) },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
    __source: 'fla',
  }

  const layers = Array.from(xml.querySelectorAll('DOMLayer'))
  let layerIndex = 0
  const anim = { duration: 0, bones: {}, slots: {} }
  for (const layer of layers) {
    const layerName = layer.getAttribute('name') || 'layer' + layerIndex
    const boneName = uniqueName(doc, layerName)
    doc.bones.push({ name: boneName, parent: 'root' })
    let frameCursor = 0
    let firstKeyForLayer = true
    for (const frame of Array.from(layer.querySelectorAll('DOMFrame'))) {
      const dur = parseInt(frame.getAttribute('duration'), 10) || 1
      const t = frameCursor / fps
      frameCursor += dur
      for (const inst of Array.from(frame.querySelectorAll('DOMBitmapInstance, DOMSymbolInstance'))) {
        const libName = inst.getAttribute('libraryItemName') || ''
        let href = library.get(libName) || libName
        const base = String(href).split('/').pop().toLowerCase()
        const imgRec = images.get(base) || images.get(String(href).toLowerCase())
        if (!imgRec) continue
        const m = inst.querySelector('Matrix')
        const a = m ? parseFloat(m.getAttribute('a')) : 1
        const b = m ? parseFloat(m.getAttribute('b')) : 0
        const c = m ? parseFloat(m.getAttribute('c')) : 0
        const d = m ? parseFloat(m.getAttribute('d')) : 1
        const tx = m ? parseFloat(m.getAttribute('tx')) : 0
        const ty = m ? parseFloat(m.getAttribute('ty')) : 0
        const rot = Math.atan2(b, a) * 180 / Math.PI
        const sx = Math.hypot(a, b) || 1
        const sy = Math.hypot(c, d) || 1
        // 每一层只建一次插槽/附件
        if (firstKeyForLayer) {
          const slotName = uniqueSlotName(doc, layerName)
          const attName = base.replace(/\.[^.]+$/, '')
          assets.addImage(attName, { image: imgRec.image, width: imgRec.width, height: imgRec.height })
          doc.slots.push({ name: slotName, bone: boneName, attachment: attName, color: 'ffffffff' })
          doc.skins[0].attachments[slotName] = {
            [attName]: { type: 'region', path: attName, x: 0, y: 0, width: imgRec.width, height: imgRec.height },
          }
          const bt = (anim.bones[boneName] = anim.bones[boneName] || {})
          push(bt, 'translate', { time: 0, x: tx - W / 2, y: H / 2 - ty })
          push(bt, 'rotate', { time: 0, angle: rot })
          push(bt, 'scale', { time: 0, x: sx, y: sy })
          firstKeyForLayer = false
        } else {
          const bt = (anim.bones[boneName] = anim.bones[boneName] || {})
          push(bt, 'translate', { time: t, x: tx - W / 2, y: H / 2 - ty })
          push(bt, 'rotate', { time: t, angle: rot })
          push(bt, 'scale', { time: t, x: sx, y: sy })
        }
        anim.duration = Math.max(anim.duration, t + dur / fps)
      }
    }
    layerIndex++
  }
  if (anim.duration <= 0) anim.duration = 1
  doc.animations['animation'] = anim
  return { doc, assets }
}

function push(tracks, track, obj) {
  if (!tracks[track]) tracks[track] = []
  if (!tracks[track].some((k) => Math.abs((k.time || 0) - obj.time) < 1e-4)) tracks[track].push(obj)
}

function uniqueName(doc, base) {
  const names = new Set(doc.bones.map((b) => b.name))
  let n = String(base || 'layer').replace(/\s+/g, '_')
  let i = 1
  let out = n
  while (names.has(out)) out = n + '_' + i++
  return out
}

function uniqueSlotName(doc, base) {
  const names = new Set(doc.slots.map((s) => s.name))
  let n = String(base || 'slot').replace(/\s+/g, '_')
  let i = 1
  let out = n
  while (names.has(out)) out = n + '_' + i++
  return out
}
