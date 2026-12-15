import assert from 'node:assert/strict'
import { parseSkel } from '../src/core/skel.js'
import { normalizeDoc, serializeDoc, spineExportReport, animationDuration } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { validateDoc } from '../src/core/validate.js'
import { State } from '../src/editor/state.js'

const close=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,a+' != '+b)
const wire={
  skeleton:{spine:'4.3.75-beta'},
  bones:[{name:'root'},{name:'handle',parent:'root',x:10},{name:'hand',parent:'root'},{name:'sign',parent:'root'}],
  slots:['one','two','three'].map((name,i)=>({name,bone:'hand',attachment:['shape','copy',null][i]})),
  skins:[{name:'default',attachments:{
    one:{shape:{type:'mesh',vertices:[0,0,10,0,10,10],uvs:[0,0,1,0,1,1],triangles:[0,1,2],hull:3}},
    two:{copy:{type:'linkedmesh',slot:'one',source:'shape'}},
    three:{hole:{type:'clipping',inverse:true,convex:true,end:'two',vertexCount:3,vertices:[0,0,10,0,10,10]}},
  }}],
  constraints:[
    {type:'transform',name:'turn',bones:['hand'],source:'handle',localTarget:true,localSource:true,clamp:true,
      properties:{x:{offset:1,to:{rotate:{offset:3,scale:2,max:40}}}}},
    {type:'slider',name:'show',animation:'shape',mix:1,time:0},
  ],
  animations:{
    shape:{bones:{sign:{translatex:[{value:0},{time:1,value:100}]}},
      attachments:{default:{one:{shape:{deform:[{},{time:1,vertices:[4,3]}]}}}}},
    perform:{bones:{handle:{translatex:[{},{time:1,value:40}]}},
      slider:{show:{time:[{value:0,curve:[1/3,0,2/3,1]},{time:1,value:1}]}},
      drawOrderFolder:[{slots:['one','three'],keys:[{offsets:[{slot:'one',offset:1}]},{time:1.25}]}]},
  }
}
const doc=normalizeDoc(structuredClone(wire))
assert.equal(validateDoc(doc).ok,true)
assert.equal(animationDuration(doc.animations.perform),1.25)
assert.equal(animationDuration({slider:{a:{mix:[{time:4}]}}}),4)
const raw=serializeDoc(doc,{version:'4.3.0',strict:true})
assert.ok(raw.skins[0].attachments.three.hole.inverse)
assert.equal(raw.skins[0].attachments.two.copy.slot,'one')
assert.equal(raw.constraints[0].source,'handle')
assert.deepEqual(raw.animations.perform.slider.show.time[0].curve,[1/3,0,2/3,1])
for (const model of [doc,normalizeDoc(raw)]) {
  const sk=new Skeleton(model)
  for (const t of [.5,0,1.25,.5]) {
    sk.applyAnimationAtTime('perform',t)
    close(sk.bones[2].world.rot,t===0?21:40)
    close(sk.bones[3].world.x,Math.min(100,t*100))
    close(sk.slots[1].deform.data[0],Math.min(4,t*4))
    assert.deepEqual(sk.drawOrder,t===1.25 ? [0,1,2] : [2,1,0])
  }
  Object.assign(model.slider[0],{bone:'handle',property:'x',local:true,from:10,scale:.025,loop:true,mix:.5})
  const driven=new Skeleton(model)
  driven.applyAnimationAtTime('perform',.25)
  close(driven.bones[3].world.x,12.5)
  driven.applyAnimationAtTime('perform',1)
  close(driven.bones[3].world.x,0)
}
const state=new State()
state.loadDoc(wire)
state.setAnim('shape',{time:.5})
state.setDeformOffset('two','copy',0,5,7)
assert.equal(state.doc.animations.shape.deform.default.one.shape[1].vertices[0],5)
assert.equal(state.doc.animations.shape.deform.default.two,undefined)
state.renameSlot('one','source')
assert.equal(state.doc.skins[0].attachments.two.copy.slot,'source')
assert.equal(state.doc.animations.perform.drawOrderFolder[0].slots[0],'source')
assert.equal(state.deleteSlot('source').code,'LINKED_MESH_IN_USE')
assert.equal(validateDoc(state.doc).ok,true)
state.undo()
assert.equal(state.doc.skins[0].attachments.two.copy.slot,'one')
const old=spineExportReport(doc,'4.2.0')
for (const label of ['slider','transform','分组层序','逆向裁剪','跨槽链接']) assert.ok(old.warnings.some(w=>w.includes(label)),label)
const invalid=structuredClone(doc)
invalid.slider[0].animation='absent'
invalid.slider[0].property='oops'
invalid.animations.perform.slider.show.mix=[{value:2}]
invalid.transform[0].properties.x.to={oops:{}}
const errors=validateDoc(invalid).errors.map(e=>e.code)
for (const code of ['SLIDER_ANIMATION_MISSING','SLIDER_PROPERTY_INVALID','SLIDER_VALUE_INVALID','TRANSFORM_MAPPING_INVALID']) assert.ok(errors.includes(code))

// Synthetic, self-authored wire data exercises the unified index and the
// trailing slider clip reference. No external skeleton assets are required.
const bytes=[]
const v=n=>{assert.ok(n<128);bytes.push(n)}
const f=n=>{const b=Buffer.alloc(4);b.writeFloatBE(n);bytes.push(...b)}
const str=text=>{v(text.length+1);bytes.push(...Buffer.from(text))}
bytes.push(...new Uint8Array(8))
str('4.3.75-beta')
;[0,0,100,100,100].forEach(f)
v(0); v(0); v(1); str('root')
;[0,0,0,1,1,0,0].forEach(f)
v(0);f(25);v(0)
v(0);v(1);str('smile');v(4);v(16)
v(0);v(0);v(0);v(1);str('hold')
v(1);v(0);v(0);v(0);v(0);v(0);v(0)
v(1);v(0);v(1);v(0);v(1);v(0);f(.5);f(.8)
v(0);v(0);v(0);v(0);v(0)
const binary=Uint8Array.from(bytes)
const skel=parseSkel(binary)
assert.equal(skel.doc.bones[0].length,25)
assert.equal(skel.doc.slider[0].animation,'hold')
close(skel.doc.animations.hold.slider.smile.time[0].value,.8)
for (let i=0;i<binary.length;i++) assert.throws(()=>parseSkel(binary.slice(0,i)))
assert.throws(()=>parseSkel(Uint8Array.of(...binary,9)),/trailing/)
const sim=normalizeDoc({skeleton:{spine:'4.3.75-beta'},bones:[{name:'root'},{name:'b',length:100,parent:'root'}],
  constraints:[{type:'physics',name:'push',bone:'b',x:1,y:1,gravity:1,wind:1}],animations:{idle:{}}})
const physics=new Skeleton(sim)
for(const frame of [3,0,1,2,3]) {
  physics.applyAnimationAtTime('idle',frame/60)
  const x=[0,0,.0277777778,.0783950617][frame]
  close(physics.bones[1].world.x,x)
  close(physics.bones[1].world.y,-x)
}
console.log('PASS 4.3 SKEL, truncation, property mappings, animated + bone sliders, folders, cross-slot FFD, downgrade warnings, physics')
const count=20_000
const chain=Array.from({length:count},(_,i)=>({name:'b'+i,parent:i?'b'+(i-1):null,x:1})).reverse()
const deep=new Skeleton(normalizeDoc({bones:chain}))
assert.equal(deep.bones[0].depth,count-1)
assert.equal(deep.bones[0].world.x,count)
assert.throws(()=>new Skeleton(normalizeDoc({bones:[{name:'a',parent:'b'},{name:'b',parent:'a'}]})),{code:'BONE_CYCLE'})
console.log('PASS 4.3 SKEL, mappings, sliders, cross-slot FFD, physics, 20,000 reversed bones, cycle rejection')
