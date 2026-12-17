import {beginStroke,endStroke,stampPath} from '../core/sliceedit.js'
import {plane,layer,fits,paintTarget,writable} from '../core/paint-layers.js'
import {paintPsd,readPaintPsd} from '../core/paint-psd.js'
import {characterView} from '../editor/paint-context.js'
import {rgbToHex} from '../core/palette.js'
import {escapeHtml} from '../core/math.js'

const tools=[
  ['brush','画笔','B','M4 20c4-1 0-6 6-6l2 2c-1 4-4 5-8 4ZM10 14 19 3l2 2-9 11'],
  ['eraser','橡皮','E','m4 13 10-10 7 7-10 10H8l-5-5Z M8 9l7 7 M10 20h10'],
  ['picker','吸管','I','M4 20l1-5L16 4q2-2 4 0t0 4L9 19Z M11 6l7 7'],
  ['hand','平移','H','M4 10Q1 9 3 13l5 8h9l4-7V8q-1-3-3 0v4-7q-2-3-4 0v6-8q-2-2-4 0v8-6q-2-2-3 0v9Z'],
  ['select','矩形选区','M','M3 8V4h4m3 0h4m3 0h4v4m0 2v4m0 2v4h-4m-3 0h-4m-3 0H3v-4m0-2v-4'],
  ['gradient','渐变','G','M3 4h18v16H3Z M6 5v14m2-14v14m3-14v14m4-14v14'],
  ['smudge','涂抹','S','M3 17c7 0 6-14 14-14s3 18-5 18c-6 0-6-4-9-4Z M9 18q6 1 8-8'],
  ['blend','混色','J','M12 8a6 6 0 1 0 0 8 6 6 0 1 0 0-8ZM12 8a6 6 0 0 0 0 8 6 6 0 0 0 0-8Z'],
  ['blur','模糊','U','M12 2c1 4 7 8 7 12a7 7 0 0 1-14 0c0-4 6-8 7-12Z M9 13q-1 3 2 4'],
  ['guide','参考线','L','M12 3v18M3 12h18M6 6h12v12H6Z'],
]
function texture(k){
  const size=48,mask=new Uint8Array(size*size)
  let seed=593
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  const fibers=Array.from({length:size},random)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const d=Math.hypot(x-23.5,y-23.5)/24
    const value=k===4?random()**2:k===5?fibers[y]**3:k===6?random()>.7?.95:0:random()>.97?1:0
    mask[y*size+x]=255*value*Math.min(1,Math.max(0,1-d)*2)
  }
  return {width:size,height:size,mask,spacing:.18}
}
const styles=[['硬圆',14,1,1],['柔光',64,.08,.35],['针管笔',4,.95,1],['水洗',44,.32,.24],
  ['炭笔',21,.6,.72],['飞白',33,.75,.85],['砂粒',46,.32,.58],['喷溅',70,.4,.9]]
function preview(canvas,brush){
  const w=canvas.width,h=canvas.height
  const temp={canvas,maxSide:0,original:{x:0,y:0,w,h},used:{x:0,y:0,w,h}}
  const points=Array.from({length:32},(_,i)=>[w*(.15+.7*i/31),h*(.5+.21*Math.cos(i*Math.PI/16)),.2+.8*Math.sin(i*Math.PI/31)])
  canvas.getContext('2d').clearRect(0,0,w,h)
  stampPath(temp,points,{...brush,size:Math.min(h*.49,brush.size/1.3+3),eraser:false,color:'#f7f3ee'})
}
export class PaintWorkshop {
  constructor(e,t){
    this.e=e
    this.t=t
    const q=selector=>e.root.querySelector(selector)
    this.q=q
    this.keys=Object.fromEntries(tools.map(([key,,hot])=>[hot.toLowerCase(),key]))
    const h=key=>escapeHtml(t(key))
    const icon=(d)=>'<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.6" aria-hidden="true"><path d="'+d+'"/></svg>'
    const btn=(key,label,content=h(label))=>'<button type="button" data-paint="'+key+'" title="'+h(label)+'" aria-label="'+h(label)+'">'+content+'</button>'
    const modes=q('.slice-modes')
    modes.innerHTML=tools.map(([key,label,hot,d])=>'<button class="slice-tool" data-tool="'+key+'" aria-label="'+h(label)+'" aria-keyshortcuts="'+hot+'" title="'+h(label)+' · '+hot+'">'+icon(d)+'</button>').join('')+
      btn('wheel','环形调色盘','<span class="paint-wheel-dot"></span>')
    q('.slice-workspace').prepend(modes)
    q('.slice-toolbar').insertAdjacentHTML('afterbegin','<div class="paint-views">'+btn('single','独立切片')+btn('context','角色上下文')+'</div>')
    q('.slice-options-body').insertAdjacentHTML('beforeend','<label>'+h('末端颜色')+'<input id="paint-stop" type="color" value="#73e9d1"></label>')
    q('.slice-view').insertAdjacentHTML('beforeend','<span class="paint-actions">'+btn('flip','镜像视图')+btn('deselect','取消选区')+'</span>')
    q('.slice-color-panel').insertAdjacentHTML('afterbegin',
      '<section class="paint-presets"><h3>'+h('笔刷预设')+'<canvas width="150" height="34"></canvas></h3><div class="paint-tips"></div>'+
      '<div class="paint-sensors"><label>'+h('防抖')+'<input type="range" id="paint-steady" min="0" max="95" value="0"></label>'+
      '<label><input id="paint-tilt" type="checkbox" checked>'+h('倾斜')+'</label><label><input id="paint-mirror" type="checkbox">'+h('左右对称')+'</label></div></section>'+
      '<section class="paint-inspector"><h3>'+h('切片图层')+'<span class="paint-actions">'+btn('up','上移','↑')+btn('down','下移','↓')+btn('copy','复制图层','⊞')+btn('remove','删除图层','−')+btn('add','新增图层','+')+'</span></h3>'+
      '<div class="paint-layers"></div><div class="paint-props"><input type="text" id="paint-name" maxlength="128" aria-label="'+h('图层名')+'">'+
      '<input type="range" min="0" max="100" id="paint-opacity" aria-label="'+h('不透明度')+'"><output id="paint-percent"></output></div>'+
      '<div class="paint-actions">'+btn('lock','锁定')+btn('alpha','透明锁定')+btn('mask','蒙版')+btn('unmask','删除蒙版','×')+'</div>'+
      '<small id="paint-mask-label">'+h('蒙版编辑中，橡皮隐藏，画笔恢复')+'</small></section>')
    q('.slice-color-panel').insertAdjacentHTML('beforeend','<div class="paint-actions">PSD '+btn('import','导入图层')+btn('export','导出分层')+
      '<input id="paint-file" type="file" accept=".psd" hidden></div><small>'+h('仅支持普通像素层，蒙版在 PSD 中合入透明度')+'</small>')
    this.tips=styles.map(([name,size,hardness,flow],i)=>{
      const paint={size,hardness,flow,opacity:1,spacing:i<4?.1:.18,pressureSize:true,pressureOpacity:false}
      if(i>=4){
        paint.tip=texture(i)
        paint.tip.name=t(name)
        e.brushTips.push({id:'builtin'+i,tip:paint.tip,group:t('笔刷预设'),builtIn:true})
      }
      const b=document.createElement('button'),c=document.createElement('canvas')
      c.width=88;c.height=48
      b.title=t(name)
      b.setAttribute('aria-label',t(name))
      b.dataset.preset=i
      b.appendChild(c)
      q('.paint-tips').appendChild(b)
      preview(c,paint)
      b.onclick=()=>{
        if(e.last||e.pan)return
        this.choose(i,paint)
      }
      return b
    })
    e.root.addEventListener('click',ev=>{
      const b=ev.target.closest('[data-paint]')
      if(b&&!e.last&&!e.pan&&e.session)this.action(b.dataset.paint)
    })
    q('#paint-name').onchange=ev=>{
      const name=ev.target.value.trim()
      if(name)this.change((s,l)=>l.name=name)
      else this.refresh()
    }
    q('#paint-opacity').oninput=ev=>q('#paint-percent').textContent=ev.target.value+'%'
    q('#paint-opacity').onchange=ev=>this.change((s,l)=>l.opacity=ev.target.valueAsNumber/100)
    q('#paint-mirror').onchange=()=>e.render()
    q('#paint-file').onchange=ev=>{
      const file=ev.target.files[0]
      ev.target.value=''
      if(file)this.import(file)
    }
    e.stage.addEventListener('contextmenu',ev=>{
      ev.preventDefault()
      if(!e.last&&!e.pan)this.wheel(ev.clientX,ev.clientY)
    })
    e.stage.addEventListener('dblclick',()=>{
      if(e.tool==='guide'&&this.view){this.view.guide(null);e.render()}
    })
    e.root.addEventListener('pointerdown',ev=>{
      if(this.popup&&!this.popup.contains(ev.target)){
        this.closePopup()
        ev.stopPropagation()
        ev.preventDefault()
      }
    },true)
  }
  reset(){
    this.view=null
    this.drag=null
    this.mirror=false
    this.closePopup()
    this.refresh()
  }
  choose(i,paint){
    const e=this.e
    e.selectBrushTip(i<4?'':'builtin'+i)
    Object.assign(e.presets.brush,paint)
    e.syncInputs()
    this.tips.forEach((b,n)=>b.setAttribute('aria-pressed',n===i))
  }
  preview(){
    if(!this.e.session)return
    preview(this.q('.paint-presets canvas'),this.e.brush)
  }
  closePopup(){this.popup?.remove();this.popup=null}
  wheel(x,y){
    const e=this.e
    this.closePopup()
    const rect=e.root.getBoundingClientRect()
    const popup=this.popup=document.createElement('div')
    popup.className='paint-wheel'
    popup.style.left=Math.max(0,Math.min(rect.width-200,(x??rect.width/2)-rect.left-100))+'px'
    popup.style.top=Math.max(0,Math.min(rect.height-200,(y??rect.height/2)-rect.top-100))+'px'
    const colors=[...e.palette.map(rgbToHex),e.presets.brush.color,'#ffd2b6','#c37e69','#e4b14d','#a2ce79','#5bbca4','#419cb5','#5573c8','#aa78b9','#f596aa','#ffffff','#777675','#202633']
    const choices=[...new Set(colors.filter(Boolean))].slice(0,12)
    choices.forEach((color,i)=>{
      const b=document.createElement('button')
      b.style.backgroundColor=color
      const angle=i*2*Math.PI/choices.length-Math.PI/2
      b.style.transform='translate('+Math.cos(angle)*75+'px,'+Math.sin(angle)*75+'px)'
      b.setAttribute('aria-label',color);b.title=color
      b.onclick=()=>{e.setColor(color);e.setTool('brush');this.closePopup();e.display.focus()}
      popup.appendChild(b)
    })
    const current=document.createElement('button')
    current.style.backgroundColor=e.presets.brush.color
    current.onclick=()=>this.closePopup()
    current.title=e.presets.brush.color
    popup.appendChild(current)
    e.root.appendChild(popup)
  }
  change(mutation){
    const {e}=this,s=e.session
    if(!s||e.last||this.drag)return
    beginStroke(s)
    mutation(s,s.layers[s.active])
    endStroke(s)
    e.refreshInfo()
    e.render()
  }
  refreshThumbnail(){
    const s=this.e.session
    const c=this.q('[data-layer="'+s.active+'"] canvas')
    if(!c){this.refresh();return}
    const p=s.layers[s.active].pixels
    const scale=48/Math.max(p.width,p.height),w=p.width*scale,h=p.height*scale
    const ctx=c.getContext('2d')
    ctx.clearRect(0,0,48,48)
    ctx.drawImage(p,(48-w)/2,(48-h)/2,w,h)
  }
  refresh(){
    const {e,q,t}=this,s=e.session
    if(!s)return
    const layers=q('.paint-layers')
    const top=layers.scrollTop
    layers.replaceChildren()
    const toggle=(key,value)=>q('[data-paint="'+key+'"]').setAttribute('aria-pressed',String(!!value))
    for(let i=s.layers.length-1;i>=0;i--){
      const l=s.layers[i],row=document.createElement('div')
      row.className='paint-layer'
      row.dataset.selected=i===s.active
      const visible=document.createElement('button')
      visible.title=t('显示图层')
      visible.setAttribute('aria-label',visible.title+' '+l.name)
      visible.setAttribute('aria-pressed',l.visible)
      visible.textContent=l.visible?'●':'○'
      visible.onclick=()=>this.change(()=>l.visible=!l.visible)
      const select=document.createElement('button'),c=document.createElement('canvas')
      c.width=48;c.height=48
      const scale=48/Math.max(l.pixels.width,l.pixels.height)
      const w=l.pixels.width*scale,h=l.pixels.height*scale
      c.getContext('2d').drawImage(l.pixels,(48-w)/2,(48-h)/2,w,h)
      const name=document.createElement('span')
      name.textContent=l.name
      select.dataset.layer=i
      select.title=l.name
      select.append(c,name)
      if(l.mask)select.append(' ◩')
      if(l.locked)select.append(' · '+t('锁定'))
      select.onclick=()=>{
        if(e.last)return
        s.active=i;s.editMask=false;s.forkNeeded=true
        this.refresh()
      }
      row.append(visible,select)
      layers.appendChild(row)
    }
    layers.scrollTop=top
    const active=s.layers[s.active]
    for(const [key,value] of Object.entries({lock:active.locked,alpha:active.alphaLock,mask:s.editMask,
      single:!this.view,context:this.view,flip:this.mirror}))toggle(key,value)
    for(const [key,value] of Object.entries({up:s.active===s.layers.length-1,down:s.active===0,remove:s.layers.length<2||active.locked,
      unmask:!active.mask||active.locked,mask:active.locked,alpha:active.locked,deselect:!s.selection}))
      q('[data-paint="'+key+'"]').disabled=!!value
    q('#paint-mask-label').hidden=!s.editMask
    q('#paint-name').value=active.name
    q('#paint-name').disabled=q('#paint-opacity').disabled=active.locked
    q('#paint-opacity').value=Math.round(100*active.opacity)
    q('#paint-percent').textContent=q('#paint-opacity').value+'%'
    this.preview()
  }
  setContext(enable){
    const e=this.e
    this.view=enable?characterView(e.state,e.session):null
    if(enable&&!this.view){e.note(this.t('当前姿势未显示该切片'));return false}
    if(this.view)e.session.selection=null
    e.cursor=null
    this.refresh()
    e.fit()
    return true
  }
  action(key){
    const {e,q,t}=this,s=e.session,l=s.layers[s.active]
    if(this.drag)return
    if(key==='single'||key==='context'){this.setContext(key==='context');e.setTool('brush');return}
    if(key==='wheel'){this.wheel();return}
    if(key==='flip'){this.mirror=!this.mirror;this.refresh();e.updateView();return}
    if(key==='deselect'){s.selection=null;this.refresh();e.render();return}
    if(key==='import'){q('#paint-file').click();return}
    if(key==='export'){
      const blob=new Blob([paintPsd(s)],{type:'image/vnd.adobe.photoshop'})
      const url=URL.createObjectURL(blob)
      const a=document.createElement('a')
      a.download=(s.regionName||s.imageName||'slice')+'.psd'
      a.href=url;a.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
      return
    }
    if(key==='mask'&&l.mask){s.editMask=!s.editMask;s.forkNeeded=true;this.refresh();return}
    // A rejected allocation must not create a redo entry for an unsavable stack.
    if(['add','copy','mask'].includes(key)){
      const next=key==='mask'?s.layers.map(a=>a===l?{...a,mask:true}:a):
        [...s.layers,key==='copy'?l:{}]
      if(!fits(next,s.canvas.width,s.canvas.height)){e.note(t('图层容量不足'));return}
    }
    this.change(()=>{
      const i=s.active
      if(key==='add'||key==='copy'){
        const copy=key==='add'?layer(plane(s.canvas.width,s.canvas.height),t('绘画层')+' '+s.layers.length):
          {...l,quick:false,locked:false,visible:true,name:l.name.slice(0,196)+' +'}
        s.layers.splice(i+1,0,copy)
        s.active++
      }else if(key==='remove'){
        s.layers.splice(i,1)
        s.active=Math.min(i,s.layers.length-1)
      }else if(key==='up'||key==='down'){
        const j=i+(key==='up'?1:-1)
        s.layers[i]=s.layers[j]
        s.layers[j]=l
        s.active=j
      }else if(key==='lock')l.locked=!l.locked
      else if(key==='alpha')l.alphaLock=!l.alphaLock
      else if(key==='mask'){
        const m=l.mask=plane(s.canvas.width,s.canvas.height)
        const ctx=m.getContext('2d')
        const a=s.selection
        ctx.fillStyle='#fff'
        if(a)ctx.fillRect(a.x,a.y,a.w,a.h)
        else ctx.fillRect(0,0,m.width,m.height)
      }else if(key==='unmask')l.mask=null
      s.editMask=key==='mask'
    })
    e.display.focus()
  }
  async import(file){
    const {e,t}=this,s=e.session
    try{
      if(file.size>192*1024*1024)throw Error('图层容量不足')
      const data=await file.arrayBuffer()
      if(s!==e.session)return
      const layers=readPaintPsd(s,data)
      this.change(()=>{
        for(const old of s.layers)old.visible=false
        s.layers.push(...layers)
        s.active=s.layers.length-1
        s.editMask=false
        s.used={x:0,y:0,w:s.canvas.width,h:s.canvas.height}
      })
    }catch(err){e.note(t(err.message))}
  }
  beginDrag(point){
    const e=this.e
    if(e.tool==='guide'){
      this.view?.guide(e.stageToCanvas(point.stage))
      e.render()
      return true
    }
    if(!['select','gradient'].includes(e.tool))return false
    if(this.view){e.note(this.t('渐变和选区请用独立切片模式'));return true}
    this.drag={first:point,last:point}
    return true
  }
  dragTo(point){
    const e=this.e
    const {first}=this.drag
    this.drag.last=point
    if(e.tool==='select'){
      const x=Math.max(0,Math.floor(Math.min(first.x,point.x))),y=Math.max(0,Math.floor(Math.min(first.y,point.y)))
      const w=Math.min(e.session.canvas.width,Math.ceil(Math.max(first.x,point.x)))-x
      const h=Math.min(e.session.canvas.height,Math.ceil(Math.max(first.y,point.y)))-y
      e.session.selection=w>0&&h>0?{x,y,w,h}:null
    }
    e.requestRender()
  }
  endDrag(){
    const {first,last}=this.drag,e=this.e,s=e.session
    this.drag=null
    if(e.tool==='gradient'&&writable(s)&&(first.x!==last.x||first.y!==last.y))this.change(()=>{
      const ctx=paintTarget(s).getContext('2d'),a=s.selection||s.original
      const g=ctx.createLinearGradient(first.x,first.y,last.x,last.y)
      g.addColorStop(0,e.presets.brush.color)
      g.addColorStop(1,this.q('#paint-stop').value)
      ctx.save()
      if(s.layers[s.active].alphaLock&&!s.editMask)ctx.globalCompositeOperation='source-atop'
      ctx.globalAlpha=e.presets.brush.opacity
      ctx.fillStyle=g
      ctx.fillRect(a.x,a.y,a.w,a.h)
      ctx.restore()
      if(s.selection)s.used={x:0,y:0,w:s.canvas.width,h:s.canvas.height}
    })
    this.refresh()
    e.render()
  }
  overlays(c){
    const e=this.e,s=e.session
    if(this.view)return
    c.save()
    c.lineWidth=1.5/e.zoom
    c.setLineDash([6/e.zoom,4/e.zoom])
    c.strokeStyle='#6cd4d8'
    if(this.q('#paint-mirror').checked){
      c.beginPath()
      c.moveTo(s.pivot.x,0);c.lineTo(s.pivot.x,s.canvas.height)
      c.stroke()
    }
    if(s.selection){
      const {x,y,w,h}=s.selection
      for(const color of ['#fff','#111']){
        c.strokeStyle=color
        c.strokeRect(x,y,w,h)
        c.lineDashOffset=5/e.zoom
      }
    }
    if(this.drag&&e.tool==='gradient'){
      const {first,last}=this.drag
      c.beginPath();c.moveTo(first.x,first.y);c.lineTo(last.x,last.y);c.stroke()
    }
    c.restore()
  }
}
