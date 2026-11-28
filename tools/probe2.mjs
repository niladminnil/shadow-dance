// Decide coordinate space for unweighted mesh vertices by containment in the character bbox.
import fs from 'node:fs'

const D = Math.PI / 180
const cos = (a) => Math.cos(a * D)
const sin = (a) => Math.sin(a * D)

const file = process.argv[2]
const j = JSON.parse(fs.readFileSync(file, 'utf8'))
const byName = new Map()
for (const b of j.bones) {
  const bone = {
    name: b.name, parent: b.parent ? byName.get(b.parent) : null,
    x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0,
    sx: b.scaleX ?? 1, sy: b.scaleY ?? 1, shx: b.shearX || 0, shy: b.shearY || 0,
  }
  const p = bone.parent
  const rotX = bone.rotation + bone.shx, rotY = bone.rotation + 90 + bone.shy
  const la = cos(rotX) * bone.sx, lb = cos(rotY) * bone.sy
  const lc = sin(rotX) * bone.sx, ld = sin(rotY) * bone.sy
  if (!p) { bone.a = la; bone.b = lb; bone.c = lc; bone.d = ld; bone.wx = bone.x; bone.wy = bone.y }
  else {
    bone.a = p.a * la + p.b * lc; bone.b = p.a * lb + p.b * ld
    bone.c = p.c * la + p.d * lc; bone.d = p.c * lb + p.d * ld
    bone.wx = p.a * bone.x + p.b * bone.y + p.wx
    bone.wy = p.c * bone.x + p.d * bone.y + p.wy
  }
  byName.set(b.name, bone)
}
const slots = new Map(j.slots.map((s) => [s.name, s]))
const all = []
for (const skin of j.skins) for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
  const bone = byName.get(slots.get(slotName)?.bone)
  for (const [name, at] of Object.entries(atts)) {
    const v = at.vertices || []
    const uvN = (at.uvs || []).length / 2
    if (!uvN) continue
    const weighted = v.length !== uvN * 2
    if (weighted) {
      let i = 0
      while (i < v.length) {
        const n = v[i++]
        for (let k = 0; k < n; k++) {
          const b = byName.get(j.bones[v[i]].name)
          const x = v[i + 1], y = v[i + 2]; i += 4
          all.push([x * b.a + y * b.b + b.wx, x * b.c + y * b.d + b.wy])
        }
      }
    } else {
      let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9
      let minx2 = 1e9, maxx2 = -1e9, miny2 = 1e9, maxy2 = -1e9
      for (let i = 0; i < v.length; i += 2) {
        const wx = v[i] * bone.a + v[i + 1] * bone.b + bone.wx
        const wy = v[i] * bone.c + v[i + 1] * bone.d + bone.wy
        minx = Math.min(minx, wx); maxx = Math.max(maxx, wx); miny = Math.min(miny, wy); maxy = Math.max(maxy, wy)
        minx2 = Math.min(minx2, v[i]); maxx2 = Math.max(maxx2, v[i]); miny2 = Math.min(miny2, v[i + 1]); maxy2 = Math.max(maxy2, v[i + 1])
        all.push([wx, wy])
      }
      console.log(`UNWEIGHTED ${slotName}/${name} boneRot=${bone.rotation}`)
      console.log(`  bone-local -> world bbox: ${minx.toFixed(1)},${miny.toFixed(1)} .. ${maxx.toFixed(1)},${maxy.toFixed(1)}`)
      console.log(`  as-world   (no xform)  : ${minx2.toFixed(1)},${miny2.toFixed(1)} .. ${maxx2.toFixed(1)},${maxy2.toFixed(1)}`)
    }
  }
}
let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9
for (const [x, y] of all) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y) }
console.log('character bbox:', minx.toFixed(1), miny.toFixed(1), maxx.toFixed(1), maxy.toFixed(1), 'canvas', j.skeleton.width, j.skeleton.height)
