// Optional independent playback comparison. The separately installed official
// SDK is used by this test process only. Neither it nor its examples are packaged.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseSkel} from '../src/core/skel.js'
import {normalizeDoc,serializeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'

if (!process.argv[2] || !process.argv[3]) throw Error('node tools/spine43-sdk-audit.mjs <paired-json-skel-directory> <sdk-dist/index.js>')
const dir=resolve(process.argv[2])
const core=await import(pathToFileURL(resolve(process.argv[3])))
const examples=fs.readdirSync(dir).filter(n=>n.endsWith('.json') && fs.existsSync(join(dir,n.slice(0,-5)+'.skel'))).sort()
assert.ok(examples.length,'No paired examples')

const loader={}
for(const kind of ['Region','Mesh','Clipping','Path','BoundingBox','Point']) {
 const className=kind+'Attachment'
 loader['new'+className]=(_skin,_slot,name,path,sequence)=>{
   if (sequence) for(let j=0;j<sequence.regions.length;j++)sequence.regions[j]={width:1,height:1,originalWidth:1,originalHeight:1,offsetX:0,offsetY:0,u:0,v:0,u2:1,v2:1,degrees:0}
   return new core[className](name,sequence)
 }
}

function stats() {return {poses:0,bones:0,components:0,overPoint01:0,maxTranslation:0,maxAxis:0,worstTranslation:'',worstAxis:''}}
function compare(reference, other, report, label) {
  assert.equal(reference.bones.length,other.bones.length)
  report.poses++
  for (let i=0;i<reference.bones.length;i++) {
    const bone=reference.bones[i]
    if(!bone.active) continue
    report.bones++
    const a=bone.appliedPose, b=other.bones[i].appliedPose || other.bones[i].world
    for (const key of ['worldX','worldY','a','b','c','d']) {
      const value=b[key] ?? b[key==='worldX'?'x':'y']
      const diff=Math.abs(a[key]-value)
      if(!Number.isFinite(diff)) throw Error(label+' missing or invalid component '+key)
      report.components++
      if(diff>.01) report.overPoint01++
      const kind=key.startsWith('world') ? 'Translation' : 'Axis'
      if (diff>report['max'+kind]) {
        report['max'+kind]=diff
        report['worst'+kind]=label+' / '+bone.data.name+' / '+key
      }
    }
  }
}
// The optional SDK stays outside the repository. Compare the final world vertices,
// including all influences and FFD, independently of the renderer and UVs.
function surfaceStats() {
  return {slots:0,orders:0,orderErrors:0,colors:0,maxColor:0,meshes:0,coordinates:0,
    meshErrors:0,maxVertex:0,worstColor:'',worstVertex:'',worstOrder:''}
}
function surface(ref,view,stats,label) {
  assert.equal(ref.slots.length,view.slots.length)
  stats.orders++
  const order=ref.drawOrder.appliedPose
  if (order.length!==view.drawOrder.length || order.some((slot,i)=>slot.data.index!==view.drawOrder[i])) {
    stats.orderErrors++
    stats.worstOrder ||= label
  }
  for (let i=0;i<ref.slots.length;i++) {
    const slot=ref.slots[i], other=view.slots[i], pose=slot.appliedPose
    assert.equal(slot.data.name,other.name)
    if (!slot.bone.active) continue
    stats.slots++
    for (const [a,b,channels] of [[pose.color,other.color,'rgba'],[pose.darkColor,other.dark,'rgb']]) {
      for (const k of channels) {
        const delta=Math.abs((a?.[k]??0)-(b?.[k]??0))
        assert.ok(Number.isFinite(delta))
        stats.colors++
        if (delta>stats.maxColor) {stats.maxColor=delta; stats.worstColor=label+' / '+other.name+' / '+k}
      }
    }
    const mesh=pose.attachment, att=view.currentAttachment(other)
    const hasMesh=att?.type==='mesh' || att?.type==='linkedmesh'
    if (!(mesh instanceof core.MeshAttachment) && !hasMesh) continue
    assert.ok(mesh instanceof core.MeshAttachment && hasMesh,label+' mesh presence '+other.name)
    const expected=new Float32Array(mesh.worldVerticesLength)
    mesh.computeWorldVertices(ref,slot,0,expected.length,expected,0,2)
    const actual=view.computeMeshVertices(other,att,other.deform?.attName===other.attachmentName ? other.deform.data : null)
    assert.equal(actual.length,expected.length,label+' / '+other.name)
    stats.meshes++
    stats.coordinates+=actual.length
    for (let j=0;j<actual.length;j++) {
      const delta=Math.abs(expected[j]-actual[j])
      if (!Number.isFinite(delta)) throw Error('Non-finite vertex '+label)
      if (delta>0.01) stats.meshErrors++
      if (delta>stats.maxVertex) {stats.maxVertex=delta; stats.worstVertex=label+' / '+other.name+' / '+j}
    }
  }
}
function sample(s,clip,time) {
  s.setupPose()
  clip.apply(s,-1,time,false,null,1,core.MixFrom.setup,false,false,false)
  s.updateWorldTransform(core.Physics.none)
}
const report={surfaceJson:surfaceStats(),surfaceSkel:surfaceStats(),pairs:0,actions:0,exportJson:stats(),exportSkel:stats(),previewJson:stats(),previewSkel:stats(),physics:stats()}
const readJson = json => new core.SkeletonJson(loader).readSkeletonData(json)
for(const file of examples) {
  const source=JSON.parse(fs.readFileSync(join(dir,file)))
  const bytes=new Uint8Array(fs.readFileSync(join(dir,file.slice(0,-5)+'.skel')))
  const sdkJSON=readJson(source)
  const sdkBinary=new core.SkeletonBinary(loader).readSkeletonData(bytes)
  const json=normalizeDoc(structuredClone(source))
  const binary=normalizeDoc(parseSkel(bytes).doc)
  const clips=sdkJSON.animations.map(a=>a.name).sort()
  assert.deepEqual(sdkBinary.animations.map(a=>a.name).sort(),clips)
  report.pairs++
  report.actions+=clips.length
  for(const [kind,input,ref] of [['Json',json,sdkJSON],['Skel',binary,sdkBinary]]) {
    const out=serializeDoc(input,{version:'4.3.0'})
    const from=readJson(JSON.parse(JSON.stringify(out)))
    const expected=new core.Skeleton(ref), roundtrip=new core.Skeleton(from)
    const preview=new Skeleton(input)
    for (const clip of ref.animations) {
      const action=from.findAnimation(clip.name)
      assert.ok(action,clip.name)
      assert.ok(Math.abs(action.duration-clip.duration)<1e-4,clip.name+' duration')
      const samples=process.env.OSSA_STRESS==='1'?60:10
      for (let i=0;i<=samples;i++) {
        const time=Math.fround(clip.duration*i/samples)
        sample(expected,clip,time)
        sample(roundtrip,action,time)
        preview.applyAnimationAtTime(clip.name,time,false)
        const label=[file,clip.name,time].join(' / ')
        compare(expected,roundtrip,report['export'+kind],label)
        compare(expected,preview,report['preview'+kind],label)
        surface(expected,preview,report['surface'+kind],label)
      }
    }
  }
}
for(const fps of [30,60,120]) for (const [index,body] of [
  {wind:1,x:1,gravity:2,y:.5},{gravity:1,rotate:1},{wind:.5,scaleX:1},{mass:2,gravity:3,y:1,damping:.7}
].entries()) {
  const wire={skeleton:{spine:'4.3.0'},bones:[{name:'root'},{name:'b',length:100,parent:'root'}],
    constraints:[{type:'physics',name:'test',bone:'b',fps,...body}],animations:{idle:{}}}
  const sdk=new core.Skeleton(readJson(wire))
  const preview=new Skeleton(normalizeDoc(wire))
  sdk.updateWorldTransform(core.Physics.update)
  // Keep the reference clock a nanosecond beyond its fixed-step boundary.
  for(let frame=1;frame<=fps;frame++){
    const step=1/fps+1e-9
    sdk.update(step)
    sdk.updateWorldTransform(core.Physics.update)
    preview.applyAnimationAtTime('idle',frame*step)
    compare(sdk,preview,report.physics,'test '+index+' fps '+fps+' frame '+frame)
  }
}
console.log(JSON.stringify(report,null,2))
for(const kind of ['exportJson','exportSkel']) {
  assert.ok(report[kind].maxTranslation<.01 && report[kind].maxAxis<.01,kind+' SDK roundtrip divergence')
}
for(const kind of ['previewJson','previewSkel']) {
  assert.ok(report[kind].maxTranslation<.01 && report[kind].maxAxis<.01,kind+' preview divergence')
}
for (const key of ['surfaceJson','surfaceSkel']) {
  const s=report[key]
  assert.equal(s.orderErrors,0,key+' draw order '+s.worstOrder)
  assert.ok(s.maxColor<.01,key+' color '+s.worstColor)
  assert.ok(s.maxVertex<.01,key+' mesh '+s.worstVertex)
}
assert.ok(report.physics.maxTranslation<.001 && report.physics.maxAxis<.001,'simple physical controls')
