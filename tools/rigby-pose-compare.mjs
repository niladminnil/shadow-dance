// Pass a local, reviewed Rigby2D checkout. No network, install or third-party code included.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import assert from 'node:assert/strict'
import { normalizeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'

if (!process.argv[2]) throw Error('Usage: node tools/rigby-pose-compare.mjs <reviewed Rigby2D source directory>')
const external = file=>pathToFileURL(resolve(process.argv[2],file))
const sha256 = bytes=>createHash('sha256').update(bytes).digest('hex')
const read = file=>readFileSync(file,'utf8')
const rigby = JSON.parse(read(external('package.json')))
const {readSkeletonJson} = await import(external('src/core/interop.js'))
const {Pose} = await import(external('src/core/pose.js'))
const file = new URL('../samples/paper-robot/paper-robot.json',import.meta.url)
const raw = read(file)
const a = new Skeleton(normalizeDoc(JSON.parse(raw)))
const parsed = readSkeletonJson(JSON.parse(raw))
const b = parsed.skeleton
const pose = new Pose(b)
const report = {
  node:process.version,platform:process.platform,cpu:cpus()[0]?.model,
  shadowDanceSolverLF:sha256(read(new URL('../src/core/skeleton.js',import.meta.url)).replaceAll('\r\n','\n')),
  rigbyVersion:rigby.version,rigbySolverLF:sha256(read(external('src/core/pose.js')).replaceAll('\r\n','\n')),
  sample:'paper-robot.json',sha256:sha256(raw),sha256LF:sha256(raw.replaceAll('\r\n','\n')),
  fps:60,bones:a.bones.length,clips:[],rigbyWarnings:parsed.warnings||[],
}
assert.deepEqual(a.bones.map(x=>x.name),b.bones.map(x=>x.name))
assert.deepEqual([...a.animNames].sort(),b.animations.map(x=>x.name).sort())
const frames=[]
const shadow=({name,time})=>a.applyAnimationAtTime(name,time)
const rig=({anim,time})=>{pose.reset(b);pose.apply(b,anim,time,1);pose.updateWorld(b)}
for (const name of a.animNames) {
  const anim=b.animations.find(x=>x.name===name), duration=a.animDuration(name)
  const count=Math.ceil(duration*report.fps)
  const clip={name,duration,frames:count+1,maxAbsolute:0,maxLinear:0,maxPixels:0}
  for (let step=0;step<=count;step++) {
    const frame={name,anim,time:Math.min(step/report.fps,duration)}
    frames.push(frame)
    shadow(frame)
    rig(frame)
    for (const [i,bone] of a.bones.entries()) {
      // Shadow Dance multiplies [a b; c d] by a column, Rigby uses [a c; b d].
      for (const [left,right] of [['a','a'],['b','c'],['c','b'],['d','d'],['x','tx'],['y','ty']]) {
        const x=bone.world[left], y=pose.world[i][right]
        const err=Math.abs(x-y)
        assert.ok(Number.isFinite(err),name+' '+bone.name+' '+left)
        const key=left==='x'||left==='y'?'maxPixels':'maxLinear'
        clip[key]=Math.max(clip[key],err)
        if (err>clip.maxAbsolute) {
          clip.maxAbsolute=err
          clip.worst={time:frame.time,bone:bone.name,entry:left,shadow:x,rigby:y}
        }
      }
    }
  }
  report.clips.push(clip)
}
// Additional diagnosis only. Keep the same handles but opt into the editor's
// normalized per-channel root finder for the derived document. Do not time it.
const alternate=normalizeDoc(JSON.parse(raw))
for (const anim of Object.values(alternate.animations)) for (const tracks of Object.values(anim.bones||{})) {
  for (const keys of Object.values(tracks)) for (const k of keys) {
    if (Array.isArray(k.curve) && k.curve.length===4 && typeof k.curve[0]==='number') k.curve=[k.curve]
  }
}
const diagnostic=new Skeleton(alternate)
let maxPixels=0
for (const frame of frames) {
  rig(frame)
  diagnostic.applyAnimationAtTime(frame.name,frame.time)
  for (const [i,bone] of diagnostic.bones.entries()) {
    maxPixels=Math.max(maxPixels,Math.abs(pose.world[i].tx-bone.world.x),Math.abs(pose.world[i].ty-bone.world.y))
  }
}
report.diagnostic={scope:'Derived bone keys with normalized per-channel Bezier evaluation, excluded from benchmark',maxPixels}
const warmup=2000, samples=10000
function bench(f) {
  for (let i=0;i<warmup;i++) f(frames[i%frames.length])
  const timings=new Float64Array(samples)
  const cpu=process.cpuUsage()
  for (let i=0;i<samples;i++) {
    const frame=frames[i%frames.length]
    const start=performance.now()
    f(frame)
    timings[i]=(performance.now()-start)*1000
  }
  const {user,system}=process.cpuUsage(cpu)
  timings.sort()
  return {p50us:timings[samples/2],p95us:timings[samples*.95],cpuMs:(user+system)/1000}
}
report.worldMatrices=frames.length*a.bones.length
report.bench={scope:'JS pose evaluation only, sequential runs in one Node process',warmup,samples,
  shadowDance:bench(shadow),rigby:bench(rig)}
console.log(JSON.stringify(report,null,2))
