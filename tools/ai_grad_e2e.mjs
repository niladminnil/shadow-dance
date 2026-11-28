// AI 渐变端到端：sh → SVG linearGradient → 无头打开 → 出帧取色
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { postscriptToSvg } from '../src/core/postscript.js'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, '.audit', 'ai_grad_e2e.svg')

const fn = '<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>'
const ps = `0 0 100 100 re W n << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function ${fn} >> sh`
const built = postscriptToSvg(ps)
assert.ok(built.svg.includes('linearGradient'), '未生成 linearGradient')
fs.writeFileSync(OUT, built.svg)

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', '.audit/ai_grad_e2e.svg'])
assert.ok(opened.ok, '打开失败：' + JSON.stringify(opened.error || opened))
const shot = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_grad_e2e.png'])
assert.ok(shot.ok && shot.result.bytes > 1000)

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, '.audit/ai_grad_e2e.png')))
let x0 = w, y0 = h, x1 = -1, y1 = -1
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  if (data[(y * w + x) * 4 + 3] > 20) {
    if (x < x0) x0 = x; if (x > x1) x1 = x
    if (y < y0) y0 = y; if (y > y1) y1 = y
  }
}
const sample = (nx, ny) => {
  const x = Math.round(x0 + (x1 - x0) * nx), y = Math.round(y0 + (y1 - y0) * ny)
  return [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 4)]
}
const left = sample(0.1, 0.5), mid = sample(0.5, 0.5), right = sample(0.9, 0.5)
assert.ok(left[0] > 180 && left[2] < 90, `左端应偏红：${left}`)
assert.ok(right[2] > 180 && right[0] < 90, `右端应偏蓝：${right}`)
assert.ok(mid[0] > 80 && mid[2] > 80 && mid[1] < 60, `中点应为紫：${mid}`)

const again = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_grad_e2e_2.png'])
assert.equal(again.result.pixelHash, shot.result.pixelHash, '两次渲染不一致')

console.log('AI 渐变端到端通过：左红 / 中紫 / 右蓝')
