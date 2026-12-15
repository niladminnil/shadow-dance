#!/usr/bin/env node
// 一键回归：每一步改动后都跑这个，失败即回退
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const results = []
function run(label, cmd, args, opts = {}) {
  const t0 = Date.now()
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: opts.timeout || 180000 })
  const ms = Date.now() - t0
  const ok = r.status === 0
  const tail = (r.stdout || '').trim().split('\n').filter(Boolean).at(-1) || (r.stderr || '').trim().split('\n')[0] || ''
  const skipped = ok && tail.startsWith('跳过：')
  results.push({ label, ok, skipped })
  const detail = ok ? tail : ((r.stdout || '') + (r.stderr || '')).slice(-600) || r.error?.message
  console.log(`${skipped ? '→' : ok ? '✓' : '✗'} ${label}  ${ms}ms  ${detail}`)
  return ok
}

const node = process.execPath
fs.mkdirSync(path.join(ROOT, '.audit'), { recursive: true })
run('五语本地化词条和设置', node, ['tools/localization_test.mjs'])
run('0.4.1 评估回归与对照', node, ['tools/review-041-regression.mjs'])
run('Spine 导出字段与姿态', node, ['tools/spine-export-regression.mjs'])
run('参数、纠形、随动、状态机与合成', node, ['tools/motion-test.mjs'])
run('粒子、姿势库与可重复采样',node,['tools/effects-test.mjs'])
run('大工程历史隔离与事务',node,['--expose-gc','tools/performance-history-test.mjs'])
run('Godot 骨骼包与输入校验',node,['tools/godot-rig-test.mjs',fs.mkdtempSync(path.join(os.tmpdir(),'shadow-godot-'))])
run('Unity 动作、网格与事件数据',node,['tools/unity-rig-test.mjs'])
run('SDK、命令、校验与整轮撤销', node, ['tools/sdk-commands-regression.mjs'])
run('Spriter 与 DragonBones 双向转换', node, ['tools/exchange-formats-regression.mjs'])
run('Cubism 参数动作与表情', node, ['tools/cubism-parameters-test.mjs'])
run('Cubism 模型资源和参数', node, ['tools/cubism-model-test.mjs'])
run('Spine 4.3 二进制和数据交换', node, ['tools/spine43-test.mjs'])
run('编辑器手柄、框选、批量偏移与撤销', node, ['tools/editor-workflow-regression.mjs'])
run('Spine 旧版和紧凑图集', node, ['tools/spine-atlas-test.mjs'])
run('Spine 3.8 二进制边界和字节序', node, ['tools/spine-legacy-test.mjs'])
run('Spine 4.0–4.2 动画轨道二进制', node, ['tools/spine-animation-wire-test.mjs'])
run('Spine 皮肤组合与原生工程回存', node, ['tools/spine-skin-layers-test.mjs'])
run('Spine 单骨骼 IK', node, ['tools/spine-ik-test.mjs'])
run('导出位置、取消和覆盖确认', node, ['tools/export_destination_test.mjs'])
run('动画预览倍率、循环与暂停', node, ['tools/playback_test.mjs'])
run('时间轴秒与帧的标尺换算', node, ['tools/timeline_unit_test.mjs'])
run('本地文件会话与工作区', node, ['tools/local-file-access-test.mjs'])
run('饥荒二进制往返（时基/仿射/纹理）', node, ['tools/dst_roundtrip_test.mjs'])
run('饥荒分包（动作、外观、图集与缺项）', node, ['tools/dst_bundle_test.mjs'])
run('OSSA 原生项目（打开与保存快照）', node, ['tools/native_project_test.mjs'])
run('核心回归（约束/删骨骼/撤销/导出）', node, ['tools/audit_regression.mjs'])
run('纸盒信使 Spine 3.8/4.2 往返', node, ['tools/test_core.mjs', 'samples/paper-robot/paper-robot.json'])
run('潮汐灯笼 Spine 3.8/4.2 往返', node, ['tools/test_core.mjs', 'samples/tide-lantern/tide-lantern.json'])
run('内置 AI 工具定义/权限', node, ['tools/agent_selftest.mjs'])
run('图集打包（布局/UV/重映射）', node, ['tools/pack_test.mjs'])
run('运行时 SDK（淡入/队列/事件/绘制列表）', node, ['tools/runtime_test.mjs'])
run('遗留风险（PSD 落点/约束缩放剪切）', node, ['tools/risk_test.mjs'])
run('网格权重工具（上限/拆分/锁）', node, ['tools/mesh_tools_test.mjs'])
run('拖入格式嗅探（魔数/扩展名/提示）', node, ['tools/sniff_test.mjs'])
run('DragonBones 导入（坐标/附件/动画/图集）', node, ['tools/dragonbones_test.mjs'])
run('Spine 二进制 .skel（结构/图集/批量语料）', node, ['tools/skel_test.mjs'])
run('矢量格式（AI 容器/CDR 缩略图/PDF 过滤器）', node, ['tools/vector_formats_test.mjs'])
run('AI PostScript（栈机/颜色/CTM/真样本 2019 路径）', node, ['tools/ai_postscript_test.mjs'])
run('KTEX DXT5 编码（块布局/alpha/颜色/非 4 倍尺寸）', node, ['tools/dst_dxt5_test.mjs'])
run('ACO 色板（v1/v2 名称/CMYK）', node, ['tools/palette_test.mjs'])
run('Photoshop ABR 采样笔尖（版本、压缩、尺寸）', node, ['tools/abr_test.mjs'])

// 无头/MCP 链路需要实例：先起，跑完停
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ossa-test-workspace-'))
process.env.ANIMCLI_TEST_OUTPUT_DIR = workspace
const started = spawnSync(node, ['cli/animcli.mjs', 'server', 'start', '--app', ROOT, '--allow-write', workspace], {
  cwd: ROOT, encoding: 'utf8', timeout: 120000,
})
if (started.status === 0) {
  process.env.ANIMCLI_TOKEN_FILE = JSON.parse(started.stdout).tokenFile
  run('无头事务（预演/素材/撤销/切片）', node, ['tools/headless_txn_test.mjs'])
  run('无头 API（打开/查询/出帧）', node, ['tools/headless_selftest.mjs'])
  run('切片编辑器（外扩→DST 六顶点→重开）', node, ['tools/sliceedit_e2e.mjs'])
  run('Spine 二进制端到端（解析→重开→出帧→预览比对）', node, ['tools/skel_e2e.mjs'])
  run('AI 端到端（私有 PostScript→工程→出帧）', node, ['tools/ai_e2e.mjs'])
  run('AI 图像端到端（内嵌 PNG→四象限颜色）', node, ['tools/ai_image_e2e.mjs'])
  run('AI 裁剪端到端（W→clipPath 区域）', node, ['tools/ai_clip_e2e.mjs'])
  run('AI 渐变端到端（sh→轴向渐变取色）', node, ['tools/ai_grad_e2e.mjs'])
  run('CDR 原生矢量（loda 0x9c40 / 旧版 0x1e）', node, ['tools/cdr_vector_test.mjs'])
  run('CDR 端到端（形状样本→矢量→出帧）', node, ['tools/cdr_e2e.mjs'])
  run('CDR 分拆端到端（每对象一层→出帧）', node, ['tools/cdr_split_e2e.mjs'])
  run('图集打包端到端（导出→解压→重开→出帧）', node, ['tools/pack_e2e.mjs'])
  run('双色染色（light/dark）', node, ['tools/tint_test.mjs'])
  run('MCP 握手与工具调用', node, ['tools/mcp_selftest.mjs'])
  run('关闭本轮无头实例', node, ['cli/animcli.mjs', 'server', 'stop'])
} else {
  console.log('✗ 无头实例启动失败，跳过无头/MCP 用例', started.stdout || started.stderr || started.error?.message)
  results.push({ label: '无头实例启动', ok: false })
}

if (process.env.OSSA_PLAYWRIGHT) {
  run('目录素材回存、图集和缩略图',node,['tools/performance-browser-test.mjs'])
  run('骨骼外观、粒子和姿势实操、烘焙与离线播放',node,['tools/effects-browser-test.mjs'])
  run('目录增量、校验和分块恢复',node,['tools/project-load-test.mjs'])
  run('节点、布料、画稿、音轨与遮罩',node,['tools/production-browser-test.mjs'])
  run('Cubism 资源、参数与渲染',node,['tools/cubism-model-browser-test.mjs'])
  run('浏览器初始姿态、自动帧与连续拖动', node, ['tools/editor-browser-test.mjs'])
  run('浏览器 WebGL 与制作面板', node, ['tools/studio-browser-test.mjs'])
  run('浏览器多实体、烘焙和皮肤差异', node, ['tools/exchange-browser-test.mjs'])
  run('断网 HTML 交互播放', node, ['tools/interactive-browser-test.mjs'])
}
const bad = results.filter((r) => !r.ok)
const skipped = results.filter((r) => r.skipped).length
console.log(`\n${results.length - bad.length - skipped}/${results.length} 通过，${bad.length} 失败，${skipped} 跳过`)
process.exit(bad.length ? 1 : 0)
