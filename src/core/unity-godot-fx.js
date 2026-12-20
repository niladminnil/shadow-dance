// Compile deterministic birth parameters, never frames or mesh samples.
// Both native players integrate age, forces, colors, width and strip geometry live.
import {particleSprite} from '../render/particle-sprites.js'
import {Skeleton} from './skeleton.js'
import {normalizeEmitter,fxValue,LIMITS} from './particles.js'

const rad=Math.PI/180
const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255)
const keys=(p,k)=>p.curves?.[k]?.flatMap(a=>[a.time,a.value])||[0,p[k]]
const life=(p,k)=>p.lifeCurves?.[k]?.flatMap(a=>[a.time,a.value])||[0,1]
const colors=keys=>keys.flatMap(a=>[a.time,...rgb(a.color)])
const defaults={collision:false,floorY:0,restitution:.55}
const known=new Set(('name enabled seed shape image originalColor blend bone clip slot layer space event x y area width height start end warm rate burst life angle spread speed variance gravity wind drag sway spin size endSize color endColor opacity fade trailWidth trailDuration trailTaper trailOpacity trailMaterial trailImage uvRepeat uvSpeed halo curves lifeCurves colorKeys gradient noise noiseFrequency').split(' '))
function hash(n){
  n=Math.imul(n^(n>>>16),0x7feb352d)
  n=Math.imul(n^(n>>>15),0x846ca68b)
  return ((n^(n>>>16))>>>0)/4294967296
}
function seedParticle(p,birth,id,sample=birth){
  let seed=(p.seed|0)^Math.imul(id,0x9e3779b1)
  const rnd=()=>hash(seed+=0x6d2b79f5)
  const life=p.life*(1-p.variance*.58*rnd())
  const scale=()=>1+p.variance*(2*rnd()-1)
  const speed=fxValue(p,'speed',sample)*scale(),theta=(p.angle+(rnd()-.5)*p.spread)*rad
  let u=rnd()-.5,v=rnd()-.5
  if(p.area==='ellipse'){
    const a=u*2*Math.PI,r=Math.sqrt(v+.5)*.5
    u=Math.cos(a)*r;v=Math.sin(a)*r
  }
  const phase=rnd()*Math.PI*2,s=scale(),rot=p.shape==='spark'?theta:rnd()*Math.PI*2
  return [birth,life,p.x+p.width*u,p.y+p.height*v,Math.cos(theta)*speed,Math.sin(theta)*speed,
    phase,fxValue(p,'size',sample)*s,p.endSize*s,rot,p.spin*rad*(.55+rnd()*.9),Math.floor(Math.max(0,sample)*30+1e-7)*2]
}
// Piecewise-linear rate integral. Bisection only runs at export time.
function schedule(p,duration,events,consume){
  const burst=[],stream=[]
  function spawn(out,birth,id,sample){
    consume(12)
    out.push(...seedParticle(p,birth,id,sample))
  }
  if(p.burst){
    const hits=p.event?events:[{time:p.start}]
    for(let i=0;i<Math.min(hits.length,8192);i++){
      const t=hits[i].time??0
      if(p.event&&hits[i].name!==p.event||t<p.start||p.end&&t>p.end)continue
      for(let j=0;j<Math.floor(p.burst);j++)spawn(burst,t,-1-i*512-j)
    }
  }
  const start=p.start-(p.warm?p.life:0),end=Math.min(duration,p.end||Infinity)
  const loop=p.warm&&!p.start&&!p.end&&duration>=.001
  const countFor=n=>Math.max(1,Math.min(1e6,Math.round(n)))
  if(p.curves?.rate){
    const spans=[{t:0,v:fxValue(p,'rate',0),sum:0}]
    for(const {time:t,value:v} of p.curves.rate){
      const a=spans.at(-1)
      if(t>a.t)spans.push({t,v,sum:a.sum+(t-a.t)*(v+a.v)*.5})
    }
    function integral(t){
      let lo=0,hi=spans.length
      while(hi-lo>1){
        const i=(lo+hi)>>1
        if(spans[i].t<=t)lo=i;else hi=i
      }
      const a=spans[lo]
      return a.sum+(t-a.t)*(a.v+fxValue(p,'rate',t))*.5
    }
    const area=integral(duration),count=countFor(area)
    if(loop&&!area)return {burst,stream}
    const origin=integral(p.start)
    const ticks=t=>loop?Math.floor(t/duration)*count+integral(t-Math.floor(t/duration)*duration)*count/area:integral(t)-origin
    for(let i=Math.ceil(ticks(start)-.5-1e-7),last=Math.floor(ticks(end)-.5+1e-7);i<=last;i++){
      const cycle=loop?Math.floor(i/count):0,id=i-cycle*count,goal=loop?(id+.5)*area/count:origin+i+.5
      let lo=start,hi=duration
      for(let j=0;j<58;j++){
        const mid=(lo+hi)/2
        if(integral(mid)<goal)lo=mid;else hi=mid
      }
      spawn(stream,cycle*duration+hi,id,hi)
    }
  }else if(p.rate){
    const count=loop?countFor(duration*p.rate):0,rate=count?count/duration:p.rate
    for(let i=Math.ceil((start-p.start)*rate-1e-7);i<=Math.floor((end-p.start)*rate+1e-7);i++){
      const id=count?((i%count)+count)%count:i,birth=p.start+i/rate
      spawn(stream,birth,id,count?id/rate:birth)
    }
  }
  return {burst,stream}
}

function outline(shape){
  const n=shape==='spark'?4:shape==='star'?10:16
  const result=[]
  for(let i=0;i<n;i++){
    const a=i*Math.PI*2/n,r=i%2&&['star','flake'].includes(shape)?.21:.5
    result.push(r*Math.cos(a),r*Math.sin(a)*(shape==='spark'?.18:shape==='petal'?.55:1))
  }
  return result
}
// IDs are one-based for legacy readers with no texture field. Pack each source
// once, including images shared between slots, particle sprites and strips.
function texture(image,images){
  if(!image)return 0
  if(!images.has(image))images.set(image,images.size)
  return images.get(image)+1
}
function quad(image){
  const aspect=(image.naturalWidth||image.width||1)/(image.naturalHeight||image.height||1)
  const x=.5*Math.min(1,aspect),y=.5*Math.min(1,1/aspect)
  return [-x,y,x,y,x,-y,-x,-y]
}
export function nativeEffects(doc,skins,clips,warnings,assets,images=new Map()){
  const items=doc.studio?.particles
  if(!items?.length)return
  const sk=new Skeleton(doc),fx=[]
  if(items.length>LIMITS.emitters)warnings.add('仅导出前 32 个发射器。')
  let remaining=2e6
  function consume(n){
    if((remaining-=n)<0)throw Error('粒子出生参数或历史锚点超过两百万个数值。请减少动作、分拆工程或使用烘焙帧包。')
  }
  for(const raw of items.slice(0,LIMITS.emitters)){
    if(!raw||raw.enabled===false)continue
    const p=normalizeEmitter(raw)
    const bone=p.bone?sk.boneByName.get(p.bone)?.index:-1
    const warn=s=>warnings.add('粒子「'+p.name+'」'+s)
    if(bone==null||p.clip&&!clips.some(c=>c.name===p.clip)){warn('找不到绑定骨骼或动作，未导出。');continue}
    const unknown=Object.keys(raw).filter(k=>!known.has(k)&&(!Object.hasOwn(defaults,k)||raw[k]!==defaults[k]))
    if(unknown.length)warn('未支持字段 '+unknown.join('、')+'，保留基础运动。')
    if(raw.collision)warn('当前原生实时包不计算地面碰撞，运动按自由轨迹继续。')
    for(const k of ['lifeCurves','gradient','colorKeys'])if(raw[k]&&!p[k])warn('无效曲线 '+k+' 未导出。')
    const ribbon=bone>=0&&!!(p.trailWidth||p.curves?.trailWidth)&&p.trailOpacity>0
    function resolve(key,allowResolve){
      if(!p[key])return
      const entry=assets?.images?.get(p[key])||(allowResolve&&assets?.resolve?.(p[key]))
      if(entry?.kind!=='region'&&entry?.image)return entry.image
      warn(key+' 缺失或为图集区域，回退至内置形状。')
    }
    const sprite=resolve('image',true),strip=resolve('trailImage',false)
    const mask=name=>typeof document!=='undefined'?particleSprite(name).image:null
    const image=sprite||mask(p.shape)
    const trail=ribbon&&(strip||mask('ribbon-'+p.trailMaterial))
    if(!image||ribbon&&!trail)warn('无画布，缺少的内置形状或条带材质采用顶点色近似。')
    if(!strip&&(p.uvRepeat!==1||p.uvSpeed))warn('uvRepeat、uvSpeed 只用于自定义拖尾纹理。')
    if(p.halo||p.layer==='slot'||!['normal','additive'].includes(p.blend))
      warn('柔光、插槽层级或高级混合将近似为无柔光、前后景和普通或加法混合。')
    if(raw.curves&&(!p.curves||Object.keys(raw.curves).some(k=>!['rate','speed','size','opacity','trailWidth'].includes(k))))
      warn('无效或额外的曲线通道未导出。')
    for(const clip of clips){
      if(p.clip&&clip.name!==p.clip)continue
      const {burst,stream}=schedule(p,clip.duration,doc.animations[clip.name]?.events||[],consume)
      const detached=p.space==='trail'&&bone>=0
      const history=[]
      if(ribbon||detached)for(const layers of skins){
        const samples=Math.ceil(clip.duration*60)+1
        consume(6*samples)
        sk.setSkinLayers(layers)
        const values=[]
        for(let i=0;i<samples;i++){
          sk.applyAnimationAtTime(clip.name,Math.min(i/60,clip.duration),false)
          const {x,y,a,b,c,d}=sk.bones[bone].world
          values.push(x,y,a,b,c,d)
        }
        history.push({values})
      }
      const program={clip:clip.name,bone,burst,stream,history,ribbon,detached,originX:p.x,originY:p.y,
        start:p.start,stop:p.end||clip.duration,life:p.life,fade:p.fade,instant:!!p.burst,
        spark:p.shape==='spark',outline:outline(p.shape),soft:['glow','smoke'].includes(p.shape),
        behind:p.layer==='behind',add:p.blend==='additive',sway:p.sway,wind:p.wind,gravity:p.gravity,drag:p.drag,
        opacity:keys(p,'opacity'),width:keys(p,'trailWidth'),duration:p.trailDuration,taper:p.trailTaper,
        trailOpacity:p.trailOpacity,noise:p.noise??0,omega:(p.noiseFrequency??1.5)*2*Math.PI,
        lifeSize:life(p,'size'),lifeAlpha:life(p,'opacity'),lifeSpeed:life(p,'speed'),lifeSpin:life(p,'spin'),
        colors:p.gradient?colors(p.gradient):[0,...rgb(p.color),1,...rgb(p.endColor)],
        tint:p.colorKeys?colors(p.colorKeys):[0,1,1,1]}
      // Match the editor's back-to-front strip then sprite passes. Detached
      // sprites reuse the strip history without duplicating large JSON arrays.
      if(ribbon&&(image||trail)){
        fx.push({...program,burst:[],stream:[],detached:false,textureId:texture(trail,images),
          repeatU:!!strip,uvRepeat:strip?p.uvRepeat:1,uvSpeed:strip?p.uvSpeed:0})
        program.ribbon=false
        program.history=[]
        if(detached)program.historyId=fx.length
      }
      if(image)Object.assign(program,{textureId:texture(image,images),original:!!sprite&&!!p.originalColor,
        outline:quad(image),soft:false})
      fx.push(program)
    }
  }
  if(fx.length)warnings.add('实时粒子按已编译的出生参数求值。脱离与拖尾历史使用原动作锚点，不重放游戏中的手动偏移。精确外观请使用烘焙帧包。')
  return fx.length?fx:undefined
}
