// Optional local black-box differential. Supply a compatible, separately licensed SDK.
// The repository and its distribution contain no SDK code or external example art.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { skelFixtures } from './skel-fixtures.mjs'
import { readFileSync } from 'node:fs'
import { normalizeDoc, serializeDoc } from '../src/core/spine.js'
import { exportSkel } from '../src/core/skel-write.js'

if (!process.argv[2]) throw Error('node tools/skel-sdk-audit.mjs <spine-core 4.2 or 4.3 dist/index.js>')
const core=await import(pathToFileURL(resolve(process.argv[2])))
const modern=!!core.MixFrom
const version=modern ? '4.3.13' : '4.2.0'
const region={width:1,height:1,originalWidth:1,originalHeight:1,offsetX:0,offsetY:0,u:0,v:0,u2:1,v2:1,degrees:0}
const loader={}
for (const kind of ['Region','Mesh','Clipping','Path','BoundingBox','Point']) {
  const type=kind+'Attachment'
  loader['new'+type]=modern ? (_skin,_key,name,_path,sequence)=>{
    if (sequence) sequence.regions=Array.from(sequence.regions,()=>({...region}))
    return new core[type](name,sequence)
  } : (_skin,name,path,sequence)=>{
    const att=new core[type](name,path)
    // A sequence selects a distinct atlas region per frame at first use.
    if (sequence) sequence.regions=Array.from(sequence.regions,()=>({...region}))
    else if (kind==='Region' || kind==='Mesh') att.region=region
    return att
  }
}
const stats={fixtures:0,clips:0,poses:0,matrices:0,vertices:0,events:0,maxError:0}
function compare(actual,expected,label) {
  if (typeof expected!=='number') return assert.deepEqual(actual,expected,label)
  const diff=Math.abs(expected-actual)
  assert.ok(Number.isFinite(diff) && diff<=.001,label+' '+actual+' != '+expected)
  stats.maxError=Math.max(stats.maxError,diff)
}
const names=list=>list.map(d=>d.name)
const eventNames=list=>list.map(d=>d.data.name)
function world(slot,rig) {
  const a=(slot.appliedPose ?? slot).attachment
  if (!a) return []
  if (a instanceof core.RegionAttachment) {
    const xy=Array(8).fill(0)
    if (modern) a.computeWorldVertices(slot,a.getOffsets(slot.appliedPose),xy,0,2)
    else a.computeWorldVertices(slot,xy,0,2)
    return xy
  }
  if (!(a instanceof core.VertexAttachment)) return []
  const xy=Array(a.worldVerticesLength).fill(0)
  if (modern) a.computeWorldVertices(rig,slot,0,xy.length,xy,0,2)
  else a.computeWorldVertices(slot,0,xy.length,xy,0,2)
  return xy
}
// Optional native / external .skel pair exercises the file actually emitted by a packaged CLI.
const [, , , projectFile, binaryFile]=process.argv
if (!!projectFile !== !!binaryFile) throw Error('Supply both the native .ossa.json and the extracted .skel')
const fixtures=projectFile
  ? [['cli-export',normalizeDoc(JSON.parse(readFileSync(projectFile,'utf8')).doc)]]
  : skelFixtures(modern)
for (const [id,doc] of fixtures) {
  const source=serializeDoc(doc,{version,strict:true})
  const json=new core.SkeletonJson(loader).readSkeletonData(structuredClone(source))
  const bytes=binaryFile ? new Uint8Array(readFileSync(binaryFile)) : exportSkel(doc,{version})
  const bin=new core.SkeletonBinary(loader).readSkeletonData(bytes)
  const constraints=modern ? ['constraints'] : ['ikConstraints','transformConstraints','pathConstraints','physicsConstraints']
  for (const kind of ['bones','slots','skins','events',...constraints,'animations']) {
    compare(names(bin[kind]),names(json[kind]),id+'/'+kind)
  }
  stats.fixtures++
  for (const clip of json.animations) {
    const other=bin.findAnimation(clip.name)
    const a=new core.Skeleton(json), b=new core.Skeleton(bin)
    const label=id+'/'+clip.name
    compare(other.timelines.length,clip.timelines.length,label+'/timelines')
    compare(other.duration,clip.duration,label+'/duration')
    const frames=Math.ceil(clip.duration*60)
    stats.clips++
    let prev=-1
    for (let i=0;i<=frames;i++) {
      const t=Math.min(clip.duration,i/60)
      const tag=label+'/'+i
      function pose(rig,action) {
        const fired=[]
        if (modern) {
          rig.setupPose()
          action.apply(rig,prev,t,false,fired,1,core.MixFrom.setup,false,false,false)
        } else {
          rig.setToSetupPose()
          action.apply(rig,prev,t,false,fired,1,core.MixBlend.setup,core.MixDirection.mixIn)
        }
        rig.update(i ? t-prev : 0)
        rig.updateWorldTransform(i ? core.Physics.update : core.Physics.reset)
        return fired
      }
      const e1=pose(a,clip),e2=pose(b,other)
      compare(eventNames(e2),eventNames(e1),tag+'/events')
      for (const [j,e] of e1.entries()) {
        for (const key of ['intValue','floatValue','stringValue','volume','balance']) compare(e2[j][key],e[key],tag+'/event '+key)
        stats.events++
      }
      compare(eventNames(b.drawOrder.appliedPose ?? b.drawOrder),eventNames(a.drawOrder.appliedPose ?? a.drawOrder),tag+'/drawOrder')
      for (const [j,bone] of a.bones.entries()) {
        const x=bone.appliedPose ?? bone,y=b.bones[j].appliedPose ?? b.bones[j]
        for (const key of ['worldX','worldY','a','b','c','d']) compare(y[key],x[key],tag+'/'+bone.data.name+'/'+key)
        stats.matrices++
      }
      for (const [j,raw] of a.slots.entries()) {
        const slot=raw.appliedPose ?? raw,peer=b.slots[j].appliedPose ?? b.slots[j]
        compare(peer.attachment?.name,slot.attachment?.name,tag+'/attachment')
        for (const color of ['color','darkColor']) if (slot[color]) {
          for (const c of ['r','g','b']) compare(peer[color][c],slot[color][c],tag+'/'+color+c)
        }
        compare(peer.color.a,slot.color.a,tag+'/opacity')
        const p=world(raw,a),q=world(b.slots[j],b)
        compare(q.length,p.length,tag+'/vertices')
        for (const [n,v] of p.entries()) compare(q[n],v,tag+'/'+raw.data.name+'/vertex '+n)
        stats.vertices+=p.length/2
      }
      prev=t
      stats.poses++
    }
  }
  console.log('PASS official '+version+' JSON ↔ SKEL',id)
}
console.log(JSON.stringify(stats))
