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
  const page=await browser.newPage({viewport:{width:1440,height:940}})
  const errors=[]
  page.on('response',r=>{if (r.status()>=400 && !r.url().endsWith('favicon.ico'))console.log('HTTP',r.status(),r.url().slice(0,120))})
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('dialog',dialog=>dialog.accept())
  page.setDefaultTimeout(10000)
  if (!process.env.OSSA_SKIP_SMOKE) {
    await page.goto(url+'tools/smoke.html')
    await page.waitForFunction(()=>!!window.__smoke,null,{timeout:60000})
    const result=await page.evaluate(()=>window.__smoke)
    console.log('WebGL smoke',result.passed+'/'+result.total,result.results.filter(r=>!r.ok))
    assert.equal(result.passed,result.total)
  }
  await page.goto(url+'?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  console.log('Loaded editor')
  await page.waitForFunction(()=>window.OSSA?.state.doc.bones.length>3)
  const studio=page.locator('.sd-studio')
  const close=()=>page.locator('#modal-root [data-close]').click()
  async function open(title) {
    await page.locator('[data-menu=studio]').click()
    await page.locator('#ctxmenu').getByText(title,{exact:false}).click()
    await studio.waitFor()
  }
  async function click(label) {
    await studio.getByRole('button',{name:label,exact:true}).first().click()
    await page.waitForTimeout(80)
    const status=await studio.locator('[role=status]').innerText()
    assert.equal(status,'')
  }
  await page.selectOption('#anim-select','')
  assert.equal(await page.evaluate(()=>OSSA.state.animName),null)
  await page.selectOption('#anim-select','idle')
  await page.locator('#btn-mode-graph').click()
  const graphPoint=async(which)=>page.evaluate(which=>{
    const tl=OSSA.timeline
    const rect=tl.canvas.getBoundingClientRect(), graph=tl.graph
    const point=which==='key' ? graph.dots.find(p=>p.x>220 && p.x<tl.w-60) : graph.handles.find(p=>p.which===0 && p.x>215)
    if (!point) throw new Error('No visible '+which)
    return [rect.x+point.x,rect.y+point.y]
  },which)
  await page.mouse.click(...await graphPoint('key'))
  const [hx,hy]=await graphPoint('handle')
  await page.mouse.move(hx,hy)
  await page.mouse.down()
  await page.mouse.move(hx+3,hy-11,{steps:4})
  await page.mouse.up()
  assert.ok(await page.evaluate(()=>OSSA.timeline.graph.chosen.keys.some(k=>k.curveAbsolute?.length)))
  await page.keyboard.press('Control+z')
  await page.locator('#btn-mode-dope').click()
  await open('参数与纠形')
  await click('保存参数')
  await click('保存驱动')
  await click('写帧')
  await close()
  await open('约束与物理')
  await studio.locator('label').filter({hasText:'作用骨骼'}).locator('select').selectOption('ribbon')
  await click('保存约束')
  await close()
  await open('交互状态机')
  await click('保存转换')
  await studio.locator('.sd-tools input[type=range]').evaluate(n=>{n.value=1;n.dispatchEvent(new Event('input'))})
  await page.waitForFunction(()=>document.querySelector('.sd-readout')?.textContent.includes('walk'))
  await close()
  await open('事件与音频')
  await click('保存事件')
  await close()
  await open('镜头与合成')
  await click('保存镜头')
  await studio.getByLabel('节点类型').selectOption('blur')
  await click('保存节点')
  await page.waitForFunction(()=>document.querySelector('.sd-readout')?.textContent.includes('shot1'))
  const pixels=await studio.locator('canvas').first().evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((n,i)=>i%4===3 && n>0))
  assert.ok(pixels)
  if (process.env.OSSA_TEST_LOG) await page.screenshot({path:join(process.env.OSSA_TEST_LOG,'Studio.png')})
  await close()
  const result=await page.evaluate(async()=>{
    const {state:s,studio}=OSSA
    const {saveProject,openProjectFile,exportSpine}=await import('/src/editor/io.js')
    const {State}=await import('/src/editor/state.js')
    const {Renderer}=await import('/src/render/renderer.js')
    const {sceneExport}=await import('/src/ui/studio-scenes.js')
    const {unzip}=await import('/src/core/zip.js')
    const saved=await saveProject(s,{download:false})
    const other=new State()
    await openProjectFile(other,new Blob([saved.text]))
    const feature=other.doc.studio
    feature.fps=2
    feature.width=480
    const renderer=new Renderer(document.createElement('canvas'))
    const seq=await sceneExport(other,renderer)
    const zip=await unzip(await seq.blob.arrayBuffer())
    const report=(await exportSpine(other,'4.2.0',{download:false})).report
    await studio.recovery.snapshot()
    return {channels:!!other.doc.animations.idle.studioInputs.control1,events:other.doc.animations.idle.events.length,
      controls:feature.inputs.length,drivers:feature.drivers.length,transitions:feature.transitions.length,
      physics:other.doc.physics.length,frames:Object.keys(zip).filter(f=>f.endsWith('.png')).length,
      warning:report.dropped.some(s=>s.includes('studio')),dirty:s.dirty}
  })
  console.log('Studio',result)
  assert.ok(Object.values(result).every(Boolean))
  await page.evaluate(()=>void OSSA.app.exportSpine('3.8.75'))
  await page.locator('.sd-report').first().waitFor()
  await close()
  await page.evaluate(()=>OSSA.studio.recovery.open())
  await page.locator('.sd-recovery section button').first().click()
  await page.waitForFunction(()=>!document.querySelector('#modal-root.open'))
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.inputs.length),1)
  const demo=await page.evaluate(async()=>{
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {exportInteractive}=await import('/src/ui/interactive-export.js')
    const {State}=await import('/src/editor/state.js')
    const {validateDoc}=await import('/src/core/validate.js')
    await OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=1')
    const s=OSSA.state
    const {text}=await saveProject(s,{download:false})
    const other=new State()
    await openProjectFile(other,new Blob([text]))
    other.setAnim('walk',{time:.6})
    const report=validateDoc(other.doc,{assets:other.assets})
    const probe={
      x:other.skel.bones[0].world.x,ffd:other.skel.slotByName.get('torso').deform?.data[0],
      events:other.doc.animations.walk.events.length,skins:other.skel.skinLayers,errors:report.errors,
    }
    other.setTime(.3)
    probe.satchelIndex=other.skel.drawOrder.indexOf(other.skel.slotByName.get('satchel').index)
    return {text,html:await (await exportInteractive(s)).blob.text(),probe}
  })
  assert.deepEqual(demo.probe,{x:32,ffd:-5,events:2,skins:['default','costume'],errors:[],satchelIndex:14})
  if (process.env.OSSA_TEST_LOG) {
    await writeFile(join(process.env.OSSA_TEST_LOG,'纸盒信使-制作示例.ossa.json'),demo.text)
    await writeFile(join(process.env.OSSA_TEST_LOG,'纸盒信使-互动演示.html'),demo.html)
    await open('镜头与合成')
    await page.waitForFunction(()=>document.querySelector('.sd-readout')?.textContent.includes('Delivery'))
    await page.screenshot({path:join(process.env.OSSA_TEST_LOG,'Studio.png')})
    await close()
  }
  assert.deepEqual(errors,[])
  console.log('Studio menus, rendering, recovery, re-open and export preflight passed')
} finally {
  await browser?.close()
  server.kill()
}
