import { GRID, interpolateForm, warpOffsets } from '../core/warp.js'
import { Renderer } from '../render/renderer.js'

function canvas2d(canvas) {
  const w=canvas.clientWidth, h=canvas.clientHeight, dpr=Math.min(2,window.devicePixelRatio||1)
  if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr)
  if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr)
  const ctx=canvas.getContext('2d')
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.lineCap='round'
  return {w,h,ctx}
}

function dot(ctx,x,y,r,fill,line) {
  ctx.beginPath()
  ctx.arc(x,y,r,0,2*Math.PI)
  ctx.fillStyle=fill
  ctx.fill()
  ctx.lineWidth=2
  ctx.strokeStyle=line
  ctx.stroke()
}

const margin=14
export function padValue(pad,x,y,snap) {
  const from=(v,span)=>Math.max(-1,Math.min(1,2*(v-margin)/(span-2*margin)-1))
  const u=from(x,pad.clientWidth),v=-from(y,pad.clientHeight)
  return snap && Math.hypot(Math.round(u)-u,Math.round(v)-v)<0.14 ?
    [Math.round(u),Math.round(v)] : [u,v]
}

export function drawPad(canvas,model,pos) {
  const {w,h,ctx}=canvas2d(canvas)
  const css=getComputedStyle(canvas)
  const color=css.getPropertyValue('--accent'), bg=css.getPropertyValue('--input'), ink=css.getPropertyValue('--txt')
  const to=([x,y])=>[margin+(w-2*margin)*(x+1)/2,margin+(h-2*margin)*(1-y)/2]
  ctx.beginPath()
  for(let i=-1;i<=1;i++) {
    ctx.moveTo(...to([i,-1]));ctx.lineTo(...to([i,1]))
    ctx.moveTo(...to([-1,i]));ctx.lineTo(...to([1,i]))
  }
  ctx.strokeStyle=css.getPropertyValue('--line')
  ctx.stroke()
  ctx.beginPath()
  for (const p of model.path)ctx.lineTo(...to(p))
  ctx.setLineDash([4,4])
  ctx.strokeStyle=color
  ctx.lineWidth=1.5
  ctx.stroke()
  ctx.setLineDash([])
  for(let i=0;i<9;i++) {
    const active=model.forms[i]?.some(Boolean)
    dot(ctx,...to([i%3-1,Math.floor(i/3)-1]),active?5:4,active?color:bg,active?color:ink)
  }
  dot(ctx,...to(pos),8,bg,color)
  dot(ctx,...to(pos),3,color,color)
}

export function stageRenderer(s,art,grid) {
  const renderer=new Renderer(art)
  const pose=Object.create(s.skel)
  pose.bones=s.skel.bones.map(b=>({world:b.setupWorld}))
  let points=[],sx,sy
  return {
    close(){renderer.gl.getExtension('WEBGL_lose_context')?.loseContext()},
    hit(x,y){return points.findIndex(([px,py])=>Math.hypot(px-x,py-y)<13)},
    delta(dx,dy){return [dx/sx,-dy/sy]},
    draw(item,model,pos,show,selected) {
      const {mesh,compiled,slot}=item
      points=[]
      const {ctx,w,h}=canvas2d(grid)
      if(!w || !h)return
      if(!compiled){renderer.begin({zoom:1,x:0,y:0},null,[0,0,0,0]);return}
      const {x0,y0,width,height}=compiled
      const zoom=0.65*Math.min(w/width,h/height)
      const form=interpolateForm(model.forms,...pos)
      const offsets=warpOffsets(compiled,form)
      const sample={...slot,bone:pose.bones[slot.bone.index],deform:{attName:slot.attachmentName,data:offsets}}
      renderer.begin({zoom,x:x0+width/2,y:y0+height/2},null,[0,0,0,0])
      renderer.drawAttachment(pose,sample,mesh,s.assets,{meshFlipV:s.meshFlipV})
      renderer.flush()
      if(!show)return
      sx=width*zoom; sy=height*zoom
      ctx.beginPath()
      for(let j=0;j<GRID;j++) for(let i=0;i<GRID;i++) {
        const n=points.length, x=w/2+(i/(GRID-1)+form[n*2]-0.5)*sx
        const y=h/2-(j/(GRID-1)+form[n*2+1]-0.5)*sy
        if(i){ctx.moveTo(...points[n-1]);ctx.lineTo(x,y)}
        if(j){ctx.moveTo(...points[n-GRID]);ctx.lineTo(x,y)}
        points.push([x,y])
      }
      ctx.lineWidth=2.6
      ctx.strokeStyle='#102535ad'
      ctx.stroke()
      ctx.lineWidth=1
      ctx.strokeStyle='#bcfbff'
      ctx.stroke()
      for(const point of points)dot(ctx,...point,selected?5:3,selected?'#fff':'#a9f0ff','#18455b')
    }
  }
}
