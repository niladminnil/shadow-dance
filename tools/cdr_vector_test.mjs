// CDR 原生矢量：X4+ 路径点集与旧版矩形、椭圆。
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert'
import { parseCdrVector } from '../src/core/cdr.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const load = (file) => ({ arrayBuffer: async () => fs.readFileSync(file) })
const fixture = await parseCdrVector(load(path.join(ROOT, 'samples', 'test_shapes.cdr')))
assert.equal(fixture.paths, 4)
assert.equal(fixture.points, 61)
assert.match(fixture.svg, /<path d="M[\d.]+ [\d.]+ L/)
assert.match(fixture.svg, / C[\d.]+ [\d.]+ /, '曲线路径应包含三次贝塞尔段')
assert.match(fixture.svg, /stroke="#1a1a1a"/)
assert.equal((fixture.groupedSvg.match(/<g /g) || []).length, fixture.paths)

const realDir = process.env.ANIMCLI_TEST_CDR_DIR
if (realDir) {
  const drawing = await parseCdrVector(load(path.join(realDir, '2.cdr')))
  assert.equal(drawing.paths, 1552)
  assert.equal(drawing.points, 36942)
  assert.equal((drawing.groupedSvg.match(/<g /g) || []).length, drawing.paths)
  const tree = await parseCdrVector(load(path.join(realDir, 'tree.cdr')))
  assert.ok(tree.paths >= 100 && tree.points >= 2000)
  const shapes = await parseCdrVector(load(path.join(realDir, '椭圆矩形.cdr')))
  assert.ok(shapes.paths >= 1)
}
console.log(`原创 CDR 夹具 ${fixture.paths} 路径/${fixture.points} 点${realDir ? '，通过真实样本检查' : ''}`)
