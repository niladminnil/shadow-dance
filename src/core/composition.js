import {layersAt} from './segments.js'
import { Skeleton } from './skeleton.js'
import { clamp, lerp } from './math.js'
import { zip } from './zip.js'
import { Cloth,celAt,drawLines } from './shot-art.js'
export const generators=['actor','image','cloth','vector']

export function sceneLength(shots) {
  return shots.reduce((s,shot)=>s + Math.max(0,Number(shot.duration)||0),0)
}

export function sceneAt(shots,time) {
  let start=0
  for (const [index,shot] of shots.entries()) {
    const end=start+shot.duration
    if (time < end || index===shots.length-1) {
      const local = clamp(time-start,0,shot.duration)
      const t = shot.duration ? local/shot.duration : 0
      const camera = {}
      for (const key of ['x','y','zoom']) {
        const initial=shot.start?.[key] ?? (key==='zoom' ? 1 : 0)
        camera[key]=lerp(initial,shot.end?.[key] ?? initial,t)
      }
      return {index,shot,local,camera}
    }
    start=end
  }
  return null
}

// Node names are local to a shot. Detect invalid graphs before allocating render targets.
export function renderOrder(nodes, output=nodes.at(-1)?.name) {
  const byName=new Map(nodes.map(n=>[n.name,n]))
  if (byName.size!==nodes.length) throw new Error('节点名重复')
  const pending=new Set(), done=new Set(), order=[]
  function visit(name) {
    if (done.has(name)) return
    if (pending.has(name)) throw new Error('节点循环引用 · '+name)
    const n=byName.get(name)
    if (!n) throw new Error('找不到输入节点 · '+name)
    pending.add(name)
    if (!generators.includes(n.kind)) visit(n.a)
    if (n.kind==='blend') visit(n.b)
    done.add(name)
    pending.delete(name)
    order.push(n)
  }
  if (nodes.length) visit(output)
  return order
}

export const blends=['source-over','multiply','screen','overlay','lighter','destination-in','destination-out','difference']
export const effects=['blur','brightness','contrast','grayscale','saturate','hue-rotate']
const makeCanvas=()=>document.createElement('canvas')
const number=(v,d=0)=>Number.isFinite(v) ? v : d

export class Compositor {
  constructor(state, renderer, cast=new Map()) {
    this.state=state
    this.renderer=renderer
    this.cast=cast
    this.rigs=new Map()
    this.cloths=new Map()
    this.pool=[]
  }
  pose(node,local,key=node) {
    const src=node.source ? this.cast.get(node.source) : this.state
    if (!src) throw new Error('缺少角色 · '+node.source)
    let rig=this.rigs.get(key)
    if (!rig || rig.doc!==src.doc) {
      rig=new Skeleton(src.doc)
      rig.setSkinLayers(node.skin ? [node.skin] : src.skel.skinLayers)
      this.rigs.set(key,rig)
    }
    if (node.segments?.length) {
      const layers=layersAt(node.segments,local,rig)
      rig.applyAnimationLayers(layers)
      return {rig,src,hidden:!layers.length}
    }
    const time=local*number(node.speed,1)+number(node.offset)
    const duration=rig.animDuration(node.clip)
    rig.applyAnimationAtTime(node.clip,duration ? ((time%duration)+duration)%duration : 0)
    return {rig,src}
  }
  actor(node,local,camera,size) {
    const {rig,src,hidden}=this.pose(node,local)
    const scale=clamp(number(node.scale,1),0.001,100)
    const cam={zoom:camera.zoom*scale,x:(camera.x-number(node.x))/scale,y:(camera.y-number(node.y))/scale}
    this.renderer.begin(cam,size,[0,0,0,0])
    if (!hidden) this.renderer.drawSkeleton(rig,src.assets,{hidden:src.hiddenSlots,meshFlipV:src.meshFlipV})
    return this.renderer.canvas
  }
  frame(shots,time,canvas) {
    const frame=sceneAt(shots,time)
    const out=canvas.getContext('2d'), size={w:canvas.width,h:canvas.height}
    out.clearRect(0,0,size.w,size.h)
    if (!frame) return
    const {shot,camera,local}=frame
    camera.zoom*=size.w/960
    const order=renderOrder(shot.nodes,shot.output || undefined)
    const buffers=new Map(), remaining=new Map()
    for (const n of order) for (const name of [n.a,n.b]) if (name) remaining.set(name,(remaining.get(name)||0)+1)
    let result
    for (const n of order) {
      const target=this.pool.pop() || makeCanvas()
      if (target.width!==size.w || target.height!==size.h) { target.width=size.w; target.height=size.h }
      const ctx=target.getContext('2d')
      ctx.save()
      ctx.clearRect(0,0,size.w,size.h)
      if (n.kind==='blend') ctx.drawImage(buffers.get(n.a),0,0)
      ctx.globalAlpha=clamp(number(n.opacity,1),0,1)
      if (n.kind==='actor') ctx.drawImage(this.actor(n,local,camera,size),0,0)
      else if (n.kind==='image') {
        const img=this.state.assets.images.get(n.image)?.image
        if (!img) throw new Error('找不到图片 · '+n.image)
        const z=camera.zoom*number(n.scale,1)
        ctx.translate(size.w/2+(number(n.x)-camera.x)*camera.zoom,size.h/2-(number(n.y)-camera.y)*camera.zoom)
        ctx.drawImage(img,-img.width*z/2,-img.height*z/2,img.width*z,img.height*z)
      } else if (n.kind==='vector' || n.kind==='cloth') {
        ctx.translate(size.w/2-camera.x*camera.zoom,size.h/2+camera.y*camera.zoom)
        ctx.scale(camera.zoom,-camera.zoom)
        if(n.kind==='vector') {
          ctx.translate(n.x||0,n.y||0)
          ctx.scale(n.scale||1,n.scale||1)
          drawLines(ctx,celAt(n,local)?.lines||[])
        } else {
          const actor=shot.nodes.find(a=>a.name===n.follow && a.kind==='actor')
          if(!this.cloths.has(n)) {
            if(n.follow && !actor) throw new Error('布料绑定角色已丢失')
            const anchor=t=>{
              if(!actor) return {x:n.x||0,y:n.y||0}
              const bone=this.pose(actor,t,n).rig.boneByName.get(n.bone)?.world
              if(!bone) throw new Error('布料绑定骨骼已丢失 · '+n.bone)
              const z=actor.scale||1
              return {x:(actor.x||0)+bone.x*z+(n.x||0),y:(actor.y||0)+bone.y*z+(n.y||0)}
            }
            this.cloths.set(n,new Cloth(n,anchor))
          }
          if(!actor?.segments?.length || actor.segments.some(x=>x.start<=local && local<x.start+x.length))
            this.cloths.get(n).draw(ctx,local,this.state.assets.images.get(n.texture)?.image)
        }
      } else if (n.kind==='blend') {
        if (blends.includes(n.blend)) ctx.globalCompositeOperation=n.blend
        ctx.drawImage(buffers.get(n.b),0,0)
      } else {
        if (!effects.includes(n.kind)) throw new Error('未知效果 · '+n.kind)
        const v=clamp(number(n.value,1),0,360)
        const amount=n.kind==='blur' ? Math.min(64,v)*size.w/960+'px' : n.kind==='hue-rotate' ? v+'deg' : v
        ctx.filter=n.kind+'('+amount+')'
        ctx.drawImage(buffers.get(n.a),0,0)
      }
      ctx.restore()
      buffers.set(n.name,target)
      for (const input of [n.a,n.b]) if (input) {
        remaining.set(input,remaining.get(input)-1)
        if (!remaining.get(input) && buffers.has(input)) { this.pool.push(buffers.get(input)); buffers.delete(input) }
      }
      result=target
    }
    if (result) { out.drawImage(result,0,0); this.pool.push(result) }
    return frame
  }
}

export async function renderSceneSequence(compositor,shots,fps=24,width=960,progress,audio) {
  if(!Number.isFinite(width)||width<1||width>8192||!Number.isFinite(fps)||fps<=0||fps>240) throw new Error('镜头输出尺寸或帧率无效')
  const canvas=makeCanvas()
  canvas.width=width
  canvas.height=Math.round(width*9/16)
  const count=Math.ceil(sceneLength(shots)*fps)
  if (!Number.isSafeInteger(count) || count<1 || count+(audio?2:1)>65535) throw new Error('请检查镜头时长和帧率')
  const files=[{name:'shots.json',data:JSON.stringify({fps,width,height:canvas.height,count,shots},null,2)}]
  if(audio) files.push({name:'mix.wav',data:audio})
  let bytes=audio?.length||0
  for (let i=0;i<count;i++) {
    if (progress?.(i,count)===false) throw new DOMException('Cancelled','AbortError')
    compositor.frame(shots,i/fps,canvas)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    if(!blob) throw new Error('镜头图像编码失败')
    bytes+=blob.size
    if (bytes>512*1024*1024) throw new Error('序列超过 512 MiB，请拆分镜头或降低分辨率')
    files.push({name:'frames/'+String(i).padStart(5,'0')+'.png',data:new Uint8Array(await blob.arrayBuffer())})
  }
  return {blob:new Blob([zip(files)],{type:'application/zip'})}
}
