import { GRID, blankForm, interpolateForm, sameTarget, warpOffsets } from '../core/warp.js'
import { regionCorners } from '../core/skeleton.js'

// Tessellate only when the user accepts. Include trimmed atlas geometry, retaining
// the texture's original UVs so transparent packing margins never sample adjacent art.
export function tessellateRegion(att,name,region,flipV=false) {
  const corners=regionCorners(att), uvs=[], vertices=[], triangles=[]
  const packed=region?.originalWidth>0 && region.originalHeight>0
  const steps=9 // Three spans per lattice cell
  for (let j=0;j<=steps;j++) for (let i=0;i<=steps;i++) {
    const u=packed ? (region.offsetX+region.width*i/steps)/region.originalWidth : i/steps
    const v=packed ? (region.originalHeight-region.offsetY-region.height+region.height*j/steps)/region.originalHeight : j/steps
    uvs.push(u,flipV ? 1-v : v)
    for(let axis=0;axis<2;axis++) {
      const start=corners[2+axis]
      vertices.push(start+(corners[4+axis]-start)*u+(corners[axis]-start)*v)
    }
    if (i<steps && j<steps) {
      const a=j*(steps+1)+i, b=a+steps+1
      triangles.push(a,a+1,b,a+1,b+1,b)
    }
  }
  const mesh={...att,type:'mesh',path:att.path||name,uvs,vertices,triangles,hull:0,edges:[]}
  for (const key of ['x','y','scaleX','scaleY','rotation']) delete mesh[key]
  return mesh
}

function unique(name,taken) {
  let next=name
  for(let i=2;taken(next);i++) next=name+' '+i
  return next
}

export function newWarp(target,inputs) {
  const name=axis=>unique('Warp '+axis,n=>inputs.some(p=>p.name===n))
  return {...target,xInput:name('X'),yInput:name('Y'),forms:Array(9).fill(null),
    path:[[0,0],[1,0],[0,0],[-1,0],[0,0]],duration:2}
}

export function swayForms() {
  return Array.from({length:9},(_,k)=>{
    const dx=k%3-1,dy=Math.floor(k/3)-1
    const form=blankForm()
    for (let j=0;j<GRID;j++) for(let i=0;i<GRID;i++) {
      const u=i/(GRID-1),v=j/(GRID-1), index=2*(j*GRID+i)
      form[index]=0.2*dx*v*v+0.12*dy*(0.5-u)
      form[index+1]=0.15*dy*v-0.04*dx*dx*v
    }
    return form
  })
}

export function pathSample(model,t) {
  const {path,duration}=model
  const p=Math.max(0,Math.min(t/duration,1))*(path.length-1)
  const i=Math.min(path.length-2,Math.floor(p)),f=p-i
  return path[i].map((x,j)=>x+(path[i+1][j]-x)*f)
}

function bake(model,compiled,fps) {
  const {path,duration}=model
  const times=new Set()
  const add=t=>times.add(Math.round(t*1e6)/1e6)
  if (!Number.isFinite(fps) || fps*duration>12000) throw new RangeError('warp budget')
  for(let i=0;i<fps*duration;i++) add(i/fps)
  // Also sample every knot and the exact point where either axis crosses zero.
  for (let i=0;i<path.length;i++) {
    const step=duration/(path.length-1)
    add(i*step)
    if (i===0) continue
    for(let k=0;k<2;k++) {
      const a=path[i-1][k], b=path[i][k]
      if (a*b<0) add((i-1+a/(a-b))*step)
    }
  }
  if (times.size*compiled.length>2000000) throw new RangeError('warp budget')
  return [...times].sort((a,b)=>a-b).map(time=>{
    const form=interpolateForm(model.forms,...pathSample(model,time))
    const vertices=Array.from(warpOffsets(compiled,form))
    if (!vertices.every(Number.isFinite)) throw new RangeError('warp offset')
    return {time,vertices}
  })
}

// Prepare all allocations before touching the document. Existing animations, even
// those with the same suggested name, are never overwritten.
export function prepareWarp(doc,model,mesh,compiled,mode) {
  const {skin,slot,attachment,xInput,yInput,path,duration}=model
  const target={skin,slot,attachment}
  const inputs=[...(doc.studio?.inputs || [])]
  for (const name of [xInput,yInput]) if (!inputs.some(p=>p.name===name))
    inputs.push({name,min:-1,max:1,value:0,listener:''})
  const warps=(doc.studio?.warps || []).filter(m=>!sameTarget(m,target))
  warps.push(structuredClone(model))
  const anim={slots:{[slot]:{attachment:[{time:0,name:attachment}]}}}
  if (mode==='bake') {
    const keys=bake(model,compiled,Math.max(60,doc.skeleton?.fps||30))
    anim.deform={[skin]:{[slot]:{[attachment]:keys}}}
    anim.__editor={warpBaked:target}
  } else if (mode==='live') {
    anim.studioInputs={}
    for(const [axis,name] of [xInput,yInput].entries()) {
      const {min,max}=inputs.find(p=>p.name===name)
      const keys=path.map((pair,i)=>({time:duration*i/(path.length-1),value:min+(max-min)*(pair[axis]+1)/2}))
      Object.defineProperty(anim.studioInputs,name,{value:keys,writable:true,configurable:true,enumerable:true})
    }
  }
  const name=mode==='bind' ? null : unique((mode==='bake'?'FFD · ':'XY · ')+attachment,n=>Object.hasOwn(doc.animations,n))
  return {name,apply(){
    const group=doc.skins.find(s=>s.name===skin).attachments[slot]
    group[attachment]=mesh
    doc.studio={...doc.studio,inputs,warps}
    if(name)doc.animations[name]=anim
  }}
}
