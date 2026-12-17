// Layer canvases referenced by history, assets or a pending save are immutable.
// A stroke forks only the plane it writes. Property changes only copy descriptors.
export const paintLimit=48*1024*1024
export function plane(w,h,source,x=0,y=0){
  const c=document.createElement('canvas')
  c.width=w; c.height=h
  const ctx=c.getContext('2d',{willReadFrequently:true})
  if(source)ctx.drawImage(source,x,y)
  return c
}
const area=(layers,w,h)=>layers.reduce((n,l)=>n+(l.mask?2:1),0)*w*h
export function fits(layers,w,h) {
  return layers.length>0&&layers.length<=24&&w<=4096&&h<=4096&&area(layers,w,h)<=paintLimit
}
export function layer(pixels,name){
  return {pixels,name,mask:null,visible:true,locked:false,opacity:1,alphaLock:false}
}
export function activatePaint(s,original,working){
  if(s.layers)return
  s.layers=[{...layer(s.canvas,original),visible:false,locked:true},layer(s.canvas,working)]
  s.active=1
  s.editMask=false
  s.forkNeeded=true
}
export function paintTarget(s){
  if(!s.layers)return s.canvas
  const current=s.layers[s.active]
  const key=s.editMask?'mask':'pixels'
  if(s.forkNeeded){
    const p=current[key]
    current[key]=plane(s.canvas.width,s.canvas.height)
    const ctx=current[key].getContext('2d')
    if(p.getContext)ctx.putImageData(p.getContext('2d').getImageData(0,0,p.width,p.height),0,0)
    else ctx.drawImage(p,0,0)
    s.forkNeeded=false
  }
  return current[key]
}
export function writable(s){
  const l=s.layers?.[s.active]
  return !l||l.visible&&!l.locked
}
export function copyLayers(layers){
  return layers.map(l=>({...l}))
}
export function paintSnapshot(s,pixelStroke=false){
  const layers=copyLayers(s.layers)
  const key=s.editMask?'mask':'pixels'
  // An uninterrupted run on one editable plane needs a single read for undo.
  // Avoid allocating and re-uploading another canvas until a restore is requested.
  if(pixelStroke&&!s.forkNeeded){
    const src=layers[s.active][key]
    layers[s.active][key]=src.getContext('2d').getImageData(0,0,src.width,src.height)
  }else s.forkNeeded=true
  return {layers,active:s.active,editMask:s.editMask,
    selection:s.selection&&{...s.selection}}
}
export function growPaint(s,w,h,x,y){
  if(!fits(s.layers,w,h))return false
  const shift=src=>plane(w,h,src,x,y)
  const growMask=src=>{
    const c=shift(src),ctx=c.getContext('2d')
    ctx.fillStyle='#fff'
    ctx.fillRect(0,0,w,y);ctx.fillRect(0,y+src.height,w,h-y-src.height)
    ctx.fillRect(0,y,x,src.height);ctx.fillRect(x+src.width,y,w-x-src.width,src.height)
    return c
  }
  s.layers=s.layers.map(l=>({...l,pixels:shift(l.pixels),mask:l.mask&&growMask(l.mask)}))
  if(s.selection){s.selection.x+=x;s.selection.y+=y}
  s.forkNeeded=false
  s.buffer=null
  composePaint(s)
  return true
}
export function restorePaint(s,snapshot){
  s.layers=copyLayers(snapshot.layers)
  s.active=snapshot.active
  s.editMask=snapshot.editMask
  const l=s.layers[s.active],key=s.editMask?'mask':'pixels'
  if(l[key] instanceof ImageData){
    const data=l[key]
    l[key]=plane(data.width,data.height)
    l[key].getContext('2d').putImageData(data,0,0)
  }
  s.selection=snapshot.selection&&{...snapshot.selection}
  s.forkNeeded=true
  composePaint(s)
}
export function composePaint(s,rect){
  if(!s.layers)return
  const visible=s.layers.filter(l=>l.visible&&l.opacity>0)
  const {width:w,height:h}=s.layers[0].pixels
  if(visible.length===1&&!visible[0].mask&&visible[0].opacity===1&&visible[0].pixels.getContext){
    s.canvas=visible[0].pixels
    return
  }
  if(!s.buffer||s.buffer.width!==w||s.buffer.height!==h)s.buffer=plane(w,h)
  if(s.canvas!==s.buffer)rect=null
  s.canvas=s.buffer
  const ctx=s.canvas.getContext('2d')
  ctx.save()
  if(rect){
    ctx.beginPath()
    ctx.rect(rect.x,rect.y,rect.w,rect.h)
    ctx.clip()
  }
  ctx.clearRect(0,0,w,h)
  for(const l of visible){
    ctx.globalAlpha=l.opacity
    if(!l.mask)ctx.drawImage(l.pixels,0,0)
    else{
      if(!s.maskBuffer||s.maskBuffer.width!==w||s.maskBuffer.height!==h)s.maskBuffer=plane(w,h)
      const m=s.maskBuffer.getContext('2d')
      m.save()
      if(rect){m.beginPath();m.rect(rect.x,rect.y,rect.w,rect.h);m.clip()}
      m.globalCompositeOperation='copy'
      m.drawImage(l.pixels,0,0)
      m.globalCompositeOperation='destination-in'
      m.drawImage(l.mask,0,0)
      m.restore()
      ctx.drawImage(s.maskBuffer,0,0)
    }
  }
  ctx.restore()
}
// A quick stroke must retain a pre-existing workshop stack. The viewport draws
// on a fresh copy of its top ink layer, never on the archived composite. Clip
// to the actual texture so no out-of-bounds ink can appear upon reopening.
export function quickPaint(archive,canvas,name){
  const {width,height,x,y}=archive
  const layers=copyLayers(archive.layers)
  const top=layers.at(-1)
  const reuse=top.quick&&top.visible&&!top.locked&&!top.alphaLock&&!top.mask&&top.opacity===1
  if(!reuse&&!fits([...layers,{}],width,height))return
  const underlay=plane(canvas.width,canvas.height,reuse?null:canvas)
  if(reuse){
    layers.pop()
    const ctx=underlay.getContext('2d')
    if(layers.length){
      const base={layers}
      composePaint(base)
      ctx.drawImage(base.canvas,-x,-y)
    }
  }
  const ink=plane(width,height,reuse?top.pixels:null)
  layers.push({...layer(ink,reuse?top.name:name),quick:true})
  const ctx=ink.getContext('2d')
  ctx.translate(x,y)
  ctx.beginPath()
  ctx.rect(0,0,canvas.width,canvas.height)
  ctx.clip()
  return {
    paint:{...archive,active:layers.length-1,layers},ctx,
    refresh(cx,cy,r){
      const out=canvas.getContext('2d')
      const left=Math.floor(cx-r-1),top=Math.floor(cy-r-1)
      const side=Math.ceil(2*r)+4
      out.save()
      out.beginPath()
      out.rect(left,top,side,side)
      out.clip()
      out.clearRect(left,top,side,side)
      out.drawImage(underlay,0,0)
      out.drawImage(ink,-x,-y)
      out.restore()
    },
  }
}
// Normal workshop canvases fork before the next edit. The live viewport can
// still be midway through a single stroke when an asynchronous save begins.
export function paintForSave(archive){
  const top=archive?.layers.at(-1)
  if(!top?.quick||!top.pixels.getContext)return archive
  const layers=copyLayers(archive.layers)
  layers.at(-1).pixels=plane(archive.width,archive.height,top.pixels)
  return {...archive,layers}
}
export function savePaint(s,crop){
  if(!s.layers)return
  s.forkNeeded=true
  return {version:1,x:crop.x,y:crop.y,width:s.canvas.width,height:s.canvas.height,
    active:s.active,layers:copyLayers(s.layers)}
}
export function loadPaint(s,archive){
  if(!archive)return
  s.layers=copyLayers(archive.layers)
  s.active=archive.active
  s.editMask=false
  s.forkNeeded=true
  const dx=archive.x-s.original.x,dy=archive.y-s.original.y
  s.original.x+=dx;s.original.y+=dy
  s.pivot.x+=dx;s.pivot.y+=dy
  s.used={x:0,y:0,w:archive.width,h:archive.height}
  composePaint(s)
}
// Convert immutable raster planes to ordinary image payloads, or the inverse.
export async function mapPaint(archive,convert){
  const {version,width:w,height:h,x,y,active,layers}=archive
  if(version!==1||![w,h,x,y,active].every(Number.isInteger)||w<1||h<1||x<0||x>=w||y<0||y>=h||
    !Array.isArray(layers)||!fits(layers,w,h)||active<0||active>=layers.length)
    throw new Error('Invalid paint stack')
  const mapped=[]
  for(const l of layers){
    if(!l.pixels||typeof l.name!=='string'||l.name.length>200||!Number.isFinite(l.opacity)||l.opacity<0||l.opacity>1)
      throw new Error('Invalid paint layer')
    mapped.push({...(l.quick===true?{quick:true}:{}),name:l.name,opacity:l.opacity,visible:!!l.visible,locked:!!l.locked,alphaLock:!!l.alphaLock,
      pixels:await convert(l.pixels),mask:l.mask?await convert(l.mask):null})
  }
  return {version,width:w,height:h,x,y,active,layers:mapped}
}
export async function attachPaint(record,archive,decode){
  if(!archive)return
  if(!record||archive.x+record.width>archive.width||archive.y+record.height>archive.height)
    throw new Error('Invalid paint viewport')
  record.paint=await mapPaint(archive,async bytes=>{
    const bitmap=await decode(bytes)
    if(bitmap.width!==archive.width||bitmap.height!==archive.height)
      throw new Error('Invalid paint surface dimensions')
    return bitmap.image
  })
}
