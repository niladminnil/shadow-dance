import {videoCapture} from './video-capture.js'
import {videoMessages} from '../i18n/video.js'
import {normalizeDoc,animationDuration} from '../core/spine.js'
import {simplifyMotion} from '../core/key-reduction.js'
import {guessMotionMapping,motionRoles,retargetMotion} from '../core/mocap.js'
import {el,row,field,button,nameOf,read} from './studio-form.js'
import {createTranslator} from '../i18n/index.js'
import {studioMessages} from '../i18n/studio.js'

const t=createTranslator({...studioMessages,...videoMessages,
  '父链世界方向修正':['Match world directions','親階層の方向補正','Мировые направления','Weltausrichtung'],
  '接地防滑':['Foot stabilization','接地補正','Фиксация стоп','Fußstabilisierung'],
  '修正采样率':['Correction FPS','補正 FPS','Частота коррекции','Korrektur-FPS'],
  '源支撑脚':['Source foot','元の足','Исходная стопа','Quellfuß'],
  '目标支撑脚':['Target foot','対象の足','Целевая стопа','Zielfuß'],
  '修正会采样旋转或根位移，原动作保留。':['Correction samples rotation or root motion. The original clip is kept.','回転またはルート移動をサンプリングし、元のアニメを保持します。','Коррекция дискретизирует вращение или движение корня. Оригинал сохраняется.','Korrekturen tasten Drehung oder Root-Bewegung ab. Das Original bleibt erhalten.'],
  '接地采样数':['Contact samples','接地サンプル数','Контактных отсчётов','Bodenkontaktpunkte'],
  '脚滑':['Slip','足滑り','Скольжение','Rutschen'],
  '保留原根位移':['Original root retained','ルートを保持','Исходный корень сохранён','Originalbewegung beibehalten'],
})
const roleNames={
  hips:'骨盆位移',spine:'躯干',head:'头部',
  leftUpperArm:'左上臂',leftForearm:'左前臂',leftHand:'左手',
  rightUpperArm:'右上臂',rightForearm:'右前臂',rightHand:'右手',
  leftThigh:'左大腿',leftShin:'左小腿',leftFoot:'左脚',
  rightThigh:'右大腿',rightShin:'右小腿',rightFoot:'右脚',
}

export function mocap(ctx){
  const {body,tools,doc,controller,change,status,s}=ctx
  const {skel}=controller

  const mode=field(row(body),'制作方式',ctx.edit.motionMode||'capture',
    [['capture','动作捕捉'],['transfer','跨角色重定向'],['reduce','精简关键帧']])
  mode.onchange=()=>ctx.refresh({motionMode:mode.value})
  const form=el(body,'div')
  const setup=mode.value==='transfer'?transferForm:mode.value==='reduce'?reductionForm:captureForm
  let n=1,draft
  while(Object.hasOwn(doc.animations,'take-'+n))n++
  const title=field(row(tools),'动作名','take-'+n)
  title.oninput=()=>{status.textContent=''}
  const actions=row(tools)
  const preview=button(actions,'更新预览',generate)
  const apply=button(actions,'另存为新动作',()=>{
    if(!draft)return
    const name=nameOf(title)
    if(Object.hasOwn(doc.animations,name))throw Error(t('动作名已存在'))
    change(mode.selectedOptions[0].text,()=>{doc.animations[name]=draft.animation;s.setAnim(name)})
  },'sd-primary')
  const metrics=el(tools,'div','','sd-readout')
  const warnings=el(tools,'div')
  apply.disabled=preview.disabled=true

  function invalidate(){
    draft=null
    ctx.play=false
    apply.disabled=true
    warnings.replaceChildren()
    metrics.textContent=''
    status.textContent=''
    if(ctx.previewName){
      skel.animations=doc.animations
      ctx.previewName=null
      controller.reset(s.animName)
      ctx.time=s.time
      ctx.length=skel.animDuration(s.animName)||1
      ctx.updateLength()
    }
  }

  function generate(){
    invalidate()
    const result=settings.build()
    const {animation,report,summary,source}=result
    ctx.previewName='Motion · '+source
    skel.animations={...doc.animations,[ctx.previewName]:animation}
    controller.reset(ctx.previewName)
    ctx.length=animationDuration(animation)||1
    ctx.updateLength()
    ctx.time=0
    metrics.textContent=summary
    draft=result
    const labels={
      'No stationary ankle detected.':'未检测到静止脚踝。',
      'Rig constraints or drivers may alter playback.':'约束或驱动可能改变播放结果。',
      'Root scale 1 unit/px. Check scale.':'无法自动估算位移比例，按 1 单位/像素处理。',
    }
    for(const warning of report.warnings)el(warnings,'p',labels[warning]||warning.replace(/ unavailable$/, ' '+t('不可见')))
    apply.disabled=false
  }

  const settings=setup(ctx,form,preview,generate,invalidate)
  form.addEventListener('input',e=>{if(e.target.type!=='file')invalidate()})
}

function captureForm(ctx,body,preview,generate,invalidate){
  const {doc,status}=ctx
  const videoBox=el(body,'div')
  const picker=el(body,'input')
  picker.type='file';picker.accept='.json';picker.hidden=true
  const source=row(body)
  button(source,'导入跟踪文件',()=>picker.click(),'sd-primary')
  const filename=el(source,'span','','sd-name')
  const settings=row(body)
  const mirror=field(settings,'水平镜像',false)
  const rootMotion=field(settings,'骨盆位移',true)
  const lockFeet=field(settings,'支撑脚锁定',false)
  const repair=field(row(body),t('短遮挡补点与接地纠偏'),false)
  const numbers=row(body)
  const fraction={min:0,max:1,step:.05}
  const smoothing=field(numbers,'平滑强度',.5,fraction)
  const minVisibility=field(numbers,'最低可见度',.5,fraction)
  const tolerance=field(numbers,'精简误差',.25,{min:0,max:10,step:.01})
  const scale=field(numbers,'位移比例',0,{min:0,max:1e6})
  el(body,'p','位移比例为 0 时自动估计。精简误差按角度或工程单位计算，0 保留所有采样。')
  el(body,'h4','骨骼映射')
  const selections=[],guess=guessMotionMapping(doc)
  const groups=[['hips','spine','head'],...Object.keys(motionRoles).filter(k=>k.startsWith('left')).map(k=>[k,k.replace(/^left/,'right')])]
  for(const group of groups){
    const line=row(body)
    for(const role of group){
      const defaultName=Object.keys(guess).find(name=>guess[name]===role)
      const select=field(line,roleNames[role],defaultName,['',...ctx.bones])
      selections.push({select,role})
    }
  }

  let sequence=0,capture
  const video=videoCapture(ctx,videoBox,{
    clear(){sequence++;invalidate();capture=null;filename.textContent='';preview.disabled=true},
    accept(track,name){invalidate();capture=track;filename.textContent=name;preview.disabled=false;generate()},
    visibility:minVisibility,
  })
  function build(){
    const mapping=Object.create(null)
    for(const {role,select} of selections){
      const name=select.value
      if(!name)continue
      if(mapping[name])throw Error(t('重复映射')+' · '+name)
      mapping[name]=role
    }
    const options={mapping,mirror:read(mirror),rootMotion:read(rootMotion),lockFeet:read(lockFeet),repairGaps:read(repair),
      scale:read(scale)||undefined,smoothing:read(smoothing),minVisibility:read(minVisibility),tolerance:read(tolerance)}
    const result=retargetMotion(doc,capture,options)
    const {frames,rawKeys,keys,lockedFrames}=result.report
    return {...result,source:filename.textContent,summary:t('{frames} 帧 · {before} → {after} 键 · 锁脚 {lock} 帧',
      {frames,before:rawKeys,after:keys,lock:lockedFrames})+(result.report.repaired?' · '+t('补点')+' '+result.report.repaired:'')}
  }
  picker.onchange=async()=>{
    const key=++sequence,file=picker.files[0]
    if(!file)return
    picker.value=''
    video.dispose()
    invalidate()
    capture=null;preview.disabled=true
    filename.textContent=file.name
    try{
      if(file.size>32*1024*1024)throw Error('JSON > 32 MiB')
      const data=JSON.parse(await file.text())
      if(key!==sequence || !body.isConnected)return
      capture=data
      preview.disabled=false
      generate()
    }catch(error){if(key===sequence)status.textContent=error.message}
  }
  return {build}
}

function reductionForm({doc,s,clips},body,preview){
  el(body,'p','只精简线性旋转与位移。保留曲线、阶梯、事件及指定范围外的关键帧。')
  const source=row(body)
  const clip=field(source,'源动作',s.animName,clips)
  const bone=field(source,'目标骨骼','',[['','全部骨骼']])
  const range=row(body)
  const start=field(range,'起始秒',0,{min:0})
  const end=field(range,'结束秒',0,{min:0})
  const tolerance=field(range,'精简误差',.25,{min:0,max:10,step:.01})
  clip.onchange=()=>{
    const anim=doc.animations[clip.value]
    bone.options.length=1
    for(const name of Object.keys(anim?.bones||{}))bone.add(new Option(name,name))
    start.value=0;end.value=anim?animationDuration(anim):0
    preview.disabled=!anim
  }
  clip.onchange()
  return {build(){
    const result=simplifyMotion(doc.animations[clip.value],{bone:bone.value,start:read(start),end:read(end),tolerance:read(tolerance)})
    const {rawKeys,keys,tracks,skipped}=result.report
    if(!tracks)throw Error(t('没有可精简的线性关键帧'))
    return {...result,source:clip.value,summary:t('{tracks} 轨 · {before} → {after} 键 · 略过 {skip} 轨',
      {tracks,before:rawKeys,after:keys,skip:skipped})}
  }}
}

function transferForm({doc,bones,status},body,preview,generate,invalidate){
  el(body,'p','读取 .ossa.json 或 Spine JSON 的动作，按同名骨和人体部位匹配。位移比例为 0 时自动估计。')
  const picker=el(body,'input')
  picker.type='file';picker.accept='.json';picker.hidden=true
  const load=row(body)
  button(load,'读取源角色',()=>picker.click(),'sd-primary')
  const filename=el(load,'span','','sd-name')
  const source=row(body)
  const clip=field(source,'源动作','',[])
  const factor=field(source,'位移比例',0,{min:0,max:1e6})
  const partial=field(source,'允许跳过不兼容轨道',false)
  const options=row(body)
  const world=field(options,t('父链世界方向修正'),false)
  const contact=field(options,t('接地防滑'),false)
  const fps=field(options,t('修正采样率'),30,{min:1,max:240})
  el(body,'p',t('修正会采样旋转或根位移，原动作保留。'))
  const support=el(body,'div')
  contact.onchange=()=>{support.hidden=!contact.checked}
  contact.onchange()
  let pairs=[]
  el(body,'h4','骨骼映射')
  const table=el(body,'div')
  let sequence=0,from,retargetAnimation,choices=[]
  const targets=new Map(Object.entries(guessMotionMapping(doc)).map(([name,role])=>[role,name]))
  clip.onchange=()=>{
    table.replaceChildren()
    const roles=guessMotionMapping(from)
    support.replaceChildren()
    pairs=['leftFoot','rightFoot'].map((role,i)=>{
      const line=row(support),suffix=' '+(i+1)
      const key=Object.keys(roles).find(k=>roles[k]===role)
      const target=key && (bones.includes(key)?key:targets.get(role))
      const pair=[field(line,t('源支撑脚')+suffix,key,['',...from.bones.map(b=>b.name)]),
        field(line,t('目标支撑脚')+suffix,target,['',...bones])]
      for (const input of pair) input.setAttribute('aria-label',input.parentNode.firstChild.textContent)
      return pair
    })
    choices=Object.keys(from.animations[clip.value].bones||{}).map((key,i)=>{
      const target=bones.includes(key)?key:targets.get(roles[key])
      const select=field(i%2?table.lastElementChild:row(table),key,target,['',...bones])
      return [key,select]
    })
  }
  picker.onchange=async()=>{
    const key=++sequence,file=picker.files[0]
    if(!file)return
    picker.value=''
    invalidate()
    preview.disabled=true
    table.replaceChildren();clip.options.length=0
    filename.textContent=file.name
    try{
      if(file.size>256*1024*1024)throw Error('JSON > 256 MiB')
      const [data,module]=await Promise.all([file.text().then(JSON.parse),import('../core/retarget.js')])
      if(key!==sequence || !body.isConnected)return
      const raw=data.app==='ossa' && data.version===1?data.doc:data
      if(!Array.isArray(raw?.bones) || !Object.keys(raw.animations||{}).length)throw Error(t('找不到源动作'))
      from=normalizeDoc(raw)
      retargetAnimation=module.retargetAnimation
      for(const name of Object.keys(from.animations))clip.add(new Option(name,name))
      clip.onchange()
      preview.disabled=false
      generate()
    }catch(e){if(key===sequence)status.textContent=e.message}
  }
  return {build(){
    const mapping=Object.fromEntries(choices.filter(([,select])=>select.value).map(([name,select])=>[name,select.value]))
    const selected=pairs.map(([a,b])=>[a.value,b.value]).filter(([a,b])=>a || b)
    if (contact.checked && (selected.some(([a,b])=>!a || !b) || new Set(selected.map(([a])=>a)).size!==selected.length))
      throw Error(t('源支撑脚')+' / '+t('目标支撑脚'))
    const result=retargetAnimation(from,doc,{mapping,animation:clip.value,scale:read(factor)||undefined,allowPartial:read(partial),
      worldRotation:world.checked,feet:contact.checked ? Object.fromEntries(selected) : null,
      sampleFps:contact.checked || world.checked ? read(fps) : undefined})
    const {tracks,keys,warnings,worldRotation,contact:ground}=result.report
    let summary=t('{tracks} 轨 · {keys} 键 · {count} 条提示',{tracks,keys,count:warnings.length})
    const diff=(metric,unit='')=> ' RMS '+metric.before.rms.toFixed(3)+unit+' → '+metric.after.rms.toFixed(3)+unit
    if (worldRotation) summary+=' · '+t('父链世界方向修正')+diff(worldRotation,'°')
    if (ground) summary+=' · '+t('接地采样数')+' '+ground.contactSamples+'/'+ground.samples+' · '+t('脚滑')+diff(ground)
      +(ground.applied ? '' : ' · '+t('保留原根位移'))
    return {...result,source:clip.value,summary}
  }}
}
