import { reduceMotionKeys } from './mocap.js'

// Only numeric, linear rotation and position curves have a provable bound here.
// Differences between two linear splines reach each channel's maximum at a knot.
// Keep the original objects in the cloned clip, including omitted defaults.
export function simplifyMotion(animation,{bone='',start=0,end=Infinity,tolerance=.25}={}){
  if(!Number.isFinite(tolerance)||tolerance<0||tolerance>10||!Number.isFinite(start)||start<0||
     !(Number.isFinite(end)||end===Infinity)||end<start)throw Error('Invalid key range or tolerance')
  const copy=structuredClone(animation)
  const report={rawKeys:0,keys:0,tracks:0,skipped:0,warnings:[]}
  for(const [name,tracks] of Object.entries(copy.bones||{})){
    if(bone && name!==bone)continue
    for(const [kind,keys] of Object.entries(tracks)){
      if(!Array.isArray(keys) || keys.length<3)continue
      const fields=kind==='rotate'?['angle']:kind==='translate'?['x','y']:/^translate[xyXY]$/.test(kind)?['value']:null
      const linear=fields && keys.every((key,i)=>{
        const time=key.time??0
        return Number.isFinite(time) && time>=0 && (!i || time>(keys[i-1].time??0)) &&
          Object.entries(key).every(([field,v])=>field==='time'||(field==='curve'&&(v==null||v==='linear'))||
            (fields.includes(field)&&Number.isFinite(v)))
      })
      if(!linear){report.skipped++;continue}
      const samples=keys.map(key=>({key,time:key.time??0,...Object.fromEntries(fields.map(f=>[f,key[f]??0]))}))
      const locked=samples.map(({time})=>time<=start||time>=end)
      // Preserve the two knots bordering a partial selection as well as the outside spans.
      const first=samples.findIndex(k=>k.time>=start)
      const last=samples.findLastIndex(k=>k.time<=end)
      if(first<0 || last-first<2)continue
      locked[first]=locked[last]=true
      const reduced=reduceMotionKeys(samples,fields,tolerance,locked)
      tracks[kind]=reduced.map(sample=>sample.key)
      report.rawKeys+=keys.length
      report.keys+=reduced.length
      if(reduced.length<keys.length)report.tracks++
    }
  }
  return {animation:copy,report}
}