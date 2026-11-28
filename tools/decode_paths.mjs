// 解码 Spine 的加权顶点数组（path/bbox/clipping/mesh 通用）
import fs from 'node:fs'

const file = process.argv[2]
const j = JSON.parse(fs.readFileSync(file, 'utf8'))
const cache = new Map()
const skins = j.skins
for (const skin of skins) {
  for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
    for (const [name, at] of Object.entries(atts)) {
      if (at.type !== 'path' && at.type !== 'boundingbox' && at.type !== 'clipping') continue
      const v = at.vertices || []
      const expect = (at.vertexCount || 0) * 2
      if (v.length === expect) {
        console.log(`${slotName}/${name} type=${at.type} vertexCount=${at.vertexCount} unweighted pairs=${v.length / 2} closed=${at.closed} cs=${at.constantSpeed} lengths=${JSON.stringify(at.lengths)}`)
        continue
      }
      // weighted decode
      const pts = []
      let i = 0
      while (i < v.length) {
        const n = v[i++]
        let wx = 0, wy = 0, tw = 0
        for (let k = 0; k < n; k++) {
          const bi = v[i], x = v[i + 1], y = v[i + 2], w = v[i + 3]
          i += 4
          const b = j.bones[bi]
          const B = boneWorld(b)
          wx += (x * B.a + y * B.b + B.x) * w
          wy += (x * B.c + y * B.d + B.y) * w
          tw += w
        }
        pts.push([+wx.toFixed(1), +wy.toFixed(1)])
      }
      console.log(`${slotName}/${name} type=${at.type} vertexCount=${at.vertexCount} weighted decoded=${pts.length} lengths=${JSON.stringify(at.lengths)}`)
      console.log('   pts', JSON.stringify(pts))
    }
  }
}

const cache2 = cache
function boneWorld(b) {
  if (cache.has(b.name)) return cache.get(b.name)
  const p = b.parent ? boneWorld(j.bones.find((x) => x.name === b.parent)) : null
  const rotX = (b.rotation || 0) + (b.shearX || 0)
  const rotY = (b.rotation || 0) + 90 + (b.shearY || 0)
  const sx = b.scaleX == null ? 1 : b.scaleX
  const sy = b.scaleY == null ? 1 : b.scaleY
  const D = Math.PI / 180
  const la = Math.cos(rotX * D) * sx, lb = Math.cos(rotY * D) * sy
  const lc = Math.sin(rotX * D) * sx, ld = Math.sin(rotY * D) * sy
  let m
  if (!p) m = { a: la, b: lb, c: lc, d: ld, x: b.x || 0, y: b.y || 0 }
  else m = {
    a: p.a * la + p.b * lc, b: p.a * lb + p.b * ld,
    c: p.c * la + p.d * lc, d: p.c * lb + p.d * ld,
    x: p.a * (b.x || 0) + p.b * (b.y || 0) + p.x,
    y: p.c * (b.x || 0) + p.d * (b.y || 0) + p.y,
  }
  cache.set(b.name, m)
  return m
}
