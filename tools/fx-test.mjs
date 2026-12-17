import assert from 'node:assert/strict'
import { createEmptyDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { particlePreset, sampleParticles, validFxCurves, fxValue, LIMITS } from '../src/core/particles.js'
import { validateDoc } from '../src/core/validate.js'

const doc=createEmptyDoc()
doc.animations={move:{duration:2,bones:{root:{translatex:[{value:0},{time:2,value:200}]}}}}
const rig=new Skeleton(doc)
const sample=(time,...items)=>{rig.applyAnimationAtTime('move',time);return sampleParticles(rig,items)}
const track=(...values)=>values.map(([time,value])=>({time,value}))
const stream=particlePreset('lights',{rate:0,variance:0,angle:0,spread:0,sway:0,width:0,height:0,warm:false,
  life:4,speed:100,curves:{rate:track([0,0],[1,4],[2,0]),opacity:track([.25,.8],[.75,.2])}})
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,a+' != '+b)
near(fxValue(stream,'opacity',.1),.8)
near(fxValue(stream,'opacity',.5),.5)
near(fxValue(stream,'opacity',1.3),.2)
near(fxValue(stream,'speed',.1),100)
// Integral is 2t² for t <= 1 and 4 - 2(2-t)² for t >= 1. Emit at half-integers.
const all=sample(2,stream)[0].particles
assert.equal(all.length,4)
for(const [i,age] of [.5,Math.sqrt(.75),2-Math.sqrt(.75),1.5].entries())near(all[i].x,age*100)
near(sample(.75,stream)[0].particles[0].x,25)
near(sample(.85,stream)[0].particles[0].x,35)
const warm={...stream,warm:true,curves:{rate:stream.curves.rate}}
const first=sample(0,warm),last=sample(2,warm)
assert.equal(first[0].particles.length,8)
for(const [i,pt] of first[0].particles.entries())near(last[0].particles[i].x,pt.x)
const gap={...stream,curves:{rate:track([0,4],[.5,0],[1.5,0],[2,4])}}
assert.equal(sample(1.49,gap)[0].particles.length,1)
assert.equal(sample(2,gap)[0].particles.length,2)
assert.deepEqual(sample(1.9,{...stream,curves:{rate:track([.5,0])}}),[])
const bounded={...stream,start:.5,end:1.5,curves:{rate:track([.25,4])}}
assert.deepEqual(sample(.5,bounded),[])
assert.equal(sample(1.9,bounded)[0].particles.length,4)
const births=sample(1,{...stream,curves:{...stream.curves,speed:track([0,10],[1,20]),size:track([0,10],[1,30])}})[0].particles
near(births[1].x,7.5)
near(births[1].size,20+(stream.endSize-20)*.5/stream.life)
assert.ok(sample(1.99,{...stream,warm:true,life:20,curves:{rate:track([0,500])}})[0].particles.length<=LIMITS.perEmitter)
for(const curves of [{bad:[]},{rate:track([0,1],[0,3])},{opacity:track([0,2])},{speed:track([2,5],[1,3])},{size:Array(129).fill({time:0,value:1})}]){
  assert.equal(validFxCurves(curves),false)
  doc.studio={particles:[{...stream,curves}]}
  assert.ok(validateDoc(doc).errors.some(e=>e.code==='PARTICLE_CURVE_INVALID'))
  assert.deepEqual(sample(1,...doc.studio.particles),[])
}
const blade=particlePreset('sword',{rate:0,bone:'root',x:24,y:8,trailDuration:.5,trailTaper:.2,
  curves:{trailWidth:track([0,0],[1,40],[1.5,0])}})
doc.studio={particles:[blade]}
const strip=sample(1,blade)[0].ribbon
assert.equal(strip.length,31)
near(strip[0].x,124)
near(strip.at(-1).x,74)
near(strip[0].half,20)
near(strip.at(-1).half,8)
near(strip.at(-1).a,0)
near(strip[0].a,blade.opacity*blade.trailOpacity)
const b=rig.computeBounds()
for(const {x,y,dx,dy} of strip){
  assert.ok(b.x<=x-Math.abs(dx)&&b.x+b.w>=x+Math.abs(dx))
  assert.ok(b.y<=y-Math.abs(dy)&&b.y+b.h>=y+Math.abs(dy))
}
assert.ok(sample(1.9,blade)[0].ribbon.some(pt=>pt.half>0))
assert.equal(sample(2,blade).length,0)
assert.deepEqual(sample(.4,{...blade,bone:''}),[])
assert.deepEqual(sample(.4,{...blade,start:.5}),[])
assert.deepEqual(sample(1.6,{...blade,end:1}),[])
const fading=sample(1.25,{...blade,end:1})[0].ribbon
near(fading[0].x,124)
near(fading[0].a,strip[0].a*.75)
assert.deepEqual(sample(1,blade)[0].ribbon,strip)
assert.ok(validateDoc(doc).ok)
const burst={...stream,curves:undefined,halo:1,burst:1}
doc.studio.particles=[burst]
const pt=sample(.15,burst)[0].particles[0],bounds=rig.computeBounds()
near(bounds.w,pt.size*3)
assert.ok(bounds.x<=pt.x-pt.size*1.5)
console.log('PASS ribbon samples, clip gates, fading, taper, seeking, halo and export bounds')
console.log('PASS emission integral, inverse seek, looping, plateaus, birth properties, budgets and malformed keys')
