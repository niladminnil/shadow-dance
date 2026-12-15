// Display preferences never enter the rig or its undo history.
export const boneTones = {
  sky: ['#d5f1ff','#88d7ff','#60acdf'],
  mint: ['#ddfff4','#7be3c7','#3bb8a2'],
  lilac: ['#f2eaff','#c4afff','#9780dd'],
}
const hover = ['#ffffff','#c6fff7','#79e1da']
const selected = ['#fff5c7','#ffd16c','#efa13a']
const ink = '#15283d'

export function boneDisplay(value) {
  const clamp=(n,lo,hi,base)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):base
  return {
    tone: Object.hasOwn(boneTones,value?.tone) ? value.tone : 'sky',
    scale:clamp(value?.scale,.6,1.8,1),
    alpha:clamp(value?.alpha,.2,1,.88),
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

export function paintBone(ctx,{head,tail,length},role,display) {
  const active=role==='selected', hot=role==='hover'
  const [rim,body,shade]=active?selected:hot?hover:boneTones[display.tone]
  const r=boneRadius(length,display.scale,active||hot)
  const point=length<2
  const angle=point?0:Math.atan2(tail.y-head.y,tail.x-head.x)
  ctx.save()
  ctx.translate(head.x,head.y)
  ctx.rotate(angle)
  ctx.lineJoin='round'
  ctx.beginPath()
  if(point) {
    // A zero-length controller has a pivot but no direction.
    ctx.arc(0,0,r,0,Math.PI*2)
  }else{
    // The contact angle of the two tangents from (length,0) to the root circle.
    const a=Math.acos(r/length)
    ctx.moveTo(length,0)
    ctx.arc(0,0,r,a,2*Math.PI-a)
    ctx.closePath()
  }
  ctx.strokeStyle=ink
  ctx.lineWidth=active?3.1:hot?2.8:2.25
  ctx.stroke()
  if(r>=3.3) {
    // A narrow highlight across the base leaves the full shaft legible.
    const fill=ctx.createLinearGradient(0,-r,0,r)
    fill.addColorStop(0,rim)
    fill.addColorStop(.52,body)
    fill.addColorStop(1,shade)
    ctx.fillStyle=fill
  }else ctx.fillStyle=body
  ctx.fill()
  if(active||hot){
    ctx.strokeStyle=rim
    ctx.lineWidth=.95
    ctx.stroke()
  }
  if(r>=1.9) {
    ctx.beginPath()
    ctx.arc(0,0,r*(active ? .46 : .39),0,Math.PI*2)
    ctx.fillStyle=ink
    ctx.fill()
    if(active&&r>=4){
      ctx.beginPath();ctx.arc(0,0,r*.21,0,2*Math.PI)
      ctx.fillStyle=rim;ctx.fill()
    }
  }
  ctx.restore()
}
