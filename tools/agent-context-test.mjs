#!/usr/bin/env node
// ContextBuilder 单元测试（阶段 4 第一步）
import { buildBrief, estimateTokens } from '../src/agent/context-builder.js'

let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

const tools = [
  { name: 'scene.query', write: false, desc: '查询场景' },
  { name: 'render.frame', write: false, desc: '渲染一帧' },
  { name: 'bone.create', write: true, desc: '新建骨骼' },
  { name: 'bone.update', write: true, desc: '修改骨骼' },
  { name: 'keyframe.insert', write: true, desc: '打关键帧' },
  { name: 'anim.create', write: true, desc: '新建动画' },
]

const brief = buildBrief({
  userGoal: '给角色加一个待机动画',
  project: { name: 'paper-robot', bones: 25, slots: 10, anims: 9, anim: 'idle', time: 0 },
  tools,
  permission: 'suggest',
  skills: [{ name: 'idle-animation', when: '制作待机动画' }],
  errors: [{ code: 'CONFLICT', hint: '已有事务打开，先提交或回滚' }],
  budget: 6000,
})
check('包含角色段', /## 角色/.test(brief.text))
check('包含目标', /给角色加一个待机动画/.test(brief.text))
check('包含项目摘要', /paper-robot/.test(brief.text) && /25/.test(brief.text))
check('包含工具列表', brief.text.includes('bone.create'))
check('包含硬规则', /## 硬规则/.test(brief.text))
check('工具计数', brief.toolCount === 6, String(brief.toolCount))
check('token 估算', brief.estimatedTokens === estimateTokens(brief.text) && brief.estimatedTokens > 0)
check('预算内', brief.estimatedTokens <= 6000, String(brief.estimatedTokens))

const ro = buildBrief({ tools, permission: 'readonly' })
check('只读模式过滤写工具', ro.toolCount === 2, String(ro.toolCount))

const tight = buildBrief({ tools, budget: 250 })
check('紧预算不超太多', tight.estimatedTokens <= 300, String(tight.estimatedTokens))
check('紧预算保留硬规则', /## 硬规则/.test(tight.text))

process.exit(failed ? 1 : 0)
