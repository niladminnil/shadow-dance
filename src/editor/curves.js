import { curveOf, clamp, formatColor, parseColor, lerp } from '../core/math.js'
import { sampleMulti } from '../core/skeleton.js'
import { editorPalette } from './theme-palette.js'

const time=k=>k.time || 0
const colorProps={color:'rgba',rgba:'rgba',rgb:'rgb',twoColor:'rgba',rgba2:'rgba',rgb2:'rgb'}
export const keyRef=(row,key)=>({group:row.kind,name:row.name,track:row.track,time:time(key),
  ...(row.skinName!=null ? {skinName:row.skinName}:{})})
export const sameKey=(a,b)=>a.group===b.group && a.name===b.name && a.track===b.track && a.skinName===b.skinName && Math.abs(a.time-b.time)<1e-5

// Combined X/Y channels and Spine split tracks share one inspector field.
// Match the evaluator's split-axis precedence when both encodings exist.
export function boneProperty(track,channel=0) {
  if (track === 'rotate') return 'rotation'
  const parts = /^(translate|scale|shear)([xy]?)$/i.exec(track || '')
  if (!parts) return null
  const axis = parts[2].toLowerCase() || (channel ? 'y' : 'x')
  return parts[1] === 'translate' ? axis : parts[1]+axis.toUpperCase()
}

export function propertyTracks(tracks) {
  const result = new Map()
  for (const [track,keys] of Object.entries(tracks || {})) {
    if (!keys?.length) continue
    const pair = ['translate','scale','shear'].includes(track)
    for (let channel=0; channel<(pair?2:1); channel++) {
      const prop = boneProperty(track,channel)
      if (prop && (!pair || !result.has(prop))) result.set(prop,{track,channel,keys})
    }
  }
  return result
}

function properties(row) {
  const {track,kind}=row
  const scalar=(name,def=0,unit=false)=>({label:name,
    read:k=>k[name] ?? def,write:(k,v)=>{k[name]=unit?clamp(v,0,1):v}})
  if (kind==='bone') {
    if (track==='rotate') return [scalar('angle')]
    if (/^(translate|scale|shear)[xy]$/i.test(track)) return [scalar('value',track.startsWith('scale')?1:0)]
    if (['translate','scale','shear'].includes(track)) return ['x','y'].map(n=>scalar(n,track==='scale'?1:0))
  }
  if (kind==='studioInputs' || kind==='slider' || kind==='physics' && track!=='reset') return [scalar('value')]
  if (kind==='slot') {
    if (track==='alpha') return [scalar('value',1,true)]
    if (!Object.hasOwn(colorProps,track)) return []
    const two=['twoColor','rgba2','rgb2'].includes(track)
    const components=(name,fields)=>Array.from(fields,c=>({
      label:name+'.'+c,
      read:k=>parseColor(k[name] || (name==='dark'?'000000':'ffffffff'))[c],
      write:(k,v)=>{k[name]=formatColor({...parseColor(k[name] || (name==='dark'?'000000':'ffffffff')),[c]:v},fields.includes('a'))},
    }))
    return [...components(two?'light':'color',colorProps[track]),...two?components('dark','rgb'):[]]
  }
  if (kind==='ik') return [scalar('mix',1,true),scalar('softness')]
  if (kind==='path' && track!=='mix') return [scalar(row.keys.some(k=>track in k)?track:'value')]
  if (kind==='transform' || kind==='path') {
    const modern=row.keys.some(k=>k.mixRotate!=null || k.mixX!=null || k.curveAbsolute)
    const names=modern?['mixRotate','mixX','mixY','mixScaleX','mixScaleY','mixShearY']:['rotateMix','translateMix','scaleMix','shearMix']
    return names.slice(0,kind==='path'?(modern?3:2):names.length).map(n=>scalar(n,1,true))
  }
  return []
}

export function curveChannels(rows,palette=editorPalette().timeline.channels) {
  const list=[]
  for (const row of rows) {
    if (!row.keys?.length) continue
    const props=properties(row)
    props.forEach((prop,channel)=>{
      const id=JSON.stringify([row.kind,row.name,row.track,channel])
      const label=row.label+(props.length>1?' · '+prop.label.toUpperCase():'')
      list.push({...prop,id,label,channel,props,row,keys:row.keys,color:palette[list.length%palette.length]})
    })
  }
  return list
}

export function handlesFor(prop,channel,key,next) {
  const h=curveOf(key,channel)
  if (!h && key.curveAbsolute?.[channel]) return key.curveAbsolute[channel].slice()
  const [x,y,z,w]=Array.isArray(h)?h:[1/3,1/3,2/3,2/3]
  const v=prop.read(key), end=prop.read(next)
  return [lerp(time(key),time(next),x),lerp(v,end,y),lerp(time(key),time(next),z),lerp(v,end,w)]
}

export function setHandle(tr,key,next,which,x,y) {
  const all=tr.props.map((p,c)=>handlesFor(p,c,key,next))
  const h=all[tr.channel]
  h[which]=clamp(x,which?h[0]:time(key),which?time(next):h[2])
  h[which+1]=y
  delete key.curve
  key.curveAbsolute=all
}

export function curveSamples(tr) {
  return tr.keys.map(k=>{
    const curve=curveOf(k,tr.channel)
    const abs=k.curveAbsolute?.[tr.channel]
    return {time:time(k),value:tr.read(k),curve:curve || (k.curve==='inverse-stepped'?k.curve:null),curveAbsolute:abs?[abs]:undefined}
  })
}

export function plotCurve(tl,g,area,channels,colors=editorPalette().timeline) {
  const s=tl.state, chosen=channels.find(t=>t.id===tl.activeChannel) || channels[0]
  const len=Math.max(1,Math.floor((tl.h-67)/21))
  const first=clamp(tl.channelScroll || 0,0,Math.max(0,channels.length-len))
  tl.channelScroll=first
  const list=channels.slice(first,first+len)
  const graph=tl.graph={list,channels,area,chosen,handles:[],dots:[],first,len}
  g.save()
  g.fillStyle=colors.sidebar
  g.fillRect(0,22,area.x,tl.h)
  g.font='11px "Segoe UI", sans-serif'
  g.fillStyle=colors.emphasis
  g.fillText(chosen?.row.name || '—',10,40,area.x-20)
  g.fillStyle=colors.muted
  g.fillText(channels.length>len?'↕  '+(first+1)+' – '+(first+list.length)+' / '+channels.length:'',10,55)
  list.forEach((tr,i)=>{
    const y=61+i*21
    if (chosen===tr){g.fillStyle=colors.curveSelection;g.fillRect(0,y,area.x,20)}
    g.fillStyle=tr.color;g.fillRect(10,y+6,8,8)
    g.fillStyle=colors.strong;g.fillText(tr.row.name===chosen.row.name ? tr.label : tr.row.name+' · '+tr.label,26,y+14,area.x-35)
  })
  if (!chosen || area.h<1 || area.w<1) {g.restore();return}
  const tr=chosen
  const samples=curveSamples(tr)
  let min=Infinity,max=-Infinity
  for (const k of samples) {
    const h=k.curveAbsolute?.[0]
    min=Math.min(min,k.value,h?.[1]??Infinity,h?.[3]??Infinity)
    max=Math.max(max,k.value,h?.[1]??-Infinity,h?.[3]??-Infinity)
  }
  if (max-min<1e-6) {min--;max++}
  const pad=(max-min)*.25
  graph.min=tl.drag?.bounds?.min ?? min-pad
  graph.max=tl.drag?.bounds?.max ?? max+pad
  const toY=v=>area.y+area.h*(graph.max-v)/(graph.max-graph.min)
  g.beginPath();g.rect(area.x-5,23,area.w+5,tl.h-23);g.clip()
  for (let i=0;i<=4;i++) {
    const v=lerp(graph.min,graph.max,i/4),y=toY(v)
    g.fillStyle=colors.curveGrid;g.fillRect(area.x,y,area.w,1)
    g.fillStyle=colors.muted;g.fillText(String(+v.toFixed(3)),area.x+7,y-3)
  }
  g.strokeStyle=tr.color;g.lineWidth=1.6;g.beginPath()
  for(let x=area.x;x<=tl.w;x+=2) {
    const y=toY(sampleMulti(samples,tl.x2t(x),['value'],[samples[0].value])[0])
    if(x===area.x)g.moveTo(x,y)
    else g.lineTo(x,y)
  }
  g.stroke()
  const selected=k=>s.sel.keys.some(r=>sameKey(r,keyRef(tr.row,k)))
  for (const [i,key] of tr.keys.entries()) {
    const x=tl.t2x(time(key)), y=toY(tr.read(key)), next=tr.keys[i+1]
    const active=selected(key)
    if (next && (active || selected(next))) {
      const h=handlesFor(tr,tr.channel,key,next)
      for (const which of [0,2]) {
        const start=which?next:key,hx=tl.t2x(h[which]),hy=toY(h[which+1])
        g.beginPath();g.moveTo(tl.t2x(time(start)),toY(tr.read(start)));g.lineTo(hx,hy)
        g.strokeStyle=colors.handle;g.lineWidth=1;g.stroke()
        g.fillStyle=colors.selected;g.fillRect(hx-4,hy-4,8,8)
        graph.handles.push({x:hx,y:hy,tr,key,next,which})
      }
    }
    if(x<area.x-6 || x>tl.w+6)continue
    g.fillStyle=active?colors.selected:tr.color
    g.beginPath();g.arc(x,y,active?5:3.5,0,Math.PI*2);g.fill()
    if (active) {
      const label=String(+tr.read(key).toFixed(4))
      if (colors.valueHalo) {
        // Keep the value legible when the curve rises through the text.
        g.strokeStyle=colors.surface;g.lineWidth=colors.valueHalo;g.strokeText(label,x+8,y-5)
      }
      g.fillText(label,x+8,y-5)
    }
    graph.dots.push({x,y,tr,key,row:tr.row})
  }
  g.restore()
}
