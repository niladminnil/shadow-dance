// Source-facing contract shared by Web, Godot and Unity. Native animation
// layouts remain engine-specific and are deliberately versioned separately.
import {animationDuration} from './spine.js'

export function runtimeEvent(doc,key) {
  const event=doc.events?.[key.name] || {}
  return {time:key.time??0,name:key.name,intValue:key.intValue??key.int??event.int??0,
    floatValue:key.floatValue??key.float??event.float??0,stringValue:key.stringValue??key.string??event.string??'',
    audio:event.audio||'',volume:key.volume??event.volume??1,balance:key.balance??event.balance??0}
}

export function runtimeClip(doc,name) {
  const anim=doc.animations[name]
  const events=(anim.events||[]).map(k=>runtimeEvent(doc,k)).sort((a,b)=>a.time-b.time)
  return {name,duration:animationDuration(anim,true),events}
}

export function runtimeContract(doc,engine='web',mode='live',warnings=[]) {
  const constraints=['ik','transform','path','slider','physics'].flatMap(kind=>
    (doc[kind]||[]).map(c=>({kind,name:c.name,mode})))
  return {format:'shadow-dance-runtime',version:1,engine,seconds:true,
    bones:doc.bones.map(b=>[b.name,b.parent??null]),slots:(doc.slots||[]).map(s=>[s.name,s.bone]),
    skins:doc.skins?.length ? doc.skins.map(s=>s.name) : ['default'],constraints,
    clips:Object.keys(doc.animations||{}).map(name=>runtimeClip(doc,name)),warnings:[...warnings]}
}
// Whitelist data assets so a newly added runtime file cannot silently enter a
// data-only export. Keep the contract as the interchange manifest.
export function nativePayload(files,dataOnly) {
  if(!dataOnly)return files
  return files.filter(({name})=>name==='shadow-dance.runtime.json'||
    /^Rig\/(skeleton\.json|texture_\d+\.png)$/.test(name)||
    /^Assets\/Resources\/ShadowDanceRig\/(rig\.json|tex\d+\.bytes)$/.test(name))
}

export function nativeLimitations(doc,warnings) {
  for(const w of doc.studio?.warps||[])warnings.add('XY · '+w.slot+' / '+w.attachment+' · 动态参数请使用 HTML，交给游戏前请先烘焙 FFD。')
  for(const p of doc.studio?.particles||[])if(p.enabled!==false&&p.rules?.length)
    warnings.add('粒子「'+p.name+'」的编程规则仅在影舞与 HTML 实时执行。原生游戏包保留基础粒子，完整效果请导出烘焙帧。')
}

export function contractFile(...args) {
  return {name:'shadow-dance.runtime.json',data:JSON.stringify(runtimeContract(...args))}
}
