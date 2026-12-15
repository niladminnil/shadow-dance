import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseSkel } from '../src/core/skel.js'
import { parseAtlas } from '../src/core/atlas.js'
import { normalizeDoc, animationDuration } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'

const roots = process.argv.slice(2)
if (!roots.length) {
  console.log('跳过：请传入本地 Spine 测试文件夹')
  process.exit(0)
}
const summary = new Map()
const failures = []
for (const root of roots) {
  const files = fs.readdirSync(root, { recursive: true }).filter((name) => /\.skel(?:\.bytes)?$/i.test(name))
  assert(files.length, `No skeletons in ${root}`)
  for (const name of files) {
    const file = path.join(root, name)
    try {
      const { doc, version } = parseSkel(fs.readFileSync(file))
      const normalized = normalizeDoc(doc)
      assert(normalized.bones.length, 'empty skeleton')
      const skeleton = new Skeleton(normalized)
      const counts = summary.get(version) || { skeletons: 0, animations: 0, poses: 0, atlases: 0, pages: 0, missingPages: 0 }
      summary.set(version, counts)
      counts.skeletons++
      const stem = file.replace(/\.skel(?:\.bytes)?$/i, '')
      const stems = [stem, stem.replace(/(?:-spine\d+|__-?\d+)$/i, '')]
      const atlasFile = stems.flatMap((base) => [base + '.atlas', base + '.atlas.txt'])
        .find((candidate) => fs.existsSync(candidate))
      if (atlasFile) {
        const atlas = parseAtlas(fs.readFileSync(atlasFile, 'utf8'))
        assert(atlas.pages.length, 'atlas is empty')
        for (const region of atlas.regions) {
          assert([region.u, region.v, region.u2, region.v2].every(Number.isFinite), 'invalid atlas UVs')
        }
        counts.atlases++
        counts.pages += atlas.pages.length
        counts.missingPages += atlas.pages.filter((page) =>
          !fs.existsSync(path.join(path.dirname(atlasFile), page.name.replaceAll('\\', '/')))).length
      }
      for (const [animation, track] of Object.entries(normalized.animations)) {
        const duration = animationDuration(track)
        assert(Number.isFinite(duration) && duration >= 0 && duration < 24 * 60 * 60, 'invalid test clip duration')
        counts.animations++
        for (const time of [0, duration * 0.57]) {
          skeleton.applyAnimationAtTime(animation, time)
          for (const bone of skeleton.bones) {
            const { x, y, a, b, c, d } = bone.world
            assert([x, y, a, b, c, d].every(Number.isFinite), 'non-finite bone transform')
          }
          counts.poses++
        }
      }
    } catch (error) {
      failures.push({ source: name, error: error.message })
    }
  }
}
console.table(Object.fromEntries(summary))
if (failures.length) {
  console.error(failures.slice(0, 20))
  throw new Error(`${failures.length} skeletons failed compatibility checks`)
}
