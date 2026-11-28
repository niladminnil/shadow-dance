// AI 裁剪端到端：W/W* → SVG clipPath → 无头打开 → 出帧区域检查
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { postscriptToSvg } from '../src/core/postscript.js'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, '.audit', 'ai_clip_e2e.svg')

const ps = '1 0 0 setrgbcolor 0 0 100 100 re f 0 0 50 50 re W n 0 0 1 setrgbcolor 0 0 100 100 re f'
const built = postscriptToSvg(ps)
assert.equal(built.clipOps, 1)
fs.writeFileSync(OUT, built.svg)

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', '.audit/ai_clip_e2e.svg'])
assert.ok(opened.ok, '打开失败：' + JSON.stringify(opened.error || opened))
const shot = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_clip_e2e.png'])
assert.ok(shot.ok && shot.result.bytes > 1000)

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, '.audit/ai_clip_e2e.png')))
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
const bl = sample(0.25, 0.75), tr = sample(0.75, 0.25)
assert.ok(bl[2] > 180 && bl[0] < 80, `裁剪区（左下）应蓝：${bl}`)
assert.ok(tr[0] > 180 && tr[2] < 80, `裁剪区外（右上）应红：${tr}`)

const again = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_clip_e2e_2.png'])
assert.equal(again.result.pixelHash, shot.result.pixelHash, '两次渲染不一致')

console.log('AI 裁剪端到端通过：W 裁剪生效（左下蓝 / 其余红）')
