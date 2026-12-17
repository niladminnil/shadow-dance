// Stress just the data model. This is not a native UI or disk speed ranking.
// Synthetic CC0 project with 1,001 bones and exactly 60,000 rotation keys.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,openSync,closeSync,fsyncSync,unlinkSync,rmdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {adapter} from './compare-adapters.mjs'
import {normalizeDoc,serializeDoc} from '../src/core/spine.js'

const args=process.argv.slice(2)
const file=fileURLToPath(import.meta.url)
if (args[0]!=='--part') {
  if (args.length!==4) throw Error('Usage: node tools/compare-project-load.mjs <rigby2d> <Bone-2D> <open-bone> <spine-core-4.2/dist>')
  const engines=['shadow','rigby','bone','openbone','spine42']
  const rows=engines.map((id,i)=>{
    const dir=resolve(i?args[i-1]:'.')
    const raw=execFileSync(process.execPath,['--experimental-transform-types','--expose-gc',file,'--part',id,dir],
      {timeout:150000,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','inherit']})
    return JSON.parse(raw)
  })
  assert.equal(new Set(rows.map(r=>r.sha256)).size,1)
  assert.equal(rows[0].sha256,'11bf4352570bcd141c6591c7e6256df89d7b10544651383bf250b29cd5439f5f')
  console.log(JSON.stringify(rows,null,2))
} else {
  const [,engine,dir]=args
  const external=p=>import(pathToFileURL(resolve(dir,p)))
  let vite
  try {
    if (engine==='bone') {
      const {createServer}=await external('node_modules/vite/dist/node/index.js')
      vite=await createServer({root:dir,configFile:false,envFile:false,logLevel:'silent',
        resolve:{alias:{'@':resolve(dir,'src')}},server:{middlewareMode:true,hmr:false,watch:null}})
    }
    await measure(engine,vite?p=>vite.ssrLoadModule('/'+p):external)
  } finally {await vite?.close()}
}

function angle(i,k) {return (k-30)*(0.5+(i%4)*0.25)}
function fixture() {
  const bones=[{name:'root'}],tracks={}
  for(let i=1;i<=1000;i++) {
    const name='joint'+i
    bones.push({name,parent:'root',x:i,y:i%7,length:6})
    tracks[name]={rotate:Array.from({length:60},(_,k)=>({time:k/32,value:angle(i,k)}))}
  }
  return JSON.stringify({skeleton:{spine:'4.2.0'},bones,slots:[],skins:[{name:'default',attachments:{}}],
    animations:{test:{bones:tracks}}})
}
function parity(actor) {
  let maxAxis=0,maxPosition=0,count=0
  actor.start?.()
  for(let i=0;i<=118;i++) {
    actor.seek(i/64)
    const found=new Set()
    for(let j=0;j<=1000;j++) {
      const b=actor.matrix(j)
      const x=b.worldX??b.x,y=b.worldY??b.y
      // Some exporters reorder siblings. The unique X coordinate identifies
      // each expected child independently of its new position in the array.
      const id=Math.round(x)
      assert.ok(id>=0 && id<=1000 && !found.has(id),'Missing or duplicate joint')
      found.add(id)
      const radians=id===0?0:angle(id,i/2)*Math.PI/180
      const c=Math.cos(radians),s=Math.sin(radians)
      maxAxis=Math.max(maxAxis,Math.abs(b.a-c),Math.abs(b.b+s),Math.abs(b.c-s),Math.abs(b.d-c))
      maxPosition=Math.max(maxPosition,Math.abs(x-id),Math.abs(y-id%7))
      count++
    }
  }
  assert.equal(count,119119)
  assert.ok(maxAxis<.0001 && maxPosition<.0001,'Analytical pose error exceeded 0.0001')
  return {count,maxAxis,maxPosition}
}
async function measure(engine,external) {
  const data=fixture()
  const report={engine,node:process.version,sha256:createHash('sha256').update(data).digest('hex'),
    inputBytes:Buffer.byteLength(data),keys:60000,bones:1001}
  const load=await adapter(engine,'test','',external)
  const stats={}
  function measureTask(key,fn) {
    const start=performance.now()
    const result=fn()
    const elapsed=performance.now()-start
    stats[key]??=[]
    stats[key].push(elapsed)
    return result
  }
  function summarize() {
    report.medians={}
    for(const [key,values] of Object.entries(stats)) {
      const samples=values.slice(1)
      report.medians[key]=samples.slice().sort((a,b)=>a-b)[samples.length>>1]
    }
    report.samples=stats
  }
  let actor
  global.gc()
  const base=process.memoryUsage().heapUsed
  for(let i=0;i<=5;i++) actor=measureTask('openMs',()=>load(JSON.parse(data)))
  global.gc()
  report.retainedMiB=(process.memoryUsage().heapUsed-base)/1048576
  report.input=parity(actor)
  // Only implementations with an available writer are exercised here. Spine
  // Core is a playback library; it is not used as an editor.
  let serialize,restore=data=>load(JSON.parse(data))
  if (engine==='shadow') {
    const doc=normalizeDoc(JSON.parse(data))
    serialize=()=>JSON.stringify(serializeDoc(doc,{version:'4.2.0',strict:true}))
    report.output='Spine 4.2 JSON'
  } else if (engine==='rigby') {
    const {readSkeletonJson,writeSkeletonJson}=await external('src/core/interop.js')
    const doc=readSkeletonJson(JSON.parse(data)).skeleton
    serialize=()=>JSON.stringify(writeSkeletonJson(doc,{version:'4.2'}).json)
    report.output='Spine 4.2 JSON'
  } else if (engine==='bone') {
    const {importSpineJson}=await external('src/core/import/spineJson.ts')
    const {exportSpineJson}=await external('src/core/export/spineJson.ts')
    const doc=importSpineJson(JSON.parse(data),'test').project.skeleton
    serialize=()=>JSON.stringify(exportSpineJson(doc))
    report.output='Spine 4.3 JSON'
  } else if (engine==='openbone') {
    const {importSpine}=await external('packages/core/src/convert/spine.ts')
    const core=await external('packages/core/src/document.ts')
    const {OpenBoneInstance}=await external('packages/runtime/src/instance.ts')
    const doc=importSpine(JSON.parse(data)).doc
    serialize=()=>core.serialize(doc,false)
    report.output='OpenBone project JSON'
    restore=text=>{
      const player=new OpenBoneInstance(core.deserialize(text))
      let last=0
      return {start(){last=0;player.play('test',false)},seek(t){player.advance(t-last);last=t},matrix:i=>player.skeleton.bones[i].world}
    }
  }
  if (serialize) {
    const temp=mkdtempSync(join(tmpdir(),'shadow-measure-'))
    for(let i=0;i<=5;i++) {
      const encoded=measureTask('serializeMs',serialize)
      const output=join(temp,i+'.json')
      measureTask('writeFlushMs',()=>{
        const fd=openSync(output,'wx')
        try {writeFileSync(fd,encoded);fsyncSync(fd)} finally {closeSync(fd)}
      })
      const saved=readFileSync(output,'utf8')
      assert.equal(saved===encoded,true,'Disk readback mismatch')
      unlinkSync(output)
      report.outputBytes=Buffer.byteLength(encoded)
      actor=measureTask('reopenMs',()=>restore(saved))
    }
    rmdirSync(temp)
    report.reopened=parity(actor)
    assert.deepEqual(report.reopened,report.input,'Measured error after reloading has changed')
  }
  summarize()
  console.log(JSON.stringify(report))
}
