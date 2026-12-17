// Repeatable CPU-only baseline. The legacy comparator includes editor history/rebuild.
import { existsSync } from 'node:fs'
import { State } from '../src/editor/state.js'
import { normalizeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
const url=new URL('../src/core/retarget.js',import.meta.url)
const api=existsSync(url)?await import(url):null
const count=128, frames=60, runs=21
const bones=[{name:'root'}], targets=[{name:'root'}], tracks={},mapping={}
for (let i=0;i<count;i++) {
  const name='from'+i, dest='to'+i
  bones.push({name,parent:'root',length:5,rotation:i})
  targets.push({name:dest,parent:'root',length:9,rotation:i+60})
  mapping[name]=dest
  tracks[name]={
    rotate:Array.from({length:frames},(_,j)=>({time:j/30,angle:j%12})),
    translate:Array.from({length:frames},(_,j)=>({time:j/30,x:j/4,y:-j/8})),
  }
}
const source=normalizeDoc({bones,animations:{run:{bones:tracks}}})
const target=normalizeDoc({bones:targets})
const stats={node:process.version,count,keys:count*frames*2,runs}
function measure(prepare,invoke) {
  const ms=[]
  let result
  for (let i=-3;i<runs;i++) {
    const data=prepare()
    const t=performance.now()
    result=invoke(data)
    if (i>=0) ms.push(performance.now()-t)
  }
  const rig=new Skeleton({...target,animations:{test:result}})
  rig.applyAnimationAtTime('test',.3)
  ms.sort((a,b)=>a-b)
  return {p50ms:+ms[10].toFixed(3),p95ms:+ms[19].toFixed(3),
    bound:Object.keys(result.bones).filter(n=>rig.boneByName.has(n)).length}
}
stats.sameDocumentCopy=measure(()=>{
  const s=new State()
  s.loadDoc(structuredClone(source))
  return s
},s=>{
  s.duplicateAnimation('run')
  return Object.values(s.doc.animations)[1]
})
stats.transfer=api?measure(()=>null,()=>api.retargetAnimation(source,target,{animation:'run',mapping}).animation):null
console.log(JSON.stringify(stats))
