// AI 图像端到端：PostScript image → SVG 内嵌 PNG → 无头打开 → 出帧四象限颜色
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { postscriptToSvg } from '../src/core/postscript.js'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, '.audit', 'ai_image_e2e.svg')
fs.mkdirSync(path.dirname(OUT), { recursive: true })

// 2×2：红/绿（上排），蓝/黄（下排），放大到 200×200
const hex = ['FF0000', '00FF00', '0000FF', 'FFFF00'].join('')
const ps = `<< /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB /ImageMatrix [200 0 0 200 0 0] /DataSource <${hex}> >> image`
const built = postscriptToSvg(ps)
assert.equal(built.images, 1)
fs.writeFileSync(OUT, built.svg)

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', '.audit/ai_image_e2e.svg'])
assert.ok(opened.ok, '打开失败：' + JSON.stringify(opened.error || opened))
const shot = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_image_e2e.png'])
assert.ok(shot.ok && shot.result.bytes > 10000, '出帧失败或过小')
assert.ok(shot.result.visible.includes('image'))

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, '.audit/ai_image_e2e.png')))
let x0 = w, y0 = h, x1 = -1, y1 = -1
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  if (data[(y * w + x) * 4 + 3] > 20) {
    if (x < x0) x0 = x; if (x > x1) x1 = x
    if (y < y0) y0 = y; if (y > y1) y1 = y
  }
}
assert.ok(x1 - x0 > 150 && y1 - y0 > 150, `内容太小：${x1 - x0}×${y1 - y0}`)

const sample = (nx, ny) => {
  const x = Math.round(x0 + (x1 - x0) * nx), y = Math.round(y0 + (y1 - y0) * ny)
  return [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 4)]
}
const tl = sample(0.25, 0.25), tr = sample(0.75, 0.25), bl = sample(0.25, 0.75), br = sample(0.75, 0.75)
assert.ok(tl[0] > 180 && tl[1] < 80 && tl[2] < 80, `左上应红：${tl}`)
assert.ok(tr[1] > 180 && tr[0] < 80 && tr[2] < 80, `右上应绿：${tr}`)
assert.ok(bl[2] > 180 && bl[0] < 80 && bl[1] < 80, `左下应蓝：${bl}`)
assert.ok(br[0] > 180 && br[1] > 180 && br[2] < 80, `右下应黄：${br}`)

const again = cli(['render', 'frame', '--width', '300', '--height', '300', '--out', '.audit/ai_image_e2e_2.png'])
assert.equal(again.result.pixelHash, shot.result.pixelHash, '两次渲染不一致')

console.log(`AI 图像端到端通过：2×2 图 → ${built.width}×${built.height} SVG，四象限颜色正确`)
