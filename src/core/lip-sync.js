// Discrete mouth attachments for a trimmed audio track. One of the optional
// mouth shapes can be dedicated to sibilant/high-frequency sounds.
import {mix,validTrack} from './mixer.js'
import {timedMouthKeys} from './phoneme-track.js'

// Listing options must not resolve linked meshes or write __name into the source document.
export function hasMouthAttachment(skel,slot,name){
  return typeof name==='string'&&!!name&&skel.skinLookupOrder.some(skin=>{
    const group=skel.skins.get(skin)?.get(slot)
    return group&&Object.hasOwn(group,name)&&!!group[name]
  })
}

export function mouthKeys(buffer,track,{closed,open,half,teeth,fps=24}) {
  if (!closed || !open || closed===open || !(fps>=8 && fps<=120) || !Number.isFinite(fps))
    throw Error('Select distinct closed/open attachments and 8–120 fps')
  const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i))
  const levels=[]
  for(let i=0;i<track.length*fps;i++) {
    let sum=0,high=0,count=0
    const a=Math.round((track.start+i/fps)*buffer.sampleRate)
    const b=Math.min(buffer.length,Math.round((track.start+Math.min(track.length,(i+1)/fps))*buffer.sampleRate))
    for(const data of channels) for(let j=a;j<b;j++) {
      const v=data[j]
      sum+=v*v
      if(j>a) high+=(v-data[j-1])**2
      count++
    }
    levels.push({rms:Math.sqrt(sum/Math.max(1,count)),brightness:high/Math.max(1e-9,sum)})
  }
  const sorted=levels.map(x=>x.rms).sort((a,b)=>a-b)
  const reference=Math.max(.02,sorted[Math.floor(sorted.length*.95)]||0)
  const keys=[]
  let envelope=0
  for(const [i,{rms,brightness}] of levels.entries()) {
    envelope=Math.max(rms/reference,envelope*.42)
    const name=rms<.002 || envelope<.12 ? closed :
      teeth && brightness>.27 ? teeth : half && envelope<.56 ? half : open
    if(keys.at(-1)?.name!==name) keys.push({time:track.start+i/fps,name})
  }
  keys.push({time:track.start+track.length,name:closed})
  return keys
}

export async function planMouth(state,options) {
  const {track,slot,anim=state.animName,replace=false}=options
  const clip=state.doc.animations[anim]
  const source=state.doc.studio?.audioTracks?.[track]
  const target=state.skel.slotByName.get(slot)
  if(!Number.isInteger(track) || !validTrack(source) || source.muted || !target ||
     !Object.hasOwn(state.doc.animations,anim)) throw Error('Select an animation, an audible track and a mouth slot')
  for(const key of ['closed','open','half','teeth']) {
    if(options[key] && !hasMouthAttachment(state.skel,slot,options[key])) throw Error('Missing attachment '+options[key])
  }
  const end=source.start+source.length
  const current=clip.slots?.[slot]?.attachment || []
  const keep=current.filter(k=>(k.time??0)<source.start || (k.time??0)>end)
  if(keep.length!==current.length && !replace) throw Error('Mouth keys already exist in this interval')
  const revision=state.revision
  let keys
  if(options.cues!==undefined){
    keys=timedMouthKeys(options.cues,source,options)
    for(const name of new Set(keys.map(k=>k.name))){
      if(!hasMouthAttachment(state.skel,slot,name))throw Error('Missing attachment '+name)
    }
  }else{
    const {buffer}=await mix({audioTracks:[source]},end)
    keys=mouthKeys(buffer,source,options)
  }
  if(revision!==state.revision || state.doc.animations[anim]!==clip) throw Error('Project changed during audio analysis')
  const combined=keep.concat(keys).sort((a,b)=>(a.time??0)-(b.time??0))
  return {report:{anim,slot,keys:keys.length,replaced:current.length-keep.length},apply(){
    if(revision!==state.revision || state.doc.animations[anim]!==clip) throw Error('Project changed during audio analysis')
    clip.slots ||= {}
    if (!Object.hasOwn(clip.slots,slot)) Object.defineProperty(clip.slots,slot,{value:{},writable:true,enumerable:true,configurable:true})
    clip.slots[slot].attachment=combined
  }}
}
