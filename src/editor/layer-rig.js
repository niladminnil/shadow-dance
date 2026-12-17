// Work in the existing PSD group's coordinates. The texture stays in place
// while a major-axis chain and a continuous strip mesh are added underneath.
export function layerCandidates(s) {
  const base=s.doc.skins.find(k=>k.name==='default')
  if (!base || s.meshFlipV) return []
  const animations=Object.values(s.doc.animations)
  return s.doc.slots.filter(slot=>{
    const name=slot.name, key=slot.attachment
    const group=base.attachments[name]
    const a=group?.[key]
    if (!a || Object.keys(group).length!==1 || (a.type && a.type!=='region') || a.sequence ||
        !s.assets.images.has(a.path||key) || !(a.width>0 && a.height>0) || a.rotation ||
        (a.scaleX??1)!==1 || (a.scaleY??1)!==1) return false
    if (s.doc.skins.some(k=>k!==base && k.attachments[name])) return false
    return animations.every(anim=>!anim.slots?.[name]?.attachment &&
      !anim.deform?.default?.[name] && !anim.attachments?.default?.[name])
  }).map(slot=>slot.name)
}

// Vertex order walks down the left edge, then back along the opposite edge.
// Every vertex is on the convex boundary, including collinear points.
function strip(a, key, vertical, segments, index) {
  const mesh={type:'mesh',path:a.path||key,width:a.width,height:a.height,
    vertices:[],bones:[],uvs:[],triangles:[],hull:0}
  if (a.color) mesh.color=a.color
  const count=segments===1?1:6
  const length=vertical?a.height:a.width, thickness=vertical?a.width:a.height
  mesh.hull=2*(count+1)
  for (let i=0;i<mesh.hull;i++) {
    const side=i<=count?0:1
    const step=side ? mesh.hull-i-1 : i
    const u=step/count
    const x=u*length, y=(side-.5)*thickness
    if(vertical) mesh.uvs.push(side,u)
    else mesh.uvs.push(u,1-side)
    const w=segments===1?0:Math.min(1,Math.max(0,3*u-1))
    mesh.bones.push(w===0||w===1?1:2)
    if(w!==1) {mesh.bones.push(index);mesh.vertices.push(x,y,1-w)}
    if(w!==0) {mesh.bones.push(index+1);mesh.vertices.push(x-length/2,y,w)}
  }
  for(let i=0;i<count;i++) {
    const j=mesh.hull-1-i
    mesh.triangles.push(i,j,j-1,j-1,i+1,i)
  }
  return mesh
}

export function rigLayers(s,{slots,mode='auto'}={}) {
  const eligible=layerCandidates(s)
  if(slots===undefined) slots=eligible
  if(!Array.isArray(slots) || !slots.length || slots.some(n=>!eligible.includes(n)) ||
      !['auto','rigid','bend'].includes(mode)) throw Error('No eligible layers or unknown rig mode')
  const selected=new Set(slots)
  const base=s.doc.skins.find(k=>k.name==='default')
  const names=new Set(s.doc.bones.map(b=>b.name))
  const report={layers:0,bones:0,vertices:0}
  const allocate=stem=>{
    let name=stem
    for(let n=2;names.has(name);n++) name=stem+'_'+n
    names.add(name)
    return name
  }
  s.commit('图层自动绑骨',()=>{
    for(const slot of s.doc.slots) {
      if(!selected.has(slot.name)) continue
      const group=base.attachments[slot.name], key=slot.attachment
      const a=group[key], vertical=a.height>a.width
      const length=Math.max(a.width,a.height)
      const segments=mode==='bend' || (mode==='auto' && length>=1.8*Math.min(a.width,a.height)) ? 2 : 1
      const name=allocate(slot.name+'_joint')
      const index=s.doc.bones.length
      s.doc.bones.push({name,parent:slot.bone,length:length/segments,rotation:vertical?-90:0,
        x:(a.x||0)-(vertical?0:length/2), y:(a.y||0)+(vertical?length/2:0)})
      if(segments===2) s.doc.bones.push({name:allocate(name+'_tip'),parent:name,length:length/2,x:length/2})
      slot.bone=name
      group[key]=strip(a,key,vertical,segments,index)
      report.layers++
      report.bones+=segments
      report.vertices+=group[key].hull
    }
    s.rebuild()
  })
  return report
}
