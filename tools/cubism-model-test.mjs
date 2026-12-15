import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { saveProject,openProjectFile } from '../src/editor/io.js'
import { exportParameters } from '../src/core/parameter-exchange.js'
import { loadCubismFiles,modelInputs,readModelClip,importCubismClips,keyCubismPose,cubismSampler } from '../src/core/cubism-model.js'
import { validateDoc } from '../src/core/validate.js'
import { bakeCubismLayer } from '../src/core/cubism-bake.js'

function file(name,data) {
  const f=new File([JSON.stringify(data)],name.split('/').at(-1))
  Object.defineProperty(f,'webkitRelativePath',{value:name})
  return f
}
const index={
  Version:3,FileReferences:{
    Moc:'rig.moc3',Textures:['tex/z.png','tex/a.png'],DisplayInfo:'rig.cdi3.json',
    Motions:{Idle:[{File:'actions/idle.motion3.json'}]},Expressions:[{Name:'Smile',File:'smile.exp3.json'}],
    Physics:'rig.physics3.json',
  },
  Groups:[{Target:'Parameter',Name:'EyeBlink',Ids:['Eye']},{Target:'Parameter',Name:'LipSync',Ids:['Mouth']}],
}
const expression={Type:'Live2D Expression',FadeInTime:.6,FadeOutTime:.2,Parameters:[
  {Id:'Eye',Value:.1,Blend:'Multiply'},{Id:'Mouth',Value:.1,Blend:'Add'},
  {Id:'Angle',Value:15,Blend:'Overwrite'},{Id:'Zero',Value:6,Blend:'Multiply'},
]}
const motion={Version:3,Meta:{Duration:1,Fps:24,Loop:true},Curves:[
  {Target:'Parameter',Id:'Angle',Segments:[0,-10,0,1,10]},
  {Target:'Parameter',Id:'Eye',Segments:[0,1,0,1,.6]},
  {Target:'Model',Id:'EyeBlink',Segments:[0,1,0,1,0]},
  {Target:'Model',Id:'LipSync',Segments:[0,0,0,1,.5]},
  {Target:'PartOpacity',Id:'Arm',Segments:[0,0,0,1,.4]},
]}
const selected=[file('目录/rig.model3.json',index),file('目录/rig.moc3'),file('目录/tex/a.png'),file('目录/tex/z.png'),
  file('目录/actions/idle.motion3.json',motion),file('目录/smile.exp3.json',expression),
  file('目录/rig.cdi3.json',{Parameters:[{Id:'Mouth',Name:'嘴',GroupId:'Face'}],ParameterGroups:[{Id:'Face',Name:'脸'}]})]
const bundle=await loadCubismFiles(selected)
assert.equal(bundle.renderable,true)
assert.equal(bundle.clips[0].group,'Idle')
assert.equal(bundle.labels.get('Mouth').group,'脸')
assert.deepEqual(bundle.textures.map(f=>f.name),['z.png','a.png'])
assert.ok(bundle.warnings.some(w=>w.includes('rig.physics3.json')))
assert.equal((await loadCubismFiles(selected.slice(0,3))).renderable,false)
assert.equal((await loadCubismFiles(selected.slice(1))).renderable,true)
await assert.rejects(loadCubismFiles([...selected,selected[0]]))
for (const Moc of ['https://invalid/model','../../escape.moc3','C:/model.moc3']) {
  await assert.rejects(loadCubismFiles([file('id/rig.model3.json',{Version:3,FileReferences:{...index.FileReferences,Moc}})]))
}
const s=new State()
const defs=modelInputs([{name:'Angle',min:-30,max:30,value:0},{name:'Eye',min:0,max:1,value:1},{name:'Mouth',min:0,max:1,value:.1},{name:'Zero',min:0,max:1,value:0}])
assert.throws(()=>modelInputs([{name:'__proto__',value:0,min:0,max:1}]))
assert.throws(()=>modelInputs([{name:'NaN',value:NaN,min:0,max:1}]))
assert.throws(()=>modelInputs([defs[0],defs[0]]))
const rows=await Promise.all(bundle.clips.map(async clip=>({title:clip.label,raw:await readModelClip(clip)})))
const prev=JSON.stringify(s.doc)
assert.throws(()=>importCubismClips(s,defs,[...rows,{raw:{Version:3,Curves:[{}]}}]))
assert.equal(JSON.stringify(s.doc),prev)
const result=importCubismClips(s,defs,rows)
assert.equal(s.undoStack.length,1)
assert.equal(result.names.length,2)
assert.equal(result.added,4)
assert.equal(s.animName,result.names[0])
const frame=cubismSampler(s,bundle,defs)(.5)
assert.equal(frame.values.Angle,0)
assert.equal(frame.values.Eye,.4)
assert.equal(frame.parts.Arm,.2)
assert.equal(frame.values.Mouth,.25)
const expr=cubismSampler(s,bundle,defs,expression)(.5,{Angle:-5},.5)
assert.equal(expr.values.Angle,-5)
assert.ok(Math.abs(expr.values.Eye-.22)<1e-6)
assert.ok(Math.abs(expr.values.Mouth-.3)<1e-6)
keyCubismPose(s,defs,{Eye:.25,Mouth:.625},.5,bundle)
const keyed=cubismSampler(s,bundle,defs)(.5)
assert.equal(keyed.values.Eye,.25)
assert.equal(keyed.values.Mouth,.625)
s.undo()
assert.throws(()=>keyCubismPose(s,defs,{Eye:1},1,bundle),/EyeBlink/)
assert.deepEqual(exportParameters(s).Curves,[2,3,0,1,4].map(i=>motion.Curves[i]))
s.setAnim(result.names[1])
assert.deepEqual(exportParameters(s,true,{preserveBlend:true}),expression)
keyCubismPose(s,defs,{Eye:.75,Zero:.5},0)
const changed=exportParameters(s,true,{preserveBlend:true}).Parameters
assert.equal(changed[0].Value,.75)
assert.equal(changed[3].Blend,'Overwrite')
s.undo()
assert.deepEqual(exportParameters(s,true,{preserveBlend:true}),expression)
s.setAnim(result.names[0])
keyCubismPose(s,defs,{Angle:-4,Mouth:.3},.5)
assert.equal(s.time,.5)
assert.equal(cubismSampler(s,bundle,defs)(.5).values.Angle,-4)
assert.deepEqual(exportParameters(s).Curves.find(c=>c.Id==='Mouth').Segments,[0,.1,2,.5,.3,0,1,.3])
assert.equal(validateDoc(s.doc).ok,true)
const save=await saveProject(s,{download:false})
assert.ok(!save.text.includes('rig.moc3'))
const copy=new State()
await openProjectFile(copy,new Blob([save.text]))
assert.deepEqual(exportParameters(copy),exportParameters(s))
copy.setAnim(result.names[1])
assert.deepEqual(exportParameters(copy,true,{preserveBlend:true}),expression)
s.undo()
s.undo()
assert.equal(s.doc.studio?.inputs?.length||0,0)
importCubismClips(s,[],[{title:'blink',raw:{Version:3,Curves:[motion.Curves[2]]}}])
assert.equal(exportParameters(s).Meta.Duration,1)
assert.deepEqual(exportParameters(s).Curves,[motion.Curves[2]])
const abort=new AbortController()
const plan={name:'sample',parent:'root',size:512,fps:24,start:0,end:1,signal:abort.signal}
const old=s.assets
await assert.rejects(bakeCubismLayer(s,{...plan,end:60}),/128 MiB/)
await assert.rejects(bakeCubismLayer(s,{...plan,capture:async()=>{abort.abort()}}),{name:'AbortError'})
await assert.rejects(bakeCubismLayer(s,{...plan,signal:null,capture:async()=>{s.revision++}}),/工程发生变化/)
assert.equal(s.assets,old)
assert.equal(s.doc.slots.length,0)
console.log('PASS Cubism manifests, ordered textures, batch undo, model channels, expression modes, edited curves and native roundtrip')
