#!/usr/bin/env node
// 无头 API 自检：打开工程 → 结构查询 → 出帧落盘 → 哈希稳定（不依赖 MCP）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { appRoot, findTestToken, makeTestOutput } from './animcli_test_env.mjs'

const tokenFile = findTestToken()
if (!tokenFile) { console.error('没有运行中的实例'); process.exit(2) }
const conn = JSON.parse(fs.readFileSync(tokenFile, 'utf8'))
async function call(name, args) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || 'command failed: ' + name)
  return j.result
}

const opened = await call('openProject', { path: path.join(appRoot, 'samples/paper-robot/paper-robot.json') })
assert.equal(opened.bones, 21)

const scene = await call('sceneQuery', { depth: 10, select: 'bones' })
assert.ok(scene.bones.length >= 20, '骨骼层级应完整')
assert.ok(scene.bones.every((b) => typeof b.name === 'string' && b.name), '骨骼必须有名字')

const info1 = await call('projectInfo', {})
assert.ok(/^[0-9a-f]{64}$/.test(info1.contentHash), '内容哈希应为 64 位十六进制')

const out = path.join(makeTestOutput('headless'), 'frame.png')
const frame = await call('renderFrame', { anim: 'idle', time: 0.4, width: 320, height: 320, out })
assert.ok(frame.pixelHash && frame.pixelHash.length === 64)
assert.ok(fs.existsSync(out) && fs.statSync(out).size > 1000, '出帧应写盘')

const info2 = await call('projectInfo', {})
assert.equal(info2.contentHash, info1.contentHash, '渲染不应改变内容哈希')

console.log('无头自检通过：' + opened.bones + ' 骨 / 出帧 ' + frame.bytes + ' bytes / 哈希稳定')
