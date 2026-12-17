// Particle shelf, viewport and persistence regression in an isolated Edge profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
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
  const shelf=page.locator('.sd-fx-presets')
  const canvas=page.locator('.sd-fx-workspace aside > canvas')
  const setTime=t=>page.locator('.sd-fx-workspace aside input[type=range]').evaluate((e,v)=>{
    e.value=v;e.dispatchEvent(new Event('input'))
  },t)
  await setTime(.6)
  const measure=()=>page.evaluate(async()=>{
    const items=document.querySelectorAll('[data-preset]'),times=[]
    const c=document.querySelector('.sd-fx-workspace aside > canvas')
    for(let i=0;i<68;i++)times.push(await new Promise(requestAnimationFrame))
    const dt=times.slice(8).map((n,i)=>n-times[i+7]).sort((a,b)=>a-b)
    return {tiles:items.length,frameP50:dt[30],frameP95:dt[57],size:[c.width,c.height],
      dragHandles:c.dataset.handles||'position'}
  })
  const result=await measure()
  assert.equal(result.tiles,9)
  console.log(JSON.stringify(result))
  if(!process.argv.includes('--baseline')){
    assert.equal(result.dragHandles,'origin angle width height spread')
    const tile=page.locator('[data-preset=lights] canvas')
    const image=()=>tile.evaluate(c=>c.toDataURL())
    const first=await image()
    await page.waitForTimeout(340)
    assert.notEqual(await image(),first)
    const pick=page.locator('.fx-library select')
    await page.locator('.fx-card:has([data-preset=sword]) .fx-star').click()
    await pick.selectOption('favorites')
    assert.equal(await shelf.locator('[data-preset]').count(),1)
    await pick.selectOption('ambient')
    assert.equal(await shelf.locator('[data-preset]').count(),5)
    await pick.selectOption('all')
    const f=k=>page.locator('[data-fx="'+k+'"]')
    await f('bone').selectOption('')
    const put=(k,value)=>f(k).evaluate((el,v)=>{
      el.value=v;el.dispatchEvent(new Event('input'))
    },value)
    for(const [k,v] of Object.entries({name:'Northwind',x:0,y:130,width:120,height:70,angle:90,spread:110}))await put(k,v)
    await page.waitForTimeout(130)
    // Locate the teal handle from actual rendered pixels rather than assuming the camera pivot.
    const b=await canvas.boundingBox()
    const center=await canvas.evaluate(c=>{
      const {width:w,height:h}=c,d=c.getContext('2d').getImageData(0,0,w,h).data
      let best=0,pt
      for(let y=6;y<h-6;y++)for(let x=6;x<w-6;x++){
        const k=(y*w+x)*4
        if(d[k]!==121||d[k+1]!==236||d[k+2]!==219)continue
        let count=0
        for(let u=-5;u<=5;u++)for(let v=-5;v<=5;v++){
          const j=k+(v*w+u)*4
          if(d[j]===121&&d[j+1]===236&&d[j+2]===219)count++
        }
        if(count>best){best=count;pt=[x,y]}
      }
      return pt
    })
    assert.ok(center)
    const at=(dx,dy)=>page.mouse.move(b.x+center[0]+dx,b.y+center[1]+dy,{steps:3})
    const drag=async(x,y,u,v)=>{await at(x,y);await page.mouse.down();await at(u,v);await page.mouse.up()}
    await drag(0,-76,76,0)
    assert.ok(Math.abs(Number(await f('angle').inputValue()))<2)
    await page.keyboard.down('Shift')
    await drag(110,87,145,110)
    await page.keyboard.up('Shift')
    assert.ok(Number(await f('width').inputValue())>120)
    assert.ok(Number(await f('height').inputValue())>70)
    await drag(145,0,70,0)
    assert.ok(Number(await f('width').inputValue())<120)
    await drag(0,110,0,45)
    assert.ok(Number(await f('height').inputValue())<70)
    await drag(28,-39,0,-48)
    assert.ok(Math.abs(Number(await f('spread').inputValue())-180)<5)
    await put('noise',64);await put('noiseFrequency',2.25)
    await put('floorY',10);await put('restitution',.72)
    await put('uvSpeed',-.5);await put('uvRepeat',2)
    await f('collision').evaluate(el=>el.click())
    await f('blend').evaluate(el=>{el.value='multiply';el.dispatchEvent(new Event('input'))})
    await page.locator('[data-fx-save-preset]').click()
    await page.waitForSelector('[data-preset^="p-"]')
    assert.equal(await pick.inputValue(),'user')
    await page.keyboard.press('Escape')
    await page.reload()
    await page.waitForFunction(()=>window.OSSA?.state?.skel?.boneByName.has('torso'))
    await open()
    await page.locator('.fx-library select').selectOption('favorites')
    assert.equal(await shelf.locator('[data-preset=sword]').count(),1)
    await pick.selectOption('user')
    await shelf.locator('[data-preset^="p-"]').click()
    assert.equal(await f('name').inputValue(),'Northwind')
    assert.ok(Math.abs(+await f('spread').inputValue()-180)<5)
    await page.locator('[data-action=save]').click()
    assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.particles[0].name),'Northwind')
    const values=await page.evaluate(()=>{
      const e=OSSA.state.doc.studio.particles[0]
      return [e.noise,e.noiseFrequency,e.collision,e.floorY,e.restitution,e.uvRepeat,e.uvSpeed,e.blend]
    })
    assert.deepEqual(values,[64,2.25,true,10,.72,2,-.5,'multiply'])
    await shelf.locator('.fx-delete').click()
    assert.equal(await shelf.locator('[data-preset]').count(),0)
    assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.particles.length),1)
    await pick.selectOption('all')
    console.log('PASS animated tiles, handle drags, area, presets, favorites, restore and project isolation')
  }
  assert.deepEqual(errors,[])
} finally {await browser?.close();server.kill()}
