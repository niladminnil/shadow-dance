// node tools/production-bench-085.mjs <0.8.4-source-directory>
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
if(!process.argv[2])throw Error('Pass a trusted earlier version of Shadow Dance')
async function suite(root) {
  const load=name=>import(pathToFileURL(resolve(root,'src',name+'.js')))
  const {validateDoc}=await load('core/validate')
  const {spineExportReport}=await load('core/spine-write')
  const {State}=await load('editor/state')
  const {Compositor}=await load('core/composition')
  const {forkWorkspace,createWorkspace}=await load('headless/workspace')
  const s=new State()
  const bones=Array.from({length:200},(_,i)=>({name:'b'+i,...(i?{parent:'b0',x:i}:{}),length:3}))
  s.doc={bones,slots:[],skins:[],animations:{walk:{bones:Object.fromEntries(bones.map(({name})=>
    [name,{rotate:Array.from({length:50},(_,i)=>({time:i/30,angle:i}))}]))}}}
  s.rebuild()
  const co=new Compositor(s,null),node={clip:'walk'},ws=createWorkspace(s)
  return {
    validate:()=>validateDoc(s.doc),
    report:()=>spineExportReport(s.doc,'4.2.0'),
    pose:i=>co.pose(node,i/30).rig.bones[5].world,
    fork:()=>forkWorkspace(ws).state.doc,
  }
}
const runs=await Promise.all([suite(process.argv[2]),suite(resolve(import.meta.dirname,'..'))])
const result={}
for (const task of Object.keys(runs[0])){
  const a=runs[0][task](3),b=runs[1][task](3)
  assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)))
  const times=[[],[]]
  for(let i=0;i<150;i++){
    for(const j of (i%2?[0,1]:[1,0])){
      const t=performance.now()
      runs[j][task](i)
      if(i>=30)times[j].push(performance.now()-t)
    }
  }
  const [base,current]=times.map(list=>{
    list.sort((x,y)=>x-y)
    return {p50:+list[59].toFixed(4),p95:+list[113].toFixed(4)}
  })
  result[task]={base,current}
}
console.log(JSON.stringify(result,null,2))
