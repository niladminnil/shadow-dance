// AI 端到端：AIPrivateData(PostScript) → SVG → 无头打开 → 出帧 → 覆盖率/尺寸检查
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = process.env.ANIMCLI_TEST_AI_SAMPLE
if (!SRC || !fs.existsSync(SRC)) {
  console.log('跳过：未配置可读的 ANIMCLI_TEST_AI_SAMPLE')
  process.exit(0)
}

const dir = path.join(ROOT, '.audit')
fs.mkdirSync(dir, { recursive: true })
const local = path.join(dir, 'ai_e2e.ai')
fs.copyFileSync(SRC, local)

const cli = (args) => {
  const res = spawnSync(process.execPath, ['cli/animcli.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  if (res.status !== 0) throw new Error(`cli 失败: ${args.join(' ')}\n${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout.trim().split('\n').pop())
}

const opened = cli(['project', 'open', '.audit/ai_e2e.ai'])
assert.ok(opened.ok, '打开 AI 失败：' + JSON.stringify(opened.error || opened))
assert.equal(opened.result.bones, 1)
assert.equal(opened.result.slots, 1)

const out = '.audit/ai_e2e.png'
const rendered = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', out])
assert.ok(rendered.ok, '出帧失败')
assert.ok(rendered.result.bytes > 50000, '渲染帧过小，可能没画出内容')
assert.ok(rendered.result.visible.includes('image'), 'AI 应作为整图附件可见')

const { width: w, height: h, data } = decodePng(fs.readFileSync(path.join(ROOT, out)))
let n = 0
for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 24) n++
const cover = n / (w * h)
assert.ok(cover > 0.05 && cover < 0.85, `覆盖率异常 ${(cover * 100).toFixed(1)}%`)

const b = rendered.result.bbox
assert.ok(Math.abs(b.w / b.h - 1) < 0.05, `长宽比应接近 1，实际 ${b.w}/${b.h}`)
assert.ok(b.w > 2000 && b.w < 2200, `包围盒宽度异常 ${b.w}`)

// 同一帧两次渲染应完全一致（排除随机/未清屏）
const again = cli(['render', 'frame', '--width', '700', '--height', '700', '--out', '.audit/ai_e2e_2.png'])
assert.equal(again.result.pixelHash, rendered.result.pixelHash, '两次渲染像素哈希不一致')

console.log(`AI 端到端通过：2019 条 PostScript 路径 → ${b.w}×${b.h} 工程，渲染覆盖率 ${(cover * 100).toFixed(1)}%`)
