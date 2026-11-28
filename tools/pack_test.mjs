// 图集打包器单元测试（Node，无 WebGL）：装箱布局、区域 UV、网格 UV 重映射
// 用假 canvas 替换 document.createElement('canvas')，只验证数值不验证像素
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { packLoosePages, remapMeshUvs, applyMeshUvRemap } from '../src/core/pack.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
void root

const fakeCanvas = (W, H) => ({
  width: W,
  height: H,
  getContext: () => ({
    save() {}, restore() {}, translate() {}, rotate() {}, drawImage() {}, clearRect() {},
  }),
})

const imgPage = (name, w, h) => ({
  name: name + '.png', width: w, height: h, image: { fake: name },
  filter: 'Linear', repeat: 'none',
  regions: [{
    name, page: name + '.png', index: -1, rotate: false, degrees: 0, x: 0, y: 0,
    width: w, height: h, originalWidth: w, originalHeight: h, offsetX: 0, offsetY: 0,
    u: 0, v: 0, u2: 1, v2: 1,
  }],
})

const atlasPage = (name, w, h, regions) => ({
  name, width: w, height: h, image: { fake: name }, filter: 'Linear', repeat: 'none',
  regions: regions.map((r, i) => ({
    index: i, rotate: false, degrees: 0, originalWidth: r.w, originalHeight: r.h, offsetX: 0, offsetY: 0,
    page: name, u: r.x / w, v: r.y / h, u2: (r.x + r.w) / w, v2: (r.y + r.h) / h,
    ...r,
  })),
})

let pass = 0
const ok = (label) => { pass++; console.log('  ✓ ' + label) }

// 1) 三张独立图 + 一个真正的多区域图集页
const loose = [imgPage('head', 120, 80), imgPage('body', 40, 200), imgPage('arm', 64, 64)]
const realAtlas = atlasPage('real.png', 256, 256, [
  { name: 'r1', x: 10, y: 10, w: 50, h: 40 },
  { name: 'r2', x: 80, y: 120, w: 60, h: 70 },
])
const res = packLoosePages([...loose, realAtlas], { maxSize: 256, padding: 2, name: 'anim', createCanvas: fakeCanvas })
assert.equal(res.pages.length, 2, '应合成 1 页 + 保留 1 个真实图集页')
assert.equal(res.remap.length, 3)
ok('三张独立图合成一页，多区域图集页原样保留')

const sheet = res.pages.find((p) => p.name.startsWith('anim'))
assert.ok(sheet.width <= 256 && sheet.height <= 256, '合成页不超过 maxSize')
for (const r of sheet.regions) {
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= sheet.width && r.y + r.height <= sheet.height, '区域在页内')
  assert.ok(Math.abs(r.u - r.x / sheet.width) < 1e-9 && Math.abs(r.v - (sheet.height - r.y - r.height) / sheet.height) < 1e-9, 'UV 与坐标一致（v 自下而上）')
}
// 无重叠
for (let i = 0; i < sheet.regions.length; i++) {
  for (let j = i + 1; j < sheet.regions.length; j++) {
    const a = sheet.regions[i], b = sheet.regions[j]
    const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    assert.ok(!overlap, `区域 ${a.name} 与 ${b.name} 不应重叠`)
  }
}
ok('区域无重叠、UV 与像素坐标自洽')

const kept = res.pages.find((p) => p.name === 'real.png')
assert.equal(kept.regions.length, 2)
assert.equal(kept.regions[1].x, 80)
ok('真实图集页坐标未被改写')

// 2) 网格 UV 重映射：四角 + 中点（不旋转）
const rHead = res.remap.find((r) => r.name === 'head')
// uv 空间：u 从左到右、v 从图片底(0)到顶(1)
const oldUv = [0, 0, 1, 0, 0, 1, 1, 1, 0.5, 0.5]
const newUv = remapMeshUvs(oldUv, rHead)
const W = sheet.width, H = sheet.height
// v 自下而上：旧 uv v=0 是页面底部
const expectX = (u) => (rHead.newRect.x + u * rHead.oldPageW) / W
const expectY = (v) => 1 - (rHead.newRect.y + (1 - v) * rHead.oldPageH) / H
assert.ok(Math.abs(newUv[0] - expectX(0)) < 1e-9 && Math.abs(newUv[1] - expectY(0)) < 1e-9)
assert.ok(Math.abs(newUv[2] - expectX(1)) < 1e-9 && Math.abs(newUv[3] - expectY(0)) < 1e-9)
assert.ok(Math.abs(newUv[4] - expectX(0)) < 1e-9 && Math.abs(newUv[5] - expectY(1)) < 1e-9)
assert.ok(Math.abs(newUv[6] - expectX(1)) < 1e-9 && Math.abs(newUv[7] - expectY(1)) < 1e-9)
assert.ok(Math.abs(newUv[8] - expectX(0.5)) < 1e-9 && Math.abs(newUv[9] - expectY(0.5)) < 1e-9)
ok('网格 UV：无旋转时四角/中点按页面坐标线性映射')

// 3) 旋转 90° 的映射（强制旋转 + 只给窄图，逼出旋转分支）
const rotRes = packLoosePages([imgPage('a', 60, 110), imgPage('b', 110, 60)], { maxSize: 128, padding: 0, rotate: true, createCanvas: fakeCanvas })
const rotSheet = rotRes.pages.find((p) => p.regions.some((r) => r.degrees === 90))
assert.ok(rotSheet, '应触发 90° 旋转分支')
const rotRegion = rotSheet.regions.find((r) => r.degrees === 90)
const rotRemap = rotRes.remap.find((r) => r.name === rotRegion.name)
const rotUv = remapMeshUvs([0, 0, 1, 0, 0, 1, 1, 1], rotRemap)
// 源图左上角（页面坐标里 v=1）→ 旋转后按 regionUV(degrees=90) 的同一套公式
const RW = rotSheet.width, RH = rotSheet.height
const at = (u, v) => [
  (rotRegion.x + (1 - v) * rotRegion.originalHeight) / RW,
  (RH - rotRegion.y - rotRegion.originalWidth + (1 - u) * rotRegion.originalWidth) / RH,
]
const near = (a, b) => Math.abs(a - b) < 1e-9
assert.ok(near(rotUv[0], at(0, 0)[0]) && near(rotUv[1], at(0, 0)[1]))
assert.ok(near(rotUv[2], at(1, 0)[0]) && near(rotUv[3], at(1, 0)[1]))
assert.ok(near(rotUv[4], at(0, 1)[0]) && near(rotUv[5], at(0, 1)[1]))
assert.ok(near(rotUv[6], at(1, 1)[0]) && near(rotUv[7], at(1, 1)[1]))
ok('网格 UV：90° 旋转时与 regionUV(degrees=90) 公式一致')

// 4) 文档级改写：只动导出的副本，且按 path 命中
const docs = {
  skins: [{ name: 'default', attachments: { slot_head: { head: { type: 'mesh', path: 'head', uvs: [0, 0, 1, 1] } } } }],
}
applyMeshUvRemap(docs, res.remap)
assert.deepEqual(docs.skins[0].attachments.slot_head.head.uvs, [expectX(0), expectY(0), expectX(1), expectY(1)])
ok('applyMeshUvRemap：按 attachment.path 命中并改写 uvs')

// 5) 大图跳过：超过 maxSize 的页不被打包
const big = packLoosePages([imgPage('huge', 300, 100), imgPage('small', 50, 50)], { maxSize: 256, createCanvas: fakeCanvas })
assert.equal(big.skipped.length, 1, '超大图应被跳过')
assert.ok(big.pages.some((p) => p.name === 'huge.png'), '超大图仍保留原页')
ok('超大图跳过并保留原页')

console.log(`\n${pass} / 7 通过`)
