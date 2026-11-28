#!/usr/bin/env node
// 阶段 1 golden test：无头宿主 + CLI + RenderService 契约
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NullRenderService, RenderService } from '../src/headless/render-service.js'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const node = process.execPath
const cli = path.join(root, 'cli', 'animcli.mjs')
let failed = 0
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!cond) failed++
}
const runCli = (args, env = {}) => {
  const r = spawnSync(node, [cli, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
  let json = null
  try { json = JSON.parse(r.stdout.trim()) } catch { /* 非 JSON */ }
  return { code: r.status, json, stderr: r.stderr }
}

// 1) NullRenderer 契约（Linux CI 可跑）
const nr = new NullRenderService()
check('RenderService 接口存在', typeof nr.renderFrame === 'function')
try {
  await nr.renderFrame({})
  check('NullRenderer 抛 NULL_RENDERER', false)
} catch (e) {
  check('NullRenderer 抛 NULL_RENDERER', e.code === 'NULL_RENDERER', e.message)
}
check('NullRenderer 是 RenderService 实例', nr instanceof RenderService)

// 2) 启动宿主
const host = spawn(node, [path.join(root, 'host', 'animsrv.mjs'), root], { stdio: ['ignore', 'pipe', 'pipe'] })
let hostInfo = null
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('host timeout')), 60000)
  host.stdout.on('data', (b) => {
    const s = b.toString()
    for (const line of s.split('\n')) {
      try {
        const j = JSON.parse(line)
        if (j.ok && j.port) { hostInfo = j; clearTimeout(t); resolve() }
      } catch { /* 忽略 */ }
    }
  })
  host.stderr.on('data', (b) => process.stderr.write(b))
})
const env = { ANIMCLI_TOKEN_FILE: hostInfo.tokenFile }
const projectPath = path.join(root, 'samples', 'paper-robot', 'paper-robot.json')

try {
  const open = runCli(['project', 'open', projectPath], env)
  check('project open 退出码 0', open.code === 0, String(open.code))
  check('project open JSON', open.json && open.json.ok && open.json.result.bones === 21, JSON.stringify(open.json && open.json.result))

  const scene = runCli(['scene', 'query', '--depth', '1', '--select', 'slots'], env)
  check('scene query 退出码 0', scene.code === 0)
  check('scene query 返回 slots', scene.json && Array.isArray(scene.json.result.slots) && scene.json.result.slots.length === 10)

  const out1 = path.join(os.tmpdir(), 'animcli-frame1.png')
  const out2 = path.join(os.tmpdir(), 'animcli-frame2.png')
  const r1 = runCli(['render', 'frame', '--anim', 'idle', '--time', '0', '--width', '256', '--height', '256', '--out', out1], env)
  const r2 = runCli(['render', 'frame', '--anim', 'idle', '--time', '0', '--width', '256', '--height', '256', '--out', out2], env)
  check('render frame 退出码 0', r1.code === 0 && r2.code === 0)
  const bytes = fs.readFileSync(out1)
  check('PNG 文件写入', bytes.length > 1000 && bytes[0] === 0x89 && bytes[1] === 0x50)
  check('尺寸字段', r1.json.result.width === 256 && r1.json.result.height === 256)
  check('bbox 字段', !!r1.json.result.bbox && r1.json.result.bbox.w > 0)
  check('contentHash 一致', r1.json.result.contentHash === r2.json.result.contentHash)
  check('pixelHash 一致（deterministic）', r1.json.result.pixelHash === r2.json.result.pixelHash)

  const bad = runCli(['project', 'open', 'Y:\\no_such_project.json'], env)
  check('错误退出码 2/3', bad.code === 2 || bad.code === 3, String(bad.code))
  check('错误 JSON 结构', bad.json && bad.json.ok === false && bad.json.error.code)
} finally {
  try { host.kill() } catch { /* 忽略 */ }
}

process.exit(failed ? 1 : 0)
