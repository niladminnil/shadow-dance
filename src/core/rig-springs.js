import {clamp} from './math.js'

const defaults={inertia:1,strength:100,damping:1,mass:1,wind:0,gravity:0,mix:1}
export const springFields=Object.keys(defaults)
const value=(x,fallback)=>Number.isFinite(x)?x:fallback

export function physicsSupported(sk,doc) {
  return (doc.physics||[]).every(c=>!c.skin && sk.boneByName.has(c.bone) && c.name) &&
    Object.values(doc.animations||{}).every(anim=>Object.values(anim.physics||{}).every(tracks=>
      Object.entries(tracks).every(([k,keys])=>Array.isArray(keys) &&
        (k==='reset'||springFields.includes(k)&&keys.every(key=>Number.isFinite(key.value))))))
}

export function configureSprings(sk,doc,rig) {
  if (!doc.physics?.length) return
  rig.physics=doc.physics.slice().sort((a,b)=>(a.order||0)-(b.order||0)).map(c=>{
    const b=sk.boneByName.get(c.bone)
    const channel=rig.setup.length
    for (const k of springFields) rig.setup.push(value(c[k],defaults[k]))
    return {name:c.name,bone:b.index,length:Math.max(1,b.length),channel,
      global:springFields.filter(k=>c[k+'Global']),
      unit:clamp(value(doc.skeleton?.referenceScale,100),1,10000),
      step:1/clamp(value(c.fps,60),1,240),
      massInverse:Number.isFinite(c.massInverse)?clamp(c.massInverse,0,100):-1,
      limit:Math.max(0,value(c.limit,5000)),x:c.x||0,y:c.y||0,rotate:c.rotate||0,
      shearX:c.shearX||0,scaleX:c.scaleX||0,scaleY:c.scaleY||''}
  })
}
