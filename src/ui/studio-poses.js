import { el,row,field,button,nameOf,slider,read } from './studio-form.js'
import { blendPose,capturePose,parsePose,writePose } from '../editor/poses.js'

export function poses(ctx){
  const {s,data,body,tools,edit,change,refresh,status}=ctx
  const list=data.poses||[]
  const index=edit.pose??0,pose=list[index]
  el(body,'h3','姿势库')
  const scopeOptions=[['all','全身']]
  if(s.sel.bone) scopeOptions.push(['branch','选中分支'],['one','选中骨骼'])
  const r=row(body)
  const title=field(r,'姿势名',(s.animName||'Pose')+' '+(list.length+1))
  const scope=field(r,'范围','all',scopeOptions)
  const add=pose=>{
    if(list.some(item=>item.name===pose.name))throw Error('姿势名称已存在')
    change('保存姿势',d=>(d.poses||=[]).push(pose),{pose:list.length})
  }
  const buttons=row(body)
  const capture=button(buttons,'记录当前帧',()=>add(capturePose(s,nameOf(title),read(scope),ctx.time)),'sd-primary')
  capture.disabled=!s.animName||s.mixEnabled
  const file=el(body,'input');file.type='file';file.accept='.json';file.hidden=true
  button(buttons,'导入姿势',()=>file.click())
  file.onchange=async()=>{
    try {
      const f=file.files[0]
      if(!f)return
      if(f.size>8*1024*1024)throw Error('姿势文件过大')
      add(parsePose(JSON.parse(await f.text())))
    }catch(e){status.textContent=e.message}
    file.value=''
  }
  if(!s.animName||s.mixEnabled)el(body,'p','请先选择单个动作')
  if(s.sel.bone)el(body,'p',s.sel.bone,'sd-readout')
  el(body,'p','记录预览时刻的动画通道，保留相对初始姿态的偏移。应用前可在右侧拖动时间和混合比例。')
  for(const [i,p] of list.entries()){
    const r=row(body)
    const select=button(r,p.name,()=>refresh({pose:i,time:ctx.time}),i===index?'sd-primary sd-name':'sd-name')
    select.textContent=p.name+'  ·  '+p.bones.length
    button(r,'导出姿势',()=>ctx.savePose(p))
    button(r,'删除',()=>change('删除姿势',d=>d.poses.splice(i,1)),'sd-remove')
  }
  if(!pose||!s.animName||s.mixEnabled)return
  const current=parsePose(pose)
  ctx.time=edit.time??s.time
  const r2=row(tools)
  const mirror=field(r2,'水平镜像',false)
  const rotation=field(r2,'仅旋转',false)
  const preview=field(r2,'预览',edit.preview??true)
  const settings=()=>({name:s.sel.bone,scope:scope.value,amount:+amount.value,rotationOnly:rotation.checked,mirror:mirror.checked})
  const amount=slider(tools,'Mix',0,1,edit.amount??1,()=>{})
  const meter=el(tools,'div','','sd-readout')
  const apply=button(tools,'应用并写入关键帧',()=>{
    const options=settings()
    change('应用姿势',()=>writePose(s,current,options,ctx.time),{pose:index,preview:false,amount:options.amount})
  },'sd-primary')
  ctx.editPose=rig=>{
    const n=preview.checked?blendPose(rig,current,settings()):0
    meter.textContent=pose.name+'   '+n+' / '+current.bones.length
    apply.disabled=!n||!Number(amount.value)
  }
}
