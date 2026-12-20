// XY keyforms and a 4 × 4 bilinear lattice. Both axes grow in setup-world space.
// Displacements are fractions of the setup bounding box, not absolute pixels.
export const GRID = 4
const size = GRID * GRID * 2
const clamp = (x, max) => Math.min(max, Math.max(0, x))
export const blankForm = () => Array(size).fill(0)
export const sameTarget = (a,b) => !!a && a.slot === b.slot && a.skin === b.skin && a.attachment === b.attachment

export function validWarp(m) {
  return !!m && [m.slot,m.attachment,m.skin,m.xInput,m.yInput].every(s=>typeof s==='string' && s.length) &&
    m.xInput!==m.yInput && Array.isArray(m.forms) && m.forms.length===9 &&
    m.forms.every(form=>form===null || (Array.isArray(form) && form.length===size &&
      form.every(v=>Number.isFinite(v) && Math.abs(v)<=2))) &&
    Array.isArray(m.path) && m.path.length>=2 && m.path.length<=32 &&
    m.path.every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(v=>Number.isFinite(v) && Math.abs(v)<=1)) &&
    Number.isFinite(m.duration) && m.duration>=.1 && m.duration<=30
}

function cell(n,x,y) {
  const i = Math.min(n-2,Math.floor(x)), j = Math.min(n-2,Math.floor(y))
  const u = x-i, v = y-j, k = i+n*j
  return [k, k+1, k+n, k+n+1, (1-u)*(1-v), u*(1-v), (1-u)*v, u*v]
}

export function interpolateForm(forms,x,y) {
  const out = blankForm()
  const weights = cell(3,clamp(x+1,2),clamp(y+1,2))
  for (let k=0;k<4;k++) {
    const form = forms?.[weights[k]], mix = weights[k+4]
    if (!mix || !Array.isArray(form) || form.length !== size) continue
    for (let i=0;i<size;i++) {
      const v = form[i]
      if (Number.isFinite(v) && Math.abs(v)<=2) out[i] += mix*v
    }
  }
  return out
}

// One vertex may have several independent FFD offsets (weighted meshes).
// Project the same setup-world vector into each influence's local frame.
export function compileWarp(skel,slot,mesh) {
  const vertices = mesh.vertices, bones = mesh.bones
  if (!vertices?.length || mesh.type!=='mesh') return null
  const points = [], inverse = []
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,bi=0,vi=0
  while (vi<vertices.length) {
    const count = bones ? bones[bi++] : 1
    if (!Number.isInteger(count) || count<1 || (bones && bi+count>bones.length)) return null
    let x=0,y=0
    for (let i=0;i<count;i++) {
      const m = skel.setupWorldByIndex.get(bones ? bones[bi++] : slot.bone.index)
      if (!m) return null
      const det = m.a*m.d-m.b*m.c
      if (!Number.isFinite(det) || Math.abs(det)<1e-10) return null
      const vx=vertices[vi++], vy=vertices[vi++], w=bones ? vertices[vi++] : 1
      x += (m.a*vx+m.b*vy+m.x)*w
      y += (m.c*vx+m.d*vy+m.y)*w
      inverse.push(m.d/det,-m.b/det,-m.c/det,m.a/det)
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y)
    points.push({x,y,count})
  }
  const width=x1-x0,height=y1-y0
  if (width<1e-8 || height<1e-8 || !Number.isFinite(width+height) ||
      (bones && bi!==bones.length) || points.length*2!==mesh.uvs?.length) return null
  for (const p of points) p.cell=cell(GRID,(GRID-1)*(p.x-x0)/width,(GRID-1)*(p.y-y0)/height)
  return {points,inverse,x0,y0,width,height,length:inverse.length/2}
}

export function warpOffsets(compiled,form) {
  const {inverse,width,height,points} = compiled
  const offsets = new Float32Array(compiled.length)
  let index=0
  for (const p of points) {
    let dx=0,dy=0
    for(let j=0;j<4;j++) {
      const base=p.cell[j]*2, weight=p.cell[j+4]
      dx += weight*form[base]
      dy += weight*form[base+1]
    }
    dx *= width
    dy *= height
    for(let j=0;j<p.count;j++) {
      const i=index*2
      offsets[index++] = dx*inverse[i]+dy*inverse[i+1]
      offsets[index++] = dx*inverse[i+2]+dy*inverse[i+3]
    }
  }
  return offsets
}

const caches = new WeakMap()
function unchanged(a,b) {
  if (!a || !b) return a===b
  if (a.length!==b.length) return false
  for(let i=0;i<a.length;i++) if(a[i]!==b[i]) return false
  return true
}
function compiledMesh(skel,slot,mesh) {
  let cache = caches.get(skel)
  if (!cache) caches.set(skel,cache=new WeakMap())
  const old = cache.get(mesh)
  // Edits can change setup vertices or bone weights in place, before a rebuild.
  if (old && old.setup===skel.setupWorldByIndex && old.bone===slot.bone.index &&
      unchanged(old.vertices,mesh.vertices) && unchanged(old.bones,mesh.bones)) return old.compiled
  const compiled = compileWarp(skel,slot,mesh)
  if (compiled) cache.set(mesh,{compiled,setup:skel.setupWorldByIndex,bone:slot.bone.index,
    vertices:mesh.vertices.slice(),bones:mesh.bones?.slice()})
  return compiled
}

export function applyWarps(skel,anim,values) {
  const {inputs,warps}=skel.doc.studio
  const axis = name => {
    const input = inputs?.find(p=>p.name===name)
    return input && input.max>input.min ? 2*(values[name]-input.min)/(input.max-input.min)-1 : NaN
  }
  for (const model of warps) {
    if (!model || sameTarget(anim?.__editor?.warpBaked,model)) continue
    const slot=skel.slotByName.get(model.slot)
    if (!slot || slot.attachmentName!==model.attachment) continue
    const mesh=skel.getAttachment(slot.index,slot.attachmentName)
    if (mesh?.type!=='mesh' || skel.attachmentSource.get(mesh)?.skin!==model.skin) continue
    const x=axis(model.xInput), y=axis(model.yInput)
    if (!Number.isFinite(x+y)) continue
    const form=interpolateForm(model.forms,x,y)
    if (!form.some(Boolean)) continue
    const compiled=compiledMesh(skel,slot,mesh)
    if (!compiled) continue
    const offsets=warpOffsets(compiled,form)
    if (slot.deform?.attName===slot.attachmentName) {
      const previous=slot.deform.data
      if (previous.length!==offsets.length) continue
      for(let i=0;i<offsets.length;i++) offsets[i]+=previous[i]
    }
    slot.deform={attName:slot.attachmentName,data:offsets}
  }
}
