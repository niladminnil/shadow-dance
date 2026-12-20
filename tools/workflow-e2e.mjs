import {readFileSync} from 'node:fs'
import {findInstance} from '../cli/instance.mjs'
import assert from 'node:assert/strict'
const conn=await findInstance(import.meta.dirname+'/..')
async function call(name,args={},extra={},failure=false) {
  const res=await fetch('http://127.0.0.1:'+conn.port+'/v1/command',{method:'POST',
    headers:{'x-anim-token':conn.token,'content-type':'application/json'},body:JSON.stringify({name,args,...extra})})
  const reply=await res.json()
  assert.equal(reply.ok,!failure,JSON.stringify(reply.error||reply.result).slice(0,400))
  return failure?reply.error.message:reply.result
}
const info=(extra)=>call('projectInfo',{},extra)
await call('openProject',{path:'samples/paper-robot/paper-robot.json'})
const {contentHash:expectedHash}=await info()
const extension=JSON.parse(readFileSync(new URL('../samples/recipes/courier-breathe.json',import.meta.url)))
const recipe=await call('workflow.run',{extension,params:{name:'breathe'}},{dryRun:true})
const directed=await call('workflow.run',{commands:[{name:'motion.direct',args:{name:'greeting',text:'nod, wave, bow'}}],
  checks:[0,.4,1.62,3.1,3.9].map(time=>({anim:'greeting',time,minPixels:500}))},{dryRun:true})
const keys=directed.result.frames.map(f=>f.pixelHash)
assert.equal(keys.at(-1),keys[0])
assert.equal(new Set(keys).size,4)
assert.equal((await info()).contentHash,expectedHash)
const hashes=recipe.result.frames.map(f=>f.pixelHash)
assert.equal(hashes[0],hashes.at(-1))
assert.notEqual(hashes[1],hashes[2])
assert.match(await call('workflow.run',{extension,params:{rise:-23}},{},true),/Invalid recipe parameter/)
const source=JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url)))
const transfer=await call('motion.retarget',{source,name:'copy',options:{animation:'walk'}},{dryRun:true})
assert.equal(transfer.result.name,'copy')
const simple=await call('motion.simplify',{source:'walk',name:'reduced',options:{tolerance:0.05}},{dryRun:true})
assert.equal(simple.result.name,'reduced')
assert.equal((await info()).contentHash,expectedHash)
const commands=[{name:'bone.create',args:{name:'assist',parent:'root'}},
  {name:'keyframe.insert',args:{anim:'walk',time:.25,bone:'assist',track:'rotate',value:27}}]
const checks=[{anim:'walk',time:.25,minPixels:100},{anim:'wave',time:.6,minPixels:100}]
const request={commands,checks,expectedHash}
assert.ok((await call('tools')).some(t=>t.name==='workflow.run' && t.write))
const dry=await call('workflow.run',request,{dryRun:true})
assert.equal(dry.result.frames.length,2)
assert.notEqual(dry.contentHashAfter,expectedHash)
assert.equal((await info()).contentHash,expectedHash)
const search={commands:[{name:'bone.update',args:{name:'root',x:50}}],
  checks:[{anim:'walk',time:.25,maxChanged:0,region:[0,0,256,256],minPixels:100}],
  adjust:{step:0,field:'x',min:0,max:50,increment:25}}
const corrected=await call('workflow.run',search,{dryRun:true})
assert.equal(corrected.result.adjustment.value,0)
assert.equal(corrected.result.failures.length,2)
assert.equal(corrected.result.frames[0].changedPixels,0)
assert.equal((await info()).contentHash,expectedHash)
const wrong={...request,checks:[{...checks[0],pixelHash:'wrong'}]}
assert.match(await call('workflow.run',wrong,{},true),/Frame mismatch/)
assert.equal((await info()).contentHash,expectedHash)
assert.match(await call('workflow.run',{...request,commands:[{name:'project.save'}]}, {},true),/Unsupported/)
const retry={...request,commands:[commands[0],commands[0]],alternatives:[commands],checks:dry.result.frames}
const tx=await call('txnBegin')
const staged=await call('workflow.run',retry,{txn:tx.token})
assert.equal(staged.result.accepted,1)
assert.match(staged.result.failures[0].reason,/Duplicate bone/)
assert.equal((await info({txn:tx.token})).contentHash,dry.contentHashAfter)
await call('txnRollback',{token:tx.token})
assert.equal((await info()).contentHash,expectedHash)
const committed=await call('workflow.run',retry)
assert.equal(committed.contentHashAfter,dry.contentHashAfter)
assert.match(await call('workflow.run',retry,{},true),/stale/)
await call('undo')
assert.equal((await info()).contentHash,expectedHash)
await call('redo')
assert.equal((await info()).contentHash,committed.contentHashAfter)
console.log('PASS workflow dry-run, visual mismatch, alternate, stale hash, isolation, rollback, single undo/redo')
