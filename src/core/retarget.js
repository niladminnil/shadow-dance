// Transfer local, setup-relative animation channels between normalized editor docs.
// Default path preserves time, steps and Bezier handles. World corrections require opt-in.
import { refineRetarget } from './retarget-contact.js'
import { animationDuration } from './spine.js'
import { curveOf } from './math.js'

const rows = value => Object.entries(value || {})
const present = value => value && typeof value==='object' ? Object.values(value).some(present) : value!=null
const time = k => k.time ?? 0
const translations = ['translate','translatex','translatey','translateX','translateY']
const supported = new Set(['rotate','scale','scalex','scaley','scaleX','scaleY','shear','shearx','sheary','shearX','shearY','inherit'])
const groups = new Set(['bones','slots','events','duration','color'])

function fail(message) {
  throw new Error('重定向 · '+message)
}

function byName(items, label) {
  const map=new Map()
  for (const item of items || []) {
    if (!item.name || map.has(item.name)) fail(label+' 名称缺失或重复 '+item.name)
    map.set(item.name,item)
  }
  return map
}

function positiveRatio(x,y) {
  return x>0 && y>0 ? x/y : null
}

// Translation values are vectors in the parent frame. Rotate the displacement
// from the source setup X axis into the target setup X axis, not the bone origins.
function alignment(src,dst,from,to,scale) {
  const axis=b=>(b.rotation ?? 0)+(b.shearX ?? 0)+((b.scaleX ?? 1)<0 ? 180 : 0)
  const degrees=axis(dst)-axis(src)
  const arm=b=>Math.hypot(b.x ?? 0,b.y ?? 0)
  const factor=scale ?? positiveRatio(dst.length,src.length)
    ?? positiveRatio(arm(dst),arm(src)) ?? positiveRatio(to.skeleton?.height,from.skeleton?.height) ?? 1
  if (!Number.isFinite(degrees) || !Number.isFinite(factor) || factor<=0) fail(src.name+' 的设置姿势或倍率无效')
  // Exact right angles keep asynchronous X and Y keys on independent tracks.
  const turns=((degrees%360)+360)%360
  const cos=turns%90===0 ? [1,0,-1,0][turns/90] : Math.cos(turns*Math.PI/180)
  const sin=turns%90===0 ? [0,1,0,-1][turns/90] : Math.sin(turns*Math.PI/180)
  return {factor,degrees,x:cos*factor,y:sin*factor}
}

function scalar(track,field,channel) {
  return track?.map(k=>{
    const key={time:time(k),value:k[field] ?? 0}
    if (!Number.isFinite(key.value)) fail('无效平移关键帧')
    const curve=curveOf(k,channel)
    if (k.curve==='inverse-stepped') key.curve=k.curve
    else if (curve) key.curve=structuredClone(curve)
    else if (k.curveAbsolute?.[channel]) key.curveAbsolute=[k.curveAbsolute[channel].slice()]
    return key
  })
}

function multiply(keys,factor) {
  return keys.map(k=>{
    const out={...k,value:k.value*factor}
    if (k.curveAbsolute) {
      const [a,x,b,y]=k.curveAbsolute[0]
      out.curveAbsolute=[[a,x*factor,b,y*factor]]
    }
    return out
  })
}

function controls(k,next) {
  if (k.curveAbsolute) return k.curveAbsolute[0]
  if (!Array.isArray(k.curve)) return null
  const [a,x,b,y]=k.curve
  const dt=next.time-k.time, dv=next.value-k.value
  return [k.time+a*dt,k.value+x*dv,k.time+b*dt,k.value+y*dv]
}

function remapLinear(keys,times) {
  let j=0
  return times.map(t=>{
    while (j+1<keys.length && keys[j+1].time<=t) j++
    const a=keys[j],b=keys[j+1]
    if (t<a.time) return {time:t,value:0}
    return {time:t,value:b ? a.value+(b.value-a.value)*(t-a.time)/(b.time-a.time) : a.value}
  })
}

function combine(x,y,ax,ay) {
  if (!ax || !x) return ay && y ? multiply(y,ay) : null
  if (!ay || !y) return multiply(x,ax)
  // A linear sum is piecewise linear on the sorted union. A nonzero key at a
  // later starting time is a jump; inventing a prior ramp would change motion.
  if (x.length!==y.length || x.some((k,i)=>k.time!==y[i].time)) {
    if ([x,y].some(list=>list.some(k=>k.curve || k.curveAbsolute)) ||
        (x[0].time>y[0].time && x[0].value!==0) || (y[0].time>x[0].time && y[0].value!==0)) {
      fail('非正交轴映射需要对齐分轴曲线或跳变的键时刻')
    }
    const times=[...new Set([...x,...y].map(time))].sort((a,b)=>a-b)
    x=remapLinear(x,times)
    y=remapLinear(y,times)
  }
  const out=x.map((k,i)=>({time:k.time,value:ax*k.value+ay*y[i].value}))
  for (let i=0;i+1<x.length;i++) {
    const a=x[i],b=y[i]
    if (typeof a.curve==='string' || typeof b.curve==='string') {
      if (a.curve!==b.curve) fail('分轴阶跃曲线不一致')
      out[i].curve=a.curve
      continue
    }
    const first=controls(a,x[i+1]),second=controls(b,y[i+1])
    if (!first && !second) continue
    if (first && second && (first[0]!==second[0] || first[2]!==second[2])) fail('混合的分轴贝塞尔时间控制点不同')
    const [t1,,t2]=first || second
    // A channel with no Bezier can use the other axis's time parameter exactly.
    const linear=(track,t)=>track[i].value+(track[i+1].value-track[i].value)*(t-a.time)/(x[i+1].time-a.time)
    const v=(j,t)=>ax*(first?.[j] ?? linear(x,t))+ay*(second?.[j] ?? linear(y,t))
    out[i].curveAbsolute=[[t1,v(1,t1),t2,v(3,t2)]]
  }
  return out
}

function translate(tracks,axis) {
  const pair=tracks.translate?.length ? tracks.translate : null
  const X=tracks.translatex || tracks.translateX, Y=tracks.translatey || tracks.translateY
  const x=X?.length ? scalar(X,'value',0) : scalar(pair,'x',0)
  const y=Y?.length ? scalar(Y,'value',0) : scalar(pair,'y',1)
  const u=combine(x,y,axis.x,-axis.y)
  const v=combine(x,y,axis.y,axis.x)
  if (!pair || X || Y) return { ...(u && {translatex:u}), ...(v && {translatey:v}) }
  return {translate:u.map((k,i)=>{
    const out={time:k.time,x:k.value,y:v[i].value}
    if (k.curveAbsolute || v[i].curveAbsolute) {
      out.curveAbsolute=[k.curveAbsolute?.[0],v[i].curveAbsolute?.[0]]
    } else if (Array.isArray(k.curve)) {
      out.curve=k.curve.every((n,j)=>n===v[i].curve?.[j]) ? k.curve : [k.curve,v[i].curve]
    } else if (k.curve) out.curve=k.curve
    return out
  })}
}

/** Return a fresh animation object. The caller owns naming, undo and persistence. */
export function retargetAnimation(sourceDoc,targetDoc,options={}) {
  const {animation:name,mapping={},scale,allowPartial=false}=options
  if (!name || !Object.hasOwn(sourceDoc.animations || {},name)) fail('源动作不存在 '+name)
  if (!mapping || typeof mapping!=='object' || Array.isArray(mapping)) fail('mapping 必须是源骨名到目标骨名的对象')
  if (scale!=null && (!Number.isFinite(scale) || scale<=0)) fail('scale 必须是正数')
  const src=byName(sourceDoc.bones,'源骨骼'),dst=byName(targetDoc.bones,'目标骨骼')
  const from=sourceDoc.animations[name]
  const mapped=s=>Object.hasOwn(mapping,s) ? mapping[s] : s
  for (const [a,b] of rows(mapping)) {
    if (!src.has(a)) fail('映射中的源骨骼不存在 '+a)
    if (!dst.has(b)) fail('映射中的目标骨骼不存在 '+b)
  }
  const used=new Set(),bones=[],slots=[],events=[]
  const report={source:name,mappings:[],warnings:[],tracks:0,keys:0}
  function omit(message) {
    if (allowPartial!==true) fail(message)
    report.warnings.push(message)
  }
  for (const [group,value] of rows(from)) {
    if (!groups.has(group) && present(value)) omit('未迁移角色专用轨道 '+group)
  }
  for (const [s,tracks] of rows(from.bones)) {
    if (!present(tracks)) continue
    const t=mapped(s)
    if (!src.has(s)) fail('源骨骼不存在 '+s)
    if (!dst.has(t)) { omit('找不到目标骨骼 '+s); continue }
    if (used.has(t)) fail('多个活动骨映射到同一目标 '+t)
    used.add(t)
    const axis=alignment(src.get(s),dst.get(t),sourceDoc,targetDoc,scale)
    const out={}
    for (const [kind,keys] of rows(tracks)) {
      if (!keys?.length) continue
      if (!Array.isArray(keys)) fail(s+' 的轨道类型无效 '+kind)
      if (supported.has(kind)) out[kind]=structuredClone(keys)
      else if (!translations.includes(kind)) omit(s+' 未迁移未知轨道 '+kind)
    }
    if (translations.some(kind=>tracks[kind]?.length)) {
      try { Object.assign(out,translate(tracks,axis)) }
      catch (e) { omit(s+' 平移无法精确转换，'+e.message) }
    }
    if (!Object.keys(out).length) continue
    bones.push([t,out])
    report.mappings.push({from:s,to:t,scale:axis.factor,axisDegrees:axis.degrees})
  }
  if (!bones.length) fail('没有可迁移的骨骼轨道')
  const sourceSlots=byName(sourceDoc.slots,'源插槽'),targetSlots=byName(targetDoc.slots,'目标插槽')
  for (const [slot,tracks] of rows(from.slots)) {
    if (!present(tracks)) continue
    const a=sourceSlots.get(slot), b=targetSlots.get(slot)
    if (!a || !b || mapped(a.bone)!==b.bone) { omit('插槽不存在或绑定不同 '+slot); continue }
    const compatible={}
    for (const [kind,keys] of rows(tracks)) {
      if (!keys?.length) continue
      if (kind==='attachment' && keys.some(k=>k.name && !targetDoc.skins?.some(s=>Object.hasOwn(s.attachments?.[slot] || {},k.name)))) {
        omit('目标缺少换装附件 '+slot)
      } else if (['twoColor','rgba2','rgb2'].includes(kind) && !b.dark) omit('目标插槽未启用双色 '+slot)
      else if (['attachment','color','rgba','rgb','twoColor','rgba2','rgb2','alpha'].includes(kind)) compatible[kind]=structuredClone(keys)
      else omit('未迁移插槽轨道 '+slot+'/'+kind)
    }
    if (Object.keys(compatible).length) slots.push([slot,compatible])
  }
  for (const key of from.events || []) {
    if (Object.hasOwn(targetDoc.events || {},key.name)) events.push(structuredClone(key))
    else omit('目标缺少事件 '+key.name)
  }
  const animation={bones:Object.fromEntries(bones)}
  if (slots.length) animation.slots=Object.fromEntries(slots)
  if (events.length) animation.events=events
  if (from.color) animation.color=from.color
  if (from.duration!=null) animation.duration=from.duration
  if (animationDuration(animation)<animationDuration(from)) animation.duration=animationDuration(from)
  if (options.worldRotation || options.feet) refineRetarget(sourceDoc,targetDoc,animation,options,report)
  for (const [,tracks] of [...Object.entries(animation.bones),...slots]) for (const keys of Object.values(tracks)) {
    report.tracks++
    report.keys+=keys.length
  }
  if (events.length) { report.tracks++; report.keys+=events.length }
  return {animation,report}
}
