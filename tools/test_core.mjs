// 核心冒烟测试（Node）：导入 Spine JSON → 构建骨架 → 采样动画 → 导出 → 再导入
import fs from 'node:fs'
import path from 'node:path'
import { normalizeDoc, serializeDoc, animationDuration } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'

const [file, option, outputDir, ...extra] = process.argv.slice(2)
if (!file || extra.length || (option != null && (option !== '--out-dir' || !outputDir))) {
  console.error('用法: node tools/test_core.mjs <skeleton.json> [--out-dir <目录>]')
  process.exit(1)
}
const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
const doc = normalizeDoc(raw)
const skel = new Skeleton(doc)

console.log('骨骼', skel.bones.length, '插槽', skel.slots.length, '皮肤', [...skel.skins.keys()].join(','), '动画', Object.keys(skel.animations).length)
console.log('动画列表', Object.keys(skel.animations).map((n) => `${n}:${animationDuration(skel.animations[n]).toFixed(2)}`).join(' '))

let bad = 0
function checkBBox(name, verts) {
  if (!verts || !verts.length) return
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9
  for (let i = 0; i < verts.length; i += 2) {
    if (!Number.isFinite(verts[i]) || !Number.isFinite(verts[i + 1])) { bad++; return }
    minx = Math.min(minx, verts[i]); maxx = Math.max(maxx, verts[i])
    miny = Math.min(miny, verts[i + 1]); maxy = Math.max(maxy, verts[i + 1])
  }
  return { minx, maxx, miny, maxy }
}

for (const slot of skel.slots) {
  const att = skel.currentAttachment(slot)
  if (!att) continue
  const v = skel.computeWorldVertices(slot, att, null)
  const bb = checkBBox(att.__name || slot.attachmentName, v)
  if (bb) console.log(`  ${slot.name}/${att.__name || slot.attachmentName} ${att.type} bbox ${bb.minx.toFixed(1)},${bb.miny.toFixed(1)} .. ${bb.maxx.toFixed(1)},${bb.maxy.toFixed(1)}`)
}

// 采样每个动画
for (const name of Object.keys(skel.animations)) {
  const dur = animationDuration(skel.animations[name])
  for (const t of [0, dur * 0.33, dur * 0.66, dur]) {
    skel.applyAnimationAtTime(name, t)
    for (const slot of skel.slots) {
      const att = skel.currentAttachment(slot)
      if (!att) continue
      const v = skel.computeWorldVertices(slot, att, slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null)
      if (v) checkBBox('', v)
    }
  }
}
console.log('NaN 检查:', bad === 0 ? '通过' : `${bad} 个坏顶点`)

// 导出再导入
skel.resetPose() // 采样循环停在某个动画末帧，插槽/附件状态可能还停在被隐藏的帧上，先回到 setup 再比对
if (outputDir) fs.mkdirSync(outputDir, { recursive: true })
for (const [label, version] of [['3.8', '3.8.75'], ['4.2', '4.2.0']]) {
  const serialized = JSON.stringify(serializeDoc(doc, { version }), null, 1)
  if (outputDir) {
    const output = path.join(outputDir, path.parse(file).name + '-roundtrip-' + label + '.json')
    fs.writeFileSync(output, serialized)
    console.log('输出:', output)
  }
  const d2 = normalizeDoc(JSON.parse(serialized))
  const s2 = new Skeleton(d2)
  let diff = 0
  for (const slot of skel.slots) {
    const a1 = skel.currentAttachment(slot)
    const s2slot = s2.slotByName.get(slot.name)
    const a2 = s2slot && s2.currentAttachment(s2slot)
    if (!a1 || !a2) { if (!!a1 !== !!a2) diff++; continue }
    if ((a1.bones ? a1.bones.length : 0) !== (a2.bones ? a2.bones.length : 0)) diff++
    if ((a1.vertices || []).length !== (a2.vertices || []).length) diff++
    if ((a1.triangles || []).length !== (a2.triangles || []).length) diff++
  }
  console.log(`往返 ${label}: 骨骼 ${s2.bones.length}/${skel.bones.length} 插槽 ${s2.slots.length}/${skel.slots.length} 动画 ${Object.keys(s2.animations).length}/${Object.keys(skel.animations).length} 差异 ${diff}`)
}
