// A bounded set of numeric operations. No user-defined code, property paths or I/O.
export const ruleLimit=8
export const channels={
  size:[0,4], opacity:[0,1], angle:[-720,720], x:[-2048,2048], y:[-2048,2048],
  r:[0,2], g:[0,2], b:[0,2],
}
const curves={
  linear:t=>t,
  smooth:t=>t*t*(3-2*t),
  wave:t=>(1-Math.cos(t*Math.PI*2))/2,
  pulse:t=>t<.5?0:1,
  triangle:t=>1-Math.abs(2*t-1),
}
export const waveforms=Object.keys(curves)
const between=(v,lo,hi)=>Number.isFinite(v) && v>=lo && v<=hi
export function validFxRules(rules) {
  return Array.isArray(rules) && rules.length<=ruleLimit && rules.every(rule=>{
    if (!rule || typeof rule.target!=='string' || !Object.hasOwn(channels,rule.target) || !waveforms.includes(rule.curve))return false
    if (!['age','time','input','seed'].includes(rule.source))return false
    if (rule.source==='input' && !(typeof rule.input==='string' && rule.input.length))return false
    if (rule.source==='time' && !between(rule.frequency,0.01,60))return false
    const range=channels[rule.target]
    return between(rule.low,...range) && between(rule.high,...range)
  })
}

// Normalize external values once per sample, independent of the number of particles.
export function compileFxRules(rules,now,inputs,values) {
  const ops=[]
  for (const rule of rules) {
    let constant
    if (rule.source==='time')constant=(rule.frequency*now)%1
    else if (rule.source==='input') {
      const input=inputs?.find(p=>p.name===rule.input)
      const v=values?.[rule.input]
      if (!input || !Number.isFinite(v) || !(input.max>input.min)) continue
      constant=Math.max(0,Math.min(1,(v-input.min)/(input.max-input.min)))
    }
    const {low,high,source,target,curve}=rule
    const fn=curves[curve], delta=high-low
    ops.push({source,target,low,delta,fn,fixed:constant==null?null:low+delta*fn(constant)})
  }
  return ops
}

export function modifyParticle(ops,p,age,seed) {
  for (const op of ops) {
    const v=op.fixed ?? op.low+op.delta*op.fn(op.source==='age'?age:seed)
    switch(op.target) {
      case 'size': p.size=Math.min(8192,p.size*v);break
      case 'opacity': p.a*=v;break
      case 'angle': p.angle+=v*Math.PI/180;break
      case 'x': p.x+=v;break
      case 'y': p.y+=v;break
      case 'r': p.r=Math.min(1,p.r*v);break
      case 'g': p.g=Math.min(1,p.g*v);break
      case 'b': p.b=Math.min(1,p.b*v);break
    }
  }
}

export const conditionLimit=4
const comparisons=new Map([
  ['>=',(x,y)=>x>=y], ['>',(x,y)=>x>y], ['<=',(x,y)=>x<=y],
  ['<',(x,y)=>x<y], ['=',(x,y)=>Math.abs(x-y)<1e-6], ['!=',(x,y)=>Math.abs(x-y)>=1e-6],
])
export const operators=[...comparisons.keys()]
export function validGuard(edge) {
  if (edge.hold!=null && !between(edge.hold,0,3600))return false
  if (edge.match!=null && !['all','any'].includes(edge.match))return false
  if (edge.conditions==null)return true
  return Array.isArray(edge.conditions) && edge.conditions.length<=conditionLimit &&
    edge.conditions.every(c=>c && typeof c.input==='string' && c.input.length &&
      comparisons.has(c.op) && Number.isFinite(c.threshold))
}

function passes(c,values) {
  return Object.hasOwn(values,c.input) && !!comparisons.get(c.op)?.(values[c.input],c.threshold)
}

export function matchesGuard(edge,values) {
  if (!validGuard(edge))return false
  if (!edge.conditions?.length)return !edge.input || passes(edge,values)
  const any=edge.match==='any'
  if (edge.input && passes(edge,values)===any)return any
  for(const c of edge.conditions)if(passes(c,values)===any)return any
  return !any
}

export function describeGuard(edge) {
  const list=edge.input?[edge]:[]
  if (Array.isArray(edge.conditions))list.push(...edge.conditions.slice(0,conditionLimit))
  const text=list.map(c=>c?.input+' '+c?.op+' '+c?.threshold).join(edge.match==='any'?' ∨ ':' ∧ ')
  return (text||'⏱')+(edge.hold>0?' · ≥ '+edge.hold+' s':'')
}
