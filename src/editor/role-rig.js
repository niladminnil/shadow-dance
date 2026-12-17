import { layerCandidates } from './layer-rig.js'
import { alphaMesh } from './alpha-mesh.js'

export const roles=['torso','pelvis','head','arm','upperArm','forearm','hand','leg','thigh','shin','foot','strand','prop']
const patterns=[
  ['hand',/手掌|手部|手腕|手套|拳|手$|掌|glove|hand|wrist|кисть|拳頭|てのひら/],
  ['foot',/脚掌|脚部|脚$|鞋|足首|靴|foot|boot|shoe|fuß|стоп/],
  ['forearm',/小臂|前臂|前腕|肘|lowerarm|forearm|unterarm|предплеч/],
  ['upperArm',/大臂|上臂|上腕|upperarm|oberarm|плечо/],
  ['thigh',/大腿|太もも|thigh|upperleg|oberschenkel|бедро/],
  ['shin',/小腿|脛|lowerleg|shin|calf|unterschenkel|голен/],
  ['arm',/胳膊|手臂|腕|arm|рука/],
  ['leg',/腿|脚部|脚全体|leg|bein|нога/],
  ['strand',/发丝|头发|髪|马尾|辫|飘带|尾巴|尾部|丝带|hair|tail|ribbon|zopf|schweif|волос|хвост/],
  ['head',/头|顔|脸|頭|脑袋|head|face|kopf|голов/],
  ['pelvis',/胯|臀|骨盆|腰|pelvis|^hips?$|hüfte|таз/],
  ['torso',/身体|躯干|身躯|上身|胴|胸|体干|torso|body|chest|rumpf|körper|тело/],
]
const parents={head:['torso'],torso:['pelvis'],upperArm:['torso'],arm:['torso'],
  forearm:['upperArm','torso'],hand:['forearm','arm','upperArm','torso'],thigh:['pelvis','torso'],
  shin:['thigh','pelvis','torso'],leg:['pelvis','torso'],foot:['shin','leg','thigh','pelvis','torso']}
export const sided=role=>['arm','upperArm','forearm','hand','thigh','shin','leg','foot'].includes(role)
export function classifyLayer(name,group,x){
  const normalize=s=>s.replace(/^([LR])([A-Z])/,'$1 $2').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase()
  const roleIn=s=>{
    const token=normalize(s).replace(/(^|[_.\s-])(l|r)(?=$|[_.\s\d-])/g,'').replace(/[_.\s\d-]/g,'').replace(/left|right|links|rechts/g,'')
    return patterns.find(([,re])=>re.test(token))?.[0]
  }
  const own=roleIn(name)
  const role=own||roleIn(group)||'prop'
  const sideIn=s=>/左|(^|[_.\s-])(l|left|links)(?=$|[_.\s\d-])|^left|лев/.test(s)?'L':
    /右|(^|[_.\s-])(r|right|rechts)(?=$|[_.\s\d-])|^right|прав/.test(s)?'R':''
  const side=sideIn(normalize(name))||sideIn(normalize(group))
  return {role,side:side||(x<0?'L':'R'),inferred:!own||sided(role)&&!side}
}

export function suggestAxis(item){
  const {role,side,mask:m,att}=item
  let dx=Math.cos(m.axis),dy=Math.sin(m.axis)
  if(['head','torso','pelvis'].includes(role)){dx=0;dy=-1}
  else if(role==='foot'){dx=side==='L'?-1:1;dy=0}
  else if(['arm','upperArm','forearm','hand'].includes(role)&&Math.abs(dx)>Math.abs(dy)){
    if(dx*(side==='L'?-1:1)<0){dx=-dx;dy=-dy}
  }else if(dy<0){dx=-dx;dy=-dy}
  let low=Infinity,high=-Infinity
  for(const [x,y] of m.vertices){
    const u=(x-m.cx)*dx+(y-m.cy)*dy
    low=Math.min(low,u);high=Math.max(high,u)
  }
  const point=u=>[Math.max(0,Math.min(m.w,m.cx+dx*u)),Math.max(0,Math.min(m.h,m.cy+dy*u))]
  item.start=point(low);item.end=point(high)
  const ratio=Math.max(att.width,att.height)/Math.min(att.width,att.height)
  item.bend=['leg','arm','strand'].includes(role)||role==='prop'&&ratio>=1.8
}

function surface(record){
  const {image,width:w,height:h}=record
  if(!image||w*h>16_777_216)throw Error('Layer exceeds 16 MP or has no pixels')
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  const g=canvas.getContext('2d',{willReadFrequently:true})
  g.drawImage(image,0,0)
  return g.getImageData(0,0,w,h).data
}
function* build(s,{read=surface,detail=24}={}){
  const {doc,assets,revision}=s
  const base=s.doc.skins.find(k=>k.name==='default'),eligible=new Set(layerCandidates(s))
  const layers=[],skipped=[]
  const parentsByName=new Map(s.doc.bones.map(b=>[b.name,b.parent]))
  for(const slot of s.doc.slots){
    if(!eligible.has(slot.name))continue
    const group=slot.bone,key=slot.attachment,att=base.attachments[slot.name][key]
    const image=s.assets.images.get(att.path||key)
    const mask=alphaMesh(image.width,image.height,read(image),detail)
    if(!mask){skipped.push(slot.name);yield;continue}
    const groups=[]
    for(let name=group;name&&groups.length<64;name=parentsByName.get(name))groups.push(name)
    const item={slot:slot.name,group,key,att,image,mask,enabled:true,...classifyLayer(slot.name,groups.join(' '),att.x||0)}
    suggestAxis(item)
    layers.push(item)
    yield
  }
  if(doc!==s.doc||assets!==s.assets||revision!==s.revision)throw Error('Stale preview')
  return {doc,assets,revision,layers,skipped,link:true}
}
export function rolePlan(s,options){
  const job=build(s,options)
  let result
  do result=job.next();while(!result.done)
  return result.value
}
export async function previewRolePlan(s,{cancelled,onProgress,...options}={}){
  const job=build(s,options)
  let next=performance.now()+20,count=0
  while(!cancelled?.()){
    const result=job.next()
    if(result.done)return result.value
    count++
    if(performance.now()>=next){
      onProgress?.(count)
      await new Promise(resolve=>setTimeout(resolve,0))
      next=performance.now()+20
    }
  }
}

export function roleParent(plan,item){
  if(!plan.link||!item.enabled)return null
  for(const role of parents[item.role]||[]){
    const candidates=plan.layers.filter(o=>o!==item&&o.enabled&&o.role===role&&o.group===item.group&&
      (!sided(o.role)||o.side===item.side))
    if(candidates.length)return candidates.length===1?candidates[0]:null
  }
  return null
}
const local=(item,[u,v])=>[(item.att.x||0)+(u/item.mask.w-.5)*item.att.width,
  (item.att.y||0)+(.5-v/item.mask.h)*item.att.height]
function coordinates([x,y],axis){
  const dx=x-axis.x,dy=y-axis.y
  return [dx*axis.c+dy*axis.s,dy*axis.c-dx*axis.s]
}
function mesh(item,axis){
  const {mask:m,att:a,key,bend}=item
  const mesh={type:'mesh',path:a.path||key,width:a.width,height:a.height,hull:m.hull,
    uvs:[],bones:[],vertices:[],triangles:m.triangles.slice()}
  if(a.color)mesh.color=a.color
  for(const pt of m.vertices){
    mesh.uvs.push(pt[0]/m.w,pt[1]/m.h)
    const [x,y]=coordinates(local(item,pt),axis)
    const t=bend?Math.max(0,Math.min(1,3*x/axis.length-1)):0
    const w=t*t*(3-2*t)
    mesh.bones.push(w>0&&w<1?2:1)
    if(w<1){mesh.bones.push(axis.index);mesh.vertices.push(x,y,1-w)}
    if(w>0){mesh.bones.push(axis.index+1);mesh.vertices.push(x-axis.length/2,y,w)}
  }
  return mesh
}
export function applyRolePlan(s,plan){
  if(s.doc!==plan.doc||s.revision!==plan.revision||s.assets!==plan.assets)throw Error('Stale preview')
  const eligible=new Set(layerCandidates(s)),ordered=new Map()
  const base=s.doc.skins.find(k=>k.name==='default')
  const selected=plan.layers.filter(l=>l.enabled)
  if(!selected.length)throw Error('No selected layers')
  const names=new Set(s.doc.bones.map(b=>b.name))
  const allocate=stem=>{
    let name=stem
    for(let i=2;names.has(name);i++)name=stem+'_'+i
    names.add(name)
    return name
  }
  const additions=[],changes=[]
  const result={layers:selected.length,bones:0,vertices:0,islands:0,linked:0}
  function prepare(item){
    if(ordered.has(item))return ordered.get(item)
    const {att,slot,group,bend,key}=item
    if(!eligible.delete(slot)||base.attachments[slot][key]!==att||!roles.includes(item.role)||
      item.image!==s.assets.images.get(att.path||key))throw Error('Invalid or outdated layer')
    const parent=roleParent(plan,item),ancestor=parent?prepare(parent):null
    const [x,y]=local(item,item.start),[ex,ey]=local(item,item.end)
    const length=Math.hypot(ex-x,ey-y),rotation=Math.atan2(ey-y,ex-x)*180/Math.PI
    if(!Number.isFinite(length+x+y)||length<1e-4)throw Error(slot+' · Axis too short')
    const axis={x,y,length,rotation,c:(ex-x)/length,s:(ey-y)/length,index:s.doc.bones.length+additions.length}
    const name=allocate(slot+'_joint'),step=bend?length/2:length
    const [a,b]=ancestor?coordinates([x,y],ancestor):[x,y]
    additions.push({name,parent:ancestor?.name||group,x:a,y:b,length:step,rotation:rotation-(ancestor?.rotation||0)})
    if(bend)additions.push({name:allocate(name+'_tip'),parent:name,x:step,length:step})
    const output=mesh(item,axis)
    changes.push({slot,key,name,output})
    result.vertices+=output.uvs.length/2;result.islands+=item.mask.islands
    if(ancestor)result.linked++
    const last={...axis,name:additions.at(-1).name}
    if(bend){last.x+=(ex-x)/2;last.y+=(ey-y)/2}
    ordered.set(item,last)
    return last
  }
  for(const item of selected)prepare(item)
  const slots=new Map(s.doc.slots.map(slot=>[slot.name,slot]))
  s.commit('语义自动绑骨',()=>{
    for(const bone of additions)s.doc.bones.push(bone)
    for(const {slot,key,name,output} of changes){
      slots.get(slot).bone=name
      base.attachments[slot][key]=output
    }
    s.rebuild()
  })
  result.bones=additions.length
  return result
}
