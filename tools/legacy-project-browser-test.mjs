// Run with one or more previous-release project files. No project is overwritten.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp,readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const { chromium }=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root=resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'shadow-studio-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString()); if(site)ok(site[0])})
  })
  console.log('Server started')
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server'],timeout:20000})
  console.log('Edge started')
  const page=await browser.newPage({viewport:{width:1440,height:940}})
  const errors=[]
  page.on('response',r=>{if (r.status()>=400 && !r.url().includes('digest=1') && !r.url().endsWith('favicon.ico'))console.log('HTTP',r.status(),r.url().slice(0,120))})
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('dialog',dialog=>dialog.accept())
  page.setDefaultTimeout(10000)

  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(process.argv.length>2,'Provide one or more .ossa.json projects')


  for(const path of process.argv.slice(2)){
    const text=await readFile(path,'utf8')
    const report=await page.evaluate(async input=>{
      const {State}=await import('/src/editor/state.js')
      const {Renderer}=await import('/src/render/renderer.js')
      const {saveProject,openProjectFile}=await import('/src/editor/io.js')
      const {validateDoc}=await import('/src/core/validate.js')
      const s=new State()
      await openProjectFile(s,new Blob([input]))
      const renderer=new Renderer(document.createElement('canvas'))
      const draw=(src,clip,t)=>{
        src.setAnim(clip);src.setTime(t)
        renderer.begin({x:0,y:135,zoom:1.25},{w:512,h:384},[0,0,0,0])
        renderer.drawSkeleton(src.skel,src.assets)
        return renderer.canvas.toDataURL()
      }
      const next=new State()
      await openProjectFile(next,new Blob([(await saveProject(s,{download:false})).text]))
      let checked=0
      for(const clip of s.animNames()){
        const d=s.skel.animDuration(clip)
        for(const t of [0,d*.4,d*.7,d]){
          if(draw(s,clip,t)!==draw(next,clip,t))throw Error('Frame drift '+clip+' @ '+t)
          checked++
        }
      }
      return {clips:s.animNames().length,bones:s.doc.bones.length,checked,errors:validateDoc(next.doc,{assets:next.assets}).errors}
    },text)
    console.log(path.split(/[\\/]/).slice(-2).join('/'),JSON.stringify(report))
    assert.deepEqual(report.errors,[])
    assert.ok(report.checked>0)
  }
  assert.deepEqual(errors,[])
  console.log('PASS legacy project import, save as new project and rendered frame identity')
}finally{await browser?.close();server.kill()}
