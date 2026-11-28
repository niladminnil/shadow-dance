// CDR 分拆导入端到端：每个 CDR 对象一个图层并出帧。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const realDir = process.env.ANIMCLI_TEST_CDR_DIR
const source = realDir ? '.audit/cdr_split_tree.cdr' : 'samples/test_shapes.cdr'
if (realDir) fs.copyFileSync(path.join(realDir, 'tree.cdr'), path.join(ROOT, source))

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 180000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', source, '--split'])
assert.ok(opened.ok, '分拆打开失败：' + JSON.stringify(opened.error || opened))
if (realDir) assert.ok(opened.result.slots >= 100, `真实样本应拆出 100+ 图层，实际 ${opened.result.slots}`)
else assert.equal(opened.result.slots, 4)

const shot = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', '.audit/cdr_split_e2e.png'])
assert.ok(shot.ok && shot.result.bytes > 1000)

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, '.audit/cdr_split_e2e.png')))
let ink = 0
for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 20 && data[i] < 200) ink++
assert.ok(ink / (w * h) > (realDir ? 0.01 : 0.002), '分拆后渲染覆盖率过低')

const again = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', '.audit/cdr_split_e2e_2.png'])
assert.equal(again.result.pixelHash, shot.result.pixelHash, '两次渲染不一致')

console.log(`CDR 分拆端到端通过：${opened.result.slots} 个对象图层，墨迹覆盖率 ${(ink / (w * h) * 100).toFixed(1)}%`)
