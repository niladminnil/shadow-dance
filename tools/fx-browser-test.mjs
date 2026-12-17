// Optional integration run. Provide Playwright through NODE_PATH or OSSA_PLAYWRIGHT.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp,writeFile } from 'node:fs/promises'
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
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.on('response',r=>{if (r.status()>=400 && !r.url().includes('digest=1') && !r.url().endsWith('favicon.ico'))console.log('HTTP',r.status(),r.url().slice(0,120))})
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('dialog',dialog=>dialog.accept())
  page.setDefaultTimeout(10000)

  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=3')))
  const log=process.env.OSSA_FX_DEMO
  page.on('console',m=>{if(m.text().startsWith('QA '))console.log(m.text())})

  if(process.env.OSSA_FX_ISOLATED)await page.addStyleTag({url:'/src/ui/studio-fx.css'})
  await page.evaluate(()=>{
    const {state:s}=OSSA
    s.setAnim('walk');s.setTime(.6);s.selectBone('near-hand')
    OSSA.studio.open('粒子特效')
  })
  const root=page.locator('.sd-studio.sd-fx-workspace')
  await root.locator('[data-preset=sword]').click()
  const scrub=async t=>root.locator('aside input[type=range]').evaluate((input,v)=>{
    input.value=v;input.dispatchEvent(new Event('input'))
  },t)
  await scrub(.6)
  await page.waitForFunction(()=>document.querySelector('.sd-tools .sd-readout')?.textContent.includes('拖尾 1'))
  const picture=async name=>{if(log)await page.locator('.modal').screenshot({path:join(log,name+'.png')})}
  await picture('fx-original')
  const dims=()=>root.evaluate(el=>[...el.children].map(p=>[p.offsetWidth,p.offsetHeight,p.scrollWidth,p.scrollHeight]))
  console.log('panels',await dims())
  const canvas=root.locator('aside > canvas'),chart=root.locator('.sd-fx-plot canvas')
  const plot=await chart.boundingBox()
  assert.ok(plot.width>400&&plot.height>=72)
  const xy=(key,val)=>({x:plot.x+40+(plot.width-53)*key/1.2,y:plot.y+24+(plot.height-34)*(1-val/66)})
  const key=xy(.6,55),to=xy(.72,42)
  await page.mouse.move(key.x,key.y);await page.mouse.down()
  await page.mouse.move(to.x,to.y,{steps:5});await page.mouse.up()
  const field=k=>root.locator('[data-key-field='+k+']')
  assert.ok(Math.abs(Number(await field('time').inputValue())-.72)<.01)
  assert.ok(Math.abs(Number(await field('value').inputValue())-42)<1)
  const click=xy(.5,20)
  await page.mouse.dblclick(click.x,click.y)
  assert.equal(await root.locator('[data-key-action=remove]').isEnabled(),true)
  await root.locator('[data-key-action=remove]').click()
  assert.equal(await root.locator('[data-key-action=remove]').isEnabled(),false)
  await root.locator('[data-channel=opacity]').click()
  await field('time').fill('.275')
  await field('value').fill('.85')
  await root.locator('[data-key-action=set]').click()
  await root.locator('[data-channel=trailWidth]').click()
  await scrub(.45)
  const edit=key=>root.locator('[data-fx='+key+']')
  await edit('halo').fill('0.8')
  await edit('trailMaterial').selectOption('silk')
  await edit('trailDuration').fill('0.55')
  await picture('fx-trail')
  const rect=await canvas.boundingBox()
  const drag=(x,y)=>page.mouse.move(rect.x+rect.width*x,rect.y+rect.height*y)
  await drag(.45,.5);await page.mouse.down();await drag(.68,.43);await page.mouse.up()
  await scrub(.84)
  const x=Number(await edit('x').inputValue())
  const read=()=>page.evaluate(()=>OSSA.state.doc.studio.particles)
  assert.equal((await read()).length,4)
  const save=root.locator('[data-action=save]')
  await save.click()
  const current=(await read()).at(-1)
  assert.equal(current.x,x)
  assert.equal(current.halo,.8)
  assert.equal(current.trailMaterial,'silk')
  assert.deepEqual(current.curves.opacity,[{time:.275,value:.85}])
  assert.equal(current.curves.rate.length,5)
  assert.ok(Math.abs(current.curves.rate[2].value-42)<1)
  // Reset an existing curve in a draft, then discard it. The document must not change.
  await root.locator('[data-key-action=reset]').click()
  assert.deepEqual((await read()).at(-1),current)
  await root.locator('[data-emitter="4"]').click()
  await root.getByRole('button',{name:'撤销',exact:true}).click()
  assert.equal((await read()).length,4)
  await root.getByRole('button',{name:'重做',exact:true}).click()
  assert.deepEqual((await read()).at(-1),current)
  await root.locator('[data-emitter="4"]').click()
  await scrub(.65)
  for(const [width,height,theme] of [[1440,900,'classic'],[1280,720,'atelier'],[1024,768,'aurora'],[750,690,'classic']]){
    await page.setViewportSize({width,height})
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme)
    await page.waitForTimeout(120)
    const d=await dims()
    assert.ok(d.every(([w,h,sw])=>sw<=w+2&&w>0&&h>0),JSON.stringify(d))
    assert.ok((await canvas.boundingBox()).height>110)
    await picture('fx-'+width)
  }
  await page.keyboard.press('Escape')
  const verified=await page.evaluate(async()=>{
    const {state:s}=OSSA
    const {Renderer}=await import('/src/render/renderer.js')
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {State}=await import('/src/editor/state.js')
    const {exportBakedFrames,diffPixels}=await import('/src/core/game-export.js')
    const {validateDoc}=await import('/src/core/validate.js')
    const {exportInteractive}=await import('/src/ui/interactive-export.js')
    const {text}=await saveProject(s,{download:false})
    window.fxProject=text
    const other=new State()
    await openProjectFile(other,new Blob([text]))
    const r=new Renderer(document.createElement('canvas'))
    const {files,manifest}=await exportBakedFrames(other,r,{animations:['walk'],fps:10})
    const {width:w,height:h,pivotX,pivotY}=manifest
    const camera={x:w/2-pivotX,y:pivotY-h/2,zoom:1}
    const copy=document.createElement('canvas')
    copy.width=w;copy.height=h
    const g=copy.getContext('2d',{willReadFrequently:true})
    function frame(state,time,particles){
      state.setAnim('walk');state.setTime(time)
      r.begin(camera,{w,h},[0,0,0,0])
      r.drawSkeleton(state.skel,state.assets,{particles})
      g.clearRect(0,0,w,h);g.drawImage(r.canvas,0,0)
      return g.getImageData(0,0,w,h)
    }
    const actual=frame(other,.6)
    const ribbons=r.stats.ribbons
    const without=other.doc.studio.particles.map(p=>({...p,trailWidth:0,curves:undefined}))
    without.at(-1).curves={...other.doc.studio.particles.at(-1).curves}
    delete without.at(-1).curves.trailWidth
    const changed=diffPixels(actual,frame(other,.6,without)).changed
    frame(other,.1)
    const replay=diffPixels(actual,frame(s,.6)).changed
    const image=await createImageBitmap(new Blob([files[6].data],{type:'image/png'}))
    g.clearRect(0,0,w,h);g.drawImage(image,0,0);image.close()
    const delta=diffPixels(actual,g.getImageData(0,0,w,h)).changed
    const html=await exportInteractive(other)
    window.take=()=>{const a=document.createElement('a');a.download='fx.html';a.href=URL.createObjectURL(html.blob);a.click()}
    return {ribbons,changed,replay,delta,frames:files.length,errors:validateDoc(other.doc,{assets:other.assets}).errors}
  })
  console.log(JSON.stringify(verified))
  assert.equal(verified.ribbons,1)
  assert.ok(verified.changed>0)
  assert.equal(verified.replay,0)
  assert.equal(verified.delta,0)
  assert.equal(verified.frames,13)
  assert.deepEqual(verified.errors,[])
  const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(()=>take())])
  const path=join(temp,'fx.html')
  await download.saveAs(path)
  const standalone=await browser.newPage()
  standalone.on('pageerror',e=>errors.push(e.message))
  await standalone.goto((await import('node:url')).pathToFileURL(path).href)
  await standalone.waitForFunction(()=>document.querySelector('#notice').hidden)
  await standalone.close()
  assert.deepEqual(errors,[])
  if(log){
    const {copyFile}=await import('node:fs/promises')
    await writeFile(join(log,'courier-fx.ossa.json'),await page.evaluate(()=>window.fxProject),'utf8')
    await copyFile(path,join(log,'courier-fx.html'))
  }
  console.log('PASS FX dock, timeline drag, seek, drafts, undo, material, WebGL, bake and standalone HTML')
}finally{await browser?.close();server.kill()}
