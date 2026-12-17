// The browser and Node probes call exactly the same runtime APIs.
// Only the loader changes. Engine sources are never bundled with this project.
import {normalizeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'

export async function adapter(engine,clip,atlas,external) {
  if (engine==='shadow') {
    return data=>{
      const s=new Skeleton(normalizeDoc(data))
      return {seek:t=>s.applyAnimationAtTime(clip,t),matrix:i=>s.bones[i].world}
    }
  } else if (engine==='rigby') {
    const {readSkeletonJson}=await external('src/core/interop.js')
    const {Pose}=await external('src/core/pose.js')
    return data=>{
      const b=readSkeletonJson(data).skeleton, pose=new Pose(b)
      const anim=b.animations.find(a=>a.name===clip)
      if (!anim) throw Error('Missing animation '+clip)
      return {seek(t){pose.reset(b);pose.apply(b,anim,t,1);pose.updateWorld(b)},matrix(i){
        const {a,b,c,d,tx,ty}=pose.world[i]
        return {a,b:c,c:b,d,x:tx,y:ty}
      }}
    }
  } else if (engine==='openbone') {
    const {importSpine,parseSpineAtlas}=await external('packages/core/src/convert/spine.ts')
    const {OpenBoneInstance}=await external('packages/runtime/src/instance.ts')
    const regions=Object.fromEntries(parseSpineAtlas(atlas).crops.map(({name,width,height})=>[name,{src:name,width,height}]))
    return data=>{
      const result=importSpine(data,regions)
      if (result.missingImages?.length!==0) throw Error('Missing atlas images')
      const actor=new OpenBoneInstance(result.doc)
      let last=0
      return {start(){last=0;actor.play(clip,false)},seek(t){actor.advance(t-last);last=t},matrix:i=>actor.skeleton.bones[i].world}
    }
  } else if (engine==='bone') {
    const mod=p=>external('src/core/'+p+'.ts')
    const {importSpineJson}=await mod('import/spineJson')
    const {compileSkeleton,createSkeleton}=await mod('skeleton')
    const {applyAnimation}=await mod('animate')
    return data=>{
      const doc=importSpineJson(data,'paper-robot').project.skeleton
      const s=createSkeleton(compileSkeleton(doc))
      const a=doc.animations.find(a=>a.name===clip)
      if (!a) throw Error('Missing animation '+clip)
      return {seek(t){applyAnimation(s,a,t);s.updateWorldTransform('none')},matrix:i=>s.bones[i]}
    }
  } else if (engine==='spine42') {
    const sdk=await external('index.js')
    const loader={}
    for(const kind of ['Region','Mesh','Clipping','Path','BoundingBox','Point'])
      loader['new'+kind+'Attachment']=(_skin,name,path)=>new sdk[kind+'Attachment'](name,path)
    return data=>{
      const doc=new sdk.SkeletonJson(loader).readSkeletonData(data)
      const s=new sdk.Skeleton(doc), a=doc.findAnimation(clip)
      return {seek(t){
        s.setToSetupPose()
        a.apply(s,-1,t,false,null,1,sdk.MixBlend.setup,sdk.MixDirection.mixIn)
        s.updateWorldTransform(sdk.Physics.none)
      },matrix:i=>s.bones[i]}
    }
  } else throw Error('Expected shadow, rigby, bone, openbone or spine42')
}
