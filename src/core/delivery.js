import {validateDoc} from './validate.js'
import {spineExportReport} from './spine-write.js'

// The exporter supplies object references directly. Names can contain dots and slashes.
export function deliveryIssues(doc,assets,version) {
  const result=validateDoc(doc,{assets,version})
  const rows=[...result.errors.map(x=>({...x,level:'error'})),...result.warnings.map(x=>({...x,level:'warning'}))]
  if (version) {
    try {
      spineExportReport(doc,version,x=>rows.push({...x,level:x.code==='SPINE_OMIT'?'loss':'conversion'}))
      for (const [group,items] of Object.entries(doc.studio||{})) {
        if (Array.isArray(items)) for (const [i,item] of items.entries())
          rows.push({level:'loss',code:'STUDIO_ONLY',group,name:item?.name??i})
      }
    } catch(e) {rows.push({level:'error',code:'EXPORT_FAILED',message:e.message})}
  }
  return rows
}

export function repairPlan({doc,assets},x) {
  const anim=doc.animations?.[x.animation]
  if (x.code==='INPUT_KEY_CLAMPED') {
    const p=doc.studio.inputs.find(i=>i.name===x.input)
    const keys=anim?.studioInputs[x.input].filter(k=>(k.time??0)===x.time)
    if(p && keys?.length===1)return {label:'限幅',apply(){keys[0].value=Math.max(p.min,Math.min(keys[0].value,p.max))}}
  }
  if (x.code==='PARTICLE_IMAGE_MISSING'||x.code==='SHOT_IMAGE_MISSING') {
    const p=x.code==='SHOT_IMAGE_MISSING'?doc.studio.shots[x.shot].nodes.find(n=>n.name===x.node):doc.studio.particles.find(n=>n.name===x.name)
    const key=p.image===x.image?'image':'trailImage'
    return {label:'重新链接',choices:[...assets.images.keys()],apply(name){p[key]=name}}
  }
  if (x.code==='TEXTURE_MISSING'||x.code==='TEXTURE_APPROXIMATE') {
    const at=doc.skins.find(i=>i.name===x.skin).attachments[x.slot][x.attachment]
    if(!at.sequence)return {label:'重新链接',choices:[...new Set([...assets.images.keys(),...assets.regions.keys()])],apply(name){at.path=name}}
  }
  if (x.code==='ANIMATION_ATTACHMENT_MISSING'||x.code==='ATTACHMENT_MISSING') {
    const keys=x.animation?anim?.slots[x.slot].attachment.filter(k=>(k.time??0)===x.time&&k.name===x.attachment):null
    if (keys && keys.length!==1)return
    const choices=[...new Set(doc.skins.flatMap(s=>Object.keys(s.attachments?.[x.slot]||{})))]
    return {label:'重新链接',choices,apply(name){
      if(keys)keys[0].name=name
      else doc.slots.find(s=>s.name===x.slot).attachment=name
    }}
  }
  if(x.code==='ANIMATION_BONE_MISSING'||x.code==='ANIMATION_SLOT_MISSING'){
    const isBone=!!x.bone,group=isBone?'bones':'slots',tracks=anim[group],key=x.bone??x.slot
    const choices=doc[group].map(b=>b.name).filter(name=>!Object.hasOwn(tracks,name))
    return {label:'迁移轨道',choices,apply(name){
      Object.defineProperty(tracks,name,{value:tracks[key],configurable:true,enumerable:true,writable:true})
      delete tracks[key]
    }}
  }
}

export function repairIssue(s,x,value,revision) {
  if(s.editDepth || s.revision!==revision)throw Error('STALE_REVISION')
  const plan=repairPlan(s,x)
  if(!plan || (plan.choices&&!plan.choices.includes(value)))throw Error('INVALID_TARGET')
  const signature=issue=>JSON.stringify(issue)
  const before=deliveryIssues(s.doc,s.assets).map(signature)
  if(!before.includes(signature(x)))throw Error('STALE_ISSUE')
  s.commit(plan.label,()=>{
    plan.apply(value)
    s.rebuild()
    const after=deliveryIssues(s.doc,s.assets)
    if(after.some(y=>signature(y)===signature(x)||!before.includes(signature(y))))throw Error('UNRESOLVED_REFERENCE')
  })
}
