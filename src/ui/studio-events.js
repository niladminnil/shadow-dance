import { el,row,button,field,read,table,nameOf,values,setItem } from './studio-form.js'

export async function audioAsset(file) {
  const sound=new AudioContext()
  try {
    const buffer=await sound.decodeAudioData(await file.arrayBuffer())
    const samples=buffer.getChannelData(0)
    const peaks=Array.from({length:320},(_,n)=>{
      let peak=0
      const end=Math.floor((n+1)*samples.length/320)
      for (let i=Math.floor(n*samples.length/320);i<end;i++) peak=Math.max(peak,Math.abs(samples[i]))
      return Number(peak.toFixed(4))
    })
    const url=await new Promise((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(reader.result)
      reader.onerror=()=>reject(reader.error)
      reader.readAsDataURL(file)
    })
    return {url,peaks,duration:buffer.duration,file:file.name}
  } finally { await sound.close() }
}
const voices=new Set()
export function silence() {
  for (const a of voices) a.pause()
  voices.clear()
}
function play(asset,volume=1,rate=1) {
  if (!/^data:(?:audio\/[\w.+-]+|application\/octet-stream);base64,/i.test(asset?.url || '')) return
  const voice=new Audio(asset.url)
  voice.volume=Math.min(1,Math.max(0,volume))
  voice.playbackRate=rate
  voice.onended=()=>voices.delete(voice)
  voices.add(voice)
  voice.play().catch(()=>voices.delete(voice))
}
export function audioStep(s,previous,seconds,clip=s.animName,loop=s.loop,rate=s.playbackRate) {
  const audio=s.doc.studio?.sounds
  const anim=s.doc.animations[clip]
  if (!audio || !anim?.events || !(seconds>0)) return
  const duration=s.skel.animDuration(clip)
  for (const e of anim.events) {
    const time=e.time || 0
    const end=previous+seconds
    const offset=time>previous || previous===0 && time===0 ? time : loop && duration ? time+duration : Infinity
    if (offset<=end+1e-8) play(audio[e.name],e.volume ?? s.doc.events[e.name]?.volume ?? 1,rate)
  }
}

export function events(ctx) {
  const {body:p,s,doc,data,edit,change}=ctx
  const anim=doc.animations[s.animName]
  if (!anim) return el(p,'p','请先选择动画。')
  const items=anim.events || [], old=items[edit.event]
  el(p,'h3',old?'编辑事件':'新建事件')
  let r=row(p)
  const name=field(r,'事件',old?.name||'step')
  const time=field(r,'时间 / s',old?.time ?? s.time,{min:0})
  const volume=field(r,'音量',old?.volume ?? 1,{min:0,max:1})
  r=row(p)
  const payload={int:field(r,'整数',old?.int ?? 0,{step:1}),float:field(r,'浮点',old?.float ?? 0),string:field(r,'文本',old?.string || '')}
  el(p,'h4','音效 · 同名事件共享')
  const file=el(row(p),'input')
  file.type='file'
  file.accept='audio/*'
  const wave=el(p,'canvas')
  wave.width=640;wave.height=100
  const label=el(p,'p')
  let asset
  const draw=()=>{
    const g=wave.getContext('2d')
    g.clearRect(0,0,640,100)
    const item=asset || data.sounds?.[name.value]
    label.textContent=item ? item.file+' · '+item.duration.toFixed(2)+' s' : '可选择本机音频，音频随原生工程保存。'
    g.fillStyle='#80d3b3'
    item?.peaks?.forEach((v,i)=>g.fillRect(i*2,50-48*v,1.5,1+96*v))
  }
  file.onchange=async()=>{
    const f=file.files[0]
    if (!f) return
    save.disabled=true
    try {asset=await audioAsset(f);draw()}
    catch(e){asset=null;label.textContent=e.message}
    finally {save.disabled=false}
  }
  name.oninput=draw
  draw()
  r=row(p)
  const save=button(r,'保存事件',()=>{
    const entry={...old,...values(payload),name:nameOf(name),time:read(time),volume:read(volume)}
    change('事件',d=>{
      if (!Object.hasOwn(doc.events,entry.name)) doc.events[entry.name]={}
      if (asset) (d.sounds ||= {})[entry.name]=asset
      setItem(anim.events ||= [],edit.event,entry)
      anim.events.sort((a,b)=>(a.time||0)-(b.time||0))
    })
  },'sd-primary')
  button(r,'试听',()=>play(asset || data.sounds?.[name.value],read(volume)))
  button(r,'停止',silence)
  if (data.sounds) button(r,'解除音效',()=>change('解除音效',()=>delete data.sounds[name.value]))
  table(p,'事件',items,i=>(i.time||0).toFixed(3)+' s · '+i.name+'  '+(i.string||''),(_,i)=>change('删除事件',()=>items.splice(i,1)),(_,i)=>ctx.refresh({event:i}))
  ctx.cleanup=silence
}
