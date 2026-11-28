// Probe: determine coordinate space of mesh vertices in Spine 3.8 JSON.
import fs from 'node:fs'

const D = Math.PI / 180
const cos = (a) => Math.cos(a * D)
const sin = (a) => Math.sin(a * D)

function buildBones(j) {
  const byName = new Map()
  const bones = []
  for (const b of j.bones) {
    const bone = {
      name: b.name, parent: b.parent ? byName.get(b.parent) : null,
      x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0,
      sx: b.scaleX ?? 1, sy: b.scaleY ?? 1,
      shx: b.shearX || 0, shy: b.shearY || 0, length: b.length || 0,
    }
    bones.push(bone); byName.set(b.name, bone)
  }
  for (const b of bones) {
    const p = b.parent
    const rotX = b.rotation + b.shx, rotY = b.rotation + 90 + b.shy
    const la = cos(rotX) * b.sx, lb = cos(rotY) * b.sy
    const lc = sin(rotX) * b.sx, ld = sin(rotY) * b.sy
    if (!p) { b.a = la; b.b = lb; b.c = lc; b.d = ld; b.wx = b.x; b.wy = b.y }
    else {
      b.a = p.a * la + p.b * lc; b.b = p.a * lb + p.b * ld
      b.c = p.c * la + p.d * lc; b.d = p.c * lb + p.d * ld
      b.wx = p.a * b.x + p.b * b.y + p.wx
      b.wy = p.c * b.x + p.d * b.y + p.wy
    }
  }
  return { bones, byName }
}

const file = process.argv[2]
const j = JSON.parse(fs.readFileSync(file, 'utf8'))
const { byName } = buildBones(j)
const skeleton = j.skeleton || {}
console.log('skeleton', skeleton.spine, 'w/h', skeleton.width, skeleton.height)

const slots = new Map(j.slots.map((s) => [s.name, s]))
for (const skin of j.skins) {
  for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
    const slot = slots.get(slotName)
    const bone = byName.get(slot?.bone)
    for (const [name, at] of Object.entries(atts)) {
      if (at.type !== 'mesh') continue
      const uvsCount = (at.uvs || []).length / 2
      const v = at.vertices || []
      const weighted = v.length !== uvsCount * 2
      let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9
      let minx2 = 1e9, maxx2 = -1e9, miny2 = 1e9, maxy2 = -1e9
      if (!weighted) {
        for (let i = 0; i < v.length; i += 2) {
          const wx = v[i] * bone.a + v[i + 1] * bone.b + bone.wx
          const wy = v[i] * bone.c + v[i + 1] * bone.d + bone.wy
          minx = Math.min(minx, wx); maxx = Math.max(maxx, wx)
          miny = Math.min(miny, wy); maxy = Math.max(maxy, wy)
          minx2 = Math.min(minx2, v[i]); maxx2 = Math.max(maxx2, v[i])
          miny2 = Math.min(miny2, v[i + 1]); maxy2 = Math.max(maxy2, v[i + 1])
        }
      } else {
        let i = 0
        while (i < v.length) {
          const n = v[i++]
          for (let k = 0; k < n; k++) {
            const bi = v[i], x = v[i + 1], y = v[i + 2]; i += 4
            const b = j.bones[bi] ? byName.get(j.bones[bi].name) : null
            if (!b) continue
            const wx = x * b.a + y * b.b + b.wx
            const wy = x * b.c + y * b.d + b.wy
            minx = Math.min(minx, wx); maxx = Math.max(maxx, wx)
            miny = Math.min(miny, wy); maxy = Math.max(maxy, wy)
          }
        }
      }
      console.log(
        `${skin.name}/${slotName}/${name} weighted=${weighted} bone=${slot?.bone} rot=${bone?.rotation}`,
        '| local->world bbox', minx.toFixed(1), miny.toFixed(1), maxx.toFixed(1), maxy.toFixed(1),
        weighted ? '' : `| raw bbox ${minx2.toFixed(1)} ${miny2.toFixed(1)} ${maxx2.toFixed(1)} ${maxy2.toFixed(1)}`,
      )
    }
  }
}
