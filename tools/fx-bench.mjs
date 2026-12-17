// Core seek timings, excluding draw calls. Run in separate processes before/after.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Skeleton } from '../src/core/skeleton.js'
import { normalizeDoc } from '../src/core/spine.js'
import { prepareStudioSample } from '../src/core/studio-sample.js'
import { starlightSample } from '../src/core/evening-sample.js'
import { sampleParticles } from '../src/core/particles.js'

const doc=prepareStudioSample(normalizeDoc(JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url)))))
starlightSample(doc)
if(process.argv.includes('--ribbon')) Object.assign(doc.studio.particles[0], {
  trailWidth:18,trailDuration:.5,curves:{rate:[{time:0,value:0},{time:.6,value:80},{time:1.2,value:0}]}
})
const rig=new Skeleton(doc)
const hash=createHash('sha256'),times=[]
let count=0
for(let repeat=-20;repeat<100;repeat++)for(let frame=0;frame<72;frame++) {
  rig.applyAnimationAtTime('walk',frame/60)
  const start=performance.now()
  const groups=sampleParticles(rig)
  if(repeat>=0)times.push((performance.now()-start)*1000)
  if(!repeat)for(const g of groups){
    count+=g.particles.length
    hash.update(JSON.stringify([g.particles,g.ribbon]))
  }
}
times.sort((a,b)=>a-b)
const us=p=>+times[Math.floor(times.length*p)].toFixed(2)
console.log(JSON.stringify({node:process.version,count,samples:times.length,p50us:us(.5),p95us:us(.95),hash:hash.digest('hex')}))
