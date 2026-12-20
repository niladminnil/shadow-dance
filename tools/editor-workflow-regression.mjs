import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { Timeline } from '../src/editor/timeline.js'
import { curveChannels, propertyTracks, keyRef, setHandle, curveSamples } from '../src/editor/curves.js'
import { normalizeDoc, serializeDoc } from '../src/core/spine.js'
import { sampleMulti } from '../src/core/skeleton.js'

const s=new State()
const newDoc=()=>({skeleton:{spine:'4.2.0',fps:30},bones:[{name:'root'}],slots:[{name:'s',bone:'root'}],
  studio:{inputs:[{name:'A',value:0,min:0,max:1}]},
  animations:{walk:{bones:{root:{
    translate:[{time:.2,x:0,y:0},{time:1.2,x:12,y:10}],
    scaley:[{time:.5,value:1},{time:1,value:1.5}],
  }},slots:{s:{rgba:[{time:0,color:'ffff00ff'},{time:1,color:'00ff00ff'}]}},
  studioInputs:{A:[{time:0,value:0},{time:1,value:1}]},physics:{tail:{mix:[{time:0,value:.4}]}}}}})
s.loadDoc(newDoc())
const rows=s.timelineRows()
const linked=propertyTracks({...s.doc.animations.walk.bones.root,translateX:[{time:1,value:2}]})
assert.equal(linked.get('x').track,'translateX')
assert.equal(linked.get('y').channel,1)
assert.equal(linked.get('scaleY').track,'scaley')
assert.ok(!linked.has('scaleX'))
const all=curveChannels(rows)
assert.equal(all.length,9)
const [x,y]=all.filter(c=>c.row.track==='translate')
assert.equal(x.channel,0)
assert.equal(y.channel,1)
setHandle(y,y.keys[0],y.keys[1],0,.5,15)
setHandle(y,y.keys[0],y.keys[1],2,1,14)
const value=tr=>sampleMulti(curveSamples(tr),.7,['value'])[0]
assert.ok(Math.abs(value(x)-6)<.001)
assert.ok(value(y)>10)
s.setTime(.7)
assert.ok(Math.abs(s.skel.bones[0].pose.y-value(y))<1e-5)
const raw=serializeDoc(s.doc,{version:'4.2.0'})
assert.equal(raw.animations.walk.bones.root.translate[0].curve.length,8)
const back=normalizeDoc(raw)
assert.deepEqual(back.animations.walk.bones.root.translate[0].curveAbsolute,y.keys[0].curveAbsolute)
const color=all.find(c=>c.row.kind==='slot' && c.channel===1)
color.write(color.keys[0],.5)
assert.equal(color.keys[0].color,'ff8000ff')
const tr=all.find(c=>c.row.track==='scaley')
assert.equal(tr.read(tr.keys[0]),1)
const tl=Object.assign(Object.create(Timeline.prototype),{state:s,mode:'dope',rows,draw(){},w:800,h:230,
  canvas:{getBoundingClientRect:()=>({left:0,top:0})},scrollT:0,scrollY:0,pxPerSec:260})
const i=rows.indexOf(y.row)
const e=(t,dy=9)=>({clientX:tl.t2x(t),clientY:tl.rowY(i)+dy,shiftKey:true,altKey:true})
tl.onDown(e(.1,1));tl.onMove(e(1.3,17));tl.onUp()
assert.deepEqual(s.sel.keys,y.keys.map(k=>keyRef(y.row,k)))
tl.onDown({...e(.2),shiftKey:false})
tl.onMove(e(.4));tl.onMove(e(.8));tl.onUp()
assert.deepEqual(y.keys.map(k=>k.time),[.8,1.8])
assert.deepEqual(s.sel.keys.map(k=>k.time),[.8,1.8])
assert.equal(y.keys[0].curveAbsolute[1][2],1.6)
s.undo()
assert.deepEqual(s.doc.animations.walk.bones.root.translate.map(k=>k.time),[.2,1.2])
s.redo()
assert.equal(s.doc.animations.walk.bones.root.translate[0].time,.8)
s.setAnim(null)
s.beginEdit('setup')
s.setBonePose('root','x',44)
s.endEdit()
s.rebuild()
assert.equal(s.skel.bones[0].setup.x,44)
s.undo()
assert.equal(s.skel.bones[0].setup.x,0)
s.setAnim('walk');s.autoKey=false
s.setBonePose('root','rotation',72)
assert.equal(s.doc.animations.walk.bones.root.rotate,undefined)
s.selectBone('root');s.keySelection(0)
assert.equal(s.doc.animations.walk.bones.root.rotate[0].angle,72)
console.log('Curve X/Y, split axes, RGBA, handle roundtrip, marquee, batch move, undo, setup and manual K passed')
