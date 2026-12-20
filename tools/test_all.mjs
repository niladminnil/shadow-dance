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
run('骨骼皮肤、圆底锥形轮廓与方案库', node, ['tools/bone-skins-test.mjs', ...(process.env.OSSA_PLAYWRIGHT ? ['--browser'] : [])])
run('主题色板、时间轴和视口缓存', node, ['tools/theme-canvas-test.mjs'])
run('桌面外观持久化和多窗口同步', node, ['tools/desktop-preferences-test.mjs'])
run('0.4.1 评估回归与对照', node, ['tools/review-041-regression.mjs'])
run('Spine 4.2 / 4.3 SKEL 写出与边界拒绝',node,['tools/skel-write-test.mjs'])
run('粒子规则与持续状态条件',node,['tools/studio-rules-test.mjs'])
for(const args of [[],['--legacy'],['--skins'],['--legacy','--skins']]){
  run('弹簧与混合频率 '+(args.join(' ')||'4.3'),node,['tools/rig-live-physics-test.mjs',...(process.env.OSSA_GODOT?[process.env.OSSA_GODOT]:[]),...args])
}
run('逐对象交付诊断与撤销',node,['tools/delivery-test.mjs'])
run('独立分发许可完整性',node,['tools/runtime-license-test.mjs'])
run('多角色镜头与片段混合',node,['tools/segment-test.mjs'])
run('XY 变形与 FFD 回读',node,['tools/warp-test.mjs'])
run('实时滑块与约束混排',node,['tools/rig-live-slider-test.mjs',...(process.env.OSSA_GODOT?[process.env.OSSA_GODOT]:[])])
const gameEngine=process.env.OSSA_GODOT?[process.env.OSSA_GODOT]:[]
run('实时路径与混排',node,['tools/rig-live-slider-test.mjs',...gameEngine,'--paths'])
run('自制粒子、原色及拖尾',node,['tools/rig-fx-test.mjs',...gameEngine,'--textures','--capture'])
run('游戏端组合条件与持续触发',node,['tools/rig-transition-test.mjs',...gameEngine])
run('Spine 导出字段与姿态', node, ['tools/spine-export-regression.mjs'])
run('音素与口型时间表',node,['tools/phoneme-test.mjs'])
run('五方运行时与大工程对照证据校验',node,['tools/compare-verify.mjs'])
run('粒子生命周期、渐变、扰动与碰撞',node,['tools/fx-core-test.mjs'])
run('游戏端实时粒子与条带',node,['tools/rig-fx-test.mjs',...(process.env.OSSA_GODOT?[process.env.OSSA_GODOT]:[])])
run('动作意图编排与角色映射',node,['tools/direction-test.mjs'])
run('参数表达式与多选曲线',node,['tools/desk-controls-test.mjs'])
run('多目标连续性及稳健足部跟踪',node,['tools/video-tracks-test.mjs'])
run('骨骼部位、权重与多岛轮廓',node,['tools/role-rig-test.mjs'])
run('粒子积分与拖尾',node,['tools/fx-test.mjs'])
run('跨角色动作重定向',node,['tools/retarget-test.mjs'])
run('线性关键帧区间优化',node,['tools/key-reduction-test.mjs'])
run('人体关键点、足部接触和简化',node,['tools/mocap-test.mjs'])
run('参数、纠形、随动、状态机与合成', node, ['tools/motion-test.mjs'])
run('粒子、姿势库与可重复采样',node,['tools/effects-test.mjs'])
run('随机编辑、回退分支与恢复一致性',node,['tools/edit-sequences-test.mjs'])
run('大工程历史隔离与事务',node,['--expose-gc','tools/performance-history-test.mjs'])
run('Godot IK、弹簧及采样回退',node,['tools/godot-constraints-test.mjs',...(process.env.OSSA_GODOT?[process.env.OSSA_GODOT]:[])])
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
run('三端事件与约束模式',node,['tools/runtime-contract-test.mjs'])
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
  run('脚本验帧、修复分支与单步回滚',node,['tools/workflow-e2e.mjs'])
  run('无头事务（预演/素材/撤销/切片）', node, ['tools/headless_txn_test.mjs'])
  run('无头 API（打开/查询/出帧）', node, ['tools/headless_selftest.mjs'])
  run('切片编辑器（外扩→DST 六顶点→重开）', node, ['tools/sliceedit_e2e.mjs'])
  run('SKEL 写出、重载与像素一致性',node,['tools/skel-output-e2e.mjs'])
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
  run('实时粒子贴图逐像素验收',node,['tools/rig-fx-browser-test.mjs'])
  run('离线评审与回传',node,['tools/review-browser-test.mjs'])
  run('粒子编程、连线和断网互动',node,['tools/studio-rules-browser-test.mjs'])
  run('Python 与编辑器历史、交付与分镜',node,['tools/shared-history-browser-test.mjs'])
  run('二维变形编辑与烘焙',node,['tools/warp-browser-test.mjs'])
  run('主题选择器、语言、持久化与工程隔离',node,['tools/theme-browser-test.mjs'])
  run('工作区导航、搜索、浮动面板与快捷键',node,['tools/desk-usage-test.mjs'])
  run('大图异步编码和回退一致性',node,['tools/png-worker-test.mjs'])
  run('实绘图层、角色投影和数位笔',node,['tools/paint-workshop-test.mjs'])
  run('波形音素校正与口型撤销',node,['tools/phoneme-browser-test.mjs'])
  run('粒子生命周期与渐变编辑',node,['tools/fx-life-browser-test.mjs'])
  run('粒子混合、纹理滚动与材质隔离',node,['tools/fx-core-browser-test.mjs'])
  run('粒子 GPU 顶点与分配预算',node,['tools/fx-gpu-test.mjs'])
  run('整块网格赋权与笔刷隔离',node,['tools/weight-island-test.mjs'])
  run('粒子文件格式和边界',node,['tools/particle-import-test.mjs'])
  run('粒子画板分层、蒙版和笔触',node,['tools/particle-paint-test.mjs'])
  run('粒子画库与工程历史',node,['tools/particle-art-test.mjs'])
  run('编辑器主题与预览联动',node,['tools/editor-theme-test.mjs'])
  run('粒子预设收藏、发射角度及范围拖动',node,['tools/fx-library-test.mjs'])
  run('特效工作区、曲线与拖尾',node,['tools/fx-browser-test.mjs'])
  run('部位校正与多岛绑定',node,['tools/role-rig-browser-test.mjs'])
  run('工作区切换、选骨、拖动、打帧与撤销',node,['tools/workspace-switch-test.mjs'])
  run('目录素材回存、图集和缩略图',node,['tools/performance-browser-test.mjs'])
  run('骨骼外观、粒子和姿势实操、烘焙与离线播放',node,['tools/effects-browser-test.mjs'])
  run('目录增量、校验和分块恢复',node,['tools/project-load-test.mjs'])
  run('动作捕捉预览、落帧与回退',node,['tools/mocap-browser-test.mjs'])
  run('PSD 自动绑骨、网格与像素对照',node,['tools/layer-binding-browser-test.mjs'])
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
