// Emitters are sampled from absolute clip time. No frame delta or shared random state.
export const LIMITS={emitters:32,perEmitter:1024,particles:4096}
export const particleShapes=['glow','star','petal','disc','spark','flake','smoke']
const base={
  name:'Light', enabled:true, seed:37, shape:'glow', image:'', blend:'additive',
  bone:'', clip:'', slot:'', layer:'front', space:'follow', event:'',
  x:0,y:0, area:'box',width:90,height:30, start:0,end:0, warm:true,
  rate:26,burst:0,life:1.6,angle:90,spread:60,speed:44,variance:.32,
  gravity:0,wind:0,drag:0,sway:6,spin:0,size:20,endSize:4,
  color:'#fff3b0',endColor:'#ff803f',opacity:.92,fade:.4
}
export const presets={
  lights:{name:'萤火',width:300,height:160,speed:26,life:2.6,spread:145,sway:13,size:19,endSize:9},
  stars:{name:'星芒',shape:'star',width:38,height:24,rate:12,speed:36,spread:190,life:1.05,spin:95,size:15,endSize:2,endColor:'#53e6ff'},
  petals:{name:'落樱',shape:'petal',width:360,height:12,rate:22,life:3.6,angle:-85,spread:30,speed:72,sway:20,wind:8,gravity:-12,spin:155,size:14,endSize:8,blend:'normal',color:'#fff1ed',endColor:'#ec7c9c'},
  snow:{name:'飘雪',shape:'flake',width:470,height:20,rate:39,life:4,angle:-100,spread:18,speed:78,gravity:-9,sway:10,spin:48,size:10,endSize:5,blend:'normal',color:'#ffffff',endColor:'#a7dcff'},
  flame:{name:'焰火',width:23,height:8,rate:64,speed:84,spread:35,gravity:26,sway:3,size:38,endSize:6,life:.85,color:'#fff197',endColor:'#f33616'},
  sparks:{name:'迸射',shape:'spark',space:'trail',width:8,height:4,rate:0,burst:28,speed:115,spread:135,gravity:-250,drag:.6,sway:0,life:.78,size:19,endSize:1,warm:false},
  mist:{name:'烟雾',shape:'smoke',width:32,rate:16,life:2,spread:35,spin:55,size:19,endSize:98,color:'#d6e7ff',endColor:'#858aa2',opacity:.45,fade:.85,blend:'normal'},
}
export function particlePreset(id,changes={}){return {...base,...presets[id],...changes}}
const clamp=(n,lo,hi,d=0)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):d
const ranges={
  x:[-50000,50000],y:[-50000,50000],width:[0,5000],height:[0,5000],
  seed:[0,2147483647],rate:[0,500],burst:[0,512],life:[.02,20],start:[0,36000],end:[0,36000],
  speed:[0,4000],angle:[-360,360],spread:[0,360],spin:[-1440,1440],variance:[0,1],
  gravity:[-5000,5000],wind:[-5000,5000],sway:[0,500],drag:[0,20],
  size:[0,2048],endSize:[0,2048],opacity:[0,1],fade:[0,1]
}
export const particleRanges=ranges
export function normalizeEmitter(raw){
  const p={...base,...raw}
  for(const k in ranges)p[k]=clamp(p[k],...ranges[k],base[k])
  for(const k of ['color','endColor']) if(!/^#[\da-f]{6}$/i.test(p[k]))p[k]=base[k]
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
  const key=JSON.stringify([rig.animName,rig.skinLayers])
  let cache=trails.get(rig)
  if(!cache || cache.key!==key){
    const source=new rig.constructor(rig.doc)
    source.setSkinLayers(rig.skinLayers)
    cache={source,key,poses:new Map()}
    trails.set(rig,cache)
  }
  const {source,poses}=cache
  const id=p.bone+'@'+tick
  if(!poses.has(id)){
    source.applyAnimationAtTime(rig.animName,tick/30,false)
    if(poses.size>=2048) poses.delete(poses.keys().next().value)
    poses.set(id,{...source.boneByName.get(p.bone).world})
  }
  return poses.get(id)
}
function rgb(c){return [1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255)}
const mix=(a,b,t)=>a+(b-a)*t
const rad=Math.PI/180
export function sampleParticles(rig,items=rig.doc?.studio?.particles) {
  const groups=[]
  if(!Array.isArray(items)||!items.length)return groups
  const now=clamp(rig.time,0,86400)
  let budget=LIMITS.particles
  const events=rig.animations?.[rig.animName]?.events
  for(const raw of items.slice(0,LIMITS.emitters)){
    if(!budget)break
    if(!raw||raw.enabled===false||raw.clip&&raw.clip!==rig.animName) continue
    const p=normalizeEmitter(raw)
    const current=p.bone?rig.boneByName.get(p.bone)?.world:identity
    if(!current||now<p.start||!p.opacity)continue
    const from=rgb(p.color),to=rgb(p.endColor)
    const list=[]
    let quota=Math.min(budget,LIMITS.perEmitter)
    const spawn=(birth,id,sample=birth)=>{
      if(quota<=0||birth>now+1e-8||birth<now-p.life)return
      quota--;budget--
      let seed=(p.seed|0)^Math.imul(id,0x9e3779b1)
      const rnd=()=>hash(seed+=0x6d2b79f5)
      const age=Math.max(0,now-birth),life=p.life*(1-p.variance*.58*rnd())
      if(age>=life)return
      const t=age/life, speed=p.speed*(1+p.variance*(2*rnd()-1))
      const theta=(p.angle+(rnd()-.5)*p.spread)*rad
      let u=rnd()-.5,v=rnd()-.5
      if(p.area==='ellipse'){
        const a=u*2*Math.PI,r=Math.sqrt(v+.5)*.5
        u=Math.cos(a)*r;v=Math.sin(a)*r
      }
      const m=atBirth(rig,p,sample,current)
      const distance=p.drag>1e-6?-Math.expm1(-age*p.drag)/p.drag:age
      const phase=rnd()*2*Math.PI
      const dx=p.x+p.width*u+Math.cos(theta)*speed*distance+p.sway*(Math.sin(age*4+phase)-Math.sin(phase))
      const dy=p.y+p.height*v+Math.sin(theta)*speed*distance
      const x=m.x+m.a*dx+m.b*dy+.5*p.wind*age*age
      const y=m.y+m.c*dx+m.d*dy+.5*p.gravity*age*age
      const size=mix(p.size,p.endSize,t)*(1+p.variance*(2*rnd()-1))
      const alpha=p.opacity*Math.min(1,p.burst?1:t/.095,p.fade?(1-t)/p.fade:1)
      const rot=p.shape==='spark'?Math.atan2(m.c*Math.cos(theta)+m.d*Math.sin(theta),m.a*Math.cos(theta)+m.b*Math.sin(theta)):rnd()*Math.PI*2
      if(Number.isFinite(x+y+rot+size)&&alpha>.0001&&size>.001)list.push({x,y,size,angle:rot+p.spin*rad*age*(.55+rnd()*.9),
        r:mix(from[0],to[0],t),g:mix(from[1],to[1],t),b:mix(from[2],to[2],t),a:alpha})
    }
    if(p.burst){
      const hits=p.event?(Array.isArray(events)?events:[]):[{time:p.start}]
      for(let i=0;quota&&i<Math.min(hits.length,8192);i++){
        const hit=hits[i], at=hit?.time??0
        if(!hit||p.event&&hit.name!==p.event||at<p.start||p.end&&at>p.end||at>now||at<now-p.life)continue
        for(let j=0;quota&&j<Math.floor(p.burst);j++)spawn(at,-1-i*512-j)
      }
    }
    if(p.rate){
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
    if(list.length)groups.push({emitter:p,particles:list})
  }
  return groups
}
