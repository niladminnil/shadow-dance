// One engine per process. Each receives identical UTF-8 Spine 4.2 JSON.
// Run only against locally reviewed, licensed checkouts. No third-party sources included.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {normalizeDoc,serializeDoc} from '../src/core/spine.js'
import {adapter} from './compare-adapters.mjs'
import {Skeleton} from '../src/core/skeleton.js'
const [engine='shadow',dir='.',clip='walk']=process.argv.slice(2)
const asset=ext=>readFileSync(new URL('../samples/paper-robot/paper-robot.'+ext,import.meta.url),'utf8')
const fixture=JSON.stringify(serializeDoc(normalizeDoc(JSON.parse(asset('json'))),{version:'4.2.0',strict:true}))
const external=p=>import(pathToFileURL(resolve(dir,p)))
const oracle=new Skeleton(normalizeDoc(JSON.parse(fixture)))
const n=oracle.bones.length
const duration=oracle.animDuration(clip)
assert.ok(duration>0)
const rate=60, steps=Math.ceil(duration*rate)
let close,load
let moduleFor=external
if (engine==='bone') {
  const {createServer}=await external('node_modules/vite/dist/node/index.js')
  const vite=await createServer({root:resolve(dir),configFile:false,envFile:false,logLevel:'silent',
    resolve:{alias:{'@':resolve(dir,'src')}},server:{middlewareMode:true,hmr:false,watch:null}})
  close=()=>vite.close()
  moduleFor=p=>vite.ssrLoadModule('/'+p)
}
try {
  load=await adapter(engine,clip,asset('atlas'),moduleFor)
  const percentile=(times,p)=>+times.sort((a,b)=>a-b)[Math.ceil(times.length*p)-1].toFixed(4)
  const loads=[]
  let actor
  for(let i=-5;i<25;i++) {
    const before=performance.now()
    actor=load(JSON.parse(fixture))
    if(i>=0) loads.push(performance.now()-before)
  }
  const times=Array.from({length:steps+1},(_,i)=>Math.min(i/rate,duration))
  const report={engine,clip,sha256:createHash('sha256').update(fixture).digest('hex'),
    node:process.version,cpu:cpus()[0]?.model,loadMedianMs:percentile(loads,.5),
    frames:times.length,bones:n,warmups:20,plays:100,maxTranslation:0,maxAxis:0}
  actor.start?.()
  for(const t of times) {
    actor.seek(t)
    oracle.applyAnimationAtTime(clip,t)
    for(let i=0;i<n;i++) {
      const actual=actor.matrix(i),ref=oracle.bones[i].world
      for(const k of ['x','y','a','b','c','d']) {
        const diff=Math.abs(ref[k]-(actual[k==='x'?'worldX':k==='y'?'worldY':k]??actual[k]))
        assert.ok(Number.isFinite(diff),engine+' bone '+i+' '+k)
        const field=k==='x'||k==='y'?'maxTranslation':'maxAxis'
        report[field]=Math.max(report[field],diff)
      }
    }
  }
  for(let i=0;i<report.warmups;i++){actor.start?.();for(const t of times)actor.seek(t)}
  global.gc?.()
  const durations=[]
  const cpu=process.cpuUsage()
  for(let i=0;i<report.plays;i++) {
    actor.start?.()
    for(const t of times) {
      const begin=performance.now()
      actor.seek(t)
      durations.push((performance.now()-begin)*1000)
    }
  }
  const used=process.cpuUsage(cpu)
  console.log(JSON.stringify({...report,p50us:percentile(durations,.50),p95us:percentile(durations,.95),
    cpuMs:(used.user+used.system)/1000,rssMiB:+(process.memoryUsage.rss()/1048576).toFixed(2)}))
} finally { await close?.() }
