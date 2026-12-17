// Run against a locally extracted pose track. The source video is not required here.
import {readFileSync} from 'node:fs'
import {normalizeDoc} from '../src/core/spine.js'
import {retargetMotion} from '../src/core/mocap.js'
if(!process.argv[2])throw Error('node tools/video-motion-bench.mjs <take.pose.json>')
const robot=normalizeDoc(JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url))))
const capture=JSON.parse(readFileSync(process.argv[2]))
const timings=[]
let report
for(let i=-5;i<25;i++){
  const start=performance.now()
  report=retargetMotion(robot,capture,{lockFeet:true,repairGaps:process.argv.includes('--repair')}).report
  if(i>=0)timings.push(performance.now()-start)
}
timings.sort((a,b)=>a-b)
const {frames,rawKeys,keys,lockedFrames,repaired}=report
console.log(JSON.stringify({frames,rawKeys,keys,lockedFrames,repaired,p50ms:timings[12],p95ms:timings[23]}))
