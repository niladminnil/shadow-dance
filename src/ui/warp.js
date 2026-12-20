import { compileWarp, sameTarget, blankForm, validWarp } from '../core/warp.js'
import { tessellateRegion, newWarp, prepareWarp, swayForms, pathSample } from '../editor/warp.js'
import { warpText as t } from './warp-labels.js'
import { drawPad, padValue, stageRenderer } from './warp-canvas.js'

function element(parent,tag,cls,text) {
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text)node.textContent=text
  parent.append(node)
  return node
}
function button(parent,cls,key,action) {
  const node=element(parent,'button',cls,t(key))
  node.onclick=action
  return node
}
function drag(canvas,start) {
  let active
  canvas.onpointerdown=e=>{
    if(active || e.button!==0)return
    const session=start(e.offsetX,e.offsetY)
    if(!session)return
    active={id:e.pointerId,...session}
    canvas.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  canvas.onpointermove=e=>{if(active?.id===e.pointerId)active.move(e.offsetX,e.offsetY)}
  canvas.onlostpointercapture=e=>{
    if(active?.id!==e.pointerId)return
    active.end?.()
    active=null
  }
}

export function openWarp(s) {
  if(document.querySelector('.sd-warp[open]'))return
  const doc=s.doc, revision=s.revision
  const inputs=doc.studio?.inputs||[],warps=doc.studio?.warps||[]
  const choices=[]
  for(const slot of s.skel.slots) {
    const source=s.attachmentTarget(slot.name)
    if(!source || source.att.sequence || !['mesh','region'].includes(source.att.type||'region'))continue
    const target={slot:slot.name,skin:source.skinName,attachment:source.name}
    choices.push({target,slot,att:source.att,prior:warps.find(m=>sameTarget(m,target))})
  }
  if(!choices.length)throw new Error(t('尚无可用的切片或网格。请先显示要编辑的附件。'))
  if(!document.getElementById('sd-warp-css')) {
    const style=element(document.head,'link')
    style.rel='stylesheet'
    style.id='sd-warp-css'
    style.href=new URL('./warp.css',import.meta.url).href
  }
  const dlg=element(document.body,'dialog','sd-warp')
  dlg.setAttribute('aria-label',t('二维变形器'))
  const head=element(dlg,'div','wp-head')
  element(head,'strong','',t('二维变形器'))
  const target=element(head,'select','wp-target')
  target.setAttribute('aria-label',t('选择切片'))
  choices.forEach(({target:a,prior},i)=>target.add(new Option((prior?'◆ ':'')+a.slot+' / '+a.attachment+' · '+a.skin,i)))
  const undo=button(head,'wp-undo','撤销',()=>history(back,forward))
  const redo=button(head,'wp-redo','重做',()=>history(forward,back))
  const stage=element(dlg,'div','wp-stage')
  const art=element(stage,'canvas','wp-art')
  const grid=element(stage,'canvas','wp-grid')
  let renderer
  try{renderer=stageRenderer(s,art,grid)}catch(e){dlg.remove();throw e}
  const tag=element(stage,'span','wp-mode')
  const showLabel=element(stage,'label','wp-show')
  const show=element(showLabel,'input')
  show.type='checkbox';show.checked=true
  showLabel.append(t('显示网格'))
  show.onchange=draw
  const side=element(dlg,'div','wp-side')
  element(side,'p','',t('拖动圆点预览。选中九个节点之一，再拖动网格编辑关键形。'))
  const pad=element(side,'canvas','wp-pad')
  pad.tabIndex=0
  pad.setAttribute('aria-label','XY')
  const xy=element(side,'output','wp-values')
  const axes=['xInput','yInput'].map((key,i)=>{
    const label=element(side,'label','wp-axis',i?'Y':'X')
    const select=element(label,'select','wp-'+key)
    select.onchange=()=>change(()=>{model[key]=select.value})
    return select
  })
  const tools=element(side,'div','wp-buttons')
  button(tools,'wp-sway','轻摆预设',()=>change(()=>{model.forms=swayForms();pos=[1,0]}))
  const reset=button(tools,'wp-reset','清空此形',()=>change(()=>{model.forms[anchor()]=null}))
  const notes=element(side,'p','wp-notes')
  const path=element(dlg,'div','wp-path')
  const play=button(path,'wp-play','播放',toggle)
  const time=element(path,'input','wp-time')
  time.type='range';time.min=0;time.max=1000;time.value=0
  time.setAttribute('aria-label',t('轨迹'))
  time.oninput=()=>{stop();seek(+time.value/1000)}
  const duration=element(path,'input','wp-duration')
  duration.type='number';duration.min=0.1;duration.max=30;duration.step=0.1
  duration.title=t('时长（秒）');duration.setAttribute('aria-label',duration.title)
  duration.onchange=()=>change(()=>{model.duration=Math.max(.1,Math.min(30,+duration.value||2))})
  element(path,'span','','s')
  const sequence=element(path,'div','wp-sequence')
  button(path,'wp-start','从当前点开始',()=>change(()=>{model.path=[[...pos]]}))
  const add=button(path,'wp-add','添加当前点',()=>change(()=>model.path.push([...pos])))
  const pop=button(path,'wp-pop','删除末点',()=>change(()=>model.path.pop()))
  const foot=element(dlg,'div','wp-foot')
  const remove=button(foot,'wp-remove','解除绑定',()=>{if(confirm(t('仅移除变形器，保留网格、参数和动作。')))save(true)})
  const status=element(foot,'span','wp-status')
  status.setAttribute('role','status')
  const mode=element(foot,'select','wp-action')
  for(const [value,text] of [['bind','仅保存实时绑定'],['live','新建参数动作'],['bake','新建烘焙动作 · FFD']])mode.add(new Option(t(text),value))
  button(foot,'wp-cancel','取消',()=>{if(discard())dlg.close()})
  const accept=button(foot,'wp-save','保存',()=>save(false))
  let item,model,index,original,pos,frame,back=[],forward=[]
  const anchor=()=>pos.every(Number.isInteger)?(pos[1]+1)*3+pos[0]+1:-1
  const discard=()=>JSON.stringify(model)===original || confirm(t('放弃未保存的变形编辑？'))
  function select(i) {
    stop()
    index=i;target.value=String(i)
    const {att,slot,target:ref,prior}=choices[i]
    const converted=att.type!=='mesh'
    const entry=converted && s.assets?.resolve(att.path||ref.attachment)
    const mesh=converted?tessellateRegion(att,ref.attachment,entry?.region,s.meshFlipV&&!entry?.region):att
    item={...choices[i],mesh,compiled:compileWarp(s.skel,slot,mesh)}
    const initial=newWarp(ref,inputs)
    const invalid=prior && !validWarp(prior)
    if(invalid)item.compiled=null
    model=prior && !invalid?structuredClone(prior):initial
    original=JSON.stringify(model)
    pos=[0,0];time.value=0;back=[];forward=[]
    axes.forEach((sel,j)=>{
      sel.replaceChildren()
      const name=j?initial.yInput:initial.xInput
      sel.add(new Option(t('新参数')+' · '+name,name))
      for(const p of inputs)sel.add(new Option(p.name,p.name))
    })
    notes.textContent=!item.compiled?t('无法编辑此网格，请检查尺寸、权重和骨骼缩放。'):
      converted?t('保存时将切片转为 10 × 10 顶点网格。'):mesh.uvs.length/2+' V · '+mesh.triangles.length/3+' △'
    remove.hidden=!prior
    mode.options[0].disabled=!s.animName
    mode.value=prior && s.animName?'bind':'live'
    refresh()
  }
  function draw() {
    const k=anchor()
    const editable=k>=0
    tag.textContent=editable?t('关键形')+' '+(k+1):t('插值预览')
    xy.textContent='X '+pos[0].toFixed(2)+'   Y '+pos[1].toFixed(2)
    reset.disabled=!editable || !model.forms[k]
    renderer.draw(item,model,pos,show.checked,editable)
    drawPad(pad,model,pos)
  }
  function refresh(){
    status.textContent=''
    undo.disabled=!back.length;redo.disabled=!forward.length
    add.disabled=model.path.length>=32;pop.disabled=model.path.length<=1
    play.disabled=time.disabled=model.path.length<=1
    accept.disabled=!item.compiled
    duration.value=model.duration
    axes[0].value=model.xInput;axes[1].value=model.yInput
    sequence.replaceChildren()
    model.path.forEach((pt,i)=>{
      const node=button(sequence,'',String(i+1),()=>{stop();pos=[...pt];time.value=1000*i/Math.max(1,model.path.length-1);draw()})
      node.title=pt.map(n=>n.toFixed(2)).join(', ')
    })
    draw()
  }
  function history(from,to) {
    if(!from.length)return
    stop()
    to.push(model)
    model=from.pop()
    refresh()
  }
  function record(before){
    if(JSON.stringify(model)!==JSON.stringify(before)){
      back.push(before)
      if(back.length>64)back.shift()
      forward=[]
    }
    refresh()
  }
  function change(fn){
    stop()
    const before=structuredClone(model)
    fn()
    record(before)
  }
  function stop(){
    cancelAnimationFrame(frame)
    frame=null
    play.textContent=t('播放')
  }
  function seek(f){
    time.value=f*1000
    pos=pathSample(model,f*model.duration)
    draw()
  }
  function toggle(){
    if(frame)return stop()
    const start=performance.now()-time.value*model.duration
    play.textContent=t('暂停')
    function tick(now){
      seek(Math.max(0,(now-start)/(model.duration*1000))%1)
      frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
  }
  drag(pad,(x,y)=>{
    stop()
    const move=(u,v)=>{pos=padValue(pad,u,v,true);status.textContent='';draw()}
    move(x,y)
    return {move}
  })
  pad.onkeydown=e=>{
    const delta={ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key]
    if(!delta)return
    e.preventDefault()
    stop()
    pos=pos.map((x,i)=>Math.min(1,Math.max(-1,Math.round(x)+delta[i])))
    draw()
  }
  drag(grid,(x,y)=>{
    stop()
    const index=renderer.hit(x,y)
    if(index<0)return
    const k=anchor()
    if(k<0){status.textContent=t('不能直接编辑插值，请先选中参数格上的节点。');return}
    const before=structuredClone(model),base=before.forms[k]||blankForm()
    const form=model.forms[k]=base.slice()
    return {move(u,v){
      renderer.delta(u-x,v-y).forEach((d,j)=>{
        const a=index*2+j
        form[a]=Math.max(-2,Math.min(2,base[a]+d))
      })
      draw()
    },end(){record(before)}}
  })
  function save(unbind){
    stop()
    if(doc!==s.doc || revision!==s.revision){status.textContent=t('工程已变化，请重新打开变形器。');return}
    if(!unbind && model.xInput===model.yInput){status.textContent=t('请为 X 和 Y 选择不同的参数。');return}
    if(!unbind && model.path.length<2){status.textContent=t('轨迹至少需要两个点。');return}
    try {
      const plan=unbind?null:prepareWarp(doc,model,item.mesh,item.compiled,mode.value)
      s.commit(t('二维变形器'),()=>{
        if(unbind)doc.studio.warps=warps.filter(m=>!sameTarget(m,item.target))
        else plan.apply()
        s.rebuild()
        if(plan?.name)s.setAnim(plan.name)
      })
      dlg.close()
    } catch(e){status.textContent=e.message==='warp budget'?t('烘焙数据过大，请缩短时长或保存参数动作。'):e.message}
  }
  target.onchange=()=>{if(discard())select(+target.value);else target.value=String(index)}
  dlg.oncancel=e=>{if(!discard())e.preventDefault()}
  dlg.onkeydown=e=>{
    if((e.ctrlKey||e.metaKey) && ['KeyZ','KeyY'].includes(e.code)){
      e.preventDefault()
      if(e.code==='KeyY'||e.shiftKey)history(forward,back)
      else history(back,forward)
    }
  }
  const resize=new ResizeObserver(()=>{if(dlg.open)draw()})
  dlg.onclose=()=>{stop();resize.disconnect();renderer.close();dlg.remove()}
  s.setPlaying(false)
  dlg.showModal()
  try{select(Math.max(0,choices.findIndex(a=>a.slot.name===s.sel.slot)))}
  catch(e){dlg.close();throw e}
  resize.observe(stage)
  resize.observe(pad)
}
