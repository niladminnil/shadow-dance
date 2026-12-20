// Shot-local seconds. At most two concurrent clips per actor, with an automatic
// dissolve over the intersection. The end of a clip is exclusive.
export function segmentIssue(list,duration,model) {
  if(!Array.isArray(list)||list.length>4096)return {code:'SEGMENTS_INVALID'}
  for(const [index,x] of list.entries()){
    const last=list[index-1],earlier=list[index-2]
    if(!x||![x.start,x.length,x.offset,x.speed].every(Number.isFinite)||x.start<0||x.offset<0||
      x.length<=0||x.start+x.length>duration+1e-8||x.speed<=0||typeof x.loop!=='boolean')
      return {code:'SEGMENT_RANGE',index}
    if(!Object.hasOwn(model.animations||{},x.clip))return {code:'SEGMENT_CLIP_MISSING',index,clip:x.clip}
    if((last&&(last.start>=x.start||last.start+last.length>=x.start+x.length))||
       (earlier&&earlier.start+earlier.length>x.start+1e-8))return {code:'SEGMENT_OVERLAP',index}
  }
}

export function layersAt(list,t,rig) {
  const layers=[]
  let end
  for(const item of list){
    if(item.start>t)break
    if(t>=item.start+item.length)continue
    const dt=(t-item.start)*item.speed+item.offset
    const duration=rig.animDuration(item.clip)
    const time=duration&&item.loop?dt%duration:Math.min(dt,duration||0)
    layers.push({name:item.clip,time,alpha:end==null?1:Math.min(1,(t-item.start)/(end-item.start))})
    end=item.start+item.length
  }
  return layers
}
