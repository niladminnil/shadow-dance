// These controls only style editor overlays. The rig, animation and exported
// frames never depend on a user's skin library or on the current UI theme.
export const boneTones = {
  sky: ['#d5f1ff','#88d7ff','#60acdf'],
  mint: ['#ddfff4','#7be3c7','#3bb8a2'],
  lilac: ['#f2eaff','#c4afff','#9780dd'],
  ink: ['#fdfdfb','#45434c','#171821'],
  peach: ['#fff6e6','#ffbba2','#c67991'],
}
const hover = ['#ffffff','#c6fff7','#79e1da']
const selected = ['#fff5c7','#ffd16c','#efa13a']
const presets = {
  ink: {ink:'#f8f6ed',selected:'#f36542',hover:'#6692ff',surface:'flat',edge:.85,pivot:.34,taper:.36},
  peach: {ink:'#574762',selected:'#74f5dc',hover:'#f9e2ff',surface:'facet',pivot:.43,taper:-.3},
}
export const boneSurfaces = ['satin','flat','facet']
const clamp=(n,lo,hi,base)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):base
const color=(s,fallback)=>typeof s==='string' && /^#[0-9a-f]{6}$/i.test(s)?s.toLowerCase():fallback

export function boneSkin(value) {
  const tone=typeof value?.tone==='string' && Object.hasOwn(boneTones,value.tone)?value.tone:'sky'
  const base=presets[tone] || {}
  return {
    tone,
    outline:value?.outline==='ring'?'ring':'cone',
    body:color(value?.body,boneTones[tone][1]),
    selected:color(value?.selected,base.selected || selected[1]),
    hover:color(value?.hover,base.hover || hover[1]),
    ink:color(value?.ink,base.ink || '#15283d'),
    surface:boneSurfaces.includes(value?.surface)?value.surface:base.surface || 'satin',
    scale:clamp(value?.scale,.6,1.8,1),
    alpha:clamp(value?.alpha,.2,1,.88),
    edge:clamp(value?.edge,.25,1.8,base.edge ?? 1),
    pivot:clamp(value?.pivot,.2,.6,base.pivot ?? .39),
    taper:clamp(value?.taper,-.75,.75,base.taper ?? 0),
  }
}

// Previously saved skins have no outline and must keep their original silhouette.
export function boneDisplay(value={outline:'ring',surface:'flat'}) {
  return {
    ...boneSkin(value),
    focus:value?.focus!==false, labels:value?.labels!==false, links:value?.links===true
  }
}

// Work in CSS pixels. For a very short projected bone the root must still
// fit strictly between the pivot and the tip, or there are no tangents.
export function boneRadius(length,scale,active=false) {
  const k=scale*(active?1.16:1)
  if(length<2)return 3.25*k
  return Math.min(length*.36,Math.min(6.4,2.65+length*.043)*k)
}

// Preserve the original shades for classic colors. Derive a highlight and
// shadow once per custom color instead of parsing them for every bone.
const originals=new Map([...Object.values(boneTones),hover,selected].map(p=>[p[1],p]))
const shades=new Map()
function palette(body) {
  if(originals.has(body))return originals.get(body)
  if(shades.has(body))return shades.get(body)
  const rgb=body.slice(1).match(/../g).map(n=>parseInt(n,16))
  const tint=(k,v)=>'rgb('+rgb.map(n=>Math.round(n*k+v)).join(',')+')'
  const colors=[tint(.42,148),body,tint(.72,0)]
  if(shades.size>=128)shades.clear()
  shades.set(body,colors)
  return colors
}

function bonePath(ctx,length,r,taper) {
  ctx.beginPath()
  if(length<2) {
    // A zero-length controller has a pivot but no direction.
    ctx.arc(0,0,r,0,Math.PI*2)
    return
  }
  // Both sides share the same tangent at the round base. Along the shaft
  // the width varies as (1-t)(1-taper*t²), strictly decreasing for all
  // slider values. Geometry always terminates in a single tip.
  const a=Math.acos(r/length)
  ctx.moveTo(length,0)
  const x=r*r/length, y=r*Math.sin(a), dx=(length-x)/3
  if(taper)ctx.bezierCurveTo(length-dx,y*(1-taper)/3,x+dx,2*y/3,x,y)
  ctx.arc(0,0,r,a,2*Math.PI-a)
  if(taper)ctx.bezierCurveTo(x+dx,-2*y/3,length-dx,-y*(1-taper)/3,length,0)
  ctx.closePath()
}

// The editing overlay stays in CSS pixels even as the model zooms. Ring
// centres are unpainted so a pivot remains legible over light or dark art.
export function ringRadius(display,emphasis=false){
  return (2.9+display.pivot*3.2)*display.scale*(emphasis?1.12:1)
}

function paintRing(ctx,length,clearance,display,emphasis,rim,body,shade){
  const radius=ringRadius(display,emphasis)
  const stroke=Math.min(radius*.62,Math.max(1.25,radius*.42))
  const edge=(emphasis ? .84:.68)*display.edge
  const start=radius+stroke*.5+edge
  const end=length-clearance,span=end-start
  const width=Math.min(span*.22,(1.55+Math.min(length,132)*.011)*display.scale*(emphasis?1.16:1))
  if(span>2.5){
    const peak=start+span*(.21-display.taper*.16)
    ctx.beginPath()
    ctx.moveTo(start,0)
    ctx.lineTo(peak,-width)
    ctx.lineTo(end,0)
    ctx.lineTo(peak,width)
    ctx.closePath()
    ctx.lineWidth=edge*2
    ctx.strokeStyle=display.ink
    ctx.stroke()
    if(display.surface==='flat'||width<1.5)ctx.fillStyle=body
    else{
      const fill=ctx.createLinearGradient(0,-width,0,width)
      fill.addColorStop(0,rim)
      fill.addColorStop(.5,body)
      if(display.surface==='facet')fill.addColorStop(.5,shade)
      fill.addColorStop(1,display.surface==='facet'?body:shade)
      ctx.fillStyle=fill
    }
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(0,0,radius,0,Math.PI*2)
  ctx.strokeStyle=display.ink
  ctx.lineWidth=stroke+2*edge
  ctx.stroke()
  ctx.strokeStyle=body
  ctx.lineWidth=stroke
  ctx.stroke()
}

export function paintBone(ctx,{head,tail,length,clearance=0},role,display) {
  // Also accept short descriptors used by preset thumbnails.
  if(!display?.body)display=boneSkin(display)
  const active=role==='selected', hot=role==='hover'
  const [rim,body,shade]=palette(active?display.selected:hot?display.hover:display.body)
  const r=boneRadius(length,display.scale,active||hot)
  ctx.save()
  ctx.translate(head.x,head.y)
  ctx.rotate(length<2?0:Math.atan2(tail.y-head.y,tail.x-head.x))
  ctx.lineJoin='round'
  if(display.outline==='ring'){
    paintRing(ctx,length,clearance,display,active||hot,rim,body,shade)
    ctx.restore()
    return
  }
  bonePath(ctx,length,r,display.taper)
  ctx.strokeStyle=display.ink
  ctx.lineWidth=(active?3.1:hot?2.8:2.25)*display.edge
  ctx.stroke()
  if(r>=3.3 && display.surface!=='flat') {
    const fill=ctx.createLinearGradient(0,-r,0,r)
    fill.addColorStop(0,rim)
    if(display.surface==='facet'){
      fill.addColorStop(.5,body)
      fill.addColorStop(.5,shade)
      fill.addColorStop(1,body)
    }else{
      fill.addColorStop(.52,body)
      fill.addColorStop(1,shade)
    }
    ctx.fillStyle=fill
  }else ctx.fillStyle=body
  ctx.fill()
  if(active||hot){
    ctx.strokeStyle=rim
    ctx.lineWidth=Math.min(.95,display.edge)
    ctx.stroke()
  }
  if(r>=1.9) {
    ctx.beginPath()
    ctx.arc(0,0,r*display.pivot*(active?46/39:1),0,Math.PI*2)
    ctx.fillStyle=display.ink
    ctx.fill()
    if(active&&r>=4){
      ctx.beginPath();ctx.arc(0,0,r*display.pivot*(21/39),0,2*Math.PI)
      ctx.fillStyle=rim;ctx.fill()
    }
  }
  ctx.restore()
}
