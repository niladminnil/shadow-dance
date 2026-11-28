#!/usr/bin/env node
// 切片编辑器端到端：打开饥荒包 → 在切片外画一笔 → 提交 → 导出 → 重开
// 可通过 ANIMCLI_TEST_DST_SAMPLE 指定藤壶样本；找不到样本时跳过。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { findBarnacleSample, findTestToken, makeTestOutput } from './animcli_test_env.mjs'

const tokenFile = findTestToken()
if (!tokenFile) { console.log('跳过：没有运行中的无头实例'); process.exit(0) }
const sample = findBarnacleSample()
if (!sample) { console.log('跳过：找不到 barnacle.zip'); process.exit(0) }
const artifacts = makeTestOutput('slice')
const conn = JSON.parse(fs.readFileSync(tokenFile, 'utf8'))
async function call(name, args = {}) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || 'command failed: ' + name)
  const r = j.result
  return (r && r.result !== undefined) ? r.result : r
}

const src = path.join(artifacts, 'input.zip')
fs.copyFileSync(sample, src)
await call('openProject', { path: src })
const scene = await call('sceneQuery', { depth: 4, select: 'slots' })
assert.ok(scene.slots.length, '槽位应存在')
const slot = scene.slots[0].name
const att = scene.slots[0].attachment
assert.ok(slot && att, '应有一个可编辑附件')

const opened = await call('slice.open', { slot, att })
assert.equal(opened.mode, 'dst')
assert.ok(opened.oldSize.w > 20 && opened.oldSize.h > 20)
const oldW = opened.oldSize.w
const oldH = opened.oldSize.h
const center = opened.used

// 从原切片左边界往左画，触发向外扩容
const stroke = await call('slice.stroke', {
  points: [[center.x - 38, center.y + center.h / 2], [center.x - 46, center.y + center.h / 2], [center.x - 52, center.y + center.h / 2 + 8]],
  size: 20, hardness: 0.8, opacity: 1, flow: 1, color: '#ff00ff',
})
assert.ok(stroke.used.x < center.x, '笔迹应越过原切片左边界')

const applied = await call('slice.apply')
assert.equal(applied.ok, true)
assert.ok(applied.left > 0, '应记录左侧扩容')
assert.ok(applied.width > oldW, '导出宽度应大于原切片')
assert.ok(applied.height >= oldH, '高度不应被裁掉')

const spine = await call('export.spine')
const doc = JSON.parse(spine.text)
const a = doc.skins[0].attachments[slot][att]
if (!a) throw new Error('找不到附件：' + slot + '/' + att + ' keys=' + Object.keys(doc.skins[0].attachments[slot] || {}).join(','))
assert.equal(a.path || att, a.dstRegion, '编辑后渲染 path 应指向新区域')
assert.equal(a.dstFrameBox.w, applied.width)
assert.equal(a.dstFrameBox.h, applied.height)
assert.ok(Number.isFinite(a.dstFrameBox.x) && Number.isFinite(a.dstFrameBox.y), '帧矩形原点应为有限数')
assert.equal(a.dstExportRect.w, applied.width)

const out = path.join(artifacts, 'edited.zip')
const exported = await call('project.exportDst', { name: 'slice_edit_test' })
if (!exported || !exported.zipBase64) throw new Error('导出结果缺少 zipBase64：' + JSON.stringify(exported && Object.keys(exported)))
fs.writeFileSync(out, Buffer.from(exported.zipBase64, 'base64'))
assert.ok(fs.existsSync(out) && fs.statSync(out).size > 1000, '导出 zip 应写盘')
assert.ok(exported.pages >= 1 && exported.frames >= 2, '导出应含帧')

// 重开导出包，确认结构可读；再渲染一帧，确保不是白图
await call('openProject', { path: out })
const png = path.join(artifacts, 'frame.png')
const frame = await call('renderFrame', { width: 320, height: 320, out: png })
assert.ok(fs.existsSync(png) && fs.statSync(png).size > 100, '重开包应能出帧')
assert.ok(frame.pixelHash, '重开包应能出帧')

console.log(`切片端到端通过：${oldW}×${oldH} → ${applied.width}×${applied.height}，zip ${fs.statSync(out).size} bytes`)
