#!/usr/bin/env node
// 阶段 6 验收：Adapter 契约 / Spine JSON 往返 / SCML 样板 / 能力矩阵 / lossReport
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registry } from '../src/formats/index.js'
import { normalizeDoc } from '../src/core/spine.js'

const root = fileURLToPath(new URL('..', import.meta.url))
let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

const spine = registry.get('spine-json')
const scml = registry.get('scml')
check('注册表含 spine-json', !!spine)
check('注册表含 scml', !!scml)
check('能力矩阵含两适配器', Object.keys(registry.capabilitiesMatrix()).length === 2)

// 1) Spine JSON 往返（真实工程）
const raw = fs.readFileSync(path.join(root, 'samples', 'paper-robot', 'paper-robot.json'), 'utf8')
const imported = await spine.import(raw)
const exported = await spine.export(imported.doc)
const back = await spine.import(exported.text)
check('Spine 往返骨骼数一致', back.doc.bones.length === imported.doc.bones.length, `${imported.doc.bones.length} -> ${back.doc.bones.length}`)
check('Spine 往返插槽数一致', back.doc.slots.length === imported.doc.slots.length)
check('Spine 往返动画名一致', Object.keys(back.doc.animations).sort().join(',') === Object.keys(imported.doc.animations).sort().join(','))
check('Spine validate ok', spine.validate(back.doc).ok)
check('Spine 无损报告', spine.lossReport(back.doc).lossless === true)

// 2) SCML 样板往返（合成文档）
const synthetic = normalizeDoc({
  skeleton: { width: 400, height: 400 },
  bones: [{ name: 'root' }, { name: 'torso', parent: 'root', x: 0, y: 10 }],
  slots: [{ name: 'body', bone: 'torso' }],
  skins: [{ name: 'default', attachments: {} }],
  animations: { idle: { bones: { torso: { x: [{ time: 0, value: 0, curve: 'linear' }, { time: 1, value: 3, curve: 'linear' }] } } } },
})
const scmlOut = await scml.export(synthetic)
const scmlBack = await scml.import(scmlOut.text)
check('SCML 骨骼往返', scmlBack.doc.bones.length === synthetic.bones.length, `${synthetic.bones.length} -> ${scmlBack.doc.bones.length}`)
check('SCML 动画往返', !!scmlBack.doc.animations.idle)
check('SCML 关键帧往返', scmlBack.doc.animations.idle.bones.torso.x.length === 2)
check('SCML 有损报告', scmlOut.loss.lossless === false && scmlOut.loss.dropped.includes('meshes'))

// 3) 跨格式导出计划
const plan = registry.planExport('spine-json', 'scml', synthetic)
check('跨格式有损计划', plan.dropped.length > 0)

// 4) 校验错误
const broken = normalizeDoc({ bones: [{ name: 'root' }], slots: [{ name: 's', bone: 'missing' }], animations: {} })
check('validate 报缺失骨骼', spine.validate(broken).ok === false)

process.exit(failed ? 1 : 0)
