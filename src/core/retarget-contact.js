// Opt-in world-space pass. Never mutates the source or target document.
import { Skeleton } from './skeleton.js'
import { animationDuration } from './spine.js'

const rad = Math.PI/180
const angle = m => Math.atan2(m.c,m.a)/rad
const wrap = x => ((x+180)%360+360)%360-180
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)
const point = b => ({x:b.world.x,y:b.world.y})
function check(condition,reason) {
  if (!condition) throw Error('重定向 · '+reason)
}
function stats(errors) {
  let sum=0, max=0
  for (const e of errors) {
    check(Number.isFinite(e),'误差计算无效')
    sum+=e*e
    max=Math.max(max,e)
  }
  return {rms:Math.sqrt(sum/(errors.length||1)),max}
}

function sampleTimes(source,target,animation,options) {
  const fps=options.sampleFps ?? 30
  const duration=animationDuration(animation,true)
  check(Number.isFinite(fps) && fps>=1 && fps<=240 && duration*fps<=20000,'采样率或时长超限')
  const times=new Set([0,duration])
  for(let i=1;i<duration*fps;i++) times.add(i/fps)
  // Preserve non-frame-aligned key times, especially root-motion breakpoints.
  for (const tracks of Object.values(source.animations[options.animation].bones || {})) {
    for (const keys of Object.values(tracks)) if (Array.isArray(keys)) {
      for (const k of keys) times.add(k.time || 0)
    }
  }
  check(times.size*(source.bones.length+target.bones.length)<=2000000 && times.size<=24000,'采样量超限，请分段处理')
  return [...times].sort((a,b)=>a-b)
}

// Solve the desired X-axis direction in the animated parent frame. Sampling
// the target's local basis respects mirrored and non-uniform parent scale.
function alignWorld(a,b,name,times,animation,mappings) {
  check(!b.constraints.length,'父链修正暂不支持带目标约束的角色')
  const links=new Map()
  for (const {from,to} of mappings) {
    const source=a.boneByName.get(from), target=b.boneByName.get(to)
    links.set(target,{source,offset:angle(target.world)-angle(source.world),keys:[]})
  }
  const before=[],after=[]
  for (const time of times) {
    a.applyAnimationAtTime(name,time,false)
    b.applyAnimationAtTime('draft',time,false)
    for (const [bone,link] of links) before.push(Math.abs(wrap(angle(bone.world)-angle(link.source.world)-link.offset)))
    for (const index of b.updateOrder) {
      const bone=b.bones[index], link=links.get(bone)
      if (!link) { b.updateBoneWorld(bone); continue }
      const desired=angle(link.source.world)+link.offset
      check(Math.hypot(link.source.world.a,link.source.world.c)>1e-9,'源骨骼轴退化 '+link.source.name)
      const pose=bone.pose
      pose.rotation=bone.setup.rotation
      b.updateBoneWorld(bone)
      const {a:x,c:y}=bone.world
      pose.rotation+=90
      b.updateBoneWorld(bone)
      const {a:u,c:v}=bone.world
      const det=x*v-y*u
      check(Math.abs(det)>1e-10,'目标父链存在奇异缩放 '+bone.name)
      const dx=Math.cos(desired*rad),dy=Math.sin(desired*rad)
      const local=Math.atan2((x*dy-y*dx)/det,(v*dx-u*dy)/det)/rad
      const previous=link.keys.at(-1)?.angle ?? 0
      const value=previous+wrap(local-previous)
      link.keys.push({time,angle:value})
      pose.rotation=bone.setup.rotation+value
      b.updateBoneWorld(bone)
    }
  }
  for (const [bone,link] of links) animation.bones[bone.name].rotate=link.keys
  for (const time of times) {
    a.applyAnimationAtTime(name,time,false)
    b.applyAnimationAtTime('draft',time,false)
    for (const [bone,link] of links) after.push(Math.abs(wrap(angle(bone.world)-angle(link.source.world)-link.offset)))
  }
  const result={samples:times.length,bones:links.size,before:stats(before),after:stats(after)}
  check(result.after.max<1e-4,'世界方向复测失败，请检查目标继承模式或驱动')
  return result
}

function supportWindows(foot,times,height) {
  const windows=[]
  const floor=foot.reduce((min,p)=>Math.min(min,p.y),Infinity)
  let first=null
  // Stationary near the foot's own low point, for at least 65 ms.
  for(let j=1;j<=times.length;j++) {
    const grounded=j<times.length && Math.max(foot[j].y,foot[j-1].y)<=floor+height*.025 &&
      dist(foot[j],foot[j-1])<=height*.05*(times[j]-times[j-1])+1e-8
    if (grounded && first==null) first=j-1
    if (!grounded && first!=null) {
      if (times[j-1]-times[first]>=.065) windows.push([first,j-1])
      first=null
    }
  }
  return windows
}

function stabilize(a,b,name,times,animation,feet) {
  const pairs=Object.entries(feet || {})
  check(pairs.length>0 && pairs.length<=2 && new Set(Object.values(feet)).size===pairs.length,'请选择一至两组不同的支撑脚')
  const roots=b.bones.filter(bone=>!bone.parent)
  check(roots.length===1,'接地需要唯一的目标根骨')
  const root=roots[0]
  const tracks=Object.hasOwn(animation.bones,root.name) ? animation.bones[root.name] : {}
  const axes=['translate','translatex','translateX','translatey','translateY']
  for (const k of axes) {
    const keys=tracks[k]
    if (!keys?.length) continue
    check(!keys.some(p=>p.curve || p.curveAbsolute) &&
      (!keys[0].time || !(keys[0].value || keys[0].x || keys[0].y)),'接地需要连续的线性根位移')
  }
  const height=a.doc.skeleton?.height || Math.max(1,...a.bones.map(bone=>Math.abs(bone.world.y)+bone.length))
  const links=pairs.map(([from,to])=>{
    const src=a.boneByName.get(from), dst=b.boneByName.get(to)
    check(src?.parent && dst?.parent,'支撑脚无效 '+from+' / '+to)
    return {src,dst,source:[],target:[]}
  })
  const keys=[]
  for(const time of times) {
    a.applyAnimationAtTime(name,time,false)
    b.applyAnimationAtTime('draft',time,false)
    for (const foot of links) {
      foot.source.push(point(foot.src))
      foot.target.push(point(foot.dst))
    }
    keys.push({time,x:root.pose.x-root.setup.x,y:root.pose.y-root.setup.y})
  }
  const samples=times.map(()=>[])
  const windows=[]
  for (const foot of links) {
    for (const [start,end] of supportWindows(foot.source,times,height)) {
      windows.push({from:foot.src.name,to:foot.dst.name,start:times[start],end:times[end]})
      for (let i=start;i<=end;i++) samples[i].push({foot,anchor:foot.target[start]})
    }
  }
  const before=[],after=[]
  let contactSamples=0, release=null
  for (const [i,list] of samples.entries()) {
    if (!list.length) {
      // Ease a previous root correction out over at most 100 ms after lift-off.
      // Stop at the next contact or the end so no residual offset accumulates.
      if (release) {
        if (!release.end) {
          let next=i
          while (next<times.length-1 && !samples[next].length) next++
          release.end=Math.min(release.start+.1,times[next])
        }
        const u=(times[i]-release.start)/(release.end-release.start)
        if (u>=1) release=null
        else {
          const fade=1-u*u*(3-2*u)
          keys[i].x+=release.x*fade
          keys[i].y+=release.y*fade
        }
      }
      continue
    }
    const {x,y}=keys[i]
    contactSamples++
    // Two simultaneous supports share the least-squares root correction.
    for (const {foot,anchor} of list) {
      const p=foot.target[i]
      before.push(dist(p,anchor))
      keys[i].x+=(anchor.x-p.x)/list.length
      keys[i].y+=(anchor.y-p.y)/list.length
    }
    release={start:times[i],x:keys[i].x-x,y:keys[i].y-y}
  }
  const result={samples:times.length,contactSamples,windows,root:root.name,before:stats(before),applied:false}
  if (result.before.max<=1e-6) return {...result,after:result.before}
  const corrected={...tracks}
  for (const k of axes) delete corrected[k]
  corrected.translate=keys
  const old=animation.bones
  animation.bones={...old,[root.name]:corrected}
  for (const [i,list] of samples.entries()) {
    if (!list.length) continue
    b.applyAnimationAtTime('draft',times[i],false)
    for (const {foot,anchor} of list) after.push(dist(point(foot.dst),anchor))
  }
  const measured=stats(after)
  if (measured.rms<result.before.rms && measured.max<=result.before.max+1e-6)
    return {...result,after:measured,applied:true}
  animation.bones=old
  return {...result,after:result.before}
}

export function refineRetarget(source,target,animation,options,report) {
  const times=sampleTimes(source,target,animation,options)
  check(!source.physics?.length && !target.physics?.length,'采样修正暂不支持含动态物理的角色')
  const a=new Skeleton(source), b=new Skeleton({...target,animations:{draft:animation}})
  a.resetPose(); b.resetPose()
  if (options.worldRotation) {
    report.worldRotation=alignWorld(a,b,options.animation,times,animation,report.mappings)
    a.resetPose(); b.resetPose()
  }
  if (options.feet) report.contact=stabilize(a,b,options.animation,times,animation,options.feet)
}
