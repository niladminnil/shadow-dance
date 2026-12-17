import assert from 'node:assert/strict'
import { particlePreset,sampleParticles,validLifeCurves,validFxColors,normalizeEmitter,LIMITS } from '../src/core/particles.js'
import { createEmptyDoc } from '../src/core/spine.js'
import { validateDoc } from '../src/core/validate.js'

const doc=createEmptyDoc(),rig={animDuration:()=>0}
const emitter=particlePreset('stars',{shape:'spark',width:0,height:0,sway:0,life:2,rate:0,burst:1,variance:0,
  speed:100,angle:0,spread:0,size:10,endSize:10,opacity:1,fade:0,spin:180,warm:false})
const sample=(time,changes={})=>sampleParticles({...rig,time},[{...emitter,...changes}])[0]?.particles[0]
const near=(a,b,err=1e-8)=>assert.ok(Math.abs(a-b)<err,a+' != '+b)
const curve=(...values)=>values.map(([time,value])=>({time,value}))
const ramp=curve([0,0],[1,2])
const lifeCurves={speed:ramp,spin:curve([0,-1],[1,1]),size:curve([.25,1],[.75,3]),opacity:curve([.25,1],[1,.25])}
const gradient=[{time:0,color:'#ff0000'},{time:.5,color:'#00ff00'},{time:1,color:'#0000ff'}]
const colorKeys=[{time:0,color:'#ffffff'},{time:2,color:'#ff0000'}]
const changed={lifeCurves,gradient,colorKeys}
const k=sample(1,changed)
near(k.x,50)
near(k.size,20)
near(k.a,.75)
near(k.angle,-.5*sample(1).angle)
near(k.r,0);near(k.g,.5);near(k.b,0)
const j=sample(.5,changed)
near(j.r,.5);near(j.g,.375);near(j.b,0)
near(sample(1,{...changed,drag:1}).x,100*(1-2/Math.E))
near(sample(1,{...changed,drag:1e-8}).x,100*(.5-1e-8/3))
const steps=curve([.25,2],[.5,0],[.6,1])
near(sample(1.5,{lifeCurves:{speed:steps}}).x,190)
near(sample(1,{wind:-10}).x,95)
const drop={y:15,gravity:-20,floorY:5,collision:true,restitution:.5}
near(sample(.5,drop).y,12.5)
near(sample(1,drop).y,5)
near(sample(1.5,drop).y,7.5)
near(sample(1.5,{...drop,restitution:0}).y,5)
near(sample(1.5,{...drop,restitution:1}).y,12.5)
near(sample(1.5,{...drop,...changed,drag:.2}).y,7.5,1e-4)
near(sample(19,{...drop,life:20}).y,5)
near(sample(19,{...drop,life:20,restitution:1}).y,5)
const turbulence={...drop,...changed,noise:127,noiseFrequency:3,drag:2,angle:39}
const key=sample(1.67,turbulence)
for(let f=0;f<120;f++)assert.ok(sample(f/60,turbulence).y>=5)
assert.deepEqual(sample(1.67,turbulence),key)
assert.notEqual(sample(1.67,{...turbulence,seed:99}).x,key.x)
assert.ok(validLifeCurves(lifeCurves)&&validFxColors(gradient)&&validFxColors(colorKeys,36000))
doc.studio={particles:[{...emitter,...turbulence}]}
assert.deepEqual(validateDoc(doc).errors,[])
for(const bad of [{lifeCurves:{opacity:ramp}},{lifeCurves:{spin:curve([.1,0],[.1,1])}},
    {lifeCurves:{speed:curve([0,-1])}},{lifeCurves:{rate:ramp}},{gradient:[{time:0,color:'red'}]},
    {gradient:colorKeys},{colorKeys:Array(33).fill(gradient[0])},{uvSpeed:33},{noise:NaN},
    {noiseFrequency:0},{collision:1},{trailImage:[]},{blend:'not-a-mode'}]){
  doc.studio={particles:[{...emitter,...bad}]}
  assert.ok(validateDoc(doc).errors.length)
  const normalized=normalizeEmitter({...emitter,...bad})
  if('uvSpeed' in bad)assert.equal(normalized.uvSpeed,32)
  else if('noiseFrequency' in bad)assert.equal(normalized.noiseFrequency,.01)
  else if('blend' in bad)assert.equal(normalized.blend,'normal')
  else assert.deepEqual(normalized,normalizeEmitter(emitter))
}
const usage={}
const batch=(rate,n)=>sampleParticles({...rig,time:8},Array(n).fill({...emitter,life:8,rate,burst:0}),usage)
// 128*8+1 includes the now-expired particle. Verify the exact allocation edge separately.
sampleParticles({...rig,time:7.9921875},Array(4).fill({...emitter,life:8,rate:128,burst:0}),usage)
assert.deepEqual(usage,{used:LIMITS.particles,truncated:false})
batch(128,4)
assert.deepEqual(usage,{used:LIMITS.particles,truncated:true})
batch(500,1)
assert.deepEqual(usage,{used:LIMITS.perEmitter,truncated:true})
batch(0,0)
assert.deepEqual(usage,{used:0,truncated:false})
console.log('PASS integrated life curves and drag, gradient/tint, collision, deterministic noise, validation and exact budgets')
