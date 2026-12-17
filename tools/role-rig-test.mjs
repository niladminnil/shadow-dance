import assert from 'node:assert/strict'
import {alphaMesh} from '../src/editor/alpha-mesh.js'
import {classifyLayer,rolePlan,applyRolePlan,roleParent} from '../src/editor/role-rig.js'
import {State} from '../src/editor/state.js'
import {Assets} from '../src/core/assets.js'
import {decodeMesh} from '../src/core/mesh.js'
import {validateDoc} from '../src/core/validate.js'
import {exportSkel} from '../src/core/skel-write.js'

for(const [name,role,side] of [
  ['左手臂','arm','L'],['右手','hand','R'],['LArm','arm','L'],['lowerArm.L','forearm','L'],
  ['right_shin','shin','R'],['小腿_左','shin','L'],['UpperArm_R','upperArm','R'],
  ['Foot-Left','foot','L'],['腕.R','arm','R'],['左上腕','upperArm','L'],['右脚','foot','R'],
  ['torso','torso'],['hip','pelvis'],['hair','strand'],['ship','prop'],['head','head'],
]){
  const item=classifyLayer(name,'root',3)
  assert.equal(item.role,role,name)
  if(side)assert.equal(item.side,side,name)
}
let seed=34258
const rand=()=>((seed=Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
const rgba=(w,h,f)=>{
  const a=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)a[(y*w+x)*4+3]=f(x,y)
  return a
}
assert.equal(alphaMesh(4,4,rgba(4,4,()=>0)),null)
for(let i=0;i<256;i++){
  const w=1+Math.floor(rand()*77),h=1+Math.floor(rand()*77),ratio=rand()*.2
  const pixels=rgba(w,h,()=>rand()<ratio?Math.ceil(rand()*255):0)
  pixels[3]=1
  const m=alphaMesh(w,h,pixels,6+i%43)
  assert.equal(m.triangles.length,3*(2*m.vertices.length-2-m.hull))
  assert.ok(m.hull>=3&&m.hull<=m.vertices.length)
  const covered=new Uint8Array(w*h)
  for(let j=0;j<m.triangles.length;j+=6){
    const [x,y]=m.vertices[m.triangles[j]],[u,v]=m.vertices[m.triangles[j+2]]
    assert.ok(u>x&&v>y)
    for(let k=y;k<v;k++)covered.fill(1,k*w+x,k*w+u)
  }
  for(let k=0;k<w*h;k++)if(pixels[k*4+3])assert.equal(covered[k],1)
}
const cut=rgba(64,64,(x,y)=>x>5&&x<22&&y>=7&&y<53&&(x<13||y<15||y>43)?255:
  (x-43)**2+(y-30)**2<60?255:x===62&&y===62?1:0)
const m=alphaMesh(64,64,cut)
assert.equal(m.islands,3)
assert.ok(m.coverage<.6)
const doc={bones:[{name:'root'},{name:'crew',parent:'root',rotation:36,scaleX:-1.5,scaleY:.75,x:17,y:-9}],
  slots:[],skins:[{name:'default',attachments:{}}],animations:{}}
const assets=new Assets()
for(const [name,x,y] of [['Hand.L',-44,0],['Arm.L',-22,11],['Head',0,41],['Torso',0,20],['Pelvis',0,0],['Prop',0,-20],['Blank',10,10]]){
  doc.slots.push({name,bone:'crew',attachment:name})
  doc.skins[0].attachments[name]={[name]:{type:'region',width:80,height:45,x,y}}
  assets.addImage(name,{image:{name},width:64,height:64})
}
const s=new State()
s.loadDoc(doc,assets)
const before=JSON.stringify(s.doc)
const read=r=>r.name==='Blank'?rgba(64,64,()=>0):cut
const plan=rolePlan(s,{read})
assert.deepEqual(plan.skipped,['Blank'])
assert.equal(roleParent(plan,plan.layers[0]).slot,'Arm.L')
assert.equal(s.undoStack.length,0)
assert.equal(JSON.stringify(s.doc),before)
plan.layers.at(-1).enabled=false
const arm=plan.layers[1]
arm.start=[12,5];arm.end=[12,57]
const world={...s.skel.boneByName.get('crew').world}
const report=applyRolePlan(s,plan)
assert.equal(report.layers,5)
assert.equal(report.bones,6)
assert.equal(report.linked,4)
assert.equal(s.undoStack.length,1)
assert.equal(s.doc.bones.find(b=>b.name==='Hand.L_joint').parent,'Arm.L_joint_tip')
assert.equal(s.doc.slots.find(l=>l.name==='Prop').bone,'crew')
assert.ok(validateDoc(s.doc).ok)
let maxError=0,weighted=0
for(const layer of plan.layers.filter(l=>l.enabled)){
  const a=s.doc.skins[0].attachments[layer.slot][layer.key]
  const vertices=s.skel.computeWorldVertices(s.skel.slotByName.get(layer.slot),a)
  const decoded=decodeMesh(a)
  for(let i=0;i<decoded.verts.length;i++){
    const v=decoded.verts[i],u=a.uvs[2*i],t=a.uvs[2*i+1]
    assert.ok(v.infl.length>=1&&v.infl.length<=2)
    if(v.infl.length>1)weighted++
    assert.ok(Math.abs(v.infl.reduce((sum,f)=>sum+f.w,0)-1)<1e-8)
    const x=layer.att.x+(u-.5)*layer.att.width,y=layer.att.y+(.5-t)*layer.att.height
    maxError=Math.max(maxError,Math.abs(vertices[2*i]-world.x-world.a*x-world.b*y),Math.abs(vertices[2*i+1]-world.y-world.c*x-world.d*y))
  }
}
assert.ok(maxError<.00001&&weighted>0)
const original=s.skel.boneByName.get('Hand.L_joint').world.x
s.doc.bones.find(b=>b.name==='Arm.L_joint_tip').rotation=45
s.rebuild()
assert.ok(Math.abs(s.skel.boneByName.get('Hand.L_joint').world.x-original)>1)
for(const version of ['4.2.0','4.3.13'])assert.ok(exportSkel(s.doc,{version}).length>1000)
assert.throws(()=>applyRolePlan(s,plan),/Stale/)
s.undo()
assert.equal(JSON.stringify(s.doc),before)
const reject=rolePlan(s,{read})
reject.layers[0].start=reject.layers[0].end
assert.throws(()=>applyRolePlan(s,reject),/Axis/)
assert.equal(s.undoStack.length,0)
assert.equal(JSON.stringify(s.doc),before)
console.log('PASS 256 masks, 17 labels, transparent islands, linked joints, mirrored nonuniform group, invalid preview and SKEL',JSON.stringify({maxError,weighted,coverage:m.coverage,...report}))
