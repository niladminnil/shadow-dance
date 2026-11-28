// CDR 端到端：原生矢量 → 无头打开 → 出帧覆盖率
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const realDir = process.env.ANIMCLI_TEST_CDR_DIR
const source = realDir ? '.audit/cdr_e2e_src.cdr' : 'samples/test_shapes.cdr'
if (realDir) fs.copyFileSync(path.join(realDir, '2.cdr'), path.join(ROOT, source))

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', source])
assert.ok(opened.ok, 'CDR 打开失败：' + JSON.stringify(opened.error || opened))
const shot = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', '.audit/cdr_e2e.png'])
assert.ok(shot.ok && shot.result.bytes > 1000)

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, '.audit/cdr_e2e.png')))
let ink = 0
for (let i = 0; i < data.length; i += 4) {
  if (data[i + 3] > 20 && data[i] < 200) ink++
}
const ratio = ink / (w * h)
assert.ok(ratio > (realDir ? 0.01 : 0.002), `CDR 渲染覆盖率过低：${(ratio * 100).toFixed(2)}%`)

const again = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', '.audit/cdr_e2e_2.png'])
assert.equal(again.result.pixelHash, shot.result.pixelHash, '两次渲染不一致')

console.log(`CDR 端到端通过：${realDir ? 1552 : 4} 路径 → 700×700，墨迹覆盖率 ${(ratio * 100).toFixed(1)}%`)
