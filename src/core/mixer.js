import {clamp} from './math.js'
import {sceneLength} from './composition.js'

export const RATE=48000
export function mixDuration(data) {
  return Math.max(sceneLength(data.shots||[]),...(data.audioTracks||[]).map(t=>t.start+t.length),0)
}
export function validTrack(t) {
  return t && [t.start,t.length,t.trim,t.volume,t.pan,t.fadeIn,t.fadeOut,t.asset?.duration].every(Number.isFinite)
    && t.start>=0 && t.length>0 && t.trim>=0 && t.trim+t.length<=t.asset.duration+.001
    && t.volume>=0 && t.volume<=4 && Math.abs(t.pan)<=1 && t.fadeIn>=0 && t.fadeOut>=0
    && /^data:(audio\/[\w.+-]+|application\/octet-stream);base64,/i.test(t.asset.url)
}
export function renderTrack(output,source,t,rate=RATE) {
  const start=Math.round(t.start*rate),trim=Math.round(t.trim*rate)
  const count=Math.min(Math.round(t.length*rate),source[0].length-trim,output[0].length-start)
  for(let ch=0;ch<2;ch++){
    const gain=t.volume*Math.min(1,1+(ch?1:-1)*t.pan)
    const samples=source[ch]||source[0],target=output[ch]
    for(let i=0;i<count;i++) {
      const fade=Math.min(1,t.fadeIn?i/(rate*t.fadeIn):1,t.fadeOut?(count-1-i)/(rate*t.fadeOut):1)
      target[start+i]+=samples[trim+i]*gain*fade
    }
  }
}
export async function mix(data,duration=mixDuration(data)){
  if(!Number.isFinite(duration)||duration<=0||duration>600)throw new Error('混音时长应在 0 至 600 秒之间')
  const tracks=data.audioTracks||[]
  const solo=tracks.some(t=>t.solo && !t.muted)
  const count=Math.ceil(duration*RATE)
  const offline=new OfflineAudioContext(2,1,RATE)
  const buffer=offline.createBuffer(2,count,RATE)
  const channels=[buffer.getChannelData(0),buffer.getChannelData(1)]
  for(const t of tracks){
    if(t.muted || (solo && !t.solo) || t.start>=duration)continue
    if(!validTrack(t)) throw new Error('音轨或裁切范围无效 · '+t.name)
    const source=await offline.decodeAudioData(await (await fetch(t.asset.url)).arrayBuffer())
    renderTrack(channels,[source.getChannelData(0),source.numberOfChannels>1?source.getChannelData(1):null],t)
  }
  let peak=0
  for(const ch of channels) for(let i=0;i<count;i++) peak=Math.max(peak,Math.abs(ch[i]))
  if(peak>1) for(const ch of channels)for(let i=0;i<count;i++)ch[i]/=peak
  return {buffer,peak}
}
export function wav(buffer) {
  const bytes=new Uint8Array(44+buffer.length*4),v=new DataView(bytes.buffer)
  const u32=(i,n)=>v.setUint32(i,n,true),u16=(i,n)=>v.setUint16(i,n,true)
  const text=(i,s)=>bytes.set(new TextEncoder().encode(s),i)
  text(0,'RIFF');u32(4,bytes.length-8);text(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,2)
  u32(24,buffer.sampleRate);u32(28,buffer.sampleRate*4);u16(32,4);u16(34,16);text(36,'data');u32(40,bytes.length-44)
  for(let c=0;c<2;c++) {
    const values=buffer.getChannelData(c)
    for(let i=0;i<buffer.length;i++)v.setInt16(44+i*4+c*2,Math.round(clamp(values[i],-1,1)*32767),true)
  }
  return bytes
}

// RMS envelope for a mouth-opening control. A slower release softens the closing motion.
export function envelope(samples,rate,track,param,fps=24) {
  const step=Math.max(1,Math.round(rate/fps)),keys=[]
  const trim=Math.round(track.trim*rate),count=Math.round(track.length*rate)
  let previous=0
  for(let i=0;i<count;i+=step){
    let sum=0
    const end=Math.min(count,i+step)
    for(let j=i;j<end;j++)sum+=(samples[j+trim]||0)**2
    const energy=clamp((Math.sqrt(sum/(end-i))-.009)*5*track.volume,0,1)
    previous=Math.max(energy,previous*.55)
    keys.push({time:track.start+i/rate,value:param.min+(param.max-param.min)*previous})
  }
  keys.push({time:track.start+track.length,value:param.min})
  return keys
}
