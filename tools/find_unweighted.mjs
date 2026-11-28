// Find unweighted meshes in the corpus to verify vertex coordinate space.
import fs from 'node:fs'
import path from 'node:path'

const roots = process.argv.slice(2)
const out = []
for (const root of roots) {
  let files = []
  try { files = fs.readdirSync(root) } catch { continue }
  for (const f of files) {
    if (!f.endsWith('.json')) continue
    const p = path.join(root, f)
    let j
    try { j = JSON.parse(fs.readFileSync(p, 'utf8')) } catch { continue }
    if (!j.bones || !j.slots) continue
    const slots = new Map(j.slots.map((s) => [s.name, s]))
    for (const skin of j.skins || []) {
      for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
        for (const [name, at] of Object.entries(atts)) {
          if (at.type !== 'mesh' || !at.uvs) continue
          const n = at.uvs.length / 2
          if ((at.vertices || []).length === n * 2) {
            const slot = slots.get(slotName)
            const boneName = slot?.bone
            const bone = (j.bones || []).find((b) => b.name === boneName)
            out.push({ file: p, slotName, name, n, bone: boneName, rot: bone?.rotation || 0, bx: bone?.x || 0, by: bone?.y || 0, v: at.vertices.slice(0, 4), w: at.width, h: at.height })
          }
        }
      }
    }
  }
}
console.log('unweighted meshes found:', out.length)
for (const o of out.slice(0, 12)) console.log(JSON.stringify(o))
