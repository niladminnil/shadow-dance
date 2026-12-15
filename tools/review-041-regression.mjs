// Regression harness for the 11 independent v0.4.1 reproductions, plus a paired-axis control.
import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { Panels } from '../src/editor/panels.js'
import { Timeline } from '../src/editor/timeline.js'
import { Viewport } from '../src/editor/viewport.js'
import { importFiles, openProjectFile, saveProject, exportSpine } from '../src/editor/io.js'
import { createRuntime, buildDrawList } from '../runtime/ossa-runtime.js'
import { makeCommands, diffDoc, snapshotDoc } from '../src/headless/commands.js'
const cases = new Map()
const out = (id,data) => cases.set(id,data)
const file = (data,name) => new File([data],name,{type:'application/json'})
const rootBone = () => [{name:'root'}]
const read = async text => {
  const s = new State()
  const f = file(text, 'sample.json')
  if (!await importFiles(s, [{name:f.name,file:f}])) throw Error('无法读取合成 JSON')
  return s
}
const reopen = async s => {
  const saved = await saveProject(s,{download:false})
  const next = new State()
  await openProjectFile(next,file(saved.text,'sample.ossa.json'))
  return next
}
function x(s,time=0) {
  s.skel.applyAnimationAtTime('walk',time)
  return s.skel.bones[0].pose.x
}
// A 用同一条直线运动对照分轴轨、普通合轨。
for (const separate of [true,false]) {
  const track = separate ? {translatex:[{time:0,value:0},{time:1,value:100}]} :
    {translate:[{time:0,x:0,y:0},{time:1,x:100,y:0}]}
  const s = await read(JSON.stringify({skeleton:{spine:'4.2.22'},bones:rootBone(),
    animations:{walk:{bones:{root:track}}}}))
  const n = await reopen(s)
  const json = (await exportSpine(n, '4.2.0', {download:false})).files.find(f=>f.name.endsWith('.json')).data
  const e = await read(json)
  out(separate?'A1 分轴':'A2 合轨对照',{导入X:x(s,.5),原生重开X:x(n,.5),
    导出再导入X:x(e,.5),摄影表骨骼轨:s.timelineRows().filter(r=>r.kind==='bone').map(r=>r.track),
    导出动作:JSON.parse(json).animations.walk})
}
// B 通过属性面板入口分别检查初始姿态和自动帧。
{
  const s = new State()
  s.selectBone('root')
  const edit = v => {
    s.beginEdit('属性')
    Panels.prototype.applyNum.call({state:s},'bone','x',v)
    s.endEdit()
  }
  edit(123)
  const shown = s.skel.bones[0].pose.x
  const saved = await reopen(s)
  s.rebuild()
  out('B1 初始姿态',{面板设置后X:shown,重建X:s.skel.bones[0].pose.x,原生重开X:saved.skel.bones[0].pose.x})
  s.addAnimation('idle')
  s.autoKey = false
  edit(100)
  out('B2 自动帧关闭',{自动帧:s.autoKey,平移轨:s.doc.animations.idle.bones?.root?.translate || []})
}
// C 复用摄影表的坐标换算、命中和鼠标处理，仅模拟画布位置，省略绘制。
{
  const s = new State()
  s.addAnimation('idle')
  s.setBonePose('root','rotation',20,{key:true,time:1})
  const t = Object.assign(Object.create(Timeline.prototype),{state:s,mode:'dope',
    canvas:{getBoundingClientRect:()=>({left:0,top:0})},scrollT:0,scrollY:0,pxPerSec:260,
    draw(){},rows:s.timelineRows()})
  const i = t.rows.findIndex(r=>r.track==='rotate')
  if(i<0) throw Error('未找到旋转轨')
  const event = time=>({clientX:t.t2x(time),clientY:t.rowY(i)+9,altKey:true})
  t.onDown(event(1))
  const targets=[1.2,1.5,1.8]
  const observed=targets.map(time=>{t.onMove(event(time));return s.doc.animations.idle.bones.root.rotate[0].time})
  t.onUp()
  out('C 摄影表连续拖动',{目标秒:targets,关键帧秒:observed})
}
function meshState(named) {
  const s = new State()
  const vertices = named ? [0,0,10,0,0,10] : [1,0,0,0,1, 1,0,10,0,1, 1,0,0,10,1]
  const attachments = {body:{arm:{type:'mesh',uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3,vertices}}}
  const skins = named ? [{name:'default',attachments:{}},{name:'costume',attachments}] :
    [{name:'default',attachments}]
  s.loadDoc({bones:rootBone(),slots:[{name:'body',bone:'root',attachment:'arm'}],skins,animations:{idle:{}}})
  if(named) s.setSkin('costume')
  return s
}
// D 只在命名皮肤上存在的网格。
{
  const s = meshState(true)
  const visible = !!s.skel.currentAttachment(s.skel.slots[0])
  const editable = !!s.meshAttachment('body','arm')
  s.setDeformPair('body','arm',0,200,100)
  s.applyPose()
  out('D 命名皮肤',{显示找到附件:visible,编辑找到附件:editable,写入皮肤:Object.keys(s.doc.animations.idle.deform||{}),
    当前插槽有形变:!!s.skel.slots[0].deform})
}
// E 运行时与求值结果对照。
{
  const slots = ['a','b'].map(name=>({name,bone:'root',attachment:name}))
  const tile = {type:'region',width:10,height:10}
  const r = createRuntime({bones:rootBone(),slots,skins:[{name:'default',attachments:{a:{a:{...tile}},b:{b:{...tile}}}}],
    events:{step:{}},animations:{walk:{bones:{root:{rotate:[{time:0,angle:0},{time:1,angle:30}]}},
    drawOrder:[{time:0,offsets:[{slot:'a',offset:1}]}],events:[{time:.5,name:'step'}]}}})
  r.state.setAnimation('walk',{loop:true})
  const counts = [r.state.update(.5).length,r.state.update(.5).length]
  out('E1 动态层序',{骨架顺序:r.skeleton.drawOrder.map(i=>slots[i].name),绘制列表:buildDrawList(r.skeleton,r.assets).map(v=>v.slot)})
  out('E2 循环事件',{周期秒:r.state.duration,事件秒:.5,每次前进半秒的事件数:counts})
}
// F 调用无头命令注册表，测试编辑与结果检查。
{
  const s = new State()
  const c = makeCommands(s)

  c['anim.create'].run({name:'idle'})
  const rotate=value=>c['keyframe.insert'].run({bone:'root',time:0,track:'rotate',value})
  rotate(2)
  const before=snapshotDoc(s)
  rotate(50)
  const after=snapshotDoc(s)
  const angle=doc=>doc.animations.idle.bones.root.rotate[0].angle
  out('F1 关键帧差异',{修改前:angle(before),修改后:angle(after),计数:diffDoc(before,after).counts})
  s.doc.animations.idle.bones.missing={rotate:[{time:0,angle:1}]}
  out('F2 不存在的骨骼轨',c['doc.validate'].run({}))
  for (const name of Object.keys(c).filter(k=>k.startsWith('mesh.'))) {
    try {
      const cmd=makeCommands(meshState(false))[name]
      out('F3 '+name,await cmd.run({slot:'body',attachment:'arm',max:2,indexes:[0],locked:true}))
    } catch(e){out('F3 '+name,{错误:e.message})}
  }
}
// G 空画布点击权重刷应给出提示。
{
  const mock={state:new State(),deformTarget:()=>null,pickAttachment:()=>null}
  try {Viewport.prototype.startWeight.call(mock,{x:0,y:0},{altKey:false});out('G 空白处权重刷','正常返回')}
  catch(e) {out('G 空白处权重刷',{错误:e.message})}
}


const failures = []
for (const [label, data] of cases) {
  try {
    switch (label.split(' ')[0]) {
      case 'A1': case 'A2':
        assert.deepEqual([data.导入X, data.原生重开X, data.导出再导入X], [50,50,50])
        assert(data.摄影表骨骼轨.length)
        break
      case 'B1': assert.deepEqual(Object.values(data), [123,123,123]); break
      case 'B2': assert.equal(data.平移轨.length, 0); break
      case 'C': assert.deepEqual(data.关键帧秒, data.目标秒); break
      case 'D': assert(data.显示找到附件 && data.编辑找到附件 && data.当前插槽有形变); assert.deepEqual(data.写入皮肤,['costume']); break
      case 'E1': assert.deepEqual(data.骨架顺序,['b','a']); assert.deepEqual(data.绘制列表,data.骨架顺序); break
      case 'E2': assert.deepEqual(data.每次前进半秒的事件数,[1,0]); break
      case 'F1': assert(data.计数.changed > 0); break
      case 'F2': assert.equal(data.ok, false); break
      case 'F3': assert(!data.错误); break
      case 'G': assert.equal(data, '正常返回'); break
      default: throw Error('Unexpected case')
    }
  } catch (error) { failures.push(label); console.error(label, JSON.stringify(data), error.message) }
}
assert.equal(cases.size, 14)
assert.deepEqual(failures, [])
console.log('v0.4.1 regression: 11 issues resolved (14 checks including control and three mesh routes)')
