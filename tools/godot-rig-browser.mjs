// Compare native Godot readbacks with the editor WebGL renderer for the same
// exported asset. Set OSSA_PLAYWRIGHT if Playwright is installed externally.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { unzip } from '../src/core/zip.js'

const [, , folder, godot] = process.argv
if (!folder || !godot) throw new Error('Expected output directory and Godot executable')
const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const output = resolve(folder)
const project = join(output,'project')
await mkdir(project,{recursive:true})
const server = spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',output],{
  cwd:resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server exited '+code)))
    server.stdout.on('data',b=>{const address=/http:\/\/127\.0\.0\.1:\d+\//.exec(String(b)); if(address)ok(address[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const page=await browser.newPage({acceptDownloads:true})
  const errors=[]
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('response',res=>{if(res.status()>=400)console.log('HTTP',res.status(),res.url())})
  page.on('dialog',dialog=>dialog.accept())
  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc,undefined,{timeout:10000})
  assert(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=1')))
  const download=page.waitForEvent('download')
  await page.evaluate(async()=>{
    const {exportGodotRig}=await import('/src/core/godot-rig.js')
    const s=OSSA.state
    s.skel.setSkinLayers(['costume'])
    const out=await exportGodotRig({...s,projectName:'纸盒信使',animName:'walk'})
    const link=document.createElement('a')
    link.href=URL.createObjectURL(out.blob)
    link.download=out.name
    link.click()
  })
  const archive=await download
  const path=join(output,archive.suggestedFilename())
  await archive.saveAs(path)
  const files=await unzip(await readFile(path))
  const data=JSON.parse(new TextDecoder().decode(files['Rig/skeleton.json']))
  assert.equal(data.textures.length,1)
  for(const [name,bytes] of Object.entries(files)) {
    const dest=join(project,name)
    await mkdir(dirname(dest),{recursive:true})
    await writeFile(dest,bytes)
  }
  const launch=(...args)=>{
    const run=spawnSync(godot,['--path',project,...args],{encoding:'utf8',windowsHide:true,timeout:120000})
    if(run.error)throw run.error
    if(run.stderr)console.error(run.stderr.slice(0,2400))
    assert.equal(run.status,0)
    assert.doesNotMatch(run.stderr,/ERROR:/)
  }
  launch('--headless','--import')
  launch('--headless','--quit-after','4')
  for(const mode of ['logic','render']) {
    const path=join(output,mode+'.json')
    launch(...(mode==='logic'?['--headless']:[]),'--script','res://QA/verify.gd','--','--result='+path,...(mode==='render'?['--capture']:[]))
    const report=JSON.parse(await readFile(path,'utf8'))
    assert(report.ok && report.poses===27 && report.max_delta<0.002)
  }
  const report=JSON.parse(await readFile(join(output,'render.json'),'utf8'))
  const bounds=data.bounds
  const captures=[]
  for (const frame of report.captures) {
    const png=await readFile(join(output,frame.png),'base64')
    const stats=await page.evaluate(async({frame,png,bounds})=>{
      const {Renderer}=await import('/src/render/renderer.js')
      const {Skeleton}=await import('/src/core/skeleton.js')
      const s=OSSA.state
      const sk=new Skeleton(structuredClone(s.doc))
      sk.setSkinLayers([frame.skin])
      sk.applyAnimationAtTime(frame.clip,frame.time)
      const r=window.testRigRenderer ||= new Renderer(document.createElement('canvas'))
      const [x,y,w,h]=bounds
      r.begin({x:x+w/2,y:-y-h/2,zoom:460/Math.max(w,h)},{w:512,h:512},[0,0,0,1])
      r.drawSkeleton(sk,s.assets,{hidden:s.hiddenSlots,meshFlipV:s.meshFlipV})
      r.flush()
      const pixels=new Uint8Array(512*512*4)
      r.gl.readPixels(0,0,512,512,r.gl.RGBA,r.gl.UNSIGNED_BYTE,pixels)
      // A transparent Godot viewport stores premultiplied RGB. Composite the
      // WebGL comparison against black and flip its bottom-origin scanlines.
      const source=Uint8Array.from(atob(png),c=>c.charCodeAt(0))
      const native=await createImageBitmap(new Blob([source],{type:'image/png'}))
      const ctx=new OffscreenCanvas(512,512).getContext('2d')
      ctx.drawImage(native,0,0)
      const got=ctx.getImageData(0,0,512,512).data
      let total=0,active=0,bad=0,worst=0
      for(let y=0;y<512;y++)for(let x=0;x<512;x++){
        const i=4*(y*512+x),j=4*((511-y)*512+x)
        if(got[i+3]===0 && !pixels[j] && !pixels[j+1] && !pixels[j+2])continue
        active++
        let peak=0
        for(let c=0;c<3;c++){
          const d=Math.abs(got[i+c]-pixels[j+c])
          total+=d
          peak=Math.max(peak,d)
        }
        worst=Math.max(worst,peak)
        if(peak>12)bad++
      }
      return {active,mean_abs_rgb:total/(3*active),peak_rgb:worst,pixels_over_12:bad}
    },{frame,png,bounds})
    captures.push({png:frame.png,...stats})
  }
  const result={browser:browser.version(),renderer:report.device,channels:'Premultiplied RGB, 8-bit, union of foreground pixels',
    frames:captures.length,worst_frame_mean_abs_rgb:Math.max(...captures.map(c=>c.mean_abs_rgb)),
    worst_fraction_over_12:Math.max(...captures.map(c=>c.pixels_over_12/c.active)),errors}
  console.log(result)
  result.ok=captures.length===27 && captures.every(c=>c.active>500 && c.mean_abs_rgb<3 && c.pixels_over_12/c.active<0.04) && !errors.length
  await writeFile(join(output,'webgl.json'),JSON.stringify({...result,captures},null,2))
  assert(result.ok)
} finally {
  if(browser)await browser.close()
  server.kill()
}
