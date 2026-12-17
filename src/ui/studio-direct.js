import {directMotion} from '../core/direction.js'
import {guessMotionMapping,motionRoles} from '../core/mocap.js'
import {el,row,field,button,nameOf,read} from './studio-form.js'
import {createTranslator,locale} from '../i18n/index.js'
import {studioMessages} from '../i18n/studio.js'

const t=createTranslator(studioMessages)
const labels={wave:'挥手',nod:'点头',bow:'鞠躬',jump:'跳跃',breathe:'呼吸',walk:'踏步',run:'跑步',pause:'停顿'}
export function direct(ctx){
  const {body,doc,tools,controller,change,s,status}=ctx
  const placeholder=locale==='zh-CN'?'点头，挥手，停顿 0.5 秒，鞠躬':'nod, wave, pause 0.5s, bow'
  el(body,'h3','动作编排')
  const seq=el(body,'textarea')
  seq.className='desk-script';seq.rows=3;seq.placeholder=placeholder
  seq.setAttribute('aria-label',t('动作编排'))
  seq.value=ctx.edit.text??placeholder
  el(body,'p','用逗号分隔动作，时长按每次计算。点击下方动作追加到序列。')
  const bank=row(body)
  for(const [id,caption] of Object.entries(labels)){
    button(bank,caption,()=>{
      seq.value=[seq.value.trim(),locale==='zh-CN'?caption:id].filter(Boolean).join(', ')
      invalidate()
    })
  }
  const options=row(body)
  const intensity=field(options,'幅度',1,{min:.1,max:1.4})
  const tempo=field(options,'速度',1,{min:.25,max:3})
  const map=el(body,'details')
  el(map,'summary',t('角色映射'))
  const auto=new Map(Object.entries(guessMotionMapping(doc)).map(([name,role])=>[role,name]))
  const fields=new Map()
  const names=['',...doc.bones.map(b=>b.name)]
  for(const role of Object.keys(motionRoles))fields.set(role,field(row(map),role,auto.get(role)||'',names))
  const beats=el(body,'div',null,'desk-beats')
  let n=1,draft
  while(Object.hasOwn(doc.animations,'act-'+n))n++
  const name=field(row(tools),'动作名','act-'+n)
  const controls=row(tools)
  const preview=button(controls,'更新预览',generate)
  preview.dataset.direct='preview'
  const apply=button(controls,'另存为新动作',()=>{
    const title=nameOf(name)
    if(!draft||title in doc.animations)throw Error(t('动作名已存在'))
    change(t('动作编排'),()=>{doc.animations[title]=draft.animation;s.setAnim(title)},{text:seq.value})
  },'sd-primary')
  apply.dataset.direct='save';apply.disabled=true
  const summary=el(tools,'p')
  const skel=controller.skel
  function invalidate(){
    ctx.play=false;draft=null;apply.disabled=true
    beats.replaceChildren();status.textContent='';summary.textContent=''
    if(!ctx.previewName)return
    ctx.previewName=null;skel.animations=doc.animations;controller.reset(s.animName)
    ctx.time=s.time;ctx.length=skel.animDuration(s.animName)||1;ctx.updateLength()
  }
  function generate(){
    invalidate()
    const mapping=Object.fromEntries([...fields].map(([role,field])=>[role,field.value||null]))
    const result=directMotion(doc,{text:seq.value,tempo:read(tempo),intensity:read(intensity),mapping})
    const {animation,report}=result
    ctx.previewName='Motion · '+name.value
    skel.animations={...doc.animations,[ctx.previewName]:animation}
    ctx.length=report.duration;ctx.updateLength();controller.reset(ctx.previewName)
    ctx.time=0;ctx.play=true
    summary.textContent=report.duration.toFixed(2)+' s  ·  '+report.bones+' '+t('骨骼')+'  ·  '+report.keys+' '+t('关键帧')
    if(report.missing.length)status.textContent=t('未映射')+'  '+report.missing.join(', ')
    for(const {action,start,duration} of report.segments){
      button(beats,start.toFixed(2)+' s   '+t(labels[action]),()=>{ctx.time=start+duration/2;ctx.play=false})
    }
    draft=result;apply.disabled=false
  }
  body.addEventListener('input',invalidate)
}
