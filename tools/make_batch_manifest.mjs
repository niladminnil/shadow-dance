// 扫描 spine_by_bundle，生成批量验证清单
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.argv[2] || process.env.ANIMCLI_TEST_CORPUS_DIR
if (!ROOT) throw new Error('请提供含 spine_by_bundle 的语料目录')
const OUT = process.argv[3] || path.join(import.meta.dirname, 'batch_manifest.json')
const corpus = path.join(ROOT, 'spine_by_bundle')

const out = []
for (const dir of fs.readdirSync(corpus)) {
  const full = path.join(corpus, dir)
  let st
  try { st = fs.statSync(full) } catch { continue }
  if (!st.isDirectory()) continue
  const files = fs.readdirSync(full)
  const json = files.find((f) => f.endsWith('.json'))
  const atlas = files.find((f) => f.endsWith('.atlas'))
  const png = files.find((f) => f.endsWith('.png'))
  if (!json || !atlas || !png) continue
  let data
  try { data = JSON.parse(fs.readFileSync(path.join(full, json), 'utf8')) } catch { continue }
  const bones = (data.bones || []).length
  const slots = (data.slots || []).length
  const anims = Object.keys(data.animations || {}).length
  if (!bones || !slots || !anims) continue
  let ik = (data.ik || []).length
  let transform = (data.transform || []).length
  let pathC = (data.path || []).length
  out.push({
    dir, json, atlas, png, bones, slots, anims, ik, transform, path: pathC,
    base: `corpus/spine_by_bundle/${dir}/`,
  })
}
out.sort((a, b) => b.bones - a.bones)
fs.writeFileSync(OUT, JSON.stringify(out, null, 1))
console.log('bundles:', out.length, '->', OUT)
console.log(out.slice(0, 5).map((o) => `${o.dir} ${o.bones}b/${o.slots}s/${o.anims}a ik${o.ik}`).join('\n'))
