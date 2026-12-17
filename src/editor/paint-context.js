// Snapshot the live rig's triangle geometry. Use the same affine maps to paint
// pixels back into the selected texture and project the result onto the pose.
import {sliceSourceForAttachment} from '../core/sliceedit.js'
import {regionToCanvas} from '../core/automsh.js'
import {plane} from '../core/paint-layers.js'

const guides=new WeakMap()
function transform(a,b,c,p,q,r){
  const ab={x:b.x-a.x,y:b.y-a.y},ac={x:c.x-a.x,y:c.y-a.y}
  const det=ab.x*ac.y-ab.y*ac.x
  if(!Number.isFinite(det)||Math.abs(det)<1e-8)return
  const u=ac.y/det,v=-ab.y/det,w=-ac.x/det,z=ab.x/det
  const m=(k)=>[(q[k]-p[k])*u+(r[k]-p[k])*v,(q[k]-p[k])*w+(r[k]-p[k])*z]
  const [xx,xy]=m('x'),[yx,yy]=m('y')
  const matrix=[xx,yx,xy,yy,p.x-xx*a.x-xy*a.y,p.y-yx*a.x-yy*a.y]
  return {matrix,apply(pt,bounded=true){
    const dx=pt.x-a.x,dy=pt.y-a.y
    const s=dx*u+dy*w,t=dx*v+dy*z
    if(bounded&&(s< -1e-6||t< -1e-6||s+t>1.000001))return
    return {x:pt.x*xx+pt.y*xy+matrix[4],y:pt.x*yx+pt.y*yy+matrix[5]}
  }}
}
function project(row,ctx,image,dx=0,dy=0){
  ctx.save()
  if(row.quad){
    const t=row.paths[0].forward.matrix
    ctx.transform(...t)
    ctx.drawImage(image,-dx,-dy)
  }else for(const {tri,forward} of row.paths){
    ctx.save()
    ctx.beginPath()
    for(const v of tri)ctx.lineTo(v.x,v.y)
    ctx.closePath()
    ctx.clip()
    ctx.transform(...forward.matrix)
    ctx.drawImage(image,-dx,-dy)
    ctx.restore()
  }
  ctx.restore()
}
export function characterView(state,s){
  const skel=state.skel
  const rows=[]
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
  for(const id of skel.drawOrder){
    const slot=skel.slots[id],att=skel.currentAttachment(slot)
    if(!att||state.hiddenSlots.has(slot.name)||!['region','mesh','linkedmesh'].includes(att.type||'region'))continue
    const source=sliceSourceForAttachment(state.assets,{...att,__name:slot.attachmentName})
    if(!source)continue
    const target=source.mode===s.mode&&(s.mode==='image'?source.image===s.sourceImage:source.region===s.sourceRegion)
    const quad=!att.type||att.type==='region'
    const deform=slot.deform?.attName===slot.attachmentName?slot.deform.data:null
    const verts=quad?skel.computeWorldVertices(slot,att):skel.computeMeshVertices(slot,att,deform)
    if(!verts)continue
    const uv=quad?[0,1,0,0,1,0,1,1]:att.uvs
    const idx=quad?[0,1,2,2,3,0]:att.triangles
    if(!idx||!uv||uv.length!==verts.length)continue
    const src=[],dst=[]
    for(let i=0;i<verts.length;i+=2){
      const x=verts[i],y=-verts[i+1],u=uv[i],v=!quad&&state.meshFlipV?1-uv[i+1]:uv[i+1]
      const r=source.rect
      if(source.mode==='dst')src.push({x:u*source.page.width-r.x,y:v*source.page.height-r.y})
      else src.push({x:u*r.w,y:v*r.h})
      dst.push({x,y})
      minX=Math.min(minX,x);minY=Math.min(minY,y)
      maxX=Math.max(maxX,x);maxY=Math.max(maxY,y)
    }
    rows.push({target,slot:slot.name,source,quad,idx,src,dst,paths:[]})
  }
  const selected=rows.find(r=>r.target&&r.slot===s.slotName)||rows.find(r=>r.target)
  const side=Math.max(maxX-minX,maxY-minY)
  if(!selected||!Number.isFinite(side)||side<=0)return
  const scale=1200/side
  const width=Math.ceil((maxX-minX)*scale)+100,height=Math.ceil((maxY-minY)*scale)+100
  const background=plane(width,height),foreground=plane(width,height)
  let ctx=background.getContext('2d')
  ctx.globalAlpha=.36
  for(const row of rows){
    const {idx,src,dst,source}=row
    for(const v of dst){v.x=(v.x-minX)*scale+50;v.y=(v.y-minY)*scale+50}
    for(let i=0;i+2<idx.length;i+=3){
      const ids=[idx[i],idx[i+1],idx[i+2]]
      if(ids.some(n=>!src[n]))continue
      const tri=ids.map(n=>dst[n]),coords=ids.map(n=>src[n])
      const forward=transform(...coords,...tri),inverse=transform(...tri,...coords)
      if(forward&&inverse)row.paths.push({tri,forward,inverse})
    }
    if(row===selected){ctx=foreground.getContext('2d');ctx.globalAlpha=.42;continue}
    if(!row.paths.length)continue
    const r=source.rect
    if(r.w>4096||r.h>4096)continue
    const img=source.mode==='region'?regionToCanvas(source.region,source.page).canvas:
      source.mode==='dst'?plane(r.w,r.h,source.page.image,-r.x,-r.y):source.image.image
    project(row,ctx,img)
  }
  if(!selected.paths.length)return
  const factor=Math.sqrt(Math.abs(selected.paths[0].forward.matrix[0]*selected.paths[0].forward.matrix[3]-
    selected.paths[0].forward.matrix[2]*selected.paths[0].forward.matrix[1]))
  const guideKey=state.doc
  return {width,height,factor,slot:selected.slot,
    hit(pos){
      for(const t of selected.paths){
        const q=t.inverse.apply(pos)
        if(q)return {x:q.x+s.original.x,y:q.y+s.original.y}
      }
    },
    toView(p){
      const a={x:p.x-s.original.x,y:p.y-s.original.y}
      for(const t of selected.paths){
        const q=t.forward.apply(a)
        if(q)return q
      }
      return selected.quad?selected.paths[0].forward.apply(a,false):null
    },
    guide(p){
      if(!p){guides.delete(guideKey);return}
      guides.set(guideKey,{x:(p.x-50)/scale+minX,y:(p.y-50)/scale+minY})
    },
    draw(c){
      c.drawImage(background,0,0)
      project(selected,c,s.canvas,s.original.x,s.original.y)
      c.drawImage(foreground,0,0)
      const g=guides.get(guideKey)
      if(!g)return
      const x=(g.x-minX)*scale+50,y=(g.y-minY)*scale+50
      c.save()
      c.strokeStyle='#75e3db';c.setLineDash([8,5]);c.lineWidth=2
      c.beginPath();c.moveTo(0,y);c.lineTo(width,y);c.moveTo(x,0);c.lineTo(x,height);c.stroke()
      c.restore()
    }
  }
}
