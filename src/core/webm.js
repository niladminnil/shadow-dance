// Minimal WebM writer. IDs and units follow https://www.matroska.org/technical/elements.html
// Use audio and shot frame indices for the clock, independent of display and encoder speed.
import { sceneLength } from './composition.js'
import { mix,RATE } from './mixer.js'

const octets=(...n)=>new Uint8Array(n)
function uint(n,length=1) {
  if(!Number.isSafeInteger(n)||n<0)throw new Error('无效的 WebM 数值')
  while(n>=256**length)length++
  const out=new Uint8Array(length)
  for(let i=length-1;i>=0;i--){out[i]=n%256;n=Math.floor(n/256)}
  return out
}
function real(n){
  const b=new ArrayBuffer(8)
  new DataView(b).setFloat64(0,n)
  return new Uint8Array(b)
}
function element(id,...payload) {
  const data=new Blob(payload.map(d=>typeof d==='number'?uint(d):d))
  let n=1
  while(data.size>=128**n-1)n++
  return new Blob([uint(id),uint(128**n+data.size,n),data])
}
const E=element
function mux(frames,width,height,duration,fps,withSound,opusHead){
  const header=E(0x1a45dfa3,E(0x4286,1),E(0x42f7,1),E(0x42f2,4),E(0x42f3,8),E(0x4282,'webm'),E(0x4287,4),E(0x4285,2))
  const info=E(0x1549a966,E(0x2ad7b1,1000000),E(0x4489,real(duration*1000)),E(0x4d80,'Shadow Dance'),E(0x5741,'Shadow Dance'))
  const video=E(0xae,E(0xd7,1),E(0x73c5,1),E(0x83,1),E(0x86,'V_VP8'),E(0x23e383,Math.round(1e9/fps)),E(0xe0,E(0xb0,width),E(0xba,height)))
  const head=opusHead||octets(79,112,117,115,72,101,97,100,1,2,56,1,128,187,0,0,0,0,0)
  const delay=Math.round((head[10]+head[11]*256)/RATE*1e9)
  const audio=withSound?E(0xae,E(0xd7,2),E(0x73c5,2),E(0x83,2),E(0x86,'A_OPUS'),E(0x63a2,head),E(0x56aa,delay),E(0x56bb,80000000),E(0xe1,E(0xb5,real(RATE)),E(0x9f,2))):''
  const tracks=E(0x1654ae6b,video,audio)
  frames.sort((a,b)=>a.t-b.t||a.id-b.id)
  const lastSound=frames.findLast(f=>f.id===2)
  const excess=Math.max(0,Math.round((frames.filter(f=>f.id===2).length*.02-duration)*1e9)-delay)
  let start=0,blocks=[],offset=info.size+tracks.size
  const body=[info,tracks],cues=[]
  const flush=()=>{
    if(!blocks.length)return
    const cluster=E(0x1f43b675,E(0xe7,start),...blocks)
    cues.push(E(0xbb,E(0xb3,start),E(0xb7,E(0xf7,1),E(0xf1,offset))))
    body.push(cluster)
    offset+=cluster.size
    blocks=[]
  }
  for(const f of frames) {
    if(f.key && f.id===1){flush();start=f.t}
    const t=f.t-start
    if(t<0 || t>32767)throw new Error('WebM 时间戳无效')
    if(f===lastSound && excess) blocks.push(E(0xa0,E(0xa1,octets(130,t>>8,t&255,0),f.bytes),E(0x75a2,uint(excess,8))))
    else blocks.push(E(0xa3,octets(128+f.id,t>>8,t&255,f.key?128:0),f.bytes))
  }
  flush()
  return new Blob([header,E(0x18538067,...body,E(0x1c53bb6b,...cues))],{type:'video/webm'})
}

export async function exportMovie(data,compositor,progress=()=>{}) {
  if(!globalThis.VideoEncoder)throw new Error('当前环境未提供 WebCodecs，请选择 PNG 序列')
  const duration=sceneLength(data.shots), fps=data.fps||24, width=data.width||960
  const height=Math.round(width*9/16)
  if(!Number.isFinite(duration)||duration<=0||duration>600 || ![480,960,1280,1920].includes(width)||!(fps>=1&&fps<=120))throw new Error('请检查分辨率与帧率，单次最多输出 600 秒')
  const frames=[],count=Math.ceil(duration*fps)
  const sound=!!data.audioTracks?.length
  let bytes=0,problem,opusHead,initial
  const receive=id=>(chunk,metadata)=>{
    bytes+=chunk.byteLength
    if(bytes>512*1024*1024){problem=new Error('成片过大，请缩短镜头或降低分辨率');return}
    const payload=new Uint8Array(chunk.byteLength)
    chunk.copyTo(payload)
    if(id===2){
      initial??=chunk.timestamp
      if(metadata?.decoderConfig?.description)opusHead=new Uint8Array(metadata.decoderConfig.description)
    }
    frames.push({id,t:Math.max(0,Math.round((chunk.timestamp-(id===2?initial:0))/1000)),key:chunk.type==='key',bytes:payload})
  }
  const fail=e=>{problem=e}
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const video=new VideoEncoder({output:receive(1),error:fail})
  let audio
  try{
    video.configure({codec:'vp8',width,height,bitrate:Math.max(1800000,Math.min(20000000,width*height*fps*.18)),framerate:fps})
    if(sound) {
      if(!globalThis.AudioEncoder)throw new Error('当前环境不支持声音编码，请选择 PNG + WAV')
      const {buffer}=await mix(data,duration)
      audio=new AudioEncoder({output:receive(2),error:fail})
      audio.configure({codec:'opus',numberOfChannels:2,sampleRate:RATE,bitrate:128000})
      for(let i=0;i<buffer.length;i+=960){
        const samples=new Float32Array(1920)
        for(let c=0;c<2;c++) samples.set(buffer.getChannelData(c).subarray(i,i+960),960*c)
        const part=new AudioData({format:'f32-planar',sampleRate:RATE,numberOfFrames:960,numberOfChannels:2,timestamp:Math.round(i/RATE*1e6),data:samples})
        try{audio.encode(part)}finally{part.close()}
        while(audio.encodeQueueSize>128 && !problem)await new Promise(r=>setTimeout(r,2))
        if(problem)throw problem
      }
      await audio.flush()
    }
    for(let i=0;i<count;i++){
      if(progress(i,count)===false)throw new DOMException('已取消导出','AbortError')
      compositor.frame(data.shots,i/fps,canvas)
      const start=Math.round(i*1e6/fps)
      const frame=new VideoFrame(canvas,{timestamp:start,duration:Math.round((i+1)*1e6/fps)-start,alpha:'discard'})
      try{video.encode(frame,{keyFrame:i%Math.max(1,Math.round(fps))===0})}finally{frame.close()}
      while(video.encodeQueueSize>6 && !problem)await new Promise(r=>setTimeout(r,2))
      if(problem)throw problem
    }
    await video.flush()
    if(problem)throw problem
    if(frames.filter(f=>f.id===1).length!==count || sound && !frames.some(f=>f.id===2))throw new Error('编码不完整')
    return {blob:mux(frames,width,height,duration,fps,sound,opusHead)}
  } finally {
    if(video.state!=='closed')video.close()
    if(audio && audio.state!=='closed')audio.close()
  }
}
