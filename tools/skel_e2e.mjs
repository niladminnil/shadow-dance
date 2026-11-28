// Spine 二进制端到端：解析 .skel → 导出中间工程 → 无头重开 → 出帧 → 与官方预览轮廓比对
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { parseSkel } from '../src/core/skel.js'
import { serializeDoc } from '../src/core/spine.js'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const proj = process.env.ANIMCLI_TEST_SPINE_SAMPLE_DIR
const preview = process.env.ANIMCLI_TEST_SPINE_PREVIEW
if (!proj || !preview || !fs.existsSync(proj + '/hero0001.skel') || !fs.existsSync(preview)) {
  console.log('跳过：未配置可读的 ANIMCLI_TEST_SPINE_SAMPLE_DIR 与 ANIMCLI_TEST_SPINE_PREVIEW')
  process.exit(0)
}

const dir = path.join(ROOT, '.audit', 'skel_e2e')
fs.mkdirSync(dir, { recursive: true })
const r = parseSkel(new Uint8Array(fs.readFileSync(proj + '/hero0001.skel')))
fs.writeFileSync(path.join(dir, 'hero0001.json'), JSON.stringify(serializeDoc(r.doc)))
fs.copyFileSync(proj + '/hero0001.atlas', path.join(dir, 'hero0001.atlas'))
fs.copyFileSync(proj + '/hero0001.png', path.join(dir, 'hero0001.png'))

const rel = path.join('.audit', 'skel_e2e', 'hero0001.json')
const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return res.stdout
}
const opened = JSON.parse(cli(['project', 'open', rel]).trim().split('\n').pop())
assert.ok(opened.ok, '打开失败')
assert.equal(opened.result.bones, 84)
const rendered = JSON.parse(cli(['render', 'frame', '--anim', 'Idle', '--time', '0', '--width', '439', '--height', '399', '--out', '.audit/skel_e2e_idle.png']).trim().split('\n').pop())
assert.ok(rendered.ok && rendered.result.bytes > 1000)

function maskOf(file) {
  const { width: w, height: h, data } = decodePng(fs.readFileSync(file))
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  const m = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 24) {
      m[y * w + x] = 1
      if (x < x0) x0 = x; if (x > x1) x1 = x
      if (y < y0) y0 = y; if (y > y1) y1 = y
    }
  }
  return { m, w, x0, y0, x1, y1 }
}
function norm(mk, N = 128) {
  const bw = mk.x1 - mk.x0 + 1, bh = mk.y1 - mk.y0 + 1
  const out = new Uint8Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    out[y * N + x] = mk.m[(mk.y0 + Math.floor(y * bh / N)) * mk.w + (mk.x0 + Math.floor(x * bw / N))]
  }
  return out
}
const A = norm(maskOf(path.join(ROOT, '.audit', 'skel_e2e_idle.png')))
const B = norm(maskOf(preview))
let inter = 0, uni = 0
for (let i = 0; i < A.length; i++) { if (A[i] && B[i]) inter++; if (A[i] || B[i]) uni++ }
const iou = inter / uni
assert.ok(iou > 0.9, `轮廓重合度 ${iou} 过低（解析或姿势不对）`)
console.log(`Spine 二进制端到端通过：84 骨 / 5 动画，渲染帧与官方预览轮廓 IoU ${(iou * 100).toFixed(1)}%`)
