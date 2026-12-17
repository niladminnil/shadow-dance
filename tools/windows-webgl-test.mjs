// On Windows, collect PID-filtered GPU counters during the actual Shadow Dance
// WebGL draw path. The external root option permits comparing separate revisions.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { profileGPU } from './windows-gpu-profile.mjs'
import { mkdtemp,readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join,resolve } from 'node:path'
import assert from 'node:assert/strict'

assert.equal(process.platform,'win32','GPU performance counters require Windows')
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root=process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'shadow-gpu-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{
  cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((ok,fail)=>{
    server.once('error',fail)
    server.once('exit',code=>fail(new Error('Server exited '+code)))
    server.stdout.on('data',data=>{const m=/http:\/\/127\.0\.0\.1:\d+\//.exec(String(data)); if(m) ok(m[0])})
  })
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-gpu','--use-angle=d3d11']})
  const page=await browser.newPage({viewport:{width:1024,height:1024}})
  // A blank document on our local origin avoids loading an unrelated editor view.
  await page.route('**/gpu-test.html',route=>route.fulfill({contentType:'text/html',body:'<canvas></canvas>'}))
  await page.goto(url+'gpu-test.html')
  const scene=await page.evaluate(async()=>{
    const {Renderer}=await import('/src/render/renderer.js')
    const {normalizeDoc}=await import('/src/core/spine.js')
    const {Skeleton}=await import('/src/core/skeleton.js')
    const {Assets}=await import('/src/core/assets.js')
    const base='/samples/paper-robot/paper-robot.'
    const sk=new Skeleton(normalizeDoc(await (await fetch(base+'json')).json()))
    const assets=new Assets()
    const image=await createImageBitmap(await (await fetch(base+'png')).blob())
    assets.addAtlas(await (await fetch(base+'atlas')).text(),{'paper-robot.png':{image,width:image.width,height:image.height}})
    const renderer=new Renderer(document.querySelector('canvas')), gl=renderer.gl
    const debug=gl.getExtension('WEBGL_debug_renderer_info')
    const gpu=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
    if (!gpu || /swiftshader|software|warp|basic render|llvmpipe/i.test(gpu))
      throw Error('Hardware WebGL could not be verified: '+gpu)
    const sync=new Uint8Array(4), size={w:1024,h:1024}, cam={x:0,y:132,zoom:3}
    // Camera Y is an editor world coordinate. The original negative setting
    // left only the boots in frame, which a nonempty-alpha check missed.
    let minMarginPx=Infinity
    for(let i=0;i<72;i++) {
      sk.applyAnimationAtTime('walk',i/60)
      const box=sk.computeBounds()
      const edge=Math.max(Math.abs(box.x-cam.x),Math.abs(box.x+box.w-cam.x),
        Math.abs(box.y-cam.y),Math.abs(box.y+box.h-cam.y))
      minMarginPx=Math.min(minMarginPx,Math.min(size.w,size.h)/2-edge*cam.zoom)
      if(!(minMarginPx>=8)) throw Error('Clipped walk animation')
    }
    const stats=window.bench={frames:0,times:[],measuring:false,running:true}
    function draw(){
      const begin=performance.now()
      sk.applyAnimationAtTime('walk',(stats.frames%72)/60)
      renderer.begin(cam,size,[0,0,0,0])
      renderer.drawSkeleton(sk,assets,{})
      renderer.flush()
      // Include one explicit readback per frame. The measured cost includes the sync.
      gl.readPixels(512,512,1,1,gl.RGBA,gl.UNSIGNED_BYTE,sync)
      if (stats.measuring) stats.times.push(performance.now()-begin)
      stats.frames++
      if (stats.running) requestAnimationFrame(draw)
    }
    draw()
    const pix=new Uint8Array(size.w*size.h*4)
    gl.readPixels(0,0,size.w,size.h,gl.RGBA,gl.UNSIGNED_BYTE,pix)
    let active=0
    for(let i=3;i<pix.length;i+=4) if(pix[i]>0) active++
    if (active<100000 || gl.getError()!==gl.NO_ERROR) throw Error('WebGL draw validation failed')
    window.startBench=()=>{stats.start=performance.now();stats.measuring=true;return stats.frames}
    window.stopBench=()=>{
      stats.running=false
      const ms=performance.now()-stats.start
      if (gl.isContextLost() || gl.getError()!==gl.NO_ERROR) throw Error('WebGL draw failed during test')
      const t=stats.times.sort((x,y)=>x-y)
      return {ms,frames:t.length,fps:t.length*1000/ms,p50ms:t[t.length>>1],p95ms:t[Math.floor(t.length*.95)]}
    }
    const rgbaSHA256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pix)),
      n=>n.toString(16).padStart(2,'0')).join('')
    return {gpu,size,cam,minMarginPx,rgbaSHA256,activeFirstFrame:active,bones:sk.bones.length,slots:sk.slots.length,clip:'walk',fps:60}
  })
  const profile=await profileGPU(page,browser)
  const hash=async p=>createHash('sha256').update(await readFile(join(root,p))).digest('hex')
  const sha256=await hash('samples/paper-robot/paper-robot.json')
  const sources={skeleton:await hash('src/core/skeleton.js'),renderer:await hash('src/render/renderer.js')}
  console.log(JSON.stringify({browser:browser.version(),node:process.version,sha256,scene,sources,...profile},null,2))
} finally {
  try {await browser?.close()} finally {server.kill()}
}
