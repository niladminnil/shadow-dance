import assert from 'node:assert/strict'
import {State} from '../src/editor/state.js'
import {deliveryIssues,repairIssue,repairPlan} from '../src/core/delivery.js'
const s=new State()
s.doc={bones:[{name:'root',icon:'x'},{name:'b.2',parent:'root',icon:'y'}],slots:[],skins:[],
  studio:{inputs:[{name:'wind',value:0,min:0,max:2}]},
  animations:{'run.1':{bones:{'missing.a':{rotate:[{angle:1}]}},studioInputs:{wind:[{time:.2,value:3}]}}}}
s.rebuild()
const inspect=()=>deliveryIssues(s.doc,s.assets,'3.8.0')
assert.deepEqual(inspect().filter(x=>x.code==='SPINE_OMIT'&&x.bone).map(x=>x.bone),['root','b.2'])
const missing=inspect().find(x=>x.code==='ANIMATION_BONE_MISSING')
assert.ok(repairPlan(s,missing).choices.includes('b.2'))
assert.throws(()=>repairIssue(s,missing,'nonexistent',s.revision))
repairIssue(s,missing,'b.2',s.revision)
assert.equal(s.doc.animations['run.1'].bones['b.2'].rotate[0].angle,1)
const clamp=inspect().find(x=>x.code==='INPUT_KEY_CLAMPED')
assert.throws(()=>repairIssue(s,clamp,null,-1))
repairIssue(s,clamp,null,s.revision)
assert.equal(s.doc.animations['run.1'].studioInputs.wind[0].value,2)
s.undo();s.undo()
assert.ok(inspect().some(x=>x.code===missing.code))
s.redo();s.redo()
assert.ok(!inspect().some(x=>x.code===missing.code||x.code===clamp.code))
console.log('PASS per-object export losses, exact track relink, stale revision, clamp, undo and redo')
