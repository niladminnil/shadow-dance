// Node >=24 --experimental-transform-types. OPENBONE_SOURCE must point to a trusted checkout with dependencies.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Skeleton } from '../src/core/skeleton.js'
import { normalizeDoc } from '../src/core/spine.js'

assert(process.env.OPENBONE_SOURCE,'Set OPENBONE_SOURCE to the local OpenBone checkout')
const source=path=>import(pathToFileURL(resolve(process.env.OPENBONE_SOURCE,path)))
const {importSpine,parseSpineAtlas}=await source('packages/core/src/convert/spine.ts')
const {OpenBoneInstance}=await source('packages/runtime/src/instance.ts')
const sample=ext=>readFileSync(new URL('../samples/paper-robot/paper-robot.'+ext,import.meta.url),'utf8')
const atlas=parseSpineAtlas(sample('atlas'))
const images=Object.fromEntries(atlas.crops.map(({name,width,height})=>[name,{src:name,width,height}]))
const mesh={
  skeleton:{spine:'3.8.75',fps:30}, bones:[{name:'root'},{name:'b',parent:'root',x:10,length:20}],
  slots:[{name:'cloth',bone:'root',attachment:'cloth'}],
  skins:[{name:'default',attachments:{cloth:{cloth:{type:'mesh',uvs:[0,0,1,0,1,1],triangles:[0,1,2],
    vertices:[1,0,0,0,1, 2,0,20,0,.25,1,10,0,.75, 1,1,10,15,1],hull:3,width:20,height:15}}}}],
  animations:{bend:{bones:{b:{rotate:[{time:0,angle:0},{time:1,angle:90}]}}}}
}
for(const [label,raw,regions] of [['paper-robot',JSON.parse(sample('json')),images],['weighted triangle',mesh,{cloth:{src:'cloth',width:20,height:15}}]]){
  const {doc,warnings,missingImages}=importSpine(structuredClone(raw),regions)
  const rig=new Skeleton(normalizeDoc(structuredClone(raw)))
  assert.deepEqual(missingImages,[])
  assert.equal(doc.skeleton.bones.length,rig.bones.length)
  assert.equal(doc.skeleton.slots.length,rig.slots.length)
  for(const clip of rig.animNames){
    const player=new OpenBoneInstance(doc)
    player.play(clip,false)
    const duration=rig.animDuration(clip),frames=Math.ceil(duration*30)+1
    const stats={label,clip,frames,warnings,maxOrigin:0,maxBasis:0,maxVertex:0,origins:0,vertices:0}
    let previous=0
    for(let i=0;i<frames;i++){
      const time=Math.min(duration,i/30)
      player.advance(time-previous)
      previous=time
      rig.applyAnimationAtTime(clip,time)
      for(const {data,world:b} of player.skeleton.bones){
        const a=rig.boneByName.get(data.name).world
        stats.maxOrigin=Math.max(stats.maxOrigin,Math.hypot(a.x-b.x,a.y-b.y))
        stats.maxBasis=Math.max(stats.maxBasis,...['a','b','c','d'].map(k=>Math.abs(a[k]-b[k])))
        stats.origins++
      }
      for(const slot of player.skeleton.slots){
        const target=rig.slotByName.get(slot.data.name)
        const theirs=player.skeleton.getAttachment(slot),ours=rig.currentAttachment(target)
        assert.equal(theirs?.type,ours?.type)
        if(!theirs)continue
        const a=rig.computeWorldVertices(target,ours,target.deform?.data)
        const b=player.skeleton.attachmentWorldVertices(slot,theirs)
        assert.equal(a.length,b.length)
        for(let j=0;j<a.length;j+=2){
          const k=ours.type==='region'?(j+6)%8:j // BL,TL,TR,BR vs TL,TR,BR,BL
          const delta=Math.hypot(a[j]-b[k],a[j+1]-b[k+1])
          if(delta>stats.maxVertex)stats.peak={slot:slot.data.name,time}
          stats.maxVertex=Math.max(stats.maxVertex,delta)
          stats.vertices++
        }
      }
    }
    console.log(JSON.stringify(stats))
    assert(stats.origins && stats.vertices && [stats.maxOrigin,stats.maxBasis,stats.maxVertex].every(Number.isFinite))
    if(raw===mesh)assert(stats.maxVertex<1e-4)
  }
}
// Probe exactly the segment with the largest paper-robot deviation. Neither engine is treated as an oracle.
const {evalCurve}=await source('packages/core/src/math.ts')
const {spineBezier}=await import('../src/core/spine43.js')
const [,{time:start,curve,angle:from},{time:end,angle:to}]=JSON.parse(sample('json')).animations.wave.bones['near-upper-arm'].rotate
const t=(.4-start)/(end-start)
console.log(JSON.stringify({t,shadowAngle:from+(to-from)*spineBezier(t,0,1,0,1,curve),openBoneAngle:from+(to-from)*evalCurve(curve,t)}))
