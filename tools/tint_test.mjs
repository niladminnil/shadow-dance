#!/usr/bin/env node
// 双色染色（two-color tint）验证：不透明区只受 light 影响；半透明区被 dark 拉色
import fs from 'node:fs'
import path from 'node:path'
import { encodePng } from './pngwrite.mjs'
import { decodePng } from './pngdiff.mjs'
import { findTestToken, makeTestOutput } from './animcli_test_env.mjs'

const tokenFile = findTestToken()
if (!tokenFile) { console.error('没有运行中的实例'); process.exit(2) }
const DIR = makeTestOutput('tint')
const conn = JSON.parse(fs.readFileSync(tokenFile, 'utf8'))
async function call(name, args) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || 'command failed: ' + name)
  return (j.result && j.result.result) || j.result
}

const W = 100, H = 100
// 上半不透明浅灰、下半 50% 透明度浅灰，便于分别观察 light / dark 的作用
const png = encodePng(W, H, (x, y) => {
  if (y < 50) return [200, 200, 200, 255]
  return [200, 200, 200, 128]
})
const atlas = ['t.png', `size: ${W},${H}`, 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none', 't',
  '  rotate: false', '  xy: 0, 0', `  size: ${W}, ${H}`, `  orig: ${W}, ${H}`, '  offset: 0, 0', '  index: -1', ''].join('\n')

for (const name of ['plain', 'dark']) {
  const d = path.join(DIR, name)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 't.png'), png)
  // 图集名必须与 json 同名，loadLocalBundle 才会按 base 找到它
  fs.writeFileSync(path.join(d, name + '.atlas'), atlas)
}

const mkDoc = (dark) => ({
  skeleton: { spine: '3.8.75', width: W, height: H, fps: 30 },
  bones: [{ name: 'root' }],
  slots: [{ name: 's', bone: 'root', attachment: 't', color: 'ccccccff', dark }],
  skins: [{ name: 'default', attachments: { s: { t: { type: 'region', path: 't', width: W, height: H } } } }],
  animations: { static: { duration: 1, bones: {}, slots: {} } },
  drawOrder: ['s'],
})

fs.writeFileSync(path.join(DIR, 'plain', 'plain.json'), JSON.stringify(mkDoc('00000000'), null, 1))
await call('openProject', { path: path.join(DIR, 'plain', 'plain.json') })
const plainFrame = path.join(DIR, 'plain.png')
const a = await call('renderFrame', { width: 200, height: 200, out: plainFrame })

fs.writeFileSync(path.join(DIR, 'dark', 'dark.json'), JSON.stringify(mkDoc('ff0000ff'), null, 1))
await call('openProject', { path: path.join(DIR, 'dark', 'dark.json') })
const darkFrame = path.join(DIR, 'dark.png')
const b = await call('renderFrame', { width: 200, height: 200, out: darkFrame })

const A = decodePng(plainFrame)
const B = decodePng(darkFrame)
const at = (im, x, y) => {
  const i = (y * im.width + x) * 4
  return [im.data[i], im.data[i + 1], im.data[i + 2], im.data[i + 3]]
}
// 找不透明/半透明区域的代表像素
const opaque = at(A, 100, 20), opaqueDark = at(B, 100, 20)
const half = at(A, 100, 150), halfDark = at(B, 100, 150)
if (!(half[3] > 40 && half[3] < 240)) throw new Error('半透明测试区不可见：alpha=' + half[3])
if (!(opaque[3] > 240)) throw new Error('不透明测试区不可见：alpha=' + opaque[3])

const same = opaque.every((v, i) => v === opaqueDark[i])
if (!same) throw new Error(`不透明区不应受 dark 影响：${opaque} vs ${opaqueDark}`)
if (!(halfDark[0] > half[0] + 3)) throw new Error(`半透明区的红通道未被 dark 拉高：${half} vs ${halfDark}`)

console.log(`双色染色通过：不透明区 ${opaque} 不变；半透明区 ${half} → ${halfDark}（dark 生效）`)
console.log('pixelHash', a.pixelHash.slice(0, 12), b.pixelHash.slice(0, 12))
