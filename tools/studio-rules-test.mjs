import assert from 'node:assert/strict'
import {createEmptyDoc,normalizeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {MotionController,retargetStudio} from '../src/core/controller.js'
import {particlePreset,sampleParticles} from '../src/core/particles.js'
import {matchesGuard,validGuard,validFxRules,modifyParticle,compileFxRules} from '../src/core/studio-rules.js'
import {validateDoc} from '../src/core/validate.js'

const doc=createEmptyDoc()
doc.animations={idle:{studioInputs:{amp:[{time:0,value:-1},{time:1,value:1}]}},run:{},jump:{}}
const extra={input:'gate',op:'>=',threshold:.9}
const edge={from:'idle',to:'run',input:'amp',op:'>',threshold:.25,conditions:[extra],match:'all',hold:.3,exit:.1,fade:.1}
const rules=[
  {source:'input',input:'amp',target:'opacity',curve:'linear',low:0,high:1},
  {source:'age',target:'size',curve:'smooth',low:1,high:2},
  {source:'time',frequency:1,target:'x',curve:'wave',low:-20,high:20},
  {source:'seed',target:'angle',curve:'linear',low:-90,high:90},
]
const emitter=particlePreset('lights',{rate:0,burst:5,life:2,variance:0,fade:0,opacity:1,rules})
doc.studio={inputs:['amp','gate'].map(name=>({name,min:-1,max:1,value:0})),transitions:[edge],particles:[emitter]}
assert.ok(validateDoc(doc).ok)
const old=structuredClone(doc)
const rig=new Skeleton(normalizeDoc(structuredClone(doc)))
const ctl=new MotionController(rig,'idle')
const sample=t=>{rig.applyAnimationAtTime('idle',t);return sampleParticles(rig)[0]?.particles||[]}
const half=sample(.5)
assert.equal(half.length,5)
assert.ok(half.every(p=>p.a===.5))
const raw=sampleParticles(rig,[{...emitter,rules:undefined}])[0].particles
for(const [i,p]of half.entries()){
  assert.equal(p.x,raw[i].x+20)
  assert.equal(p.size,raw[i].size*1.15625)
  assert.notEqual(p.angle,raw[i].angle)
}
assert.equal(sample(0).length,0)
assert.deepEqual(sample(.5),half)
ctl.set('amp',1)
assert.ok(sample(.5).every(p=>p.a===1))
ctl.set('gate',1)
assert.equal(ctl.update(.2),'idle')
ctl.set('gate',0)
assert.equal(ctl.update(.01),'idle')
ctl.set('gate',1)
assert.equal(ctl.update(.2),'idle')
assert.equal(ctl.update(.1),'run')
assert.equal(ctl.previous.name,'idle')
ctl.update(.1)
assert.equal(ctl.previous,null)
ctl.reset('idle')
assert.equal(ctl.update(.1),'idle')
assert.equal(matchesGuard({...edge,match:'any'},{amp:-1,gate:1}),true)
assert.equal(matchesGuard(edge,{amp:-1,gate:1}),false)
assert.equal(matchesGuard({...edge,input:''},{amp:1,gate:0}),false)
assert.equal(matchesGuard({...edge,conditions:[null]},{amp:1,gate:1}),false)
assert.equal(validGuard({...edge,hold:NaN}),false)
assert.equal(validGuard({...edge,conditions:Array(5).fill(extra)}),false)
for(const change of [{target:'invalid'},{curve:'unknown'},{low:-1},{source:'time',frequency:0},{source:'input',input:''}]){
  const invalid=[{...rules[0],...change}]
  assert.equal(validFxRules(invalid),false)
  assert.deepEqual(sampleParticles(rig,[{...emitter,rules:invalid}])[0].particles,
    sampleParticles(rig,[{...emitter,rules:undefined}])[0].particles)
}
assert.equal(validFxRules(Array(9).fill(rules[0])),false)
const p={r:1,g:1,b:1,y:1}
modifyParticle(compileFxRules(['r','g','b','y'].map(target=>({target,source:'age',curve:'triangle',low:0,high:.5})),0),p,.5,1)
assert.deepEqual(p,{r:.5,g:.5,b:.5,y:1.5})
retargetStudio(old,'input','gate','next')
assert.equal(old.studio.transitions[0].conditions[0].input,'next')
retargetStudio(old,'input','next',null)
assert.equal(old.studio.transitions.length,0)
retargetStudio(old,'input','amp','new')
assert.equal(old.studio.particles[0].rules[0].input,'new')
retargetStudio(old,'input','new',null)
assert.equal(old.studio.particles[0].rules.length,3)
doc.studio.inputs=[]
const bad=validateDoc(doc).errors.map(i=>i.code)
assert.ok(bad.includes('PARTICLE_RULE_INPUT_MISSING') && bad.includes('TRANSITION_INPUT_MISSING'))
console.log('PASS bounded FX rule sampling, seek/overrides, held guards, reset, validation and cleanup')
