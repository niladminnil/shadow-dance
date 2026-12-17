const get=id=>document.getElementById(id)
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const ids=['left','inspector-panel','anim-panel','timeline']
const key='shadow.desks.1'
const wide=matchMedia('(min-width: 980px) and (min-height: 600px)')
const obj=x=>x && typeof x==='object'&&!Array.isArray(x)?x:{}
export async function deskSettings(bridge){
  let initial
  try{initial=localStorage.getItem(key)}catch{}
  if(bridge)try{initial=(await bridge.readUI())?.deskLayouts||initial}catch{}
  let data={}
  try{data=obj(JSON.parse(initial))}catch{}
  const layouts=obj(data.layouts),keys=obj(data.keys)
  return {layouts,keys,save:async()=>{
    const deskLayouts=JSON.stringify({layouts,keys})
    if(bridge)await bridge.write({ui:{deskLayouts}})
    try{localStorage.setItem(key,deskLayouts)}catch(e){if(!bridge)throw e}
  }}
}

export function installLayout({t,modal,settings,save,current}){
  const work=get('workspace')
  const theme=()=>document.documentElement.dataset.theme||'classic'
  const name=()=>theme()+'-'+current()
  const config=()=>settings.layouts[name()]=obj(settings.layouts[name()])
  const normal=()=>get('workspace').getBoundingClientRect()
  let active=0
  function place(el,box){
    const r=normal()
    const width=clamp(+box.w||280,206,r.width-12),height=clamp(+box.h||350,140,r.height-12)
    const left=clamp(+box.x||0,r.left+3,r.right-width-3)
    const top=clamp(+box.y||0,r.top+3,r.bottom-height-3)
    el.classList.add('desk-loose')
    for(const [k,n] of Object.entries({left,top,width,height}))el.style.setProperty('--float-'+k,n+'px')
  }
  function sync(){
    const cfg=config(), rig=current()==='rig', large=wide.matches
    const manual=large && (rig||cfg.reverse||cfg.width||cfg.tracks)
    work.toggleAttribute('data-arrange',!!manual)
    work.classList.toggle('desk-rig',rig)
    work.classList.toggle('desk-reverse',!!cfg.reverse)
    work.style.setProperty('--desk-width',clamp(+cfg.width||Math.round(innerWidth*.19),200,Math.min(420,innerWidth*.265))+'px')
    work.style.setProperty('--desk-tracks',clamp(+cfg.tracks||Math.round(innerHeight*.3),182,Math.max(195,normal().height*.62))+'px')
    for(const id of ids){
      const el=get(id),box=obj(cfg.floats)[id]
      if(large && box && !(rig&&['timeline','anim-panel'].includes(id)))place(el,box)
      else el.classList.remove('desk-loose')
    }
  }
  function dock(el){
    delete obj(config().floats)[el.id]
    el.classList.remove('desk-loose')
    sync();save()
  }
  const handles=['#left .panel-head','#library-switch','#inspector-panel .panel-head','#anim-panel .panel-head','#tl-head']
  for(const head of document.querySelectorAll(handles.join(','))){
    const el=head.closest('#left,#inspector-panel,#anim-panel,#timeline')
    head.classList.add('desk-grip')
    head.addEventListener('dblclick',e=>{
      if(!e.target.closest('button,select,input,label,a'))dock(el)
    })
    head.addEventListener('pointerdown',e=>{
      if(e.button||!wide.matches||e.target.closest('button,select,input,label,a,summary'))return
      const start=el.getBoundingClientRect()
      const pointer=e.pointerId
      let moved=false
      const move=event=>{
        if(event.pointerId!==pointer)return
        const dx=event.clientX-e.clientX,dy=event.clientY-e.clientY
        if(!moved&&Math.hypot(dx,dy)<6)return
        if(!moved){
          moved=true;head.setPointerCapture(pointer)
          el.style.setProperty('--float-order',String(++active))
        }
        place(el,{x:start.x+dx,y:start.y+dy,w:start.width,h:start.height})
      }
      const finish=event=>{
        if(event.pointerId!==pointer)return
        window.removeEventListener('pointermove',move)
        window.removeEventListener('pointercancel',finish)
        window.removeEventListener('pointerup',finish)
        if(!moved)return
        const bounds=normal()
        if(event.type==='pointercancel'){sync();return}
        if(event.clientX<bounds.left+28||event.clientX>bounds.right-28){
          if(el.id==='left'||el.id==='inspector-panel')config().reverse=(el.id==='left')!==(event.clientX<innerWidth/2)
          dock(el)
        }else remember(el)
      }
      window.addEventListener('pointermove',move)
      window.addEventListener('pointercancel',finish)
      window.addEventListener('pointerup',finish)
    })
  }
  function remember(el){
    const r=el.getBoundingClientRect()
    const cfg=config()
    cfg.floats=obj(cfg.floats)
    cfg.floats[el.id]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}
    save()
  }
  for(const id of ids){
    const el=get(id)
    el.addEventListener('pointerdown',()=>{
      if(!el.classList.contains('desk-loose'))return
      el.style.setProperty('--float-order',String(++active))
      window.addEventListener('pointerup',()=>{if(el.classList.contains('desk-loose'))remember(el)},{once:true})
    },true)
  }
  function controls(){
    const copy=structuredClone(config())
    let apply=false
    const m=modal({title:t('布局'),html:'<div class="desk-layout"></div>',
      onClose:()=>{if(!apply)settings.layouts[name()]=copy;sync()},
      actions:[{label:t('复原当前布局'),keep:true,action:()=>{settings.layouts[name()]={};sync();draw()}},
        {label:t('取消')},{label:t('应用'),keep:true,action:()=>{apply=true;save();m.close()}}]})
    const form=m.root.querySelector('.desk-layout')
    function draw(){
      const cfg=config()
      form.replaceChildren()
      for(const [field,label,min,max,def] of [['width','面板宽度',200,Math.min(420,innerWidth*.265),innerWidth*.19],
        ['tracks','时间轴高度',182,normal().height*.62,innerHeight*.3],['reverse','交换左右面板']]){
        if(field==='tracks'&&current()==='rig')continue
        const row=document.createElement('label')
        const inp=document.createElement('input'),out=document.createElement('output')
        inp.type=min?'range':'checkbox'
        if(min){inp.min=min;inp.max=Math.max(min,max);inp.value=cfg[field]||def;out.textContent=inp.value+' px'}
        else inp.checked=!!cfg[field]
        inp.oninput=()=>{cfg[field]=min?+inp.value:inp.checked;if(min)out.textContent=inp.value+' px';sync()}
        row.append(t(label),inp,out);form.append(row)
      }
      const tip=document.createElement('p')
      tip.textContent=t('拖动标题以浮动，双击标题停靠')
      form.append(tip)
      for(const id of ids){
        const el=get(id)
        if(!el.offsetWidth)continue
        const b=document.createElement('button')
        b.textContent=(obj(cfg.floats)[id]?'↙ ':'↗ ')+t(({left:'层级','anim-panel':'动画','inspector-panel':'属性',timeline:'时间轴'})[id])
        b.onclick=()=>{
          cfg.floats=obj(cfg.floats)
          if(cfg.floats[id])delete cfg.floats[id]
          else cfg.floats[id]={x:innerWidth*.24,y:100,w:id==='timeline'?innerWidth*.6:305,h:360}
          sync();draw()
        }
        form.append(b)
      }
    }
    draw()
  }
  const resizer=document.createElement('div')
  resizer.className='desk-split'
  get('timeline').prepend(resizer)
  resizer.onpointerdown=e=>{
    if(e.button)return
    e.preventDefault();resizer.setPointerCapture(e.pointerId)
    const cfg=config(),start=get('timeline').offsetHeight,old=cfg.tracks
    resizer.onpointermove=ev=>{cfg.tracks=clamp(Math.round(start+e.clientY-ev.clientY),182,Math.floor(normal().height*.62));sync()}
    resizer.onlostpointercapture=()=>{resizer.onpointermove=null;save()}
    resizer.onpointercancel=()=>{cfg.tracks=old;sync()}
  }
  window.addEventListener('resize',sync)
  new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
  return {sync,controls}
}
