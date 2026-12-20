import { particleRules } from './particle-rules.js'
import { artworkShelf } from './particle-art.js'
import { artText } from './particle-labels.js'
import { emitterGizmo } from './fx-gizmo.js'
import { el,row,button,field,read,nameOf,moveItem } from './studio-form.js'
import { LIMITS,particlePreset,presets,particleShapes,particleRanges,normalizeEmitter } from '../core/particles.js'
import { studioMessages } from '../i18n/studio.js'
import { fxLife } from './fx-life.js'
import { fxCurves } from './fx-curves.js'
import { fxLibrary } from './fx-library.js'
import { createTranslator } from '../i18n/index.js'
const t=createTranslator(studioMessages)
const shapeNames=['柔光','星芒','花瓣','圆点','火花','雪花','烟雾']
const unique=(items,name)=>{
  let suffix=1,v=name
  while(items.some(p=>p.name===v)) v=name+' '+(++suffix)
  return v
}

export function particles(ctx) {
  const {body,tools,data,s,canvas,cam,controller,edit,change,refresh,output}=ctx
  const root=body.parentElement
  root.classList.add('sd-fx-workspace')
  body.classList.add('sd-fx-shelf')
  const inspector=el(root,'section',null,'sd-fx-inspector')
  const items=data.particles||[],rig=controller.skel
  const bounds=rig.computeBounds(false)
  const index=edit.preset||edit.copy?-1:edit.index??(items.length?0:-1)
  const selected=items[index]
  const id=edit.preset||'lights'
  const blade=presets[id]?.trailWidth
  const bone=s.sel.bone||(blade&&([...ctx.bones].reverse().find(n=>/hand|sword|wrist|手|剑/i.test(n))||ctx.bones[0]))||''
  const draft=normalizeEmitter(structuredClone(selected||edit.copy||particlePreset(id,{
    x:bone?(blade?Math.max(18,rig.boneByName.get(bone)?.length||0):0):Math.round(bounds.x+bounds.w/2),
    y:bone?0:Math.round(bounds.y+bounds.h*(['petals','snow'].includes(id)?1:.5)),
    bone,seed:37+items.length*971,
  })))
  if(!selected)draft.name=unique(items,t(draft.name))
  if(edit.copy)ctx.draftChanged=true
  const preview=items.slice()
  preview[selected?index:preview.length]=draft
  ctx.previewParticles=preview
  ctx.play=edit.play??true
  controller.reset(draft.clip||s.animName)
  ctx.time=edit.time??(draft.clip && draft.clip!==s.animName?0:s.time)
  ctx.length=rig.animDuration(controller.name)||Math.max(3,draft.start+draft.life)
  if(!selected&&!edit.copy&&blade&&ctx.length>0&&ctx.length<=36000){
    const sequence=values=>values.map((value,i)=>({time:ctx.length*i/(values.length-1),value}))
    draft.curves={rate:sequence([4,32,55,15,4]),trailWidth:sequence([2,12,draft.trailWidth,16,2])}
  }
  const heading=row(body)
  el(heading,'strong',t('特效层级'),'sd-name')
  el(heading,'small',items.length+' / '+LIMITS.emitters)
  const list=el(body,'div',null,'sd-fx-list')
  if(!items.length)el(list,'p',t('从预设新建'))
  items.forEach((p,i)=>{
    const r=row(list)
    if(i===index)r.classList.add('current')
    const toggle=button(r,p.enabled===false?'○':'●',()=>change('粒子开关',d=>d.particles[i].enabled=p.enabled===false,{index:i}))
    toggle.title=t('启用')
    toggle.style.color=p.enabled===false?'var(--txt-dim)':p.color
    const b=button(r,p.name,()=>refresh({index:i}),'sd-name')
    b.textContent=p.name;b.title=p.name
    b.dataset.emitter=i
    el(r,'small',[p.bone||t('世界空间'),p.clip||t('全部动作')].join(' · '))
    for(const [label,step] of [['↑',-1],['↓',1]]){
      button(r,label,()=>change('粒子排序',d=>moveItem(d.particles,i,step),{index:i+step})).disabled=!items[i+step]
    }
  })
  const fields={}
  const active=list.querySelector('.current')
  if(active)list.scrollTop=Math.max(0,active.offsetTop+active.offsetHeight-list.clientHeight)
  const caption=el(inspector,'strong',draft.name,'sd-fx-caption')
  const options=el(inspector,'div',null,'sd-fx-options')
  const group=(label,open=false)=>{
    const detail=el(options,'details')
    el(detail,'summary',t(label))
    detail.open=open
    return detail
  }
  const changed=()=>{ctx.draftChanged=true;save.textContent=t('保存粒子')+' *';caption.textContent=draft.name}
  function add(r,key,label,options) {
    const range=particleRanges[key]
    const opts=range?{min:range[0],max:range[1],step:['seed','burst'].includes(key)?1:'any'}:options
    const input=fields[key]=field(r,label,draft[key],opts)
    input.dataset.fx=key
    if(['color','endColor'].includes(key)){input.type='color';input.value=draft[key]}
    if(input.type==='number')input.required=true
    input.oninput=()=>{
      if(input.checkValidity())draft[key]=read(input)
      changed()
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
  const emitter=group('发射器',true)
  add(row(emitter),'name','发射器')
  const title=row(emitter)
  add(title,'bone','绑定骨骼',[['','世界空间'],...ctx.bones])
  add(title,'clip','作用动作',[['','全部动作'],...ctx.clips])
  const r=row(emitter)
  add(r,'space','跟随方式',[['follow','整体跟随'],['trail','发射后脱离']])
  add(r,'layer','绘制层',[['front','前景'],['behind','背景'],['slot','插槽之后']])
  add(row(emitter),'slot','插槽之后',[['','—'],...s.doc.slots.map(a=>a.name)]).addEventListener('input',()=>{
    if(draft.slot)fields.layer.value='slot'
  })
  const look=row(emitter)
  add(look,'seed','随机种子')
  button(look,'换一组',()=>{draft.seed=fields.seed.valueAsNumber=Math.floor(Math.random()*2147483647);changed()})
  particleRules(ctx,draft,group,fields,changed)
  const area=group('发射区域')
  const pos=row(area)
  add(row(area),'area','形状',[['box','矩形'],['ellipse','椭圆']])
  for(const [key,label] of [['x','X'],['y','Y'],['width','宽'],['height','高']])add(pos,key,label)
  const timing=group('生命周期')
  const time=row(timing)
  add(time,'start','开始 / s');add(time,'end','结束 / 0 ∞');add(time,'life','寿命 / s');add(time,'warm','预热')
  const emission=row(timing)
  add(emission,'rate','每秒发射');add(emission,'burst','爆发数量')
  const eventNames=new Set([...Object.keys(s.doc.events||{}),...Object.values(s.doc.animations).flatMap(a=>(a.events||[]).map(e=>e.name))])
  add(emission,'event','爆发时机',[['','开始时'],...eventNames])
  const motion=group('速度与方向')
  for(const group of [
    [['angle','方向 °'],['spread','扩散 °'],['speed','速度'],['variance','随机度']],
    [['gravity','重力 Y'],['wind','风力 X'],['drag','阻力'],['sway','摆动'],['spin','自转 °/s']]
  ]){
    const r=row(motion);for(const [k,label] of group)add(r,k,label)
  }
  const physics=group('扰动与碰撞',!!draft.collision||!!draft.noise)
  const noise=row(physics)
  add(noise,'noise','噪声强度');add(noise,'noiseFrequency','频率 Hz')
  const floor=row(physics)
  add(floor,'collision','地面碰撞');add(floor,'floorY','地面 Y');add(floor,'restitution','反弹系数')
  const colorGroup=group('颜色与透明度')
  const color=row(colorGroup)
  for(const [k,label] of [['size','初始大小'],['endSize','结束大小'],['color','起始色'],['endColor','结束色'],['opacity','不透明度'],['fade','淡出比例']])add(color,k,label)
  const trails=group('拖尾与材质',!!draft.trailWidth)
  const ribbon=row(trails)
  add(ribbon,'trailWidth','拖尾宽度');add(ribbon,'trailDuration','拖尾时长 / s')
  add(ribbon,'trailTaper','收尖比例');add(ribbon,'trailOpacity','拖尾透明度')
  add(ribbon,'trailMaterial','拖尾材质',[['beam','光束'],['edge','锋刃'],['silk','绸带']])
  add(ribbon,'halo','柔光强度')
  el(trails,'p','宽度为 0 时关闭拖尾。请绑定运动中的骨骼。')
  const uv=row(trails)
  add(uv,'trailImage','拖尾纹理',[['','内置材质'],...[...s.assets.images].map(([name,item])=>[name,item.artName||name])])
  add(uv,'uvRepeat','UV 重复');add(uv,'uvSpeed','UV 滚动 / s')
  const art=row(trails)
  add(art,'shape','内置形状',particleShapes.map((v,i)=>[v,shapeNames[i]]))
  add(art,'image','自定义图片',[['','内置形状'],...[...s.assets.images].map(([name,item])=>[name,item.artName||name])])
  add(art,'blend','混合方式',[['normal','正常'],['additive','叠加发光'],['multiply','正片叠底'],['screen','滤色']])
  const colorMode=row(trails)
  const original=fields.originalColor=field(colorMode,artText('保留图片原色'),!!draft.originalColor)
  original.dataset.fx='originalColor'
  original.oninput=()=>{draft.originalColor=original.checked;changed()}
  const actions=row(inspector)
  actions.classList.add('sd-fx-actions')
  const save=button(actions,'保存粒子',()=>{
    for(const f of Object.values(fields))if(!f.checkValidity()){
      f.closest('details').open=true
      f.reportValidity()
      return
    }
    draft.name=nameOf(fields.name)
    if(items.some((p,i)=>i!==index&&p.name===draft.name))throw Error(t('名称已存在'))
    if(draft.end&&draft.end<=draft.start)throw Error(t('结束时间必须大于开始时间'))
    if(draft.layer==='slot'&&!draft.slot)throw Error(t('请选择插槽'))
    const active=k=>draft.curves?.[k]?draft.curves[k].some(pt=>pt.value>0):draft[k]>0
    if(active('trailWidth')&&!draft.bone)throw Error(t('拖尾需要绑定运动中的骨骼'))
    if(!active('rate')&&!draft.burst&&!active('trailWidth'))throw Error(t('请设置发射速率或爆发数量'))
    if(!selected&&items.length>=LIMITS.emitters)throw Error(t('发射器数量已达上限'))
    const i=selected?index:items.length
    change('保存粒子',d=>(d.particles||=[])[i]={...draft},{index:i,time:ctx.time,play:ctx.play,channel:curves.channel()},ctx.prepareArt())
  },'sd-primary')
  save.dataset.action='save'
  button(actions,'复制',()=>refresh({copy:{...draft},pendingArt:ctx.pendingArt})).disabled=items.length>=LIMITS.emitters
  button(actions,'删除',()=>change('删除粒子',d=>d.particles.splice(index,1)),'sd-remove').disabled=!selected
  const views=row(tools)
  const solo=field(views,'仅看此层',false),guide=field(views,'定位框',true)
  solo.onchange=()=>ctx.previewParticles=solo.checked?[draft]:preview
  const stat=el(tools,'div','','sd-readout')
  const budget=el(inspector,'progress',null,'fx-budget')
  budget.max=LIMITS.particles
  caption.after(budget)
  canvas.title=t('拖动定位，Ctrl 拖方向，Shift 拖范围，Alt 平移')
  artworkShelf(ctx,draft,fields,changed)
  const thumbnails=fxLibrary(ctx,draft,fields,selected,t)
  const lifeEditor=fxLife({ctx,inspector,draft,changed,fields,t})
  const curves=fxCurves(ctx,root,draft,fields,changed,t)
  const fit=()=>.9*Math.min(canvas.width/Math.max(1,bounds.w),canvas.height/Math.max(1,bounds.h))
  const frameView=()=>{cam.x=bounds.x+bounds.w/2;cam.y=bounds.y+bounds.h/2;cam.zoom=fit()}
  frameView()
  button(views,'适应画布',frameView)
  const resize=new ResizeObserver(()=>{
    const ratio=cam.zoom/fit(),dpr=Math.min(2,window.devicePixelRatio||1)
    if(canvas.clientWidth&&canvas.clientHeight){
      canvas.width=Math.round(canvas.clientWidth*dpr);canvas.height=Math.round(canvas.clientHeight*dpr)
      cam.zoom=fit()*ratio
    }
  })
  resize.observe(canvas)
  ctx.cleanup=()=>{resize.disconnect();curves.dispose()}
  const gizmo=emitterGizmo(ctx,draft,fields,guide,changed,t)
  gizmo.bind(ctx)
  ctx.onFrame=()=>{
    curves.sync();lifeEditor.sync();thumbnails()
    stat.textContent=t('可见粒子')+' '+output.stats.particles+' · '+t('拖尾')+' '+output.stats.ribbons
    const used=output.stats.fxAllocated??output.stats.particles,limited=!!output.stats.fxLimited
    if(budget.value!==used||!budget.title||limited!==budget.classList.contains('fx-limit')){
      budget.value=used
      budget.classList.toggle('fx-limit',limited)
      budget.title=t('粒子预算')+' '+budget.value+' / '+budget.max+' · '+t('每层')+' '+LIMITS.perEmitter+(limited?' · '+t('已达发射上限'):'')
      budget.setAttribute('aria-label',budget.title)
    }
    if(limited)stat.textContent+=' · '+t('已达发射上限')
    stat.title=budget.title+' · '+t('绘制调用')+' '+output.stats.fxDraws
    gizmo.paint()
  }
}
