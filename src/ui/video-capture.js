import {createTranslator} from '../i18n/index.js'
import {videoMessages} from '../i18n/video.js'
import {videoTracks} from '../core/video-tracks.js'
import {button,field,row,el,read} from './studio-form.js'

const t=createTranslator(videoMessages)
const limit=7200
const edges=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]]
function wait(video,event,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const clean=()=>{
      clearTimeout(timer)
      video.removeEventListener(event,ready)
      video.removeEventListener('error',fail)
      signal.removeEventListener('abort',fail)
    }
    const ready=()=>{clean();resolve()}
    const fail=()=>{clean();reject(signal.reason||Error(t('当前浏览器无法解码该视频')))}
    const timer=setTimeout(fail,15000)
    signal.addEventListener('abort',fail,{once:true})
    video.addEventListener('error',fail,{once:true})
    video.addEventListener(event,ready,{once:true})
  })
}
async function seek(video,time,signal){
  signal.throwIfAborted()
  if(time===video.currentTime&&video.readyState>=2&&!video.seeking)return
  const done=wait(video,'seeked',signal)
  video.currentTime=time
  await done
}
function bridge(code,signal){
  const parts=/^([1-9][0-9]{3,4}):([a-zA-Z0-9_-]{32})$/.exec(code.trim())
  const message=t('请检查本机连接码或重启推理程序')
  if(!parts||Number(parts[1])>65535)throw Error(message)
  return async (bytes,width,height)=>{
    const headers={Authorization:'Bearer '+parts[2]}
    if(bytes){
      headers['X-Pose-Size']=width+'x'+height
      headers['Content-Type']='application/octet-stream'
    }
    try{
      const res=await fetch('http://127.0.0.1:'+parts[1]+(bytes?'/frame':'/ready'),{
        method:'POST',headers,body:bytes,signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
        redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
      if(!res.ok)throw Error(message)
      const data=await res.json()
      if(!bytes&&data.protocol!=='shadow-pose-1')throw Error(message)
      return data.poses
    }catch{throw signal.reason||Error(message)}
  }
}

function drawOverlay(view,selected,time,minVisibility){
  const c=view.getContext('2d'),w=view.width,h=view.height
  c.clearRect(0,0,w,h)
  const {frames,fps}=selected
  const f=frames[Math.max(0,Math.min(frames.length-1,Math.round(time*fps)))]
  if(!f)return
  const points=f.points.map(p=>p&&p[2]>=minVisibility?[p[0]*w,p[1]*h]:null)
  c.lineWidth=2.5
  c.strokeStyle='#48ffe1'
  c.beginPath()
  for(const [a,b] of edges)if(points[a]&&points[b]){c.moveTo(...points[a]);c.lineTo(...points[b])}
  c.stroke()
  c.fillStyle='#fede82'
  for(const p of points)if(p){c.beginPath();c.arc(...p,3.8,0,2*Math.PI);c.fill()}
  view.dataset.sample=f.time
}

export function videoCapture(ctx,container,{clear,accept,visibility}){
  const wrap=el(container,'div')
  el(wrap,'p',t('仅向手动启动的本机推理程序发送解码帧。也可直接导入跟踪文件。'))
  const details=el(wrap,'details')
  details.open=true
  el(details,'summary',t('本地视频'))
  el(details,'p',t('启动后粘贴连接码，模型需自行提供。'))
  const hint=el(details,'code','python tools/pose_bridge.py --model pose_landmarker_full.task')
  hint.style.overflowWrap='anywhere'
  const line=row(details)
  const code=field(line,t('本机连接码'),'')
  code.type='password'
  code.autocomplete='off'
  code.spellcheck=false
  const picker=el(line,'input')
  picker.type='file';picker.accept='video/*';picker.hidden=true
  button(line,t('选择视频'),()=>picker.click())
  const label=el(details,'div','','sd-name')
  const stage=el(details,'div')
  stage.hidden=true
  const holder=el(stage,'div')
  Object.assign(holder.style,{position:'relative',margin:'4px auto',background:'#151621'})
  const video=el(holder,'video')
  video.muted=true;video.playsInline=true;video.preload='auto'
  Object.assign(video.style,{display:'block',width:'100%'})
  const overlay=el(holder,'canvas')
  overlay.className='sd-pose-overlay'
  Object.assign(overlay.style,{position:'absolute',inset:'0',width:'100%',height:'100%',background:'none',pointerEvents:'none'})
  const controls=row(stage)
  const start=field(controls,t('起始秒'),0,{min:0})
  const end=field(controls,t('结束秒'),1,{min:0})
  const fps=field(controls,t('采样帧率'),12,{min:1,max:60,step:1})
  const actions=row(stage)
  const run=button(actions,t('提取动作'),extract,'sd-primary')
  const cancel=button(actions,t('停止提取'),()=>job?.abort())
  cancel.disabled=true
  const progress=el(actions,'progress')
  progress.hidden=true
  progress.style.maxWidth='120px'
  const counts=el(actions,'output')
  const parts=el(stage,'div')
  parts.hidden=true
  const chooser=field(row(parts),t('跟踪片段'),'',[])
  el(parts,'p',t('独立片段按连续性分组，请确认人物一致。'))
  button(row(parts),t('保存跟踪文件'),()=>{
    if(!selected)return
    const a=document.createElement('a')
    const url=URL.createObjectURL(new Blob([JSON.stringify(selected)],{type:'application/json'}))
    a.href=url;a.download='track-'+(chooser.selectedIndex+1)+'.pose.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  })
  let url,job,tracks=[],selected,name,lastTime=-1
  function dispose(){
    job?.abort()
    job=null
    if(url){
      video.pause()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
    selected=null;tracks=[];url=null
    delete counts.dataset.tracks
    delete counts.dataset.detected
    delete overlay.dataset.sample
    stage.hidden=true
    parts.hidden=true
    wheel(false)
    counts.textContent=label.textContent=''
  }
  function wheel(busy){
    run.disabled=busy;cancel.disabled=!busy
    for(const input of [start,end,fps,chooser,code])input.disabled=busy
    progress.hidden=!busy
  }
  function preview(){
    lastTime=-1
    selected=tracks[chooser.selectedIndex]
    if(!selected)return
    video.currentTime=selected.start
    ctx.play=false
    accept(selected,name+' · '+(chooser.selectedIndex+1))
  }
  chooser.onchange=()=>{
    try{preview()}catch(error){ctx.status.textContent=error.message}
  }
  function resetTrack(){
    clear()
    selected=null;tracks=[];parts.hidden=true
    counts.textContent=''
    delete counts.dataset.tracks
    delete counts.dataset.detected
    delete overlay.dataset.sample
    overlay.getContext('2d').clearRect(0,0,overlay.width,overlay.height)
  }
  for(const input of [start,end,fps])input.addEventListener('input',()=>{
    resetTrack()
    if(input===start&&Number.isFinite(start.valueAsNumber)&&start.validity.valid)video.currentTime=start.valueAsNumber
  })
  // Video controls have their own invalidation rules. Never reset a valid JSON
  // preview just because a user pasted a helper code or toggled a details element.
  wrap.addEventListener('input',e=>e.stopPropagation())
  picker.onchange=async()=>{
    const file=picker.files[0]
    if(!file)return
    picker.value=''
    dispose()
    resetTrack()
    const loading=job=new AbortController()
    name=file.name
    url=URL.createObjectURL(file)
    label.textContent=name
    try{
      const ready=wait(video,'loadeddata',loading.signal)
      video.src=url
      await ready
      loading.signal.throwIfAborted()
      const {videoWidth:w,videoHeight:h,duration}=video
      if(!w||!h||Math.max(w,h)>4096||w*h>4096*2160||!Number.isFinite(duration)||duration<=0)
        throw Error(t('当前浏览器无法解码该视频'))
      start.max=end.max=duration
      start.value=0;end.value=duration
      holder.style.maxWidth=Math.max(100,Math.round(w/h*220))+'px'
      overlay.width=w;overlay.height=h
      stage.hidden=false
    }catch(error){
      if(loading===job){dispose();ctx.status.textContent=error.message}
    }finally{if(loading===job)job=null}
  }
  async function extract(){
    if(job||!url)return
    const rate=read(fps),from=read(start),to=read(end),count=Math.ceil((to-from)*rate-1e-9)
    if(count<2||count>limit)throw Error(t('采样区间无效或超过 7200 帧'))
    resetTrack()
    const task=job=new AbortController(),signal=task.signal
    wheel(true)
    progress.max=count;progress.value=0
    try{
      const send=bridge(code.value,signal)
      await send()
      const c=document.createElement('canvas')
      const w=c.width=video.videoWidth,h=c.height=video.videoHeight
      const pixels=c.getContext('2d',{willReadFrequently:true})
      const samples=[]
      for(let i=0;i<count;i++){
        const time=from+i/rate
        await seek(video,time,signal)
        if(video.videoWidth!==w||video.videoHeight!==h)throw Error(t('当前浏览器无法解码该视频'))
        pixels.drawImage(video,0,0)
        const poses=await send(pixels.getImageData(0,0,w,h).data,w,h)
        signal.throwIfAborted()
        samples.push({time,poses})
        progress.value=i+1
        counts.textContent=(i+1)+' / '+count
      }
      tracks=videoTracks(samples,w,h,rate)
      if(!tracks.length)throw Error(t('未检测到连续人体，请换片段或提高采样率'))
      chooser.replaceChildren(...tracks.map(({start,frames,detected},i)=>new Option(
        (i+1)+' · '+start.toFixed(2)+' – '+(start+frames.at(-1).time).toFixed(2)+' s · '+detected+'/'+frames.length,i)))
      counts.dataset.tracks=tracks.length
      counts.dataset.detected=samples.filter(s=>s.poses.length).length
      parts.hidden=false
      preview()
    }catch(err){
      if(job===task){
        if(signal.aborted)counts.textContent=t('已停止提取')
        else ctx.status.textContent=err.message
      }
    }finally{
      if(job===task){job=null;wheel(false)}
    }
  }
  const previous=ctx.onFrame
  ctx.onFrame=()=>{
    previous?.()
    if(!selected||!ctx.previewName||job)return
    const time=ctx.time
    const expected=Math.min(selected.start+time,video.duration)
    if((!video.seeking||!ctx.play)&&Math.abs(video.currentTime-expected)>.0005)video.currentTime=expected
    if(time===lastTime)return
    lastTime=time
    drawOverlay(overlay,selected,time,visibility.valueAsNumber)
  }
  const cleanup=ctx.cleanup
  ctx.cleanup=()=>{dispose();code.value='';cleanup?.()}
  return {dispose}
}
