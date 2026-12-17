// Loaded by Playwright interception on an isolated loopback origin. Each
// runtime solves live poses in Edge. Drawing and slot keys are deliberately
// held constant; the benchmark does not compare native editor renderers.
import {adapter} from './compare-adapters.mjs'
import {Renderer} from '../src/render/renderer.js'
import {Skeleton} from '../src/core/skeleton.js'
import {normalizeDoc} from '../src/core/spine.js'
import {Assets} from '../src/core/assets.js'

export async function start({engine,fixture,atlas}) {
  const external=p=>import('/runtime/'+p)
  const doc=normalizeDoc(JSON.parse(fixture))
  const stream=new Skeleton(doc),ref=new Skeleton(doc)
  const assets=new Assets()
  const image=await createImageBitmap(await (await fetch('/robot.png')).blob())
  assets.addAtlas(atlas,{'paper-robot.png':{image,width:image.width,height:image.height}})
  const canvas=document.querySelector('canvas')
  const renderer=new Renderer(canvas),gl=renderer.gl
  const info=gl.getExtension('WEBGL_debug_renderer_info')
  const gpu=info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
  if (!gpu || /swiftshader|software|warp|basic render|llvmpipe/i.test(gpu)) throw Error('No hardware WebGL2: '+gpu)
  const size={w:1024,h:1024},cam={x:0,y:132,zoom:3}
  const n=stream.bones.length
  if (n!==21 || !crossOriginIsolated) throw Error('Fixture or isolated context not ready')
  const sync=new Uint8Array(4)
  function draw(sk,pixels) {
    renderer.begin(cam,size,[0,0,0,0])
    renderer.drawSkeleton(sk,assets,{})
    renderer.flush()
    if (pixels) gl.readPixels(0,0,size.w,size.h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    else gl.readPixels(512,512,1,1,gl.RGBA,gl.UNSIGNED_BYTE,sync)
  }
  function apply(actor,slots) {
    for (let i=0;i<n;i++) {
      const source=actor.matrix(i),m=stream.bones[i].world
      m.x=source.worldX??source.x
      m.y=source.worldY??source.y
      m.a=source.a;m.b=source.b;m.c=source.c;m.d=source.d
      m.rot=Math.atan2(m.c,m.a)*180/Math.PI
    }
    for (let i=0;i<slots.length;i++) stream.slots[i].attachmentName=slots[i]
  }
  // All selected clips have only attachment switches in their slot timelines.
  // Fail on any data that cannot be represented by this common compositor.
  const diffs=[],pngs=[],hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    b=>b.toString(16).padStart(2,'0')).join('')
  let walker
  for(const [clip,frames] of [['idle',145],['wave',139],['walk',73]]) {
    const load=await adapter(engine,clip,atlas,external)
    const actor=load(JSON.parse(fixture))
    const animation=doc.animations[clip]
    for (const t of Object.values(animation.slots||{})) if (Object.keys(t).some(k=>k!=='attachment'))
      throw Error('Non-attachment slot timeline')
    const slots=[],matrices=new Float64Array(frames*n*6)
    const diff={clip,frames,translation:0,axis:0,minMarginPx:Infinity,images:[]}
    let cursor=0
    actor.start?.()
    for(let i=0;i<frames;i++) {
      const t=Math.min(ref.animDuration(clip),i/60)
      ref.applyAnimationAtTime(clip,t)
      slots.push(ref.slots.map(s=>s.attachmentName))
      actor.seek(t)
      apply(actor,slots[i])
      for (let j=0;j<n;j++) {
        const m=stream.bones[j].world,b=ref.bones[j].world
        for(const c of ['x','y','a','b','c','d']) {
          const delta=Math.abs(m[c]-b[c])
          if(!Number.isFinite(delta)) throw Error('Non-finite '+engine+' '+clip)
          const key=c==='x'||c==='y'?'translation':'axis'
          diff[key]=Math.max(diff[key],delta)
          matrices[cursor++]=m[c]
        }
      }
      const box=stream.computeBounds()
      const edge=Math.max(Math.abs(box.x-cam.x),Math.abs(box.x+box.w-cam.x),
        Math.abs(box.y-cam.y),Math.abs(box.y+box.h-cam.y))
      diff.minMarginPx=Math.min(diff.minMarginPx,Math.min(size.w,size.h)/2-edge*cam.zoom)
      if (!(diff.minMarginPx>=8)) throw Error('Clipped fixture '+clip)
      if(i===0 || i===24 || i===Math.floor(frames/2)) {
        const a=new Uint8Array(size.w*size.h*4),b=new Uint8Array(a.length)
        draw(ref,a)
        draw(stream,b)
        if (i===24) pngs.push({clip,png:canvas.toDataURL('image/png').split(',')[1]})
        let pixels=0,active=0,peak=0,total=0
        for(let j=0;j<b.length;j+=4) {
          let changed=false
          if(b[j+3]>0)active++
          for(let c=0;c<4;c++) {
            const d=Math.abs(a[j+c]-b[j+c])
            total+=d
            if(d>peak)peak=d
            if(d>2)changed=true
          }
          if(changed)pixels++
        }
        if(active<100000 || (engine==='shadow' && peak)) throw Error('Self-check failed')
        diff.images.push({i,active,pixels,peak,total,reference:await hash(a),actual:await hash(b)})
      }
    }
    diff.matricesSHA256=await hash(matrices)
    diffs.push(diff)
    if(clip==='walk') walker={actor:load(JSON.parse(fixture)),slots}
  }
  const stats=window.bench={frames:0,times:[],cpu:[],gaps:[],measuring:false,running:true}
  function frame() {
    const i=stats.frames%72,t0=performance.now()
    if(i===0)walker.actor.start?.()
    walker.actor.seek(i/60)
    apply(walker.actor,walker.slots[i])
    const cpu=performance.now()-t0
    draw(stream)
    if(stats.measuring) {
      stats.times.push(performance.now()-t0)
      stats.cpu.push(cpu)
      stats.gaps.push(t0-stats.last)
    }
    stats.last=t0
    stats.frames++
    if(stats.running)requestAnimationFrame(frame)
  }
  window.startBench=()=>{stats.start=performance.now();stats.measuring=true;return stats.frames}
  window.stopBench=()=>{
    stats.running=false
    const ms=performance.now()-stats.start
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('Hardware rendering failed')
    const p=(a,n)=>a[Math.ceil(a.length*n)-1]
    for(const a of [stats.times,stats.cpu,stats.gaps])a.sort((x,y)=>x-y)
    const frames=stats.times.length
    return {ms,frames,fps:frames*1000/ms,p50ms:p(stats.times,.5),p95ms:p(stats.times,.95),
      cpuMedianUs:p(stats.cpu,.5)*1000,cpuP95Us:p(stats.cpu,.95)*1000,callbackP95ms:p(stats.gaps,.95)}
  }
  frame()
  return {gpu,size,cam,diffs,pngs}
}
