// Emitters are sampled from absolute clip time. No frame delta or shared random state.
import { validFxRules, compileFxRules, modifyParticle } from './studio-rules.js'
export const LIMITS={emitters:32,perEmitter:1024,particles:4096}
export const particleBlends=['normal','additive','multiply','screen']
export const lifeRanges={size:[0,4],speed:[0,4],spin:[-4,4],opacity:[0,1]}
export const lifeKeyLimit=32
export const ribbonMaterials=['beam','silk','edge']
export const particleShapes=['glow','star','petal','disc','spark','flake','smoke']
const base={
  name:'Light', enabled:true, seed:37, shape:'glow', image:'', blend:'additive',
  bone:'', clip:'', slot:'', layer:'front', space:'follow', event:'',
  x:0,y:0, area:'box',width:90,height:30, start:0,end:0, warm:true,
  rate:26,burst:0,life:1.6,angle:90,spread:60,speed:44,variance:.32,
  noise:0,noiseFrequency:1.5,collision:false,floorY:0,restitution:.55,trailImage:'',uvRepeat:1,uvSpeed:0,
  gravity:0,wind:0,drag:0,sway:6,spin:0,size:20,endSize:4,
  color:'#fff3b0',endColor:'#ff803f',opacity:.92,fade:.4,trailWidth:0,trailDuration:.32,trailTaper:.82,trailOpacity:.9,trailMaterial:'beam',halo:0
}
export const presets={
  lights:{name:'萤火',width:300,height:160,speed:26,life:2.6,spread:145,sway:13,size:19,endSize:9},
  stars:{name:'星芒',shape:'star',width:38,height:24,rate:12,speed:36,spread:190,life:1.05,spin:95,size:15,endSize:2,endColor:'#53e6ff'},
  petals:{name:'落樱',shape:'petal',width:360,height:12,rate:22,life:3.6,angle:-85,spread:30,speed:72,sway:20,wind:8,gravity:-12,spin:155,size:14,endSize:8,blend:'normal',color:'#fff1ed',endColor:'#ec7c9c'},
  snow:{name:'飘雪',shape:'flake',width:470,height:20,rate:39,life:4,angle:-100,spread:18,speed:78,gravity:-9,sway:10,spin:48,size:10,endSize:5,blend:'normal',color:'#ffffff',endColor:'#a7dcff'},
  flame:{name:'焰火',width:23,height:8,rate:64,speed:84,spread:35,gravity:26,sway:3,size:38,endSize:6,life:.85,color:'#fff197',endColor:'#f33616'},
  sparks:{name:'迸射',shape:'spark',space:'trail',width:8,height:4,rate:0,burst:28,speed:115,spread:135,gravity:-250,drag:.6,sway:0,life:.78,size:19,endSize:1,warm:false},
  sword:{name:'剑气',shape:'spark',space:'trail',width:4,height:4,rate:36,speed:18,spread:250,life:.35,size:12,endSize:1,trailWidth:22,trailDuration:.28,trailMaterial:'edge',trailTaper:.94,halo:.35,color:'#d7fffc',endColor:'#45bfff'},
  comet:{name:'彗尾',space:'trail',width:11,height:8,rate:27,speed:12,spread:360,life:.52,size:21,endSize:3,trailWidth:14,trailDuration:.55,trailMaterial:'beam',trailTaper:1,halo:.48,color:'#fff9b5',endColor:'#fe7849'},
  mist:{name:'烟雾',shape:'smoke',width:32,rate:16,life:2,spread:35,spin:55,size:19,endSize:98,color:'#d6e7ff',endColor:'#858aa2',opacity:.45,fade:.85,blend:'normal'},
}
export function particlePreset(id,changes={}){return {...base,...presets[id],...changes}}
const clamp=(n,lo,hi,d=0)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):d
const ranges={
  x:[-50000,50000],y:[-50000,50000],width:[0,5000],height:[0,5000],
  seed:[0,2147483647],rate:[0,500],burst:[0,512],life:[.02,20],start:[0,36000],end:[0,36000],
  speed:[0,4000],angle:[-360,360],spread:[0,360],spin:[-1440,1440],variance:[0,1],
  noise:[0,1000],noiseFrequency:[.01,30],floorY:[-50000,50000],restitution:[0,1],uvRepeat:[.01,64],uvSpeed:[-32,32],
  gravity:[-5000,5000],wind:[-5000,5000],sway:[0,500],drag:[0,20],
  size:[0,2048],endSize:[0,2048],opacity:[0,1],fade:[0,1],trailWidth:[0,512],trailDuration:[.02,2],trailTaper:[0,1],trailOpacity:[0,1],halo:[0,1]
}
export const particleRanges=ranges
export const fxChannels=['rate','speed','size','opacity','trailWidth']
export const fxKeyLimit=128
export function validFxTrack(name,track){
  if(!fxChannels.includes(name)||!Array.isArray(track)||track.length<1||track.length>fxKeyLimit)return false
  const [min,max]=ranges[name]
  for(let i=0;i<track.length;i++){
    const k=track[i]
    if(!Number.isFinite(k?.time)||k.time<0||k.time>36000||
       !Number.isFinite(k?.value)||k.value<min||k.value>max||(i&&k.time<=track[i-1].time))return false
  }
  return true
}
export function validFxCurves(curves){
  return !!curves&&typeof curves==='object'&&!Array.isArray(curves)
    &&Object.keys(curves).every(name=>validFxTrack(name,curves[name]))
}
function validNodes(keys,end,check){
  if(!Array.isArray(keys)||!keys.length||keys.length>lifeKeyLimit)return false
  let previous=-1
  for(const key of keys){
    if(!Number.isFinite(key?.time)||key.time<0||key.time>end||key.time<=previous||!check(key))return false
    previous=key.time
  }
  return true
}
export function validLifeCurves(curves){
  return !!curves&&typeof curves==='object'&&!Array.isArray(curves)&&Object.entries(curves).every(([name,keys])=>{
    if(!Object.hasOwn(lifeRanges,name))return false
    const [lo,hi]=lifeRanges[name]
    return validNodes(keys,1,k=>Number.isFinite(k.value)&&k.value>=lo&&k.value<=hi)
  })
}
export function validFxColors(keys,end=1){
  return validNodes(keys,end,k=>typeof k.color==='string'&&/^#[\da-f]{6}$/i.test(k.color))
}
export function fxValue(p,name,time){
  return trackValue(p.curves?.[name],time,p[name])
}
function trackValue(keys,time,fallback=1){
  if(!keys?.length)return fallback
  if(time<=keys[0].time)return keys[0].value
  if(time>=keys.at(-1).time)return keys.at(-1).value
  let lo=0,hi=keys.length-1
  while(hi-lo>1){
    const mid=(lo+hi)>>1
    if(time<keys[mid].time)hi=mid
    else lo=mid
  }
  const a=keys[lo],b=keys[hi]
  return mix(a.value,b.value,(time-a.time)/(b.time-a.time))
}

// Integral in seconds of a piecewise linear multiplier times exp(-drag*t).
// The small-argument series avoids cancellation when a key nearly touches age.
function travel(keys,age,life,drag=0){
  if(!keys)return drag>1e-6?-Math.expm1(-age*drag)/drag:age
  let sum=0,start=0,v=keys[0].value
  for(let i=0;i<=keys.length&&start<age;i++){
    const k=keys[i],end=k?k.time*life:life
    if(end>start){
      const dt=Math.min(end,age)-start,dv=k?(k.value-v)*dt/(end-start):0
      const x=dt*drag
      if(x===0)sum+=dt*(v+.5*dv)
      else{
        const e0=-Math.expm1(-x)/x
        const e1=x<1e-4?.5-x/3+x*x/8-x*x*x/30:(e0-Math.exp(-x))/x
        sum+=Math.exp(-drag*start)*dt*(v*e0+dv*e1)
      }
    }
    start=end
    if(k)v=k.value
  }
  return sum
}

// Twice-integrated, seeded sinusoidal acceleration. Disturbance starts at rest.
function drift(strength,w,phase,age){
  const x=w*age
  return strength*(Math.sin(phase)+x*Math.cos(phase)-Math.sin(phase+x))/(w*w)
}

// Exact time of first contact for ballistic motion. Successive bounce periods
// form a geometric series, including the limiting rest time for restitution < 1.
function bounce(height,vy,g,t,e){
  const h=Math.max(0,height),d=vy*vy-2*g*h
  if(d<=0)return Math.max(0,h+vy*t+.5*g*t*t)
  const impact=Math.sqrt(d)
  const first=vy<0?2*h/(impact-vy):g<0?(vy+impact)/-g:Infinity
  if(first>t)return Math.max(0,h+vy*t+.5*g*t*t)
  let v=impact*e,dt=t-first
  if(g>=0)return v*dt+.5*g*dt*dt
  const period=-2*v/g
  if(e===1)dt%=period
  else{
    const rest=period/(1-e)
    if(dt>=rest)return 0
    const factor=e**Math.floor(Math.log1p(-dt/rest)/Math.log(e))
    dt-=rest*(1-factor)
    v*=factor
  }
  return Math.max(0,v*dt+.5*g*dt*dt)
}

// With drag, sway or shaped speed, retain the full free trajectory. A collision
// adds a velocity impulse. Rebuild on a fixed time grid so seeking is repeatable.
function contact(p,m,age,life,y0,vy,w,phase){
  const h=Math.max(0,y0-p.floorY),sway=m.c*p.sway,keys=p.lifeCurves?.speed
  if(!keys&&!sway&&!p.noise&&p.drag<=1e-6)
    return p.floorY+bounce(h,vy,p.gravity,age,p.restitution)
  let lift=0,dv=0
  const height=t=>h+vy*travel(keys,t,life,p.drag)+.5*p.gravity*t*t+
    sway*(Math.sin(t*4+phase)-Math.sin(phase))+(p.noise?drift(p.noise,w,phase,t):0)+lift+dv*t
  const velocity=t=>vy*trackValue(keys,t/life)*Math.exp(-p.drag*t)+p.gravity*t+
    sway*4*Math.cos(t*4+phase)+(p.noise?p.noise*(Math.cos(phase)-Math.cos(phase+w*t))/w:0)+dv
  // A nonpositive upper bound on vertical acceleration proves concavity
  // between impacts. Binary-search the very same fixed ticks in that case.
  let maxAcceleration=vy<0?-vy*p.drag:0
  if(keys){
    maxAcceleration=0
    for(let i=0;i<keys.length;i++){
      const k=keys[i],prev=keys[i-1]
      const slope=i?(k.value-prev.value)/((k.time-prev.time)*life):0
      maxAcceleration=Math.max(maxAcceleration,-vy*p.drag*k.value,
        vy*(slope-p.drag*k.value),vy*(slope-p.drag*(prev?.value??k.value)))
    }
  }
  const concave=maxAcceleration+p.gravity+p.noise+16*Math.abs(sway)<=0
  const hz=p.noise?Math.max(60,Math.ceil(4*p.noiseFrequency)):60,last=Math.ceil(age*hz)
  for(let i=1;i<=last;i++){
    if(concave){
      if(height(age)>=0)break
      let hi=last
      while(i<hi){
        const mid=(i+hi)>>1
        if(height(mid/hz)<0)hi=mid
        else i=mid+1
      }
    }
    let a=(i-1)/hz,b=Math.min(age,i/hz)
    if(height(b)>=0)continue
    for(let n=0;n<14;n++){
      const mid=(a+b)*.5
      if(height(mid)>0)a=mid
      else b=mid
    }
    const impulse=Math.max(0,-velocity(b))*(1+p.restitution)
    dv+=impulse
    lift-=impulse*b
    const end=Math.min(age,i/hz),penetration=height(end)
    if(penetration<0){
      if(concave)return p.floorY
      const stop=Math.min(0,velocity(end))
      lift+=stop*end-penetration
      dv-=stop
    }
  }
  return p.floorY+Math.max(0,height(age))
}

// Integrate the rate in particles/second and invert the cumulative area.
// Birth times stay fixed during scrubbing, including across zero-rate plateaus.
function rateStream(keys){
  let area=0
  const spans=[]
  let t=0,v=keys[0].value
  for(const k of keys){
    const dt=k.time-t
    if(dt>0){
      const next=area+dt*(v+k.value)*.5
      spans.push({t,v,area,stop:k.time,next,slope:(k.value-v)/dt})
      area=next
    }
    t=k.time;v=k.value
  }
  const integral=time=>{
    if(time<=0)return keys[0].value*time
    if(time>=t)return area+v*(time-t)
    const s=spans.find(s=>time<=s.stop),dt=time-s.t
    return s.area+dt*(s.v+.5*s.slope*dt)
  }
  const inverse=value=>{
    if(value<0)return keys[0].value?value/keys[0].value:-Infinity
    if(value>area)return v?t+(value-area)/v:Infinity
    const s=spans.find(s=>value<=s.next&&s.next>s.area)
    if(!s)return t
    const delta=value-s.area
    return delta<=0?s.t:s.t+2*delta/(s.v+Math.sqrt(Math.max(0,s.v*s.v+2*s.slope*delta)))
  }
  return {integral,inverse}
}
function curvedBirths(p,now,period,spawn,quota){
  const {integral,inverse}=rateStream(p.curves.rate)
  const earliest=Math.max(now-p.life,p.warm?-Infinity:p.start)
  const latest=Math.min(now,p.end||Infinity)
  if(latest<earliest)return
  if(period>=.001&&Number.isFinite(period)){
    const area=integral(period)
    if(area<=0)return
    const count=Math.min(1e6,Math.max(1,Math.round(area)))
    const ticks=time=>{
      const cycle=Math.floor(time/period)
      return cycle*count+integral(time-cycle*period)*count/area
    }
    const first=Math.ceil(ticks(earliest)-.5-1e-7)
    for(let i=Math.floor(ticks(latest)-.5+1e-7);i>=first&&quota-->0;i--){
      const cycle=Math.floor(i/count),id=i-cycle*count,sample=inverse((id+.5)*area/count)
      spawn(cycle*period+sample,id,sample)
    }
  }else{
    const origin=integral(p.start)
    const first=Math.ceil(integral(earliest)-origin-.5-1e-7)
    for(let i=Math.floor(integral(latest)-origin-.5+1e-7);i>=first&&quota-->0;i--)
      spawn(inverse(origin+i+.5),i)
  }
}
export function normalizeEmitter(raw){
  const p={...base,...raw}
  for(const k in ranges)p[k]=clamp(p[k],...ranges[k],base[k])
  for(const k of ['color','endColor']) if(!/^#[\da-f]{6}$/i.test(p[k]))p[k]=base[k]
  if(p.rules!=null&&!validFxRules(p.rules))delete p.rules
  if(p.curves!=null&&!validFxCurves(p.curves))delete p.curves
  if(p.lifeCurves!=null&&!validLifeCurves(p.lifeCurves))delete p.lifeCurves
  if(p.gradient!=null&&!validFxColors(p.gradient))delete p.gradient
  if(p.colorKeys!=null&&!validFxColors(p.colorKeys,36000))delete p.colorKeys
  if(typeof p.trailImage!=='string')p.trailImage=''
  p.collision=p.collision===true
  if(!particleBlends.includes(p.blend))p.blend='normal'
  if(!ribbonMaterials.includes(p.trailMaterial))p.trailMaterial='beam'
  if(!particleShapes.includes(p.shape))p.shape='glow'
  return p
}
function hash(value) {
  value=Math.imul(value^(value>>>16),0x7feb352d)
  value=Math.imul(value^(value>>>15),0x846ca68b)
  return ((value^(value>>>16))>>>0)/4294967296
}
const identity={a:1,b:0,c:0,d:1,x:0,y:0}
const trails=new WeakMap()
export function clearParticleCache(rig){trails.delete(rig)}
// Sample the underlying clip at 30 Hz once per birth tick. Never rewind the editor rig.
function atBirth(rig,p,time,current) {
  if(!p.bone || p.space!=='trail' || !rig.animName)return current
  const tick=Math.floor(Math.max(0,time)*30+1e-7)
  return sampleWorld(rig,p.bone,tick/30)
}
function sampleWorld(rig,bone,time){
  const key=JSON.stringify([rig.animName,rig.skinLayers])
  let cache=trails.get(rig)
  if(!cache || cache.key!==key){
    const source=new rig.constructor(rig.doc)
    source.setSkinLayers(rig.skinLayers)
    cache={source,key,poses:new Map()}
    trails.set(rig,cache)
  }
  const {source,poses}=cache
  const id=bone+'@'+time
  if(!poses.has(id)){
    source.applyAnimationAtTime(rig.animName,time,false)
    if(poses.size>=2048) poses.delete(poses.keys().next().value)
    poses.set(id,{...source.boneByName.get(bone).world})
  }
  return poses.get(id)
}
function rgb(c){return [1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255)}
const mix=(a,b,t)=>a+(b-a)*t
function colorAt(keys,t){
  if(t<=keys[0].time)return keys[0].rgb
  for(let i=1;i<keys.length;i++){
    const b=keys[i],a=keys[i-1]
    if(t>b.time)continue
    const f=(t-a.time)/(b.time-a.time)
    return [mix(a.rgb[0],b.rgb[0],f),mix(a.rgb[1],b.rgb[1],f),mix(a.rgb[2],b.rgb[2],f)]
  }
  return keys.at(-1).rgb
}
const rgbKey=k=>({time:k.time,rgb:rgb(k.color)})
function particleColors(p,now){
  const keys=p.gradient?.map(rgbKey)||[{time:0,rgb:rgb(p.color)},{time:1,rgb:rgb(p.endColor)}]
  if(p.colorKeys){
    const tint=colorAt(p.colorKeys.map(rgbKey),now)
    for(const k of keys)for(let i=0;i<3;i++)k.rgb[i]*=tint[i]
  }
  return keys
}
const rad=Math.PI/180
// A bounded, tapered triangle strip at the actual bone anchor. Never join unrelated
// end/start poses when a clip loops. Older points sample the clip, not editor overrides.
function sampleRibbon(rig,p,now,current,colors,opacity){
  if(!p.bone||!rig.animName||!p.trailOpacity||(!p.trailWidth&&!p.curves?.trailWidth))return
  const stop=Math.min(p.end||Infinity,now)
  const start=Math.max(now-p.trailDuration,p.start)
  if(stop<=start)return
  const points=[]
  function add(time){
    const m=time===now?current:sampleWorld(rig,p.bone,time)
    const x=m.x+m.a*p.x+m.b*p.y,y=m.y+m.c*p.x+m.d*p.y
    const last=points.at(-1)
    if(!Number.isFinite(x+y)||last&&Math.hypot(last.x-x,last.y-y)<1e-5)return
    const t=(now-time)/p.trailDuration
    const half=fxValue(p,'trailWidth',time)*.5*Math.max(0,1-t*p.trailTaper)
    const [r,g,b]=colorAt(colors,t)
    points.push({x,y,half,u:t,r,g,b,a:opacity*p.trailOpacity*(1-t*t)})
  }
  add(stop)
  for(let tick=Math.ceil(stop*60)-1;tick>start*60;tick--)add(tick/60)
  add(start)
  if(points.length<2||!points.some(pt=>pt.half>0))return
  // Follow a continuous normal even where the path reverses or folds back on itself.
  let nx=0,ny=0
  for(let i=0;i<points.length;i++){
    const a=points[Math.max(i-1,0)],b=points[Math.min(i+1,points.length-1)]
    const x=b.x-a.x,y=b.y-a.y,len=Math.hypot(x,y)
    if(len>1e-6){
      const sign=nx*(-y)+ny*x<0?-1:1
      nx=-y/len*sign;ny=x/len*sign
    }
    const pt=points[i]
    pt.dx=nx*pt.half;pt.dy=ny*pt.half
  }
  return points
}
export function sampleParticles(rig,items=rig.doc?.studio?.particles,usage) {
  if(usage){usage.used=0;usage.truncated=Array.isArray(items)&&items.length>LIMITS.emitters}
  const groups=[]
  if(!Array.isArray(items)||!items.length)return groups
  const now=clamp(rig.time,0,86400)
  let budget=LIMITS.particles, inputs
  const events=rig.animations?.[rig.animName]?.events
  for(const raw of items.slice(0,LIMITS.emitters)){
    if(!usage&&!budget&&!raw?.trailWidth&&!raw?.curves?.trailWidth)continue
    if(!raw||raw.enabled===false||raw.clip&&raw.clip!==rig.animName) continue
    const p=normalizeEmitter(raw)
    const current=p.bone?rig.boneByName.get(p.bone)?.world:identity
    if(!current||now<p.start)continue
    const opacity=fxValue(p,'opacity',now)
    if(!opacity)continue
    const colors=particleColors(p,now),curves=p.lifeCurves,w=p.noiseFrequency*2*Math.PI
    const list=[]
    let ops
    if (p.rules?.length) {
      if(p.rules.some(r=>r.source==='input'))inputs ||= rig.sampleInputs?.() || rig.inputOverrides || {}
      ops=compileFxRules(p.rules,now,rig.doc?.studio?.inputs,inputs)
    }
    // Probe one extra valid birth to distinguish exact capacity from a dropped particle.
    const probe=usage&&!usage.truncated?1:0
    let quota=Math.min(budget,LIMITS.perEmitter)+probe
    const spawn=(birth,id,sample=birth)=>{
      if(quota<=0||birth>now+1e-8||birth<now-p.life)return
      if(--quota<probe){usage.truncated=true;return}
      budget--
      let seed=(p.seed|0)^Math.imul(id,0x9e3779b1)
      const rnd=()=>hash(seed+=0x6d2b79f5)
      const age=Math.max(0,now-birth),life=p.life*(1-p.variance*.58*rnd())
      if(age>=life)return
      const t=age/life, speed=(p.curves?fxValue(p,'speed',sample):p.speed)*(1+p.variance*(2*rnd()-1))
      const theta=(p.angle+(rnd()-.5)*p.spread)*rad
      let u=rnd()-.5,v=rnd()-.5
      if(p.area==='ellipse'){
        const a=u*2*Math.PI,r=Math.sqrt(v+.5)*.5
        u=Math.cos(a)*r;v=Math.sin(a)*r
      }
      const m=atBirth(rig,p,sample,current)
      const distance=travel(curves?.speed,age,life,p.drag)
      const phase=rnd()*2*Math.PI
      const dx=p.x+p.width*u+Math.cos(theta)*speed*distance+p.sway*(Math.sin(age*4+phase)-Math.sin(phase))
      const dy=p.y+p.height*v+Math.sin(theta)*speed*distance
      const x=m.x+m.a*dx+m.b*dy+.5*p.wind*age*age+(p.noise?drift(p.noise,w,phase+Math.PI/2,age):0)
      const y=p.collision?contact(p,m,age,life,m.y+m.c*(p.x+p.width*u)+m.d*(p.y+p.height*v),
        (m.c*Math.cos(theta)+m.d*Math.sin(theta))*speed,w,phase):
        m.y+m.c*dx+m.d*dy+.5*p.gravity*age*age+(p.noise?drift(p.noise,w,phase,age):0)
      const size=mix(p.curves?fxValue(p,'size',sample):p.size,p.endSize,t)*(1+p.variance*(2*rnd()-1))*trackValue(curves?.size,t)
      const alpha=opacity*Math.min(1,p.burst?1:t/.095,p.fade?(1-t)/p.fade:1)*trackValue(curves?.opacity,t)
      const rot=p.shape==='spark'?Math.atan2(m.c*Math.cos(theta)+m.d*Math.sin(theta),m.a*Math.cos(theta)+m.b*Math.sin(theta)):rnd()*Math.PI*2
      if(Number.isFinite(x+y+rot+size)&&alpha>.0001&&size>.001){
        const [r,g,b]=colorAt(colors,t)
        const point={x,y,size,angle:rot+p.spin*rad*travel(curves?.spin,age,life)*(.55+rnd()*.9),r,g,b,a:alpha}
        if(ops) {
          modifyParticle(ops,point,t,hash((p.seed|0)^Math.imul(id,0x9e3779b1)^0xa582fd91))
        }
        if(point.a>.0001 && point.size>.001)list.push(point)
      }
    }
    if(p.burst){
      const hits=p.event?(Array.isArray(events)?events:[]):[{time:p.start}]
      for(let i=0;quota&&i<Math.min(hits.length,8192);i++){
        const hit=hits[i], at=hit?.time??0
        if(!hit||p.event&&hit.name!==p.event||at<p.start||p.end&&at>p.end||at>now||at<now-p.life)continue
        for(let j=0;quota&&j<Math.floor(p.burst);j++)spawn(at,-1-i*512-j)
      }
    }
    if(p.curves?.rate){
      curvedBirths(p,now,p.warm&&!p.start&&!p.end?rig.animDuration(rig.animName):0,spawn,quota)
    }else if(p.rate){
      // Full-length, prewarmed streams repeat at the clip boundary.
      const period=p.warm&&!p.start&&!p.end?rig.animDuration(rig.animName):0
      const count=Number.isFinite(period)&&period>=1/1000?Math.max(1,Math.min(1e6,Math.round(period*p.rate))):0
      const rate=count?count/period:p.rate
      const end=Math.min(now,p.end||Infinity)
      const first=Math.ceil((now-p.life-p.start)*rate-1e-7)
      for(let i=Math.floor((end-p.start)*rate+1e-7);quota&&i>=first&&(p.warm||i>=0);i--){
        const birth=p.start+i/rate
        const id=count?((i%count)+count)%count:i
        spawn(birth,id,count?id/rate:birth)
      }
    }
    const ribbon=sampleRibbon(rig,p,now,current,colors,opacity)
    if(list.length||ribbon)groups.push({emitter:p,particles:list,ribbon})
  }
  if(usage)usage.used=LIMITS.particles-budget
  return groups
}
