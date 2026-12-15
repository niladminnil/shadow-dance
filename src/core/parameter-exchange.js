// Parameter-only bridge. No Cubism model binaries or vendor SDK are required.
import { curveOf, lerp } from './math.js'
import { animationDuration } from './spine.js'
import { sampleMulti } from './skeleton.js'

function expect(ok,detail) {
  if (!ok) throw new Error('Cubism · '+detail)
}
export function parseCurve(curve) {
  const a=curve.Segments
  expect(Array.isArray(a) && a.length>=2 && a.every(Number.isFinite) && a[0]>=0,curve.Id+' · 无效曲线')
  const keys=[{time:a[0],value:a[1]}]
  for (let i=2;i<a.length;) {
    const k=keys.at(-1), type=a[i++]
    expect([0,1,2,3].includes(type) && i+(type===1?6:2)<=a.length,curve.Id+' · 缺少曲线数据')
    if (type===1) {k.curveAbsolute=[a.slice(i,i+4)];i+=4}
    if (type===2) k.curve='stepped'
    if (type===3) k.curve='inverse-stepped'
    const time=a[i++],value=a[i++]
    expect(time>k.time,curve.Id+' · 关键帧时间必须递增')
    keys.push({time,value})
  }
  return keys
}

export function prepareParameters(doc,raw,title) {
  const expression=raw?.Type==='Live2D Expression'
  const source=expression ? raw.Parameters : raw?.Curves
  expect(Array.isArray(source) && (expression || raw.Version===3),'请选择 motion3.json 或 exp3.json')
  const inputs=(doc.studio?.inputs || []).map(i=>({...i}))
  const tracks=Object.create(null)
  const extras=[],settings=Object.create(null)
  const warnings=[], baseline=Object.create(null)
  for (const item of source) {
    expect(item && typeof item.Id==='string' && item.Id,'无效参数名')
    if (!expression && item.Target!=='Parameter') {
      expect(['Model','PartOpacity'].includes(item.Target),'未知动作轨道 '+item.Target)
      parseCurve(item)
      extras.push(item)
      warnings.push('保留外部轨道 '+item.Target+' / '+item.Id)
      continue
    }
    const id=item.Id
    expect(typeof id==='string' && id && !Object.hasOwn(Object.prototype,id) && !Object.hasOwn(tracks,id),'参数名无效或重复 · '+id)
    let input=inputs.find(i=>i.name===id)
    const initial=input?.value ?? (item.Blend==='Multiply'?1:0)
    if (expression) {
      expect(Number.isFinite(item.Value) && (!item.Blend || ['Add','Multiply','Overwrite'].includes(item.Blend)),id)
      const value=item.Blend==='Overwrite'?item.Value:item.Blend==='Multiply'?initial*item.Value:initial+item.Value
      expect(Number.isFinite(value),id+' · 超出数值范围')
      baseline[id]=initial
      tracks[id]=[{time:0,value}]
    } else {
      tracks[id]=parseCurve(item)
      const {Segments,...rest}=item
      settings[id]=rest
    }
    let min=initial,max=initial
    for (const k of tracks[id]) {
      const h=k.curveAbsolute?.[0]
      min=Math.min(min,k.value,h?.[1]??Infinity,h?.[3]??Infinity)
      max=Math.max(max,k.value,h?.[1]??-Infinity,h?.[3]??-Infinity)
    }
    if (!input) {
      input={name:id,min,max:min===max?min+1:max,value:initial}
      inputs.push(input)
    } else if (input.min>min || input.max<max) {
      input.min=Math.min(input.min,min);input.max=Math.max(input.max,max)
      warnings.push(id+' · 已扩展参数范围')
    }
  }
  expect(Object.keys(tracks).length || extras.length,'没有可用的参数或模型轨道')
  const base=String(title || 'motion').replace(/\.(motion3|exp3)\.json$/i,'').split(/[\\/]/).pop() || 'motion'
  let name=base, i=1
  while (name in doc.animations) name=base+'_'+(++i)
  let duration=expression ? 1 : raw.Meta?.Duration ?? 0
  expect(Number.isFinite(duration) && duration>=0,'时长无效')
  for (const track of extras) duration=Math.max(duration,track.Segments.at(-2))
  const anim={duration,studioInputs:tracks}
  if (!expression) anim.cubism={settings,extras,meta:raw.Meta || {},userData:raw.UserData || []}
  else anim.cubism={expression:raw,baseline}
  return {anim,inputs,name,warnings,parameters:Object.keys(tracks).length}
}

export function importParameters(state,raw,title) {
  const {anim,inputs,name,warnings,parameters}=prepareParameters(state.doc,raw,title)
  state.commit('Cubism · '+name,()=>{
    const studio=state.doc.studio ||= {}
    studio.inputs=inputs
    state.doc.animations[name]=anim
    state.setMixEnabled(false)
    state.rebuild()
    state.setAnim(name)
  })
  return {name,warnings,parameters}
}

function encodeKeys(keys) {
  const segments=[keys[0].time || 0,keys[0].value]
  for (let i=1;i<keys.length;i++) {
    const k=keys[i-1], next=keys[i], start=k.time || 0
    const c=curveOf(k)
    let h=k.curve==null?k.curveAbsolute?.[0]:null
    if (Array.isArray(c)) h=[lerp(start,next.time,c[0]),lerp(k.value,next.value,c[1]),lerp(start,next.time,c[2]),lerp(k.value,next.value,c[3])]
    if (h?.length===4) segments.push(1,...h)
    else segments.push(c==='stepped'?2:k.curve==='inverse-stepped'?3:0)
    segments.push(next.time,next.value)
  }
  return segments
}

export function exportParameters(state,expression=false,{preserveBlend=false}={}) {
  const anim=state.doc.animations[state.animName]
  const inputs=state.doc.studio?.inputs || []
  expect(inputs.length || (!expression && anim?.cubism?.extras?.length),'请先建立参数')
  if (expression) {
    if (preserveBlend && anim?.cubism?.expression) {
      const {expression:original,baseline}=anim.cubism
      const old=new Map(original.Parameters.map(p=>[p.Id,p]))
      const Parameters=[]
      for (const [Id,keys] of Object.entries(anim.studioInputs || {})) {
        if (!keys?.length || !inputs.some(p=>p.name===Id)) continue
        const src=old.get(Id), initial=baseline?.[Id] ?? 0
        const v=sampleMulti(keys,state.time,['value'],[initial])[0]
        if (!src || src.Blend==='Overwrite') Parameters.push({Id,Value:v,Blend:'Overwrite'})
        else if (src.Blend==='Multiply') {
          // A zero baseline cannot be divided back into a new factor.
          if (v===initial*src.Value) Parameters.push({...src})
          else if (!initial || !Number.isFinite(v/initial)) Parameters.push({Id,Value:v,Blend:'Overwrite'})
          else Parameters.push({...src,Value:v/initial})
        } else Parameters.push({...src,Value:v===initial+src.Value?src.Value:v-initial})
      }
      expect(Parameters.length,'当前表情没有参数关键帧')
      return {...original,Parameters}
    }
    return {Type:'Live2D Expression',Parameters:inputs.map(p=>({
      Id:p.name,Value:sampleMulti(anim?.studioInputs?.[p.name],state.time,['value'],[p.value])[0],Blend:'Overwrite',
    }))}
  }
  expect(anim,'请先选择动画')
  const source=anim.cubism || {}
  const duration=animationDuration(anim) || 1/state.fps()
  const Curves=[...(source.extras || [])]
  for (const {name,value} of inputs) {
    const keys=anim.studioInputs?.[name]
    if (!keys?.length) continue
    const Segments=encodeKeys(keys)
    // Extend native keys to the clip's full duration. Delay the first key
    // without changing the parameter's default before it starts.
    if (Segments[0]>0) Segments.unshift(0,value,2)
    if ((keys.at(-1).time || 0)<duration) Segments.push(0,duration,keys.at(-1).value)
    Curves.push({...source.settings?.[name],Target:'Parameter',Id:name,Segments})
  }
  expect(Curves.length,'当前动画没有参数或模型关键帧')
  // Cubism Motion evaluates contiguous runs in this order. A part curve
  // before the first parameter can silently skip all following parameters.
  const targetOrder=new Map([['Model',0],['Parameter',1],['PartOpacity',2]])
  Curves.sort((a,b)=>(targetOrder.get(a.Target)??3)-(targetOrder.get(b.Target)??3))
  const UserData=source.userData || []
  expect(Array.isArray(UserData),'无效用户数据')
  const Meta={...source.meta,Duration:duration,Fps:source.meta?.Fps || state.fps(),Loop:source.meta?.Loop ?? !!state.loop,
    CurveCount:Curves.length,TotalSegmentCount:0,TotalPointCount:Curves.length,AreBeziersRestricted:false,
    UserDataCount:UserData.length,TotalUserDataSize:UserData.reduce((n,u)=>n+new TextEncoder().encode(u.Value).length,0)}
  for (const c of Curves) {
    parseCurve(c)
    for (let i=2;i<c.Segments.length;) {
      const cubic=c.Segments[i]===1
      Meta.TotalSegmentCount++
      Meta.TotalPointCount+=cubic?3:1
      i+=cubic?7:3
    }
  }
  return {Version:3,Meta,Curves,UserData}
}
