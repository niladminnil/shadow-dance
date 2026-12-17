// One runtime per invocation. Only use local, reviewed, licensed checkouts.
// CC0-1.0 test fixture: two bones, three vertices, two influences per vertex.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const [engine='shadow',dir=resolve(import.meta.dirname,'..')]=process.argv.slice(2)
const external=p=>import(pathToFileURL(resolve(dir,p)))
const clip='turn'
const fixture=JSON.stringify({
  skeleton:{spine:'4.2.0',width:16,height:12},
  bones:[{name:'root'},{name:'joint',parent:'root',x:8}],
  slots:[{name:'patch',bone:'root',attachment:'tri'}],
  skins:[{name:'default',attachments:{patch:{tri:{type:'mesh',path:'tri',width:16,height:12,hull:3,
    uvs:[0,1,1,1,.5,0],triangles:[0,1,2],vertices:[
      2,0,0,0,.75, 1,-8,0,.25,
      2,0,16,0,.25, 1,8,0,.75,
      2,0,8,12,.5, 1,0,12,.5,
    ]}}}}],
  animations:{turn:{bones:{
    root:{translate:[{time:0,x:0,y:0},{time:1,x:3,y:-2}]},
    joint:{rotate:[{time:0,value:0},{time:1,value:90}]},
  }}},
})

// Closed-form result, independent of all five importers and animation solvers.
function expected(t){
  const c=Math.cos(Math.PI*t/2),s=Math.sin(Math.PI*t/2),x=3*t,y=-2*t
  return [x+2-2*c,y-2*s, x+10+6*c,y+6*s, x+8-6*s,y+6+6*c]
}
let close
async function setup(data){
  if(engine==='shadow'){
    const {normalizeDoc}=await external('src/core/spine.js')
    const {Skeleton}=await external('src/core/skeleton.js')
    const s=new Skeleton(normalizeDoc(data)),slot=s.slots[0]
    return t=>{
      s.applyAnimationAtTime(clip,t)
      return s.computeWorldVertices(slot,s.currentAttachment(slot),slot.deform?.data)
    }
  }
  if(engine==='rigby'){
    const {readSkeletonJson}=await external('src/core/interop.js')
    const {Pose}=await external('src/core/pose.js')
    const sk=readSkeletonJson(data).skeleton, pose=new Pose(sk)
    const anim=sk.animations.find(a=>a.name===clip)
    return t=>{
      pose.reset(sk);pose.apply(sk,anim,t,1);pose.updateWorld(sk)
      return pose.worldVertices(sk,0,pose.slotAttachment(sk,0))
    }
  }
  if(engine==='openbone'){
    const {importSpine}=await external('packages/core/src/convert/spine.ts')
    const {OpenBoneInstance}=await external('packages/runtime/src/instance.ts')
    const result=importSpine(data,{tri:{src:'tri',width:16,height:12}})
    assert.deepEqual(result.missingImages,[])
    const actor=new OpenBoneInstance(result.doc)
    actor.play(clip,false)
    let previous=0
    return t=>{
      actor.advance(t-previous)
      previous=t
      const items=actor.skeleton.drawList()
      assert.equal(items.length,1)
      return items[0].vertices
    }
  }
  if(engine==='bone'){
    const {createServer}=await external('node_modules/vite/dist/node/index.js')
    const vite=await createServer({root:resolve(dir),configFile:false,envFile:false,logLevel:'silent',
      resolve:{alias:{'@':resolve(dir,'src')}},server:{middlewareMode:true,hmr:false,watch:null}})
    close=()=>vite.close()
    const mod=p=>vite.ssrLoadModule('/src/core/'+p+'.ts')
    const {importSpineJson}=await mod('import/spineJson')
    const {compileSkeleton,createSkeleton,meshWorldVertices}=await mod('skeleton')
    const {applyAnimation}=await mod('animate')
    const doc=importSpineJson(data,'triangle').project.skeleton
    const s=createSkeleton(compileSkeleton(doc)),a=doc.animations.find(a=>a.name===clip)
    const out=new Float32Array(6)
    return t=>{
      applyAnimation(s,a,t)
      s.updateWorldTransform('none')
      const slot=s.slots[0],att=s.slotAttachment(slot)
      assert.equal(att.vertexCount,3)
      out.fill(NaN)
      meshWorldVertices(s,slot,att,slot.deform.length?slot.deform:null,out)
      return out
    }
  }
  if(engine==='spine42'){
    const sdk=await external('index.js')
    const doc=new sdk.SkeletonJson({newMeshAttachment:(_skin,name,path)=>new sdk.MeshAttachment(name,path)}).readSkeletonData(data)
    const s=new sdk.Skeleton(doc), a=doc.findAnimation(clip)
    return t=>{
      s.setToSetupPose()
      a.apply(s,-1,t,false,null,1,sdk.MixBlend.setup,sdk.MixDirection.mixIn)
      s.updateWorldTransform(sdk.Physics.none)
      const slot=s.slots[0],out=new Float64Array(6).fill(NaN)
      slot.getAttachment().computeWorldVertices(slot,0,6,out,0,2)
      return out
    }
  }
  throw Error('Expected shadow, rigby, openbone, bone or spine42')
}

try{
  const evaluate=await setup(JSON.parse(fixture))
  const version=engine==='shadow'?createHash('sha256').update(readFileSync(resolve(dir,'src/core/skeleton.js'),'utf8').replaceAll('\r\n','\n')).digest('hex'):
    JSON.parse(readFileSync(resolve(dir,engine==='spine42'?'../package.json':'package.json'),'utf8')).version
  const report={engine,version,node:process.version,sha256:createHash('sha256').update(fixture).digest('hex'),
    frames:61,vertices:183,coordinates:366,maxAbsolute:0,worst:null}
  let squared=0
  for(let frame=0;frame<report.frames;frame++){
    const t=frame/60,ref=expected(t),positions=evaluate(t)
    assert.equal(positions.length,6)
    for(let j=0;j<6;j++){
      const error=Math.abs(positions[j]-ref[j])
      assert.ok(Number.isFinite(error))
      squared+=error*error
      if(error>report.maxAbsolute){
        report.maxAbsolute=error
        report.worst={frame,vertex:j>>1,axis:j%2?'y':'x',actual:positions[j],expected:ref[j]}
      }
    }
  }
  console.log(JSON.stringify({...report,rms:Math.sqrt(squared/report.coordinates)}))
  assert.ok(report.maxAbsolute<1e-4,engine+' exceeded 0.0001 project units')
}finally{ await close?.() }
