import { el,row,button,field,read,table,nameOf,values,setItem } from './studio-form.js'
import {mouthPanel} from './phoneme-panel.js'
import {planMouth,hasMouthAttachment} from '../core/lip-sync.js'
import { audioAsset } from './studio-events.js'
import { mix,mixDuration,validTrack,envelope,RATE } from '../core/mixer.js'

export function attachMix(ctx){
  const {data,tools,status}=ctx
  if(!data.audioTracks?.length)return
  let device,source,pending=false,buffer,active=true
  const note=el(tools,'p','准备混音…')
  function stop(){source?.stop();source=null}
  const cleanup=ctx.cleanup
  ctx.cleanup=()=>{active=false;stop();device?.close();cleanup?.()}
  ctx.playMix=async()=>{
    if(!ctx.play){stop();return}
    device ||= new AudioContext()
    await device.resume()
  }
  const prev=ctx.onFrame
  ctx.onFrame=()=>{
    prev?.()
    if(!ctx.play || !buffer || !device || device.state!=='running') {stop();return}
    if(!source || Math.abs(ctx.time-(device.currentTime-pending))>.09){
      stop()
      source=device.createBufferSource();source.buffer=buffer;source.connect(device.destination)
      source.start(0,Math.min(ctx.time,buffer.duration));pending=device.currentTime-ctx.time
    }
  }
  mix(data,ctx.length).then(result=>{
    if(active){buffer=result.buffer;note.textContent='48 kHz · '+data.audioTracks.length+' 轨 · '+(result.peak>1?'已限峰 '+result.peak.toFixed(2):'峰值 '+result.peak.toFixed(2))}
  }).catch(e=>{note.textContent='';status.textContent=e.message})
}

export function mixer(ctx) {
  const {body:p,data,s,change,edit,tools}=ctx
  const tracks=data.audioTracks||[],old=tracks[edit.track]
  ctx.length=mixDuration(data)||1
  ctx.time=0
  el(p,'h3',old?'编辑音轨':'添加音轨')
  el(p,'p','新音轨使用镜头的全局时间。裁切入点来自声音文件，起点决定放在时间线上的位置。')
  const file=el(p,'input')
  file.type='file';file.accept='audio/*'
  let asset=old?.asset
  const name=field(row(p),'音轨名',old?.name||'track'+(tracks.length+1))
  const fields={}
  const controls=[['start','起点 / s',0],['trim','裁切入点 / s',0],['length','使用时长 / s',asset?.duration||1],
    ['volume','音量',1,0,4],['pan','声像',0,-1,1],['fadeIn','淡入 / s',0],['fadeOut','淡出 / s',0]]
  let r
  controls.forEach(([key,title,v,min=0,max=600],i)=>{
    if(i%3===0)r=row(p)
    fields[key]=field(r,title,old?.[key]??v,{min,max})
  })
  fields.muted=field(r,'静音',old?.muted||false)
  fields.solo=field(r,'独听',old?.solo||false)
  const description=el(p,'p',asset?.file||'请选择本机音频')
  const save=button(row(p),'保存音轨',()=>{
    const track={...values(fields),name:nameOf(name),asset}
    if(!validTrack(track)||track.start+track.length>600)throw new Error('请检查音源、裁切区间和总时长（最多 600 秒）')
    change('音轨',d=>setItem(d.audioTracks ||= [],edit.track,track))
  },'sd-primary')
  file.onchange=async()=>{
    const f=file.files[0]
    if(!f)return
    save.disabled=true
    try {
      asset=await audioAsset(f)
      fields.length.value=asset.duration
      fields.trim.value=0
      name.value=f.name
      description.textContent=f.name+' · '+asset.duration.toFixed(3)+' s'
    }catch(e){ctx.status.textContent=e.message}
    finally{save.disabled=false}
  }
  table(p,'音轨',tracks,t=>(t.muted?'× ':t.solo?'● ':'')+t.name+' · '+t.start+' s',(_,i)=>change('删除音轨',()=>tracks.splice(i,1)),(_,i)=>ctx.refresh({track:i}))
  const inputList=data.inputs||[]
  if(old && s.animName && inputList.length) {
    el(p,'h4','音量包络驱动 · '+s.animName)
    const link=row(p)
    const key=field(link,'参数',inputList[0].name,inputList.map(i=>i.name))
    button(link,'生成开合关键帧',async()=>{
      if(!validTrack(old))throw new Error('无效的音轨')
      const dest=inputList.find(i=>i.name===read(key))
      const anim=s.doc.animations[s.animName]
      if(anim.studioInputs?.[dest.name]?.length && !confirm('替换该参数在音轨区间内的关键帧？'))return
      const audio=new OfflineAudioContext(1,1,RATE)
      const buf=await audio.decodeAudioData(await (await fetch(old.asset.url)).arrayBuffer())
      const keys=envelope(buf.getChannelData(0),RATE,old,dest)
      change('生成音量包络',()=>{
        const dict=anim.studioInputs ||= {}
        const other=(dict[dest.name]||[]).filter(k=>(k.time||0)<old.start||(k.time||0)>old.start+old.length)
        dict[dest.name]=other.concat(keys).sort((a,b)=>(a.time||0)-(b.time||0))
      })
    })
  }
  if (old && s.animName) {
    const shapes=new Map()
    for(const slot of s.skel.slots) {
      const names=new Set(s.doc.skins.flatMap(k=>Object.keys(k.attachments[slot.name]||{})))
      const active=[...names].filter(name=>hasMouthAttachment(s.skel,slot.name,name))
      if(active.length>=2) shapes.set(slot.name,active)
    }
    if(shapes.size) {
      el(p,'h4','自动口型')
      const names=[...shapes.keys()]
      const slot=field(row(p),'插槽',names.find(n=>/mouth|口|嘴/i.test(n))||names[0],names)
      const form=el(p,'div')
      function redraw() {
        form.replaceChildren()
        const list=shapes.get(read(slot))
        const r=row(form)
        const closed=field(r,'闭口',list[0],list)
        const open=field(r,'张口',list[1],list)
        const more=row(form)
        const half=field(more,'半开','',['',...list])
        const teeth=field(more,'齿音','',['',...list])
        const options=mouthPanel(ctx,form,old,list,{closed,open,half,teeth},()=>
          asset===old.asset&&Object.entries(fields).every(([k,v])=>read(v)===(v.type==='checkbox'?!!old[k]:old[k])))
        button(row(form),'生成口型切换帧',async()=>{
          const args=options(),target=read(slot)
          const current=s.doc.animations[s.animName]?.slots?.[target]?.attachment
          if(current?.some(k=>(k.time??0)>=old.start && (k.time??0)<=old.start+old.length)
            && !confirm('替换该插槽在音轨区间内的附件关键帧？')) return
          const plan=await planMouth(s,{slot:target,track:edit.track,...args,replace:true})
          change('自动口型',plan.apply,{track:edit.track})
        })
      }
      slot.onchange=redraw
      redraw()
    }
  }
  button(row(tools),'导出立体声 WAV',ctx.exportAudio).disabled=!tracks.length
  const g=ctx.canvas.getContext('2d')
  ctx.customFrame=()=>{
    const w=g.canvas.width,h=g.canvas.height
    g.clearRect(0,0,w,h)
    const scale=(w-20)/ctx.length
    const dy=(h-38)/Math.max(1,tracks.length)
    for(const [i,t] of tracks.entries()) {
      const x=10+t.start*scale,y=24+i*dy
      g.fillStyle=t.muted?'#444a52':t.solo?'#624f38':'#245053'
      g.fillRect(x,y,t.length*scale,dy-5)
      g.fillStyle='#86dbbc'
      const peaks=t.asset.peaks
      for(let u=0;u<t.length*scale;u++) {
        const v=(peaks[Math.floor((t.trim+u/scale)/t.asset.duration*peaks.length)]||0)*dy*.34
        g.fillRect(x+u,y+dy*.55-v,1,v*2+1)
      }
      g.fillStyle='white';g.font='14px sans-serif';g.fillText(t.name,x+5,y+16)
      if(i===edit.track)ctx.paintMouth?.(g,y,dy-5,scale)
    }
    g.fillStyle='#eead67';g.fillRect(10+ctx.time*scale,9,2,h-12)
    g.fillText(ctx.time.toFixed(2)+' s / '+ctx.length.toFixed(2)+' s',16,16)
  }
  ctx.canvas.onclick=e=>{
    const rect=ctx.canvas.getBoundingClientRect()
    ctx.time=Math.max(0,Math.min(ctx.length,((e.clientX-rect.left)*640/rect.width-10)*ctx.length/620))
  }
  attachMix(ctx)
}
