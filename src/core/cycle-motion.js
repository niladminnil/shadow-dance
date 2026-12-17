import {parsePose} from '../editor/poses.js'

// A periodic Hermite curve represented by time/value Bezier control points.
// Absolute offsets are relative to the setup axes. Optional pose values supply the center.
export function cycleMotion(doc,{channels,pose,duration=2}) {
  if(!Number.isFinite(duration) || duration<.1 || duration>600 || !Array.isArray(channels) ||
     !channels.length || channels.length>512) throw Error('Expected 1–512 channels and 0.1–600 seconds')
  const names=new Set(doc.bones.map(b=>b.name)), bases=new Map()
  const bones=Object.create(null)
  if(pose) {
    const saved=parsePose(typeof pose==='string'?doc.studio?.poses?.find(p=>p.name===pose):pose)
    for (const b of saved.bones) {
      if (!names.has(b.name)) throw Error('Pose refers to missing bone '+b.name)
      bases.set(b.name,b)
      bones[b.name]={rotate:[{angle:b.rotation}],translate:[{x:b.x,y:b.y}],
        scale:[{x:b.scaleX,y:b.scaleY}],shear:[{x:b.shearX,y:b.shearY}]}
    }
  }
  const seen=new Set()
  for (const {bone,angle=0,x=0,y=0,phase=0,cycles=1} of channels) {
    if (!names.has(bone) || seen.has(bone) || !Number.isInteger(cycles) || cycles<1 || cycles>16 ||
        ![angle,x,y,phase].every(v=>Number.isFinite(v)&&Math.abs(v)<=10000) || !(angle || x || y))
      throw Error('Invalid or repeated cycle channel '+bone)
    seen.add(bone)
    const center=bases.get(bone)||{rotation:0,x:0,y:0}
    const count=cycles*8, dt=duration/count, omega=2*Math.PI*cycles/duration
    function keys(fields) {
      return Array.from({length:count+1},(_,i)=>{
        const t=i*dt, a=phase*Math.PI/180+(i%8)*Math.PI/4
        const key={time:i===count?duration:t}
        const handles=[]
        for (const [name,offset,amp] of fields) {
          const value=offset+amp*Math.sin(a)
          key[name]=value
          const next=a+Math.PI/4
          handles.push([t+dt/3,value+amp*Math.cos(a)*omega*dt/3,
            t+dt*2/3,offset+amp*(Math.sin(next)-Math.cos(next)*omega*dt/3)])
        }
        if(i<count) key.curveAbsolute=handles
        return key
      })
    }
    const tracks=bones[bone] ||= {}
    if(angle) tracks.rotate=keys([['angle',center.rotation,angle]])
    if(x || y) tracks.translate=keys([['x',center.x,x],['y',center.y,y]])
  }
  return {animation:{bones},report:{duration,channels:channels.length,bones:Object.keys(bones).length}}
}
