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
import {unzip} from '../src/core/zip.js'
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

async function test(doc,weighted=false) {
  const skel=new Skeleton(doc), before=JSON.stringify(doc)
  const state={doc,assets,projectName:'纸盒信使',skel,animName:'idle'}
  const out=await exportUnityRig(state)
  assert.equal(JSON.stringify(doc),before,'export must leave the editor untouched')
  const bytes=new Uint8Array(await out.blob.arrayBuffer())
  const archive=await unzip(bytes)
  const manifest='Assets/Resources/ShadowDanceRig/rig.json'
  const rig=JSON.parse(new TextDecoder().decode(archive[manifest]))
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
  console.log('PASS', weighted?'weighted':'sample',bytes.length,'bytes',rig.bones.length,'bones',rig.art.length,'attachments')
  if (existsSync(csc)) {
    if (!weighted) execute(csc,['/nologo','/r:System.Web.Extensions.dll','/out:'+checker,join(testDir,'Assets/ShadowDanceMotion.cs'),join(root,'tools/unity-rig-check.cs')])
    const result=join(testDir,'frames.txt')
    execute(checker,[join(testDir,manifest),result,...(weighted?['weighted']:[])])
    compare(skel,rig,read(result,'utf8'))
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
await test(sample)
await test(weightedRig(),true)
