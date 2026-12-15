import { el,row,button,field,read,nameOf,moveItem } from './studio-form.js'
import { LIMITS,particlePreset,presets,particleShapes,particleRanges,normalizeEmitter } from '../core/particles.js'
import { studioMessages } from '../i18n/studio.js'
import { createTranslator } from '../i18n/index.js'
const t=createTranslator(studioMessages)
const sym={lights:'✧',stars:'✦',petals:'❀',snow:'❄',flame:'♨',sparks:'✴',mist:'☁'}
const shapeNames=['柔光','星芒','花瓣','圆点','火花','雪花','烟雾']
const empty={a:1,b:0,c:0,d:1,x:0,y:0}
const unique=(items,name)=>{
  let suffix=1,v=name
  while(items.some(p=>p.name===v)) v=name+' '+(++suffix)
  return v
}

export function particles(ctx) {
  const {body,tools,data,s,canvas,cam,controller,edit,change,refresh,output}=ctx
  const items=data.particles||[],rig=controller.skel
  const bounds=rig.computeBounds(false)
  const index=edit.preset||edit.copy?-1:edit.index??(items.length?0:-1)
  const selected=items[index]
  const id=edit.preset||'lights'
  const draft=normalizeEmitter(selected||edit.copy||particlePreset(id,{
    x:s.sel.bone?0:Math.round(bounds.x+bounds.w/2),y:s.sel.bone?0:Math.round(bounds.y+bounds.h*(['petals','snow'].includes(id)?1:.5)),
    bone:s.sel.bone||'',seed:37+items.length*971,
  }))
  if(!selected)draft.name=unique(items,t(draft.name))
  if(edit.copy)ctx.draftChanged=true
  const preview=items.slice()
  preview[selected?index:preview.length]=draft
  ctx.previewParticles=preview
  ctx.play=edit.play??true
  controller.reset(draft.clip||s.animName)
  ctx.time=edit.time??(draft.clip && draft.clip!==s.animName?0:s.time)
  ctx.length=rig.animDuration(controller.name)||Math.max(3,draft.start+draft.life)
  const heading=row(body)
  el(heading,'strong',t('发射器')+'  '+items.length+' / '+LIMITS.emitters,'sd-name')
  el(heading,'small','＋ '+t('从预设新建'))
  const presetsRow=el(body,'div',null,'sd-fx-presets')
  for(const [key,p] of Object.entries(presets)){
    const b=button(presetsRow,t(p.name),()=>refresh({preset:key,time:0}));b.dataset.preset=key
    b.title='+ '+t(p.name)
    b.disabled=items.length>=LIMITS.emitters
    b.style.setProperty('--fx-color',p.endColor||'#ffd476')
    const mark=document.createElement('b');mark.textContent=sym[key];b.prepend(mark)
    b.setAttribute('aria-pressed',!selected&&!edit.copy&&key===id)
  }
  const list=el(body,'div',null,'sd-fx-list')
  items.forEach((p,i)=>{
    const r=row(list)
    if(i===index)r.classList.add('current')
    const toggle=button(r,p.enabled===false?'○':'●',()=>change('粒子开关',d=>d.particles[i].enabled=p.enabled===false,{index:i}))
    toggle.title=t('启用')
    toggle.style.color=p.enabled===false?'var(--txt-dim)':p.color
    const b=button(r,p.name,()=>refresh({index:i}),'sd-name')
    b.textContent=p.name
    b.dataset.emitter=i
    el(r,'small',[p.bone||t('世界空间'),p.clip||t('全部动作')].join(' · '))
    for(const [label,step] of [['↑',-1],['↓',1]]){
      button(r,label,()=>change('粒子排序',d=>moveItem(d.particles,i,step),{index:i+step})).disabled=!items[i+step]
    }
  })
  const fields={}
  const active=list.querySelector('.current')
  if(active)list.scrollTop=active.offsetTop-list.offsetTop
  const changed=()=>{ctx.draftChanged=true;save.textContent=t('保存粒子')+' *'}
  function add(r,key,label,options) {
    const range=particleRanges[key]
    const opts=range?{min:range[0],max:range[1],step:['seed','burst'].includes(key)?1:'any'}:options
    const input=fields[key]=field(r,label,draft[key],opts)
    input.dataset.fx=key
    if(['color','endColor'].includes(key)){input.type='color';input.value=draft[key]}
    input.oninput=()=>{
      changed()
      if(input.checkValidity())draft[key]=read(input)
      if(key==='clip') {
        controller.reset(draft.clip||s.animName);ctx.time=0
        ctx.length=rig.animDuration(controller.name)||3
        ctx.updateLength?.()
      }
      if(key==='slot')draft.layer=draft.slot?'slot':fields.layer.value
      if(key==='layer' && draft.layer!=='slot')fields.slot.value=draft.slot=''
    }
    return input
  }
  const title=row(body)
  add(title,'name','发射器')
  add(title,'bone','绑定骨骼',[['','世界空间'],...ctx.bones])
  add(title,'clip','作用动作',[['','全部动作'],...ctx.clips])
  const r=row(body)
  add(r,'space','跟随方式',[['follow','整体跟随'],['trail','发射后脱离']])
  add(r,'layer','绘制层',[['front','前景'],['behind','背景'],['slot','插槽之后']])
  add(r,'slot','插槽之后',[['','—'],...s.doc.slots.map(a=>a.name)]).addEventListener('input',()=>{
    if(draft.slot)fields.layer.value='slot'
  })
  el(body,'h4','发射区域')
  const pos=row(body)
  add(pos,'area','形状',[['box','矩形'],['ellipse','椭圆']])
  for(const [key,label] of [['x','X'],['y','Y'],['width','宽'],['height','高']])add(pos,key,label)
  const time=row(body)
  add(time,'start','开始 / s');add(time,'end','结束 / 0 ∞');add(time,'life','寿命 / s');add(time,'warm','预热')
  const emission=row(body)
  add(emission,'rate','每秒发射');add(emission,'burst','爆发数量')
  const eventNames=new Set([...Object.keys(s.doc.events||{}),...Object.values(s.doc.animations).flatMap(a=>(a.events||[]).map(e=>e.name))])
  add(emission,'event','爆发时机',[['','开始时'],...eventNames])
  el(body,'h4','运动')
  for(const group of [
    [['angle','方向 °'],['spread','扩散 °'],['speed','速度'],['variance','随机度']],
    [['gravity','重力 Y'],['wind','风力 X'],['drag','阻力'],['sway','摆动'],['spin','自转 °/s']]
  ]){
    const r=row(body);for(const [k,label] of group)add(r,k,label)
  }
  el(body,'h4','外观')
  const art=row(body)
  add(art,'shape','内置形状',particleShapes.map((v,i)=>[v,shapeNames[i]]))
  add(art,'image','自定义图片',[['','内置形状'],...s.assets.images.keys()])
  add(art,'blend','混合方式',[['normal','正常'],['additive','叠加发光']])
  const color=row(body)
  for(const [k,label] of [['size','初始大小'],['endSize','结束大小'],['color','起始色'],['endColor','结束色']])add(color,k,label)
  const look=row(body)
  add(look,'opacity','不透明度');add(look,'fade','淡出比例');add(look,'seed','随机种子')
  button(look,'换一组',()=>{draft.seed=fields.seed.valueAsNumber=Math.floor(Math.random()*2147483647);changed()})
  const actions=row(tools)
  const save=button(actions,'保存粒子',()=>{
    for(const f of Object.values(fields))if(!f.reportValidity())return
    draft.name=nameOf(fields.name)
    if(items.some((p,i)=>i!==index&&p.name===draft.name))throw Error(t('名称已存在'))
    if(draft.end&&draft.end<=draft.start)throw Error(t('结束时间必须大于开始时间'))
    if(draft.layer==='slot'&&!draft.slot)throw Error(t('请选择插槽'))
    if(!draft.rate&&!draft.burst)throw Error(t('请设置发射速率或爆发数量'))
    if(!selected&&items.length>=LIMITS.emitters)throw Error(t('发射器数量已达上限'))
    const i=selected?index:items.length
    change('保存粒子',d=>(d.particles||=[])[i]={...draft},{index:i,time:ctx.time,play:ctx.play})
  },'sd-primary')
  save.dataset.action='save'
  button(actions,'复制',()=>refresh({copy:{...draft}})).disabled=items.length>=LIMITS.emitters
  button(actions,'删除',()=>change('删除粒子',d=>d.particles.splice(index,1)),'sd-remove').disabled=!selected
  const solo=field(actions,'仅看此层',false),guide=field(actions,'定位框',true)
  solo.onchange=()=>ctx.previewParticles=solo.checked?[draft]:preview
  const stat=el(tools,'div','','sd-readout')
  el(tools,'p','拖动预览定位，滚轮缩放。发射速率与爆发数量可同时使用。')
  const mat=()=>rig.boneByName.get(draft.bone)?.world||empty
  ctx.onFrame=()=>{
    stat.textContent=t('可见粒子')+'  '+output.stats.particles+'    ·    '+t('随机种子')+' '+draft.seed
    if(!guide.checked)return
    const g=canvas.getContext('2d'),m=mat(),z=cam.zoom
    const x=canvas.width/2+(m.x+m.a*draft.x+m.b*draft.y-cam.x)*z
    const y=canvas.height/2-(m.y+m.c*draft.x+m.d*draft.y-cam.y)*z
    g.save();g.translate(x,y);g.strokeStyle='#96f5e8';g.lineWidth=1.7;g.setLineDash([7,5])
    g.beginPath()
    for(let i=0;i<=64;i++){
      const u=(draft.area==='ellipse'?Math.cos(i*Math.PI/32):[1,1,-1,-1][(i%4)])*draft.width/2
      const v=(draft.area==='ellipse'?Math.sin(i*Math.PI/32):[1,-1,-1,1][(i%4)])*draft.height/2
      g.lineTo((m.a*u+m.b*v)*z,-(m.c*u+m.d*v)*z)
      if(draft.area!=='ellipse'&&i===4)break
    }
    g.stroke();g.setLineDash([])
    g.beginPath();g.arc(0,0,8,0,2*Math.PI);g.fillStyle='#0f223e';g.fill();g.stroke()
    g.fillStyle='#ffcf72';g.beginPath();g.arc(0,0,3.7,0,2*Math.PI);g.fill();g.restore()
  }
  canvas.style.cursor='crosshair'
  const locate=e=>{
    const rect=canvas.getBoundingClientRect(),m=mat(),det=m.a*m.d-m.b*m.c
    if(Math.abs(det)<1e-8)return
    const x=cam.x+((e.clientX-rect.left)/rect.width-.5)*canvas.width/cam.zoom-m.x
    const y=cam.y-((e.clientY-rect.top)/rect.height-.5)*canvas.height/cam.zoom-m.y
    for(const [k,val] of [['x',(x*m.d-y*m.b)/det],['y',(y*m.a-x*m.c)/det]]){
      draft[k]=fields[k].valueAsNumber=Math.max(-50000,Math.min(50000,Math.round(val*10)/10))
    }
    changed()
  }
  canvas.onpointerdown=e=>{if(!e.button){canvas.setPointerCapture(e.pointerId);ctx.play=false;locate(e)}}
  canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId))locate(e)}
  canvas.onwheel=e=>{e.preventDefault();cam.zoom=Math.min(80,Math.max(.002,cam.zoom*Math.exp(-e.deltaY*.001)))}
}
