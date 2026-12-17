import { fxChannels,fxKeyLimit,fxValue,particleRanges } from '../core/particles.js'
import { el,button } from './studio-form.js'

const captions={rate:'每秒发射',speed:'移动速度',size:'初始大小',opacity:'不透明度',trailWidth:'拖尾宽度'}
const scales={rate:50,speed:100,size:40,opacity:1,trailWidth:40}
const round=n=>Math.round(n*10000)/10000
const clamp=(n,min,max)=>Math.max(min,Math.min(n,max))

// The clip is never mutated here. The entire draft, including keys, is committed on save.
export function fxCurves(ctx,root,draft,fields,changed,t){
  let typing=false,channel=ctx.edit.channel||'rate',grab=null,dirty=true,limit=0,lastLength=0
  const section=el(root,'div',null,'sd-fx-curves')
  const toolbar=el(section,'div',null,'sd-fx-channels')
  const plot=el(section,'div',null,'sd-fx-plot')
  const chart=el(plot,'canvas')
  chart.tabIndex=0
  chart.setAttribute('aria-label',t('特效时间轴'))
  const cursor=el(plot,'i',null,'sd-fx-cursor')
  const action=el(section,'div',null,'sd-fx-keybar')
  const keys=(name=channel)=>draft.curves?.[name]||[]
  const active=()=>keys().findIndex(k=>Math.abs(k.time-ctx.time)<.00005)
  const length=()=>clamp(ctx.length,.0001,36000)
  const newField=(key,label)=>{
    const l=el(action,'label')
    el(l,'span',label)
    const input=el(l,'input')
    Object.assign(input,{type:'number',step:'any',min:0,required:true})
    input.dataset.keyField=key
    input.oninput=()=>{typing=true;ctx.play=false}
    input.onfocus=()=>ctx.play=false
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();set.click()}}
    return input
  }
  const seconds=newField('time',t('时刻 / s')),value=newField('value',t('键值'))
  const set=button(action,'',()=>{
    if(!seconds.reportValidity()||!value.reportValidity())return
    put(seconds.valueAsNumber,value.valueAsNumber)
  })
  set.dataset.keyAction='set'
  const remove=button(action,t('删除键'),()=>erase(active()))
  remove.dataset.keyAction='remove'
  const undoCurve=button(action,t('清除曲线'),()=>{
    if(!keys().length)return
    delete draft.curves[channel];notify()
  })
  undoCurve.dataset.keyAction='reset'
  el(action,'small',t('双击加键 · 拖动调节 · 右击删除'))
  function select(name){
    channel=name
    for(const btn of toolbar.children)btn.setAttribute('aria-pressed',btn.dataset.channel===name)
    value.max=particleRanges[name][1]
    dirty=true
    sync(true)
  }
  function notify(){
    if(!keys().length&&draft.curves)delete draft.curves[channel]
    if(draft.curves&&!Object.keys(draft.curves).length)delete draft.curves
    ctx.play=false
    changed();dirty=true
    sync(true)
  }
  function erase(i){
    if(i<0)return
    keys().splice(i,1)
    notify()
  }
  function put(time,v){
    const point={time:clamp(round(time),0,length()),value:clamp(round(v),0,+value.max)}
    const list=keys()
    const i=list.findIndex(k=>Math.abs(k.time-point.time)<.00005)
    if(i>=0)list[i]=point
    else{
      if(list.length>=fxKeyLimit){ctx.status.textContent=t('曲线已达到 128 键上限');return}
      list.push(point);list.sort((a,b)=>a.time-b.time)
    }
    ;(draft.curves||={})[channel]=list
    ctx.time=point.time
    notify()
  }
  for(const name of fxChannels){
    const tab=button(toolbar,t(captions[name]),()=>select(name))
    tab.dataset.channel=name
    el(tab,'output')
    const input=fields[name]
    input.parentElement.firstChild.onclick=event=>{event.preventDefault();select(name)}
    input.addEventListener('input',()=>{dirty=true})
  }
  const left=40,right=13,top=24,bottom=10
  const W=()=>Math.max(1,chart.clientWidth-left-right),H=()=>Math.max(1,chart.clientHeight-top-bottom)
  const x=time=>left+time/length()*W(),y=v=>top+(1-v/limit)*H()
  const scale=name=>Math.min(particleRanges[name][1],Math.max(scales[name],
    ...keys(name).map(k=>k.value*1.2),draft[name]*1.2))
  function redraw(){
    const ratio=window.devicePixelRatio||1,w=chart.clientWidth,h=chart.clientHeight
    if(!w||!h)return
    chart.width=Math.round(w*ratio);chart.height=Math.round(h*ratio)
    const g=chart.getContext('2d'),style=getComputedStyle(section)
    const ink=key=>style.getPropertyValue('--'+key).trim()
    g.scale(ratio,ratio)
    g.font='11px '+ink('mono')
    if(!grab||!limit)limit=scale(channel)
    const cols=Math.max(2,Math.min(12,Math.floor(W()/80)))
    g.lineWidth=1;g.fillStyle=ink('txt-mute');g.strokeStyle=ink('line')
    g.beginPath()
    for(let i=0;i<=cols;i++){
      const xx=left+i/cols*W()
      g.moveTo(xx,top-5);g.lineTo(xx,h-bottom)
      g.textAlign=i===cols?'right':'center'
      g.fillText((i/cols*length()).toFixed(length()>99?1:2),xx,13)
    }
    g.textAlign='right'
    for(let i=0;i<=4;i++){
      const yy=top+i/4*H()
      g.moveTo(left,yy);g.lineTo(w-right,yy)
      if(i%2===0)g.fillText(String(+((1-i/4)*limit).toFixed(2)),left-6,yy+3)
    }
    g.stroke()
    for(const name of [...fxChannels.filter(n=>n!==channel),channel]){
      const main=name===channel,track=keys(name)
      if(!main&&!track.length&&name!=='rate'&&name!=='trailWidth')continue
      const cap=main?limit:scale(name),color=ink('fx-'+name)
      g.strokeStyle=color;g.lineWidth=main?2:1.35
      g.globalAlpha=main?1:.58
      g.setLineDash(track.length?[]:[5,4])
      g.beginPath()
      g.moveTo(left,top+(1-fxValue(draft,name,0)/cap)*H())
      for(const k of track)if(k.time<=length())g.lineTo(x(k.time),top+(1-k.value/cap)*H())
      g.lineTo(w-right,top+(1-fxValue(draft,name,length())/cap)*H())
      g.stroke();g.setLineDash([])
      if(main)for(const k of track){
        if(k.time>length())continue
        g.save()
        g.translate(x(k.time),y(k.value));g.rotate(Math.PI/4)
        g.fillStyle=ink('panel');g.fillRect(-3.8,-3.8,7.6,7.6)
        g.strokeRect(-3.8,-3.8,7.6,7.6)
        g.restore()
      }
    }
    dirty=false
  }
  function sync(force=false){
    if(lastLength!==length()){
      lastLength=length();seconds.max=lastLength;dirty=true
    }
    if(dirty)redraw()
    cursor.style.left=x(clamp(ctx.time,0,length()))+'px'
    for(const btn of toolbar.children){
      const name=btn.dataset.channel,linked=!!keys(name).length
      const display=String(+fxValue(draft,name,ctx.time).toFixed(2))
      if(btn.lastChild.textContent!==display)btn.lastChild.textContent=display
      if(fields[name].disabled!==linked){
        if(!linked)fields[name].value=draft[name]
        fields[name].disabled=linked
        fields[name].parentElement.classList.toggle('sd-fx-linked',linked)
        fields[name].parentElement.title=linked?t('由曲线控制，点击标题编辑'):''
      }
      if(linked&&fields[name].value!==display)fields[name].value=display

    }
    if(force||ctx.play)typing=false
    if(force||!typing&&(document.activeElement!==seconds&&document.activeElement!==value)){
      const v=String(round(fxValue(draft,channel,ctx.time)))
      if(value.value!==v)value.value=v
      if(seconds.value!==String(round(ctx.time)))seconds.value=round(ctx.time)
    }
    const hit=active()>=0
    const caption=t(hit?'更新键':'添加键')
    if(set.textContent!==caption)set.textContent=caption
    remove.disabled=!hit
    undoCurve.disabled=!keys().length
  }
  const locate=e=>{
    const rect=chart.getBoundingClientRect(),u=e.clientX-rect.left,v=e.clientY-rect.top
    const time=clamp((u-left)/W(),0,1)*length()
    const i=keys().findIndex(k=>Math.hypot(x(k.time)-u,y(k.value)-v)<10)
    return {time,v:limit*clamp(1-(v-top)/H(),0,1),i}
  }
  chart.onpointerdown=e=>{
    if(e.button!==0)return
    chart.focus()
    const p=locate(e)
    grab={i:p.i}
    chart.setPointerCapture(e.pointerId)
    ctx.play=false;ctx.time=p.i<0?p.time:keys()[p.i].time
    sync(true)
  }
  chart.onpointermove=e=>{
    if(!grab||!chart.hasPointerCapture(e.pointerId))return
    const p=locate(e),i=grab.i
    if(i<0){ctx.time=p.time;sync(true);return}
    const lo=i?keys()[i-1].time+.0001:0,hi=Math.min(length(),keys()[i+1]?keys()[i+1].time-.0001:Infinity)
    if(hi<lo)return
    const key=keys()[i]
    ctx.time=key.time=clamp(round(p.time),lo,hi)
    key.value=clamp(round(p.v),0,+value.max)
    notify()
  }
  chart.onlostpointercapture=()=>{grab=null;dirty=true}
  chart.ondblclick=e=>{const p=locate(e);if(p.i<0)put(p.time,p.v)}
  chart.oncontextmenu=e=>{e.preventDefault();erase(locate(e).i)}
  chart.onkeydown=e=>{
    if(e.key==='Delete')erase(active())
    if(e.key==='Enter')put(ctx.time,fxValue(draft,channel,ctx.time))
  }
  select(channel)
  const sizes=new ResizeObserver(()=>{dirty=true})
  sizes.observe(chart)
  return {sync,channel:()=>channel,dispose:()=>sizes.disconnect()}
}
