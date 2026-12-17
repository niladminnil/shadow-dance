// World-space *changes* are transferred, so the first tracked pose is the calibration pose.
// Parent transforms are solved in the target rig, not subtracted as Euler angles.
import { Skeleton } from './skeleton.js'
import { normalizeAngle, DEG, RAD } from './math.js'

export const motionRoles = {
  hips:[23,24], spine:[[23,24],[11,12]], head:[[11,12],0],
  leftUpperArm:[11,13], leftForearm:[13,15], leftHand:[15,19],
  rightUpperArm:[12,14], rightForearm:[14,16], rightHand:[16,20],
  leftThigh:[23,25], leftShin:[25,27], leftFoot:[29,31],
  rightThigh:[24,26], rightShin:[26,28], rightFoot:[30,32],
}

export function guessMotionMapping(doc) {
  const pairs=[],used=new Set()
  for (const {name} of doc.bones) {
    const label=name.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[-_.:]/g,' ')
    const side=/左|\b(left|near|front|l)\b/.test(label)?'left':/右|\b(right|far|back|r)\b/.test(label)?'right':''
    const part=[
      ['Forearm',/小臂|前臂|fore ?arm|lower ?arm|elbow/],['UpperArm',/大臂|上臂|upper ?arm|\barm\b/],
      ['Hand',/手掌|手腕|\b(hand|wrist)\b/],['Thigh',/大腿|thigh|upper ?leg/],
      ['Shin',/小腿|shin|lower ?leg|calf/],['Foot',/脚|足|\b(foot|ankle)\b/],
    ].find(([,pattern])=>pattern.test(label))?.[0]
    const role=part ? side && side+part : /骨盆|胯|\b(hips?|pelvis)\b/.test(label)?'hips':
      /躯干|身体|脊柱|\b(torso|spine|body)\b/.test(label)?'spine':/头部|\bhead\b/.test(label)?'head':''
    if (role && !used.has(role)) {pairs.push([name,role]);used.add(role)}
  }
  return Object.fromEntries(pairs)
}

function bound(v,max,min=0) {
  if (!Number.isFinite(v) || v<min || v>max) throw Error('Invalid motion value '+String(v))
  return v
}

function decode({width,height,frames,format,version},min,mirror) {
  bound(width,1e6,1);bound(height,1e6,1)
  if (format && (!['shadow-dance-pose','openbone-pose-track'].includes(format) || version!==1)) throw Error('Unsupported capture format')
  if (!Array.isArray(frames) || frames.length<2 || frames.length>7200) throw Error('Expected 2–7200 pose frames')
  const times=[], points=[]
  for (const frame of frames) {
    const time=bound(frame.time,86400)
    if (time<=times.at(-1)) throw Error('Pose timestamps must increase')
    times.push(time)
    const src=frame.landmarks??frame.points
    if (!Array.isArray(src) || src.length!==33) throw Error('Expected 33 landmarks per frame')
    points.push(Array.from({length:33},(_,i)=>{
      const p=src[mirror && i ? i+(i%2?1:-1) : i]
      if (p===null)return null
      const [x,y,v]=Array.isArray(p)?p:[p.x,p.y,p.visibility]
      if (bound(v??1,1)<min)return null
      return [(mirror?-1:1)*bound(x,100,-100)*width,-bound(y,100,-100)*height]
    }))
  }
  return {points,times:times.map(t=>t-times[0])}
}

function center(a,b) {
  return a&&b ? [(a[0]+b[0])/2,(a[1]+b[1])/2] : null
}
function read(frame,id){
  return Array.isArray(id)?center(frame[id[0]],frame[id[1]]):frame[id]
}
function invert(m,x,y) {
  if (!m)return [x,y]
  const det=m.a*m.d-m.b*m.c
  if (Math.abs(det)<1e-9)throw Error('Cannot retarget through a zero-scale parent')
  return [(m.d*x-m.b*y)/det,(m.a*y-m.c*x)/det]
}

// Centered temporal kernel, bounded both in time and in samples. No phase delay at constant speed.
function filtered(values,times,amount) {
  let last=values.find(v=>v!=null)
  const filled=values.map(v=>last=v??last)
  if (!amount)return filled
  const radius=amount*.15
  return filled.map((v,i)=>{
    let weight=1,total=v
    for(let j=Math.max(0,i-6);j<=Math.min(i+6,filled.length-1);j++){
      if(j===i)continue
      const w=Math.max(0,1-Math.abs(times[i]-times[j])/radius)
      weight+=w;total+=w*filled[j]
    }
    return total/weight
  })
}

// Split at the largest sample error. Endpoints, contact frames and block boundaries are mandatory.
export function reduceMotionKeys(keys,fields,tolerance,locked=[]) {
  if (!tolerance || keys.length<3)return keys
  const keep=new Uint8Array(keys.length),todo=[]
  let from=0
  keep[0]=1
  for(let i=1;i<keys.length;i++)if(locked[i] || i===keys.length-1 || i-from===256){
    keep[i]=1;todo.push([from,i]);from=i
  }
  while(todo.length){
    const [l,r]=todo.pop(),a=keys[l],b=keys[r]
    let worst=tolerance,split=-1
    for(let i=l+1;i<r;i++){
      const t=(keys[i].time-a.time)/(b.time-a.time)
      for(const field of fields){
        const error=Math.abs(keys[i][field]-a[field]-(b[field]-a[field])*t)
        if(error>worst){split=i;worst=error}
      }
    }
    if(split!==-1){keep[split]=1;todo.push([l,split],[split,r])}
  }
  // Revisit redundant split points, especially near adjacent peaks. A removal must
  // still satisfy the same per-channel bound against *all* original samples.
  let left=0
  for(let mid=1;mid<keys.length-1;mid++)if(keep[mid]){
    let right=mid+1
    while(!keep[right])right++
    let valid=!locked[mid] && right-left<=256
    const a=keys[left],b=keys[right]
    for(let j=left+1;valid && j<right;j++){
      const t=(keys[j].time-a.time)/(b.time-a.time)
      valid=fields.every(f=>Math.abs(keys[j][f]-a[f]-t*(b[f]-a[f]))<=tolerance)
    }
    if(valid)keep[mid]=0
    else left=mid
  }
  return keys.filter((_,i)=>keep[i])
}

export function repairOcclusion(points,times){
  let repaired=0
  for(let j=0;j<33;j++){
    let from=-1
    for(let i=0;i<points.length;i++){
      const next=points[i][j]
      if(!next)continue
      if(from>=0&&from<i-1&&times[i]-times[from]<=.35){
        const prev=points[from][j]
        for(let k=from+1;k<i;k++){
          const t=(times[k]-times[from])/(times[i]-times[from])
          points[k][j]=prev.map((v,d)=>v+(next[d]-v)*t)
          repaired++
        }
      }
      from=i
    }
  }
  return repaired
}

function contacts(points,times,id,bodySize,robust) {
  const heights=points.map(f=>f[id]?.[1]).filter(Number.isFinite).sort((a,b)=>a-b)
  // An isolated ankle below the ground should not invalidate all stationary samples.
  const floor=heights[robust?Math.floor(heights.length*.05):0]??Infinity
  const active=[]
  for(let i=1;i<times.length;i++){
    const a=points[i-1][id],b=points[i][id]
    if(a && b && (!robust||times[i]-times[i-1]<=.35&&Math.min(a[1],b[1])>=floor-bodySize*.1) &&
       Math.max(a[1],b[1])-floor<bodySize*.1 &&
       Math.hypot(b[0]-a[0],b[1]-a[1])<=bodySize*.35*(times[i]-times[i-1]))active[i-1]=active[i]=true
  }
  return active
}

export function retargetMotion(doc,capture,options={}) {
  const {mapping=guessMotionMapping(doc),smoothing=.5,minVisibility=.5,tolerance=.25,
    rootMotion=true,mirror=false,lockFeet=false,repairGaps=false}=options
  bound(smoothing,1);bound(minVisibility,1);bound(tolerance,10)
  if(![rootMotion,mirror,lockFeet,repairGaps].every(v=>typeof v==='boolean'))throw Error('Invalid motion option')
  const {points,times}=decode(capture,minVisibility,mirror)
  const repaired=repairGaps?repairOcclusion(points,times):0
  const rig=new Skeleton({bones:doc.bones})
  const targets=new Map(),warnings=[],mapped=[],used=new Set()
  if(!mapping || typeof mapping!=='object' || Array.isArray(mapping))throw Error('Invalid bone mapping')
  const lengths=points.map(f=>{
    const a=read(f,[23,24]),b=read(f,[11,12])
    return a&&b?Math.hypot(b[0]-a[0],b[1]-a[1]):0
  }).filter(n=>n>1e-6).sort((a,b)=>a-b)
  const torso=lengths[Math.floor(lengths.length/2)]
  for(const [name,role] of Object.entries(mapping)){
    const bone=rig.boneByName.get(name)
    if(!bone || !Object.hasOwn(motionRoles,role) || used.has(role))throw Error('Invalid or duplicate mapping '+name+' / '+role)
    used.add(role)
    if(role==='hips' && !rootMotion)continue
    const [from,to]=motionRoles[role]
    let previous
    const signal=points.map(f=>{
      const a=read(f,from),b=read(f,to)
      if(!a || !b)return null
      if(role==='hips')return center(a,b)
      const x=b[0]-a[0],y=b[1]-a[1]
      if(Math.hypot(x,y)<1e-6)return null
      const angle=Math.atan2(y,x)*RAD
      return previous=previous==null?angle:previous+normalizeAngle(angle-previous)
    })
    const missing=signal.filter(v=>v==null).length
    if(missing)warnings.push(name+' · '+missing+'/'+times.length+' unavailable')
    if(times.length-missing<2)continue
    const target={bone,role,keys:[],setup:{...bone.world}}
    if(role==='hips'){
      target.x=filtered(signal.map(p=>p?.[0]),times,smoothing)
      target.y=filtered(signal.map(p=>p?.[1]),times,smoothing)
    } else {
      if(!['normal','onlytranslation'].includes(bone.transform))throw Error('Unsupported inheritance '+name)
      target.angle=filtered(signal,times,smoothing)
    }
    targets.set(bone,target);mapped.push([name,role])
  }
  if(!targets.size)throw Error('No usable motion tracks. Check mapping and visibility.')
  const list=[...targets.values()],hips=list.find(t=>t.role==='hips')
  const arms=list.filter(t=>t.role.endsWith('UpperArm'))
  const shoulder=arms.length===2?center(...arms.map(({setup:w})=>[w.x,w.y])):null
  const span=hips&&shoulder?Math.hypot(shoulder[0]-hips.setup.x,shoulder[1]-hips.setup.y):0
  const scale=bound(options.scale??(span&&torso?span/torso:1),1e6,1e-9)
  if(hips && !options.scale && !(span && torso))warnings.push('Root scale 1 unit/px. Check scale.')
  if(doc.ik?.length || doc.transform?.length || doc.path?.length || doc.physics?.length || doc.studio?.drivers?.length)
    warnings.push('Rig constraints or drivers may alter playback.')
  const feet=[]
  if(lockFeet){
    if(!hips || !torso)throw Error('Foot lock needs root motion, hips and visible shoulders')
    for(const t of list.filter(t=>t.role.endsWith('Foot'))){
      let parent=t.bone.parent
      while(parent && parent!==hips.bone)parent=parent.parent
      if(parent)feet.push({bone:t.bone,contact:contacts(points,times,t.role==='leftFoot'?27:28,torso,repairGaps)})
    }
    if(!feet.length)throw Error('Map a visible foot below the hips to enable foot lock')
  }
  let support,anchor
  const locked=[]
  // Update the ancestry needed by the mapping. Props, slots and unused branches are not evaluated.
  const ancestors=new Set()
  for(const {bone} of list)for(let b=bone;b;b=b.parent)ancestors.add(b)
  const order=rig.updateOrder.map(i=>rig.bones[i]).filter(b=>ancestors.has(b))
  for(const [i,time] of times.entries()){
    for(const b of order){
      const m=b.parent?.world,track=targets.get(b)
      if(track===hips && hips){
        const [x,y]=invert(m,(hips.x[i]-hips.x[0])*scale,(hips.y[i]-hips.y[0])*scale)
        b.pose.x=b.setup.x+x;b.pose.y=b.setup.y+y
        hips.keys.push({time,x,y})
      } else if(track){
        const delta=(track.angle[i]-track.angle[0])*DEG,c=Math.cos(delta),s=Math.sin(delta)
        const {a,c:y}=track.setup
        const [x1,y1]=invert(b.transform==='onlytranslation'?null:m,a*c-y*s,a*s+y*c)
        if(Math.hypot(x1,y1)<1e-9)throw Error('Cannot retarget a zero-scale bone '+b.name)
        const current=Math.atan2(y1,x1)*RAD-b.setup.shearX-b.setup.rotation-(b.setup.scaleX<0?180:0)
        const prior=track.keys.at(-1)?.angle??0
        const angle=prior+normalizeAngle(current-prior)
        b.pose.rotation=b.setup.rotation+angle
        track.keys.push({time,angle})
      }
      rig.updateBoneWorld(b)
    }
    // Keep a single support foot stable. Correct the hips, never detach a foot from its shin.
    const next=support?.contact[i]?support:feet.find(f=>f.contact[i])
    if(next){
      const p=next.bone.world
      if(next!==support)anchor={x:p.x,y:p.y}
      const [dx,dy]=invert(hips.bone.parent?.world,anchor.x-p.x,anchor.y-p.y)
      hips.keys[i].x+=dx;hips.keys[i].y+=dy
      locked[i]=true
    }
    support=next
  }
  const lockedFrames=locked.filter(Boolean).length
  if(lockFeet && !lockedFrames)warnings.push('No stationary ankle detected.')
  let keys=0
  const bones=Object.fromEntries(list.map(track=>{
    const pair=track===hips,fields=pair?['x','y']:['angle']
    const out=reduceMotionKeys(track.keys,fields,tolerance,locked)
    keys+=out.length
    return [track.bone.name,{[pair?'translate':'rotate']:out}]
  }))
  return {animation:{bones},report:{frames:times.length,duration:times.at(-1),keys,rawKeys:list.length*times.length,
    mapping:Object.fromEntries(mapped),scale,lockedFrames,...(repairGaps?{repaired}:{}),warnings}}
}
