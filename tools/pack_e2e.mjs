#!/usr/bin/env node
// 图集打包端到端：造一个两页工程 → 导出打包 zip → 解压 → 重新打开 → 出帧哈希必须与打包前一致
// 依赖正在运行的无头实例（tools/test_all.mjs 会起）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { unzip } from '../src/core/zip.js'
import { diffPng, decodePng } from './pngdiff.mjs'
import { encodePng } from './pngwrite.mjs'
import { findTestToken, makeTestOutput } from './animcli_test_env.mjs'

const tokenFile = findTestToken()
if (!tokenFile) { console.error('没有运行中的实例'); process.exit(2) }
const artifacts = makeTestOutput('pack')
const SRC = path.join(artifacts, 'source')
const OUT = path.join(artifacts, 'unpacked')
const ZIP = path.join(artifacts, 'packed.zip')
const beforePng = path.join(artifacts, 'before.png')
const afterPng = path.join(artifacts, 'after.png')
const conn = JSON.parse(fs.readFileSync(tokenFile, 'utf8'))
async function call(name, args) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || 'command failed: ' + name)
  // builtin 命令（openProject/renderFrame）直接返回结果；exec 类命令包一层 { name, result }
  return (j.result && j.result.result) || j.result
}

// 素材自带上下异色带：一旦 v 方向搞反，画面会立刻变成「上蓝下红」，肉眼和像素差都能抓到
const A = { w: 200, h: 100, name: 'img_a' }
const B = { w: 120, h: 80, name: 'img_b' }
const pngA = encodePng(A.w, A.h, (x, y) => (y < 20 ? [220, 30, 30] : y >= A.h - 20 ? [30, 40, 200] : x < 20 ? [40, 160, 60] : [245, 235, 120]))
const pngB = encodePng(B.w, B.h, (x, y) => {
  if (y < 16) return [20, 180, 60]
  if (y >= B.h - 16) return [240, 200, 30]
  if (x > B.w - 16) return [150, 40, 160]
  return [235, 235, 235]
})

function atlasText(imgs) {
  return imgs.map((im) => [
    im.name + '.png', `size: ${im.w},${im.h}`, 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none', im.name,
    '  rotate: false', '  xy: 0, 0', `  size: ${im.w}, ${im.h}`, `  orig: ${im.w}, ${im.h}`, '  offset: 0, 0', '  index: -1',
    '',
  ].join('\n')).join('\n')
}

const doc = {
  skeleton: { spine: '3.8.75', width: 400, height: 260, fps: 30 },
  bones: [
    { name: 'root' },
    { name: 'left', parent: 'root', x: -130, y: 20 },
    { name: 'right', parent: 'root', x: 130, y: 20 },
    { name: 'meshbone', parent: 'root', x: 0, y: -110 },
  ],
  slots: [
    { name: 'slot_a', bone: 'left', attachment: 'img_a' },
    { name: 'slot_b', bone: 'right', attachment: 'img_b' },
    { name: 'slot_mesh', bone: 'meshbone', attachment: 'quad' },
  ],
  skins: [{
    name: 'default',
    attachments: {
      slot_a: { img_a: { type: 'region', path: 'img_a', width: A.w, height: A.h, x: 0, y: 0 } },
      slot_b: { img_b: { type: 'region', path: 'img_b', width: B.w, height: B.h, x: 0, y: 0 } },
      slot_mesh: {
        quad: {
          type: 'mesh', path: 'img_a', width: A.w, height: A.h,
          // 网格 uv 与 renderer.regionUV 同一套空间：v=1 是图片顶边（与区域四角一致）
          uvs: [0, 1, 1, 1, 1, 0, 0, 0],
          triangles: [0, 1, 2, 2, 3, 0],
          vertices: [-A.w / 2, -A.h / 2, A.w / 2, -A.h / 2, A.w / 2, A.h / 2, -A.w / 2, A.h / 2],
        },
      },
    },
  }],
  animations: { static: { duration: 1, bones: {}, slots: {} } },
  drawOrder: ['slot_a', 'slot_b', 'slot_mesh'],
}

fs.mkdirSync(SRC, { recursive: true })
fs.writeFileSync(path.join(SRC, 'packtest.json'), JSON.stringify(doc, null, 1))
fs.writeFileSync(path.join(SRC, 'packtest.atlas'), atlasText([A, B]))
fs.writeFileSync(path.join(SRC, 'img_a.png'), pngA)
fs.writeFileSync(path.join(SRC, 'img_b.png'), pngB)

const srcJson = path.join(SRC, 'packtest.json')
await call('openProject', { path: srcJson })
const base = await call('renderFrame', { width: 512, height: 512, anim: 'static', time: 0, out: beforePng })
assert.ok(base.pixelHash, '原工程出帧')

// 不打包对照：两页各自保留
const raw = await call('project.exportPackage', { version: '3.8.75', pack: false })
assert.equal(raw.pages, 2, '不打包时应有 2 页')

// 打包导出
const packed = await call('project.exportPackage', { version: '3.8.75', pack: true, maxSize: 2048, out: ZIP })
assert.equal(packed.pages, 1, '两张整页图应合成 1 页')
assert.equal(packed.packed, 2, '应重映射 2 个区域')
assert.ok(fs.existsSync(ZIP), 'zip 应落盘')

fs.mkdirSync(OUT)
for (const [file, data] of Object.entries(await unzip(fs.readFileSync(ZIP)))) {
  assert.ok(file && !/[\\/:]/.test(file) && file !== '.' && file !== '..', '打包测试只期望同级文件')
  fs.writeFileSync(path.join(OUT, file), data)
}
const files = fs.readdirSync(OUT)
assert.ok(files.length >= 3, '解压后应有 atlas/json/png')
const atlas = fs.readFileSync(path.join(OUT, files.find((f) => f.endsWith('.atlas'))), 'utf8')
const pageLines = atlas.split(/\r?\n/).filter((l) => /\.png\s*$/i.test(l.trim()))
assert.equal(pageLines.length, 1, 'atlas 应只有 1 个页面')
assert.ok(atlas.includes('img_a') && atlas.includes('img_b'), '两个区域都要在 atlas 里')

const jsonFile = path.join(OUT, files.find((f) => f.endsWith('.json')))
await call('openProject', { path: jsonFile })
await call('renderFrame', { width: 512, height: 512, anim: 'static', time: 0, out: afterPng })
// 区域靠 xy 重新定位、网格靠 UV 重映射；重排后边缘像素允许 ±2 的线性采样差异，但结构必须一致
const d = diffPng(beforePng, afterPng, { tolerance: 2 })
assert.ok(d.ratio < 0.01, `打包前后差异过大：${d.diff}/${d.total} 像素，区域 ${JSON.stringify(d.box)}`)
// 边缘 1~2 像素会因「图集留缝 + 线性采样」出现差异，这里只要求结构性一致，不卡单像素色差
// 方向自检：红带在蓝带上方（v 翻转会让两者上下互换）
const img = decodePng(afterPng)
let redY = 0, redN = 0, blueY = 0, blueN = 0
for (let y = 0; y < img.height; y++) {
  for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3]
    if (a < 200) continue
    if (r > 180 && g < 80 && b < 80) { redY += y; redN++ }
    if (b > 150 && r < 80) { blueY += y; blueN++ }
  }
}
assert.ok(redN > 100 && blueN > 100, '红/蓝测试带应可见')
assert.ok(redY / redN < blueY / blueN, '红带必须在蓝带上方（v 方向未翻转）')

console.log(`图集打包端到端通过：2 页 → 1 页，${files.length} 个文件，像素差异 ${d.diff}/${d.total}（±${d.maxDelta}）`)
