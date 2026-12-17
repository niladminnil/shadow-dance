// Optional integration run. Provide Playwright through NODE_PATH or OSSA_PLAYWRIGHT.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const { chromium }=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root=resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'shadow-fx-life-'))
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
  const before=await page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const read=()=>page.evaluate(()=>OSSA.state.doc.studio.particles.at(-1))
  const pick=key=>root.locator('[data-life-tab='+key+']').click()
  const curves=root.locator('.sd-life-body').first(),colors=root.locator('.sd-life-body').last()
  const field=(box,k)=>box.locator('[data-life-field='+k+']')
  const act=(box,k)=>box.locator('[data-life-action='+k+']')
  const enter=async(box,k,value)=>{
    const input=field(box,k)
    await input.fill(String(value))
    await input.press('Enter')
  }
  const plot=async(box,x,y)=>{
    const graph=box.locator('.sd-life-graph')
    await graph.scrollIntoViewIfNeeded()
    const rect=await graph.boundingBox()
    return [rect.x+rect.width*x,rect.y+rect.height*y]
  }
  const drag=async(box,id,x,y)=>{
    const pos=await plot(box,x,y)
    const marker=box.locator('[data-life-node="'+id+'"]')
    const r=await marker.boundingBox()
    await page.mouse.move(r.x+r.width/2,r.y+r.height/2)
    await page.mouse.down()
    await page.mouse.move(...pos,{steps:4})
    await page.mouse.up()
  }
  await page.mouse.click(...await plot(curves,.45,.33))
  assert.equal(await curves.locator('[data-life-node]').count(),3)
  await drag(curves,1,.62,.5)
  assert(Math.abs(Number(await field(curves,'time').inputValue())-62)<1)
  assert(Math.abs(Number(await field(curves,'value').inputValue())-2)<.08)
  await enter(curves,'time',60)
  await enter(curves,'value',2.4)
  await pick('spin')
  await act(curves,'add').click()
  await enter(curves,'value',-1.25)
  await curves.locator('[data-life-node="1"]').press('ArrowRight')
  await pick('speed')
  await curves.locator('.sd-life-patterns button').nth(1).click()
  await pick('opacity')
  await curves.locator('.sd-life-patterns button').nth(3).click()
  await enter(curves,'value',1.8)
  assert.equal(await field(curves,'value').inputValue(),'0.15')
  await page.mouse.click(...await plot(colors,.5,.5))
  await enter(colors,'time',45)
  await enter(colors,'hex','E91bCf')
  assert(await root.locator('[data-fx=color]').isDisabled())
  assert.equal(await field(colors,'color').inputValue(),'#e91bcf')
  await drag(colors,1,.35,.5)
  assert(Math.abs(Number(await field(colors,'time').inputValue())-35)<1)
  await enter(colors,'time',35)
  await picture('life-gradient')
  await pick('colorKeys')
  for(const [time,color] of [[.3,'#ff9010'],[.9,'#73ccff']]){
    await scrub(time)
    await act(colors,'add').click()
    await enter(colors,'hex',color)
  }
  assert.equal(await colors.locator('[data-life-node]').count(),2)
  await scrub(.6)
  await page.waitForFunction(()=>Math.abs(parseFloat(document.querySelector('[data-life=colorKeys] .sd-life-playhead').style.left)-50)<.01)
  await act(colors,'add').click()
  assert.equal(await field(colors,'color').inputValue(),'#b9ae88')
  await act(colors,'remove').click()
  await colors.locator('[data-life-node="1"]').click()
  await enter(colors,'time',.85)
  await picture('life-color-keys')
  assert.equal(await page.evaluate(()=>JSON.stringify(OSSA.state.doc)),before)
  await root.locator('[data-action=save]').click()
  const saved=await read()
  assert.deepEqual(saved.lifeCurves.size,[{time:0,value:1},{time:.6,value:2.4},{time:1,value:1}])
  assert.deepEqual(saved.lifeCurves.spin[1],{time:.51,value:-1.25})
  assert.equal(saved.lifeCurves.opacity.length,5)
  assert.equal(saved.lifeCurves.speed[1].value,1)
  assert.deepEqual(saved.gradient[1],{time:.35,color:'#e91bcf'})
  assert.deepEqual(saved.colorKeys,[{time:.3,color:'#ff9010'},{time:.85,color:'#73ccff'}])
  await root.getByRole('button',{name:'撤销',exact:true}).click()
  assert.equal(await page.evaluate(()=>JSON.stringify(OSSA.state.doc)),before)
  await root.getByRole('button',{name:'重做',exact:true}).click()
  assert.deepEqual(await read(),saved)
  await root.locator('[data-emitter="4"]').click()
  await pick('size')
  await curves.locator('[data-life-node="1"]').click({button:'right'})
  assert.equal(await curves.locator('[data-life-node]').count(),2)
  await act(curves,'reset').click()
  await act(colors,'reset').click()
  assert(await root.locator('[data-fx=color]').isEnabled())
  await pick('colorKeys')
  await act(colors,'reset').click()
  assert.equal(await colors.locator('[data-life-node]').count(),0)
  assert.deepEqual(await read(),saved)
  await root.locator('[data-action=save]').click()
  const reset=await read()
  assert(!reset.lifeCurves.size&&!reset.gradient&&!reset.colorKeys)
  assert.deepEqual(reset.lifeCurves.spin,saved.lifeCurves.spin)
  await root.getByRole('button',{name:'撤销',exact:true}).click()
  assert.deepEqual(await read(),saved)
  await page.keyboard.press('Escape')
  const reopened=await page.evaluate(async()=>{
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {State}=await import('/src/editor/state.js')
    const {text}=await saveProject(OSSA.state,{download:false})
    const other=new State()
    await openProjectFile(other,new Blob([text]))
    return other.doc.studio.particles.at(-1)
  })
  assert.deepEqual(reopened,saved)
  const sampling=await page.evaluate(async()=>{
    const {sampleParticles,validLifeCurves,validFxColors}=await import('/src/core/particles.js')
    const s=OSSA.state,emitter=s.doc.studio.particles.at(-1)
    const valid=validLifeCurves(emitter.lifeCurves)&&validFxColors(emitter.gradient)&&validFxColors(emitter.colorKeys,36000)
    const frame=extra=>sampleParticles(s.skel,[{...emitter,...extra}])[0].particles
    s.setAnim('walk');s.setTime(.6)
    const current=frame({}),plain=frame({lifeCurves:undefined}),neutral=frame({colorKeys:undefined})
    s.setTime(.05)
    frame({})
    s.setTime(.6)
    return {valid,count:current.length,repeat:JSON.stringify(current)===JSON.stringify(frame({})),
      size:current.some((p,i)=>p.size!==plain[i]?.size),
      tint:current.some((p,i)=>p.g!==neutral[i]?.g)}
  })
  console.log(sampling)
  assert(sampling.valid&&sampling.count&&sampling.repeat&&sampling.size&&sampling.tint)
  for(const [width,height,theme,lang] of [[1440,900,'classic','zh-CN'],[1280,720,'atelier','en'],[1024,768,'aurora','ja'],[950,740,'atelier','ru'],[750,690,'classic','de']]){
    await page.setViewportSize({width,height})
    await page.evaluate(async([theme,lang])=>{
      document.documentElement.dataset.theme=theme
      const {selectLocale}=await import('/src/i18n/index.js')
      await selectLocale(lang)
      OSSA.studio.open('粒子特效')
    },[theme,lang])
    await pick('spin')
    await pick('colorKeys')
    const sizes=await root.locator('.sd-life').evaluateAll(nodes=>nodes.map(n=>[n.clientWidth,n.scrollWidth]))
    assert(sizes.length===2&&sizes.every(([w,sw])=>w>100&&sw<=w+1),JSON.stringify(sizes))
    console.log(lang,theme,sizes)
    await picture('life-'+lang)
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors,[])
  console.log('PASS FX life node drag, spin reversal, limits, gradients, tint keys, seek, reset, undo/redo, reopen and locales')
}finally{await browser?.close();server.kill()}
