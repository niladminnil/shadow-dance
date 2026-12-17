import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {normalizeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {State} from '../src/editor/state.js'
import {makeCommands} from '../src/headless/commands.js'
import {cycleMotion} from '../src/core/cycle-motion.js'
const doc=normalizeDoc(JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url))))
const state=new State()
state.loadDoc(doc)
const cmds=makeCommands(state)
function measure(action){
  const times=[]
  for(let i=0;i<110;i++){
    const st=performance.now();action()
    if(i>=10)times.push(performance.now()-st)
  }
  return times.sort((a,b)=>a-b)[49]
}
const cycle=()=>cycleMotion(doc,{channels:[{bone:'torso',angle:2},{bone:'head',angle:4},{bone:'pelvis',y:6}]})
console.log({customPlan:'motion.direct' in cmds,cycleMs:measure(cycle),bones:doc.bones.length})
const {directMotion}=await import('../src/core/direction.js')
const plan={text:'先点头两次，再轻轻挥手，停顿 0.5 秒，然后鞠躬，踏步，跑步，跳跃，呼吸'}
const before=JSON.stringify(doc)
const {animation,report}=directMotion(doc,plan)
assert.equal(report.segments.length,9)
assert.equal(report.segments[3].duration,.5)
assert.equal(report.missing.length,0)
assert.equal(before,JSON.stringify(doc))
const skeleton=new Skeleton({...structuredClone(doc),animations:{direct:animation}})
for(let i=0;i<=Math.ceil(report.duration*60);i++){
  skeleton.applyAnimationAtTime('direct',Math.min(report.duration,i/60))
  for(const bone of skeleton.bones)assert.ok(Object.values(bone.world).every(Number.isFinite))
}
for(const channels of Object.values(animation.bones))for(const track of Object.values(channels)){
  assert.equal(track[0].time,0)
  assert.equal(track.at(-1).time,report.duration)
  for(let i=1;i<track.length;i++)assert.ok(track[i].time>track[i-1].time)
}
for(const text of ['不要点头','wave then fly','sit','jump 0s','run 99x','pause'])assert.throws(()=>directMotion(doc,{text}))
assert.throws(()=>directMotion(doc,{text:'nod',mapping:{head:'unknown'}}))
const beats=[{action:'wave',side:'right',seconds:1},{action:'bow'}]
assert.deepEqual(directMotion(doc,{beats}).animation,directMotion(doc,{text:'wave right 1s, bow'}).animation)
const result=cmds['motion.direct'].run({...plan,name:'greeting'})
assert.equal(result.keys,report.keys)
assert.throws(()=>cmds['motion.direct'].run({...plan,name:'greeting'}))
assert.equal(state.animName,'greeting');state.undo()
assert.ok(!state.doc.animations.greeting)
state.redo();assert.ok(state.doc.animations.greeting)
console.log('PASS direction',report.duration,report.keys,report.bones,measure(()=>directMotion(doc,plan))+'ms')
