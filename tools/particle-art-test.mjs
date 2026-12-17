// Artwork import, painting, collection and portable project regression in an isolated Edge profile.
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
  const capture=async name=>{
    const dir=process.env.ART_SHOTS
    if(dir)await page.screenshot({path:join(dir,name+'.png')})
  }
  page.on('dialog',d=>d.accept())
  const go=async()=>{
    await page.waitForSelector('#desks [data-desk=fx]')
    await page.evaluate(()=>{OSSA.state.setAnim('walk');OSSA.state.setTime(.65);OSSA.state.selectBone('torso')})
    await page.click('#desks [data-desk=fx]')
    await page.locator('.sd-fx-workspace aside input[type=range]').evaluate(e=>{
      e.value=.65;e.dispatchEvent(new Event('input'))
    })
  }
  const art=page.locator('dialog.fx-art-dialog[open]')
  const button=key=>page.locator('[data-art-action="'+key+'"]')
  const active=async()=>{await page.waitForSelector('.fx-art-dialog:not([aria-busy]) [data-art-action=use]:enabled')}
  const pane=page.locator('dialog.particle-paint[open]')
  const draw=async()=>{
    const canvas=pane.locator('#slice-canvas')
    await canvas.waitFor()
    const box=await canvas.boundingBox()
    const at=(x,y)=>page.mouse.move(box.x+x*box.width,box.y+y*box.height,{steps:6})
    await at(.25,.5);await page.mouse.down();await at(.5,.25);await at(.75,.5);await at(.5,.75);await at(.25,.5);await page.mouse.up()
  }
  const snapshot=()=>page.evaluate(()=>{
    const {state:s}=OSSA
    return [JSON.stringify(s.doc),s.assets.images.size,s.undoStack.length]
  })
  const before=await snapshot()
  await go()
  await button('open').click()
  await button('draw').click()
  await draw()
  await pane.locator('[data-act=apply]').click()
  await active()
  await button('paint').click()
  await pane.locator('[data-paint=add]').click()
  await draw()
  await pane.locator('[data-act=apply]').click()
  await active()
  assert.equal(await art.locator('.fx-art-card').count(),2)
  await button('use').click()
  await art.waitFor({state:'hidden'})
  const field=k=>page.locator('[data-fx="'+k+'"]')
  const key=await field('image').inputValue()
  assert.match(key,/^particle-.*\.png$/)
  assert.equal(await field('originalColor').isChecked(),true)
  const blank=await snapshot()
  assert.deepEqual(blank,before,'draft must not mutate the project')
  await field('name').fill('White diamond')
  await page.click('[data-fx-save-preset]')
  await page.waitForSelector('[data-preset^="p-"]')
  await page.click('[data-action=save]')
  const saved=await snapshot()
  assert.equal(saved[1],1)
  assert.equal(saved[2],before[2]+1)
  const inspect=k=>page.evaluate(name=>{
    const {state:s}=OSSA,record=s.assets.images.get(name)
    return [record.width,record.height,record.paint.layers.length,s.doc.studio.particles[0].image]
  },k)
  assert.deepEqual(await inspect(key),[128,128,3,key])
  await page.keyboard.press('Escape')
  await page.evaluate(()=>OSSA.state.undo())
  assert.deepEqual(await snapshot(),before)
  await page.evaluate(()=>OSSA.state.redo())
  assert.deepEqual(await snapshot(),saved)
  const native=await page.evaluate(async()=>{
    const {saveProject}=await import('/src/editor/io.js')
    return (await saveProject(OSSA.state,{download:false})).text
  })
  await page.reload()
  await go()
  await page.selectOption('.fx-library select','user')
  await page.click('[data-preset^="p-"]')
  await page.waitForFunction(()=>document.querySelector('[data-fx=name]').value==='White diamond')
  assert.equal(await field('image').inputValue(),key)
  await page.click('[data-action=save]')
  assert.deepEqual(await inspect(key),[128,128,3,key])
  await button('open').click()
  await active()
  for(let i=2;i>0;i--){
    await button('delete').click()
    await page.waitForFunction(n=>document.querySelectorAll('.fx-art-card').length===n,i-1)
    if(i>1)await active()
  }
  assert.deepEqual(await inspect(key),[128,128,3,key])
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="95" height="61"><path fill="#ffaa40" d="M48 1L94 30 48 60 0 30Z"/></svg>'
  await art.locator('[type=file]').setInputFiles([{name:'copper.svg',mimeType:'image/svg+xml',buffer:Buffer.from(svg)},
    {name:'bad.png',mimeType:'image/png',buffer:Buffer.from('broken')}])
  await active()
  assert.equal(await art.locator('.fx-art-card').count(),1)
  assert.ok((await art.locator('[role=status]').textContent()).includes('bad.png'))
  await button('use').click()
  await page.keyboard.press('Escape')
  await page.evaluate(async text=>{
    const {openProjectFile}=await import('/src/editor/io.js')
    await openProjectFile(OSSA.state,new Blob([text]))
  },native)
  assert.deepEqual(await inspect(key),[128,128,3,key])
  await go()
  await page.selectOption('.fx-library select','all')
  await page.locator('.fx-card:has([data-preset=sword]) .fx-hide').click()
  assert.equal(await page.locator('[data-preset=sword]').count(),0)
  await page.selectOption('.fx-library select','hidden')
  await page.locator('.fx-card:has([data-preset=sword]) .fx-hide').click()
  await page.selectOption('.fx-library select','all')
  assert.equal(await page.locator('[data-preset=sword]').count(),1)
  await button('open').click()
  await button('project').click()
  await active()
  await button('paint').click()
  await pane.waitFor()
  await capture('project-art')
  await page.keyboard.press('Escape')
  await active()
  assert.deepEqual(errors,[])
  console.log('PASS particle art, 3-layer copy, atomic undo, restart, preset transfer, collection delete, files and project carryover')
} finally {await browser?.close();server.kill()}
