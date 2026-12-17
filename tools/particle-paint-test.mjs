// Particle painting, texture serialization and draft isolation regression in an isolated Edge profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-workspace-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = await new Promise((resolve, reject) => {
    let output = ''
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Server exit ' + code)))
    server.stdout.on('data', chunk => {
      output += chunk
      const site = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)
      if (site) resolve(site[0])
    })
  })
  browser = await chromium.launch({ channel: process.env.OSSA_BROWSER || 'msedge', headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => {console.error(e);errors.push(e.message)})
  await page.addInitScript(() => localStorage.setItem('studio.autosave', 'off'))
  await page.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(() => window.OSSA?.state?.skel?.boneByName.has('torso'))
  page.on('dialog',d=>d.accept())
  const open=async()=>{
    await page.evaluate(()=>{const s=OSSA.state;s.setAnim('walk');s.setTime(.6);s.selectBone('torso')})
    await page.click('#desks [data-desk=fx]')
  }
  await open()
  const parent=page.locator('.sd-fx-workspace')
  await parent.locator('[data-fx=name]').fill('Unsaved emitter')
  const previous=()=>page.evaluate(()=>JSON.stringify({
    doc:OSSA.state.doc,undo:OSSA.state.undoStack.length,assets:[...OSSA.state.assets.images.keys()],
    focus:document.activeElement.dataset.fx,dirty:OSSA.state.dirty,name:document.querySelector('[data-fx=name]').value,
  }))
  const initial=await previous()
  await page.evaluate(async()=>{
    const {paintParticle,decodeParticleLayers}=await import('/src/ui/particle-paint.js')
    window.fixture={paintParticle,decodeParticleLayers}
    const canvas=document.createElement('canvas')
    canvas.width=160;canvas.height=96
    fixture.source=canvas
    fixture.original=canvas.toDataURL()
    fixture.show=(input=fixture.source,layers,name='Flare <b>A</b>')=>{
      fixture.job=paintParticle({name,canvas:input,layers})
    }
  })
  const dialog=page.locator('dialog.particle-paint[open]')
  const board=dialog.locator('#slice-canvas')
  const apply=dialog.locator('[data-act=apply]')
  const action=key=>dialog.locator('[data-paint='+key+']').click()
  const waitForOpen=async(name='Flare <b>A</b>')=>{
    await dialog.waitFor()
    assert.equal(await page.locator('#slice-canvas').count(),1)
    assert.equal(await dialog.locator('.slice-sub').textContent(),name)
    assert.equal(await dialog.locator('.slice-sub b').count(),0)
    assert.equal(await dialog.locator('[data-tool=guide]').isVisible(),false)
    assert.equal(await dialog.locator('[data-paint=context]').isVisible(),false)
    assert.ok(await board.evaluate(c=>document.activeElement===c))
  }
  const stroke=async (start,end)=>{
    const box=await board.boundingBox()
    const at=([x,y])=>page.mouse.move(box.x+x*box.width,box.y+y*box.height,{steps:6})
    await at(start);await page.mouse.down();await at(end);await page.mouse.up()
  }
  await page.evaluate(()=>fixture.show())
  await waitForOpen()
  assert.ok(await apply.isDisabled())
  await page.keyboard.press('l')
  await stroke([.01,.4],[.98,.4])
  assert.equal(await board.evaluate(c=>c.width),160)
  await page.keyboard.press('Control+z')
  assert.ok(await apply.isDisabled())
  await page.keyboard.press('Control+y')
  assert.ok(await apply.isEnabled())
  await action('add')
  await dialog.locator('#paint-name').fill('Test layer')
  await dialog.locator('#paint-name').press('Tab')
  await board.focus()
  await stroke([.28,.23],[.5,.8])
  await action('mask')
  await page.keyboard.press('e')
  await stroke([.5,.7],[.5,.9])
  await action('mask')
  await board.focus()
  await page.keyboard.press('Control+Enter')
  await dialog.waitFor({state:'detached'})
  const first=await page.evaluate(async()=>{
    const r=fixture.first=await fixture.job
    const {canvas:c,layers}=r
    fixture.archive=JSON.stringify(layers)
    fixture.texture=c.toDataURL()
    const px=(x,y)=>c.getContext('2d').getImageData(x,y,1,1).data[3]
    return {w:c.width,h:c.height,n:layers.layers.length,mask:layers.layers[2].mask?.startsWith('data:image/png;base64,'),
      label:layers.layers[2].name,untouched:fixture.original===fixture.source.toDataURL(),
      left:px(0,38),right:px(159,38),empty:px(80,80)}
  })
  assert.equal(first.w,160);assert.equal(first.h,96)
  assert.equal(first.n,3);assert.ok(first.mask)
  assert.equal(first.label,'Test layer')
  assert.ok(first.untouched&&first.left>0&&first.right>0&&first.empty===0)
  assert.equal(await previous(),initial)
  await page.evaluate(()=>fixture.show(fixture.first.canvas,JSON.parse(fixture.archive)))
  await waitForOpen()
  assert.equal(await dialog.locator('.paint-layer').count(),3)
  assert.equal(await dialog.locator('#paint-name').inputValue(),'Test layer')
  await dialog.locator('#paint-name').fill('Copied layer')
  await dialog.locator('#paint-name').press('Tab')
  await apply.click()
  await dialog.waitFor({state:'detached'})
  assert.ok(await page.evaluate(async()=>{
    const result=await fixture.job
    return fixture.texture===result.canvas.toDataURL()&&result.layers.layers[2].name==='Copied layer'&&
      JSON.stringify(fixture.first.layers)===fixture.archive
  }))
  assert.equal(await previous(),initial)
  await page.evaluate(async()=>{
    const {first}=fixture
    fixture.show(first.canvas,await fixture.decodeParticleLayers(first.layers,first.canvas))
  })
  await waitForOpen()
  await stroke([.67,.52],[.9,.83])
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>fixture.job),null)
  assert.ok(await page.evaluate(()=>fixture.texture===fixture.first.canvas.toDataURL()))
  assert.equal(await previous(),initial)
  console.log('PASS fixed texture, undo, layer and mask roundtrip, cancellation, modal draft and history isolation',JSON.stringify(first))
  await page.evaluate(()=>fixture.show())
  await waitForOpen()
  assert.ok(await page.evaluate(async()=>{
    try{await fixture.paintParticle({canvas:fixture.source})}catch{return true}
    return false
  }))
  await action('add')
  await apply.click()
  assert.ok(await dialog.locator('#slice-note').textContent())
  assert.ok(await dialog.isVisible())
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>fixture.job),null)
  assert.equal(await page.evaluate(async()=>{
    const sample=fixture.first.layers
    const inputs=[
      {canvas:{width:0,height:1}},
      {canvas:fixture.source,layers:{...sample,width:1}},
      {canvas:fixture.source,layers:{...sample,height:sample.height+1}},
      {canvas:fixture.source,layers:{...sample,layers:sample.layers.map(l=>({...l,pixels:'https://bad.invalid/a.png'}))}},
    ]
    let rejected=0
    for(const params of inputs)try{await fixture.paintParticle(params)}catch{rejected++}
    return rejected
  }),4)
  await page.evaluate(()=>{
    const c=fixture.upload=document.createElement('canvas')
    c.width=160;c.height=96
    const g=c.getContext('2d')
    const star=(x,y,r)=>{
      g.save();g.translate(x,y);g.scale(r,r)
      const fill=g.createLinearGradient(-1,-1,1,1)
      fill.addColorStop(0,'#ffc68d');fill.addColorStop(.58,'#f69776');fill.addColorStop(1,'#a862d0')
      g.fillStyle=fill
      g.fill(new Path2D('M0 -1 Q.12 -.1 1 0 Q.12 .1 0 1 Q-.12 .1 -1 0 Q-.12 -.1 0 -1'))
      g.restore()
    }
    star(80,48,43);star(116,18,12);star(47,75,9)
    fixture.sample=c=>Array.from(c.getContext('2d').getImageData(80,48,1,1).data)
    fixture.show(c,null,'星辉')
  })
  await waitForOpen('星辉')
  const shots=process.env.PARTICLE_PAINT_SHOTS
  if(shots)await mkdir(shots,{recursive:true})
  const sizes=[]
  for(const [theme,width,height] of [['atelier',1440,900],['aurora',1280,720],['classic',1024,768]]){
    await page.setViewportSize({width,height})
    await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme)
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    for(const element of [apply,board]){
      assert.ok(await element.isVisible())
      const b=await element.boundingBox()
      assert.ok(b.width>0&&b.height>0&&b.x+b.width<=width+1&&b.y+b.height<=height+1,[theme,JSON.stringify(b)])
    }
    sizes.push([theme,Math.round((await board.boundingBox()).width)])
    if(shots)await page.screenshot({path:join(shots,'texture-'+theme+'.png')})
  }
  await dialog.locator('[data-act=from-slice]').click()
  assert.match(await dialog.locator('#slice-note').textContent(),/纹理/)
  await stroke([.07,.1],[.23,.14])
  await board.focus()
  await page.keyboard.press('Control+s')
  await dialog.waitFor({state:'detached'})
  assert.ok(await page.evaluate(async()=>{
    const result=await fixture.job
    return JSON.stringify(fixture.sample(result.canvas))===JSON.stringify(fixture.sample(fixture.upload))&&
      result.canvas.toDataURL()!==fixture.upload.toDataURL()
  }))
  assert.equal(await previous(),initial)
  console.log('PASS import retouch, guards, transparent save, themed canvas widths',JSON.stringify(sizes))

  assert.deepEqual(errors,[])
} finally {await browser?.close();server.kill()}
