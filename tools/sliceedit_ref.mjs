#!/usr/bin/env node
// 导出一个唯一符号名的切片外扩包，供参考工具 DST Mod Tool 重导入验收
import fs from 'node:fs'
import path from 'node:path'
import { findInstance } from '../cli/instance.mjs'
import { appRoot, findBarnacleSample, makeTestOutput } from './animcli_test_env.mjs'

const sample = findBarnacleSample()
if (!sample) throw new Error('未找到藤壶动画包。可用 ANIMCLI_TEST_DST_SAMPLE 指定 barnacle.zip')
const conn = await findInstance(appRoot)
if (!conn) throw new Error('请先启动用于验证的无头实例')
const artifacts = makeTestOutput('slice-reference')
const SRC = path.join(artifacts, 'barnacle.zip')
const OUT = path.join(artifacts, 'slice_edit_ref.zip')
fs.copyFileSync(sample, SRC)
async function call(name, args = {}) {
  const res = await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
    body: JSON.stringify({ name, args }),
  })
  const j = await res.json()
  if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || name)
  return (j.result && j.result.result !== undefined) ? j.result.result : j.result
}
await call('openProject', { path: SRC })
const slots = (await call('sceneQuery', { depth: 1, select: 'slots' })).slots
const slot = slots[0].name
const att = slots[0].attachment
const o = await call('slice.open', { slot, att })
const oldW = o.oldSize.w
await call('slice.stroke', {
  points: [[o.used.x - 40, o.used.y + o.used.h / 2], [o.used.x - 46, o.used.y + o.used.h / 2]],
  size: 24, hardness: 0.7, color: '#ff00ff',
})
const r = await call('slice.apply')
await call('slot.rename', { from: slot, to: 'slice_grow1' })
const ex = await call('project.exportDst', { name: 'slice_grow1' })
fs.writeFileSync(OUT, Buffer.from(ex.zipBase64, 'base64'))
console.log(JSON.stringify({ out: OUT, oldW, newW: r.width, left: r.left, bytes: fs.statSync(OUT).size, pages: ex.pages }))
