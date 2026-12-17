import {guessMotionMapping,motionRoles} from './mocap.js'

// The same vocabulary is available to the local editor, an assistant tool and headless workflows.
// A beat describes a setup-relative body action with an anticipation and a recovery segment.
const verbs=[
 ['wave',/挥手|招手|打招呼|\bwave\b/i,1.65],['nod',/点头|\bnod\b/i,.8],
 ['bow',/鞠躬|弯腰|\bbow\b/i,1.45],['jump',/跳跃|跳起|起跳|\bjump\b/i,1.1],
 ['breathe',/呼吸|待机|\b(?:breathe|idle)\b/i,2.4],['walk',/走路|步行|行走|踏步|\bwalk\b/i,1.2],
 ['run',/跑步|奔跑|快跑|\brun\b/i,.76],['pause',/停顿|等待|暂停|\b(?:hold|pause)\b/i,.5]
]
const defaults=Object.fromEntries(verbs.map(([id,,duration])=>[id,duration]))
const bounded=(n,min,max)=>{if(!Number.isFinite(n)||n<min||n>max)throw Error('Expected '+min+'…'+max);return n}
function decode(text){
  if(typeof text!=='string'||!text.trim()||text.length>1024)throw Error('Expected a short sequence of actions')
  const beats=[]
  for(const part of text.trim().split(/(?:然后|接着|再|\bthen\b|[,，、；;。\n→])/i).filter(p=>p.trim())){
    const found=verbs.filter(([,pattern])=>pattern.test(part))
    if(found.length!==1||/不要|取消|不做|别|\bnot\b/i.test(part))throw Error('Unknown or ambiguous action · '+part)
    const [action,,base]=found[0]
    const duration=part.match(/(-?\d+(?:\.\d+)?)\s*(?:秒|s(?:ec(?:ond)?s?)?\b)/i)
    const times=part.match(/(-?\d+(?:\.\d+)?)\s*(?:次|遍|x\b|times\b)/i)
    const count=times?Number(times[1]):/两次|twice/i.test(part)?2:1
    if(!Number.isInteger(count)||count<1||count>8)throw Error('Expected 1–8 repeats')
    const seconds=duration?+duration[1]:base*(/缓慢|慢慢|slow/i.test(part)?1.5:/快速|快点|fast/i.test(part)?.72:1)
    const strength=/轻|轻微|gentl|small/i.test(part)?.55:/用力|夸张|大幅|strong|big/i.test(part)?1.18:1
    for(let i=0;i<count;i++)beats.push({action,seconds,strength,side:/右|right/i.test(part)?'right':'left'})
  }
  return beats
}
export function directMotion(doc,{text,beats,mapping={},intensity=1,tempo=1}){
  const sequence=beats??decode(text)
  if(!Array.isArray(sequence)||sequence.length<1||sequence.length>32)throw Error('Expected 1–32 actions')
  bounded(intensity,.1,1.4);bounded(tempo,.25,3)
  const byRole=new Map(Object.entries(guessMotionMapping(doc)).map(([name,role])=>[role,name]))
  const lookup=new Map(doc.bones.map(b=>[b.name,b]))
  for(const [role,bone] of Object.entries(mapping)){
    if(Object.hasOwn(motionRoles,role)&&bone===null){byRole.delete(role);continue}
    if(!Object.hasOwn(motionRoles,role)||!lookup.has(bone))throw Error('Unknown role or bone · '+role)
    byRole.set(role,bone)
  }
  if(new Set(byRole.values()).size!==byRole.size)throw Error('Assign each bone once')
  const height=Math.min(50000,Math.max(1,Math.abs(doc.skeleton?.height)||doc.bones.reduce((n,b)=>Math.max(n,b.length||0),1)*5))
  const bones=Object.create(null),segments=[],missing=new Set()
  let elapsed=0
  for(const beat of sequence){
    const {action,seconds=defaults[action],strength=1,side='left'}=beat
    if(!Object.hasOwn(defaults,action)||!['left','right'].includes(side))throw Error('Unknown action or side')
    const len=bounded(seconds,.15,20)/tempo,amount=bounded(strength,.1,1.4)*intensity
    let count=0
    function channel(role,property,values){
      const bone=byRole.get(role)
      if(!bone){missing.add(role);return}
      count++
      const track=property==='angle'?'rotate':'translate'
      const rows=(bones[bone]||={})[track]||=[]
      const val=v=>property==='angle'?{angle:v}:{x:0,y:v}
      for(let i=0;i<values.length;i++){
        const entry=values[i],u=Array.isArray(entry)?entry[0]:i/(values.length-1)
        const time=elapsed+u*len
        if(!i && rows.length && Math.abs(rows.at(-1).time-time)<1e-7)rows.pop()
        const n=Array.isArray(entry)?entry[1]:entry
        rows.push({time,...val(n*amount),...(i===values.length-1?{}:{curve:[.35,0,.65,1]})})
      }
    }
    const angle=(role,a)=>channel(role,'angle',a)
    const lift=a=>channel('hips','y',a.map(n=>height*n))
    const sign=side==='left'?1:-1
    if(action==='wave'){
      if(!byRole.has(side+'UpperArm')&&!byRole.has(side+'Forearm'))throw Error('Missing waving arm · '+side)
      angle(side+'UpperArm',[[0,0],[.11,-7*sign],[.27,123*sign],[.73,116*sign],[.91,4*sign],[1,0]])
      angle(side+'Forearm',[0,2,30,4,41,3,38,6,0].map(v=>v*sign))
      angle(side+'Hand',[0,-4,12,-19,16,-21,14,-6,0].map(v=>v*sign))
      angle('spine',[0,4*sign,1*sign,3*sign,0])
      angle('head',[0,-6*sign,-2*sign,0])
    }else if(action==='nod')angle('head',[[0,0],[.2,4],[.5,-19],[.83,2],[1,0]])
    else if(action==='bow'){
      angle('spine',[[0,0],[.14,3],[.45,-36],[.64,-35],[1,0]])
      angle('head',[0,-5,-11,-8,0])
    }else if(action==='breathe'){
      angle('spine',[0,2.2,0]);angle('head',[0,-2.8,0]);lift([0,.013,0])
    }else if(action==='jump'){
      if(!byRole.has('hips'))throw Error('Missing hips')
      lift([0,-.045,.04,.139,.17,.14,.05,-.031,0])
      angle('spine',[0,-12,4,-7,0])
      for(const part of ['left','right']){
        angle(part+'Thigh',[0,29,13,21,0]);angle(part+'Shin',[0,-54,-31,-38,0])
        angle(part+'UpperArm',[0,-21,78,4,0])
      }
    }else if(action==='walk'||action==='run'){
      const run=action==='run'
      if(!byRole.has('leftThigh')||!byRole.has('rightThigh'))throw Error('Missing paired thighs')
      for(const [part,p] of [['left',1],['right',-1]]){
        const amp=run?47:27
        angle(part+'Thigh',[0,p*amp,0,-p*amp,0])
        angle(part+'Shin',p===1?[0,-6,-10,-28,0]:[0,-28,-10,-6,0])
        angle(part+'UpperArm',[0,-p*amp*.78,0,p*amp*.78,0])
      }
      const v=run?.034:.016
      lift([0,v,0,v,0])
    }
    if(!count&&action!=='pause')throw Error('No matching body parts · '+action)
    segments.push({action,start:elapsed,duration:len,channels:count})
    elapsed+=len
  }
  if(!Object.keys(bones).length||elapsed>180)throw Error('Expected a moving clip up to 180 s')
  for(const part of Object.values(bones))for(const keys of Object.values(part)){
    if(keys[0].time>0)keys.unshift({...keys[0],time:0})
    if(keys.at(-1).time<elapsed)keys.push({...keys.at(-1),time:elapsed})
  }
  const report={segments,duration:elapsed,bones:Object.keys(bones).length,missing:[...missing],
    keys:Object.values(bones).flatMap(Object.values).reduce((n,keys)=>n+keys.length,0)}
  return {animation:{bones},report}
}
