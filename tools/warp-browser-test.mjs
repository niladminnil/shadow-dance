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
// Real menu, pointer events, playback and project save in a temporary Edge profile.
  page.on('dialog',d=>d.accept())
  const loc=cls=>page.locator('.sd-warp .wp-'+cls)
  const open=async(theme)=>{
    await page.evaluate(theme=>{
      document.documentElement.dataset.theme=theme
      OSSA.state.selectSlot('torso')
    },theme)
    await page.locator('[data-menu=anim]').click()
    await page.getByText('二维变形器…',{exact:true}).click()
    await loc('grid').waitFor()
    await page.waitForFunction(()=>document.querySelector('.wp-grid')?.clientWidth>380)
    assert.match(await loc('target').evaluate(e=>e.selectedOptions[0].textContent),/torso/)
    const box=await page.locator('.sd-warp').evaluate(e=>[e.clientWidth,e.scrollWidth])
    assert.ok(box[1]<=box[0]+2,theme+' overflow '+box)
  }
  const snap=async label=>{
    if(process.env.WARP_SHOTS)await page.screenshot({path:join(process.env.WARP_SHOTS,label+'.png')})
  }
  const snapshot=()=>page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const initial=await snapshot()
  await open('atelier')
  await loc('sway').click()
  await snap('atelier')
  await loc('play').click()
  await page.waitForFunction(()=>document.querySelector('.wp-time').value>10)
  await loc('play').click()
  await loc('cancel').click()
  assert.equal(await snapshot(),initial)
  await open('aurora')
  const p=await loc('pad').boundingBox()
  await page.mouse.click(p.x+p.width-14,p.y+p.height/2)
  assert.match(await loc('values').innerText(),/X 1.00/)
  const g=await loc('grid').boundingBox()
  const z=.65*Math.min(g.width/114,g.height/99)
  const x=g.x+g.width/2-57*z,y=g.y+g.height/2-49.5*z
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+54,y+25,{steps:8})
  await page.mouse.up()
  await loc('undo').click()
  assert.ok(await loc('reset').isDisabled())
  await loc('redo').click()
  assert.ok(await loc('reset').isEnabled())
  await snap('aurora')
  await loc('save').click()
  await loc('target').waitFor({state:'hidden'})
  const saved=await snapshot()
  assert.notEqual(saved,initial)
  const result=await page.evaluate(async()=>{
    const s=OSSA.state
    s.setTime(.5)
    const slot=s.skel.slotByName.get('torso')
    const {saveProject}=await import('/src/editor/io.js')
    const {text}=await saveProject(s,{download:false})
    return [s.animName,slot.deform?.data?.[0],text.includes('xInput'),text.includes('Warp X')]
  })
  assert.match(result[0],/^XY/)
  assert.ok(result[1]>5 && result[2] && result[3],JSON.stringify(result))
  await page.evaluate(()=>OSSA.state.undo())
  assert.equal(await snapshot(),initial)
  await page.evaluate(()=>OSSA.state.redo())
  assert.equal(await snapshot(),saved)
  await page.evaluate(async()=>{
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const s=OSSA.state
    const {text}=await saveProject(s,{download:false})
    s.deleteAttachment('torso','torso')
    if(s.doc.studio.warps.length)throw Error('Dangling warp')
    await openProjectFile(s,new Blob([text]))
    if(!s.doc.studio.warps[0].forms[5][24])throw Error('Missing keyform on reload')
  })
  await open('atelier')
  await loc('sway').click()
  await loc('action').selectOption('bake')
  await loc('save').click()
  await loc('target').waitFor({state:'hidden'})
  assert.deepEqual(await page.evaluate(()=>{
    const s=OSSA.state
    return [s.animName,s.doc.animations[s.animName].deform.default.torso.torso.length]
  }),['FFD · torso',121])
  await open('aurora')
  await loc('remove').click()
  await loc('target').waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.warps.length),0)
  assert.deepEqual(errors,[])
  console.log('PASS Edge XY warp: both themes, cancel, grid drag, preview, project save, undo/redo, FFD bake and unbind')
} finally {await browser?.close();server.kill()}
