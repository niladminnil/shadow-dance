import { imageFromBlob,normName } from './assets.js'
import { cloneDoc } from './spine.js'
import { Skeleton } from './skeleton.js'

// Build a complete new asset set off to the side. In particular, a cancelled
// capture must not append unreferenced frames to the artist's active project.
export async function bakeCubismLayer(state,{name,parent,x=0,y=0,size=512,fps=24,start=0,end,signal,progress,capture}) {
  const {doc,animName,assets,revision}=state
  if (!animName || !doc.animations[animName] || !state.skel.boneByName.has(parent)) throw new Error('请选择工程动作和父骨骼')
  if (![x,y,size,fps,start,end].every(Number.isFinite) || ![256,512,1024].includes(size) || fps<1 || fps>120 || start<0 || end<=start || end>86400) throw new Error('请检查帧率、位置和烘焙时间范围')
  const length=state.duration()
  const trimEnd=end<length-1e-6
  const steps=Math.ceil((end-start)*fps-1e-8)
  const count=Math.max(1,steps)+(trimEnd?0:1)
  if (count*size*size*4>128*1024*1024) throw new Error('烘焙预计超过 128 MiB 解码像素，请缩短区间或降低帧率、分辨率')
  function check() {
    signal?.throwIfAborted()
    if (state.doc!==doc || state.animName!==animName || state.revision!==revision || state.assets!==assets || state.editDepth) throw new Error('烘焙期间工程发生变化，请重试')
  }
  check()
  const base='Live2D_'+String(name||'model').slice(0,60).replace(/[^\p{L}\p{N}_-]/gu,'_')
  const occupied=new Set([...doc.bones,...doc.slots,...doc.skins.flatMap(s=>Object.keys(s.attachments || {}).map(name=>({name})))].map(item=>item.name))
  const existing=new Set([...assets.images.keys(),...assets.regions.keys()].map(normName))
  let slot=base,number=1
  while (occupied.has(slot) || Array.from({length:count},(_,i)=>normName(slot+'_f'+i)).some(key=>existing.has(key))) slot=base+'_'+(++number)
  const images=new Map(),keys=[],attachments={},target=assets.clone()
  const decoded=[]
  let committed=false
  try {
    for (let i=0;i<count;i++) {
      const time=!trimEnd && i===count-1?end:start+i/fps
      check()
      const blob=await capture(time,size)
      check()
      if (!blob || blob.type!=='image/png') throw new Error('未能取得透明图片')
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).join(',')
      let path=images.get(hash)
      if (!path) {
        path=slot+'_f'+i
        const image=await imageFromBlob(blob)
        decoded.push(image.image)
        if (image.width!==size || image.height!==size) throw new Error('烘焙图片大小不一致')
        target.addImage(path,image)
        images.set(hash,path)
        attachments[path]={type:'region',path,width:size,height:size,x:0,y:0,rotation:0,scaleX:1,scaleY:1}
      }
      if (keys.at(-1)?.name!==path) keys.push({time,name:path})
      progress?.(i+1,count)
    }
    if (trimEnd) keys.push({time:end,name:null})
    check()
    const next=cloneDoc(doc)
    next.bones.push({name:slot,parent,x,y,rotation:0,scaleX:1,scaleY:1,shearX:0,shearY:0,length:0})
    next.slots.push({name:slot,bone:slot,attachment:null,color:'ffffffff'})
    if (Array.isArray(next.drawOrder)) next.drawOrder.push(slot)
    let skin=next.skins.find(item=>item.name==='default')
    if (!skin) {skin={name:'default',attachments:{}};next.skins.push(skin)}
    ;(skin.attachments ||= {})[slot]=attachments
    const anim=next.animations[animName]
    ;(anim.slots ||= {})[slot]={attachment:keys}
    anim.duration=Math.max(length,end)
    const skel=new Skeleton(next)
    skel.setSkinLayers(state.skel.skinLayers)
    skel.applyAnimationAtTime(animName,start)
    if (skel.slotByName.get(slot)?.attachmentName!==keys[0].name) throw new Error('烘焙层采样未通过，已取消')
    state.beginEdit('Live2D · 烘焙到动作',{assets:true})
    committed=true
    try {
      state.doc=next
      state.assets=target
      state.skel=skel
      state.setMixEnabled(false)
      state.setAnim(animName,{time:start})
      state.selectBone(slot)
    } finally {state.endEdit()}
    state.emit('assets')
    state.emit('rebuild')
    return {slot,count,unique:images.size}
  } finally {
    if (!committed) for (const image of decoded) image.close?.()
  }
}
