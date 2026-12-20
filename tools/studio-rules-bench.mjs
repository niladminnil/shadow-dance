import {createEmptyDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {MotionController} from '../src/core/controller.js'
import {particlePreset,sampleParticles} from '../src/core/particles.js'
import assert from 'node:assert/strict'

const doc=createEmptyDoc()
doc.animations={a:{bones:{root:{rotate:[{time:0,angle:0},{time:2,angle:10}]}}},b:{}}
doc.studio={inputs:[{name:'A',min:0,max:1,value:.5},{name:'B',min:0,max:1,value:.2}],
  transitions:[{from:'a',to:'b',input:'A',op:'>',threshold:.6,fade:.2,exit:0}],
  particles:[particlePreset('lights',{rate:100,life:2,variance:0,warm:true})]}
const ctl=new MotionController(new Skeleton(doc),'a')
for(const enabled of process.argv.includes('--rules')?[false,true]:[false]){
  if(enabled) {
    doc.studio.transitions[0].conditions=[{input:'B',op:'<',threshold:.9}]
    doc.studio.transitions[0].hold=.05
    doc.studio.particles[0].rules=[
      {source:'age',target:'size',curve:'smooth',low:0,high:1},
      {source:'input',input:'A',target:'opacity',curve:'linear',low:0,high:1},
      {source:'time',frequency:2,target:'x',curve:'wave',low:-10,high:10},
    ]
  }
  const samples=[]
  for(let i=-300;i<1000;i++){
    const start=performance.now()
    ctl.update(1/60)
    const list=sampleParticles(ctl.skel)[0].particles
    if(i>=0)samples.push(performance.now()-start)
    assert.ok(list.length>=198 && list.length<=201)
    assert.equal(ctl.name,'a')
    if(enabled)assert.ok(list.every(p=>p.a<=.5))
  }
  samples.sort((a,b)=>a-b)
  console.log({enabled,samples:samples.length,p50ms:samples[500],p95ms:samples[950]})
}
