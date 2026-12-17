// Keep candidate tracks separate, even when the detector changes output order.
// No biometric identifiers. Matching uses projected torso movement, size and joints.
function descriptor(points,w,h){
  if(!Array.isArray(points)||points.length!==33||points.some(p=>!Array.isArray(p)||p.length!==3||
     !p.every(Number.isFinite)||Math.abs(p[0])>100||Math.abs(p[1])>100||p[2]<0||p[2]>1))
    throw Error('Invalid pose response')
  const xy=points.map(([x,y,v])=>v>=.35?[x*w,y*h]:null)
  const core=[11,12,23,24].map(i=>xy[i]).filter(Boolean)
  if(core.length<2)return
  const mean=k=>core.reduce((n,p)=>n+p[k],0)/core.length
  const x=mean(0),y=mean(1)
  const radius=Math.max(w*.01,...core.map(p=>Math.hypot(p[0]-x,p[1]-y)))
  return {x,y,points,xy,radius}
}

function cost(a,b,time){
  const {last,previous}=a
  const dt=time-last.time
  const extrapolate=previous?Math.min(1.4,dt/(last.time-previous.time)):0
  const dx=previous?last.x-previous.x:0,dy=previous?last.y-previous.y:0
  const dist=Math.hypot(last.x+dx*extrapolate-b.x,last.y+dy*extrapolate-b.y)/last.radius
  const size=Math.abs(Math.log(last.radius/b.radius))
  let shape=0,count=0
  for(const i of [0,11,12,13,14,23,24,25,26]){
    const p=last.xy[i],q=b.xy[i]
    if(!p||!q)continue
    shape+=Math.hypot((p[0]-last.x)/last.radius-(q[0]-b.x)/b.radius,
      (p[1]-last.y)/last.radius-(q[1]-b.y)/b.radius)
    count++
  }
  if(!count||size>.85||dist>1.35+dt*3.5)return Infinity
  return dist+size+.4*shape/count
}

export function videoTracks(samples,width,height,fps){
  const tracks=[]
  let active=[]
  for(let i=0;i<samples.length;i++){
    const {time,poses}=samples[i]
    if(!Number.isFinite(time)||time<0||i&&time<=samples[i-1].time||!Array.isArray(poses)||poses.length>3)
      throw Error('Invalid video sample')
    const candidates=poses.map(p=>descriptor(p,width,height)).filter(Boolean)
    active=active.filter(t=>time-t.last.time<=Math.max(.55,1.1/fps))
    const edges=[]
    for(const track of active)for(const item of candidates){
      const score=cost(track,item,time)
      if(Number.isFinite(score))edges.push({score,track,item})
    }
    const used=new Set()
    for(const {track,item} of edges.sort((a,b)=>a.score-b.score)){
      if(track.last.time===time||used.has(item))continue
      track.previous=track.last
      track.last={...item,time}
      track.hits.set(i,item.points)
      used.add(item)
    }
    for(const item of candidates)if(!used.has(item)){
      const t={last:{...item,time},first:i,hits:new Map([[i,item.points]])}
      active.push(t);tracks.push(t)
    }
  }
  return tracks.filter(t=>t.hits.size>=2)
    .sort((a,b)=>b.hits.size-a.hits.size||a.first-b.first)
    .map(({hits,first,last})=>{
      const start=samples[first].time,frames=[]
      for(let i=first;i<samples.length&&samples[i].time<=last.time;i++)
        frames.push({time:samples[i].time-start,points:hits.get(i)||Array(33).fill(null)})
      return {format:'shadow-dance-pose',version:1,width,height,fps,start,detected:hits.size,frames}
    })
}
