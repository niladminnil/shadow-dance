// Run from any directory. Set UNITY_MANAGED to the folder containing UnityEngine.CoreModule.dll
// and ROSLYN_CSC to csc.exe to check both the component and the optional Unity verifier.
import {readFileSync as read,writeFileSync as write,mkdirSync,existsSync,mkdtempSync} from 'node:fs'
import {dirname,resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {normalizeDoc,cloneDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {prepareStudioSample} from '../src/core/studio-sample.js'
import {Assets} from '../src/core/assets.js'
import {zip,unzip} from '../src/core/zip.js'
import {parseColor} from '../src/core/math.js'

const root=fileURLToPath(new URL('../',import.meta.url))
const base=join(root,'samples/paper-robot/paper-robot.')
const sample=prepareStudioSample(normalizeDoc(JSON.parse(read(base+'json','utf8'))))
const assets=new Assets()
assets.addAtlas(read(base+'atlas','utf8'),{'paper-robot.png':{image:new Blob([read(base+'png')],{type:'image/png'})}})
const testDir=mkdtempSync(join(tmpdir(),'ShadowDanceRig-'))
const csc=join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const checker=join(testDir,'check.exe')
const managed=process.env.UNITY_MANAGED
const output=process.argv[2] && resolve(process.argv[2])
const execute=(bin,args)=>execFileSync(bin,args,{windowsHide:true,stdio:'inherit'})

function weightedRig() {
  const doc=cloneDoc(sample)
  const mesh=doc.skins[1].attachments.torso.torso
  mesh.bones=[]
  const points=mesh.vertices
  mesh.vertices=[]
  for (let i=0;i<4;i++) {
    mesh.bones.push(2,0,1)
    mesh.vertices.push(points[i*2],points[i*2+1],.35,points[i*2]+1,points[i*2+1]-1,.65)
  }
  const deform=doc.animations.walk.deform.costume.torso.torso
  deform[1].offset=3
  deform[0].curve=[.25,-.2,.7,.8]
  doc.animations.walk.slots.torso={
    rgba:[{time:0,color:'00ffffff'},{time:1,color:'91ee78ff'}],
    alpha:[{time:.2,value:.25,curve:'stepped'},{time:.6,value:.9}],
    attachment:[{time:.5,name:null},{time:.6,name:'torso'}],
  }
  doc.animations.walk.bones.head.shear=[{time:0,x:0,y:1,curveAbsolute:[[.2,4,.3,-2],[.1,2,.26,7]]},{time:.5,x:-1,y:2}]
  doc.animations.walk.bones.head.scale=[{time:0,x:1,y:1,curve:'inverse-stepped'},{time:.8,x:1.3,y:.8}]
  const face=doc.skins[0].attachments.face?.['face-open']
  assert.ok(face)
  face.sequence={count:3,start:1,digits:2,setup:1}
  for (const [i,region] of ['face-open','face-shut','face-smile'].entries()) assets.regions.set('face-open0'+(i+1),assets.regions.get(region))
  doc.animations.walk.attachments={default:{face:{'face-open':{sequence:[
    {time:.1,index:0,mode:'pingpongreverse',delay:.075},
    {time:.55,index:1,mode:'loop',delay:.09},
  ]}}}}
  doc.animations={walk:doc.animations.walk}
  doc.physics=[]
  delete doc.studio
  return doc
}

function tintRig() {
  const doc=weightedRig()
  doc.slots.find(slot=>slot.name==='head').dark='010204'
  doc.slots.find(slot=>slot.name==='torso').dark='cafeba'
  doc.animations.walk.slots.head={rgba2:[
    {time:.1,light:'aabbccdd',dark:'1a2836',curveAbsolute:[null,null,null,null,[.2,.1,.46,.5],[.28,.7,.51,.7],[.34,1,.37,.1]]},
    {time:.65,light:'2468bcff',dark:'eeccaa'}]}
  doc.animations.walk.slots.pelvis={rgb2:[
    {time:0,light:'aa3300',dark:'bbddff',curve:'stepped'},
    {time:.42,light:'ffdd12',dark:'132435'}]}
  return doc
}

function compare(skel,rig,data) {
  let poses=0,bones=0,vertices=0,worst=0
  const lines=data.trim().split('\n')
  for (const skin of rig.skins) {
    skel.setSkinLayers([skin.name])
    for (const clip of rig.clips) {
      const steps=Math.ceil(clip.duration*60)
      for (let i=0;i<=steps;i++) {
        const t=steps ? clip.duration*i/steps : 0
        skel.applyAnimationAtTime(clip.name,t)
        const result=lines[poses++].trim().split(' ').map(Number)
        let cursor=0
        function check(value,label) {
          const current=result[cursor++], delta=Math.abs(current-value)
          if (!(delta<.0001)) assert.fail([skin.name,clip.name,t,label,current,value,'delta',delta].join(' '))
          worst=Math.max(worst,delta)
        }
        for (const b of skel.bones) {
          for (const key of ['a','b','c','d','x','y']) check(b.world[key],b.name+'.'+key)
          bones++
        }
        for (const id of skel.drawOrder) check(id,'order')
        for (const slot of skel.slots) {
          const a=skel.currentAttachment(slot)
          if (!a) { check(-1,slot.name+' empty');continue }
          let id=skin.items.find(n=>rig.art[n].slot===slot.index && rig.art[n].name===slot.attachmentName)
          if (a.sequence) id=rig.art[id].frames[slot.sequenceFrame??a.sequence.setup]
          check(id,'art '+slot.name)
          const tint=parseColor(a.color)
          for (const field of ['r','g','b','a']) check(tint[field]*slot.color[field],'color '+slot.name)
          if (rig.hasDark) for (const field of ['r','g','b']) check(slot.dark?.[field]??0,'dark '+slot.name)
          const points=skel.computeWorldVertices(slot,a,slot.deform?.data)
          for (const v of points) check(v,slot.name+' vertex')
          vertices+=points.length/2
        }
        assert.equal(cursor,result.length)
      }
    }
  }
  assert.equal(poses,lines.length)
  console.log('PASS', {poses,bones,vertices,maxAbsoluteError:worst})
}

function ikRig(version) {
  const doc=weightedRig()
  doc.skeleton.spine=version
  const arm=doc.bones.find(b=>b.name==='near-upper-arm')
  arm.scaleX=1.24; arm.scaleY=.81
  doc.bones.find(b=>b.name==='near-forearm').x=32
  doc.ik=[
    {name:'look',order:1,bones:['head'],target:'near-hand',stretch:true,scaleY:'volume'},
    {name:'reach',order:0,bones:['near-upper-arm','near-forearm'],target:'pelvis',uniform:true},
  ]
  doc.animations.walk.ik={
    look:[{time:.2,mix:.4,curve:[.3,0,.7,1],compress:true},{time:.61,mix:1,stretch:true}],
    reach:[{time:0,mix:.3,softness:2,bendPositive:false},{time:.71,mix:.9,softness:11,stretch:true}],
  }
  return doc
}

function springRig(version,ik=true) {
  const doc=ikRig(version)
  if (!ik) {
    doc.ik=[]
    delete doc.animations.walk.ik
  }
  doc.physics=[
    {...sample.physics[0],x:.7,y:.5,shearX:.25,scaleX:.4,scaleY:'volume',windGlobal:true,order:1,fps:30},
    {name:'torso',bone:'torso',order:0,x:.13,y:.09,inertia:.25,strength:65,rotate:.1,damping:.94,
      fps:47,massInverse:.7,limit:366,scaleX:.035,scaleY:'uniform',mix:.45},
  ]
  doc.animations.walk.physics={
    '':{wind:[{time:.05,value:1.5},{time:.65,value:-1}],reset:[{time:.81}]},
    torso:{strength:[{time:.1,value:64,curve:[.21,.2,.6,.8]},{time:.81,value:18}],reset:[{time:.4}]},
    'ribbon-wind':{mix:[{time:.05,value:.75},{time:.73,value:.85}]},
  }
  return doc
}

function transformRig(version,combined=true) {
  const doc=combined?springRig(version):weightedRig()
  doc.skeleton.spine=version
  if (combined) doc.ik[0].order=2
  doc.transform=[
    {name:'carry',target:'satchel',bones:['parcel','ribbon'],order:1,
      mixX:.12,mixY:.25,rotation:3,scaleX:.07,scaleY:-.02,x:5,y:3,shearY:11},
    {name:'counter',target:'parcel',bones:['far-hand'],order:3}
  ]
  doc.animations.walk.transform={
    carry:[{time:.1,mixRotate:.1,mixX:.2,mixY:.4,mixScaleX:.1,mixScaleY:.2,mixShearY:.03,
      curveAbsolute:[[.13,.3,.38,.6],null,[.15,.22,.37,.5]]},
      {time:.4,mixRotate:.8,mixX:.4,mixY:.48,mixScaleX:.7,mixScaleY:.6,mixShearY:.4}],
    counter:[{time:0,rotateMix:.1,translateMix:.2,scaleMix:.35,shearMix:.35,curve:[.31,.2,.49,.9]},
      {time:.7,rotateMix:.4,translateMix:.15,scaleMix:.65,shearMix:.05}]
  }
  if (version.startsWith('4.3')) {
    Object.assign(doc.transform[0],{localTarget:true,localSource:true,additive:true,properties:{
      rotate:{offset:6,to:{rotate:{scale:.2},shearY:{scale:.1}}},
      x:{to:{x:{scale:.26},rotate:{scale:.2},scaleY:{offset:1,scale:.005}}},
      y:{to:{y:{scale:.3}}}
    }})
    Object.assign(doc.transform[1],{x:3,y:-1,rotation:12,clamp:true,properties:{
      rotate:{to:{rotate:{scale:-.8,offset:12,max:-45}}},
      shearY:{to:{shearY:{scale:1.2,max:21}}},
      x:{offset:3,to:{x:{scale:1,max:22}}},
      y:{to:{y:{scale:.5,max:145}}},
      scaleX:{to:{scaleX:{scale:.75,max:1.5},scaleY:{scale:.93,max:1.1}}}
    }})
  }
  return doc
}

async function test(doc,weighted=false,tinted=false,live=false,physics=false) {
  const skel=new Skeleton(doc), before=JSON.stringify(doc)
  const state={doc,assets,projectName:'纸盒信使',skel,animName:'idle'}
  const out=await exportUnityRig(state)
  assert.equal(JSON.stringify(doc),before,'export must leave the editor untouched')
  const bytes=new Uint8Array(await out.blob.arrayBuffer())
  const archive=await unzip(bytes)
  const manifest='Assets/Resources/ShadowDanceRig/rig.json'
  const rig=JSON.parse(new TextDecoder().decode(archive[manifest]))
  assert.equal(rig.schema,doc.transform?.length ? 3 : tinted || live || physics ? 2 : 1)
  if (doc.transform?.length) {
    assert.deepEqual(rig.stack,live?[0,-1,1,-2]:[-1,-2])
    assert.ok(JSON.parse(new TextDecoder().decode(archive['shadow-dance.runtime.json'])).constraints.every(c=>c.mode==='live'))
  }
  if (physics) {
    assert.equal(rig.physics.length,2)
    assert.equal(rig.clips[0].resets.length,3)
  }
  if (live) {
    assert.deepEqual(rig.ik.map(c=>c.name),['reach','look'])
    assert.equal(rig.modern,doc.skeleton.spine.startsWith('4.3'))
  }
  assert.equal(!!rig.hasDark,tinted)
  assert.equal(rig.textureCount,1)
  assert.equal(rig.skins.length,3)
  assert.equal(rig.clips.length,weighted?1:3)
  assert.equal(Object.keys(archive).filter(name=>name.endsWith('.bytes')).length,1)
  assert.ok(!Object.keys(archive).some(name=>name.endsWith('.png')))
  assert.ok(rig.clips.some(c=>c.deforms.length))
  if (weighted) {
    assert.ok(rig.art.some(a=>a.counts.some(n=>n>1)))
    assert.ok(rig.clips.every(c=>!c.corrections.length))
    assert.ok(rig.clips.some(c=>c.sequences.length))
  }
  for (const [name,data] of Object.entries(archive)) {
    const path=join(testDir,name)
    mkdirSync(dirname(path),{recursive:true})
    write(path,data)
  }
  console.log('PASS', doc.transform?.length ? 'transform '+doc.skeleton.spine : physics?'spring '+doc.skeleton.spine:live?'IK '+doc.skeleton.spine:tinted?'two-color':weighted?'weighted':'sample',bytes.length,'bytes',rig.bones.length,'bones',rig.art.length,'attachments')
  if (existsSync(csc)) {
    if (!weighted) execute(csc,['/nologo','/r:System.Web.Extensions.dll','/out:'+checker,join(testDir,'Assets/ShadowDanceMotion.cs'),join(root,'tools/unity-rig-check.cs')])
    const result=join(testDir,'frames.txt')
    execute(checker,[join(testDir,manifest),result,...(weighted?[doc.transform?.length?'transform':physics?'physics':live?'ik':'weighted']:[])])
    compare(skel,rig,read(result,'utf8'))
    if (!weighted) {
      const legacy=structuredClone(rig)
      for (const clip of legacy.clips) {
        delete clip.sequences
        delete clip.resets
        delete clip.ikFlags
      }
      const previous=join(testDir,'legacy-rig.json'),frames=join(testDir,'legacy-frames.txt')
      write(previous,JSON.stringify(legacy))
      execute(checker,[previous,frames])
      assert.deepEqual(read(frames),read(result))
      console.log('PASS schema-1 without sequence timelines')
    }
  } else console.log('SKIP .NET Framework csc unavailable')
  if (!weighted && managed) {
    const refs=['mscorlib','netstandard','System','System.Core','UnityEngine.CoreModule','UnityEngine.ImageConversionModule','UnityEngine.JSONSerializeModule']
    const sources=['ShadowDanceMotion.cs','ShadowDanceRig.cs','Editor/ShadowDanceRigVerify.cs']
    execute(process.env.ROSLYN_CSC||csc,['/nologo','/nostdlib+','/target:library','/out:'+join(testDir,'Rig.dll'),
      ...refs.map(name=>'/reference:'+join(managed,name+'.dll')),...sources.map(s=>join(testDir,'Assets',s))])
    console.log('PASS UnityEngine player and verification build')
  }
  if (!weighted && output) {
    mkdirSync(output,{recursive:true})
    write(join(output,out.name),bytes)
  }
}
console.log('Test directory',testDir)
async function testClipping() {
  const resources=new Assets()
  resources.addImage('square',{image:new Blob([read(base+'png')],{type:'image/png'})})
  const square={type:'mesh',uvs:[0,1,1,1,1,0,0,0],vertices:[0,0,10,0,10,10,0,10],triangles:[0,1,2,0,2,3]}
  const mask={type:'clipping',end:'first',vertexCount:6,
    vertices:[[0,0],[0,10],[4,10],[4,6],[10,6],[10,0]].flatMap(([x,y])=>[1,1,x,y,1])}
  const cut={type:'clipping',end:'second',inverse:true,vertexCount:4,vertices:[0,0,2,0,2,10,0,10]}
  const make=(name,attachment='square')=>({name,attachment,bone:'root'})
  const doc=normalizeDoc({skeleton:{spine:'4.2.0'},bones:[{name:'root'},{name:'tool',parent:'root'}],
    slots:[make('mask','boundary'),make('hole','cut'),make('first'),make('second'),make('tail')],
    skins:[{name:'default',attachments:{mask:{boundary:mask},hole:{cut},first:{square},second:{square},tail:{square}}}],
    animations:{test:{deform:{default:{mask:{boundary:[{time:0,vertices:[]},{time:1,offset:4,vertices:[2,0,2,0]}]}}},
      slots:{hole:{attachment:[{time:.5,name:null}]}},
      drawOrder:[{time:.75,offsets:[{slot:'tail',offset:-2}]}]}}})
  const before=JSON.stringify(doc)
  const out=await exportUnityRig({doc,assets:resources})
  assert.equal(JSON.stringify(doc),before)
  assert.deepEqual(out.warnings,[])
  const archive=await unzip(new Uint8Array(await out.blob.arrayBuffer()))
  const bytes=archive['Assets/Resources/ShadowDanceRig/rig.json']
  const rig=JSON.parse(new TextDecoder().decode(bytes))
  assert.equal(rig.hasMasks,true)
  assert.deepEqual(rig.art.filter(a=>!a.mask).map(a=>a.slot),[2,3,4])
  assert.equal(rig.art.filter(a=>a.mask).length,2)
  assert.equal(rig.art.find(a=>a.mask&&!a.inverse).joints.length,6)
  assert.equal(rig.clips[0].deforms.length,1)
  assert.equal(rig.textureCount,1)
  const manifest=join(testDir,'clipping.json')
  write(manifest,bytes)
  if (existsSync(csc)) execute(checker,[manifest,'clipping'])
  else console.log('SKIP C# clipping requires .NET Framework csc')
  const broken=cloneDoc(doc)
  broken.skins[0].attachments.mask.boundary.vertexCount=2
  await assert.rejects(exportUnityRig({doc:broken,assets:resources}),/顶点不足/)
}

async function combinedFixture() {
  const doc=transformRig('4.3.13')
  doc.slots.unshift({name:'window',bone:'root',attachment:'window'})
  doc.skins[0].attachments.window={window:{type:'clipping',end:'torso',vertexCount:6,
    vertices:[-120,-20,120,-20,120,140,30,140,30,210,-120,210]}}
  doc.animations.walk.slots.head=tintRig().animations.walk.slots.head
  doc.slots.find(s=>s.name==='ribbon').dark='32342a'
  const bundle=await exportUnityRig({doc,assets,projectName:'Unity-LiveQA'})
  assert.deepEqual(bundle.warnings,[])
  const bytes=new Uint8Array(await bundle.blob.arrayBuffer())
  const archive=await unzip(bytes)
  const data=archive['Assets/Resources/ShadowDanceRig/rig.json']
  const rig=JSON.parse(new TextDecoder().decode(data))
  assert.ok(rig.hasMasks && rig.hasDark && rig.ik.length && rig.physics.length && rig.follows.length)
  const manifest=join(testDir,'live.json')
  write(manifest,data)
  if (existsSync(csc)) execute(checker,[manifest,'combined'])
  if (output) {
    const files=Object.entries(archive).map(([name,data])=>({name,data}))
    files.push({name:'QA-minimum.json',data:JSON.stringify({poses:15,image:15,clipped:207,dark:27,uploads:1,schema:3})})
    write(join(output,'Unity-LiveQA.zip'),zip(files))
  }
}

await test(sample)
await test(weightedRig(),true)
await test(tintRig(),true,true)
await testClipping()
await combinedFixture()
await test(ikRig('4.2.0'),true,false,true)
await test(ikRig('4.3.0'),true,false,true)
await test(springRig('4.2.0'),true,false,true,true)
await test(springRig('4.3.0'),true,false,true,true)
await test(springRig('4.3.0',false),true,false,false,true)
await test(transformRig('4.2.0',false),true)
await test(transformRig('4.2.0'),true,false,true,true)
await test(transformRig('4.3.13'),true,false,true,true)
const unsupported=transformRig('4.2.0')
unsupported.transform[0].relative=true
assert.ok((await exportUnityRig({doc:unsupported,assets})).warnings.some(w=>w.includes('60 Hz')))
const fallback=ikRig('4.2.0')
fallback.physics=cloneDoc(sample.physics)
fallback.studio=cloneDoc(sample.studio)
const mixed=await exportUnityRig({doc:fallback,assets})
assert.ok(mixed.warnings.some(w=>w.includes('60 Hz')))
