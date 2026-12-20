// node tools/weight-island-test.mjs (OSSA_PLAYWRIGHT points at Playwright)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pickWeightIsland } from '../src/editor/weight-island.js'

const triangle = [{x:0,y:0},{x:10,y:0},{x:0,y:10}]
const hit = {x:3,y:3}
assert.equal(pickWeightIsland([0,1,2,3,4,5], [...triangle,...triangle],hit), null, 'ambiguous overlap')
assert.equal(pickWeightIsland([0,1,3], triangle,hit), null, 'invalid index')
assert.equal(pickWeightIsland([0,1,2], triangle,{x:8,y:8}), null, 'outside triangle')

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

  const overlay = page.locator('#overlay')
  const box = page.locator('dialog.weight-island')
  const setup = async mode => page.evaluate(mode => {
    const s = OSSA.state
    const mesh = {type:'mesh', path:'unused', locks:[1],
      uvs:[0,0,0,1,1,1,1,0,0,0,0,1,1,1],
      triangles:[0,1,2,0,2,3,4,5,6],
      vertices:[-110,-60,-110,60,-10,60,-10,-60,10,-60,10,60,110,60]}
    const attachments = { panel: { art: mesh } }
    if (mode === 'linked') attachments.panel.sibling = {type:'linkedmesh', parent:'art'}
    if (mode === 'locked') mesh.locks = [0,1,2,3]
    if (mode === 'weighted') {
      mesh.bones = Array(7).fill([1,0]).flat()
      mesh.vertices = mesh.vertices.flatMap((v,i)=>i%2 ? [v,1] : [v])
      mesh.vertices[12] = 10.0123456789
    }
    const animations = mode === 'ffd' ? {walk:{deform:{default:{panel:{art:[{time:0,vertices:[2,1]}]}}}}} : {}
    s.loadDoc({bones:[{name:'root'},{name:'arm',parent:'root',x:29,y:8,rotation:24,length:60}],
      slots:[{name:'panel',bone:'root',attachment:'art'}],skins:[{name:'default',attachments}],animations},
      s.assets,{noUndo:true})
    s.cam = {x:0,y:0,zoom:1}
    s.selectSlot('panel')
    s.selectBone('arm')
    s.tool = 'weight'
    OSSA.viewport.draw()
    return OSSA.viewport.w2s(-70,10)
  },mode)
  const doc = () => page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const undo = () => page.evaluate(()=>OSSA.state.undoStack.length)
  const open = position => overlay.click({position,modifiers:['Shift']})
  const position = await setup()
  const baseline = await doc()
  await open(position)
  await box.waitFor()
  assert.match(await box.textContent(), /4.*1.*3.*arm/)
  assert.deepEqual(await page.evaluate(()=>[...OSSA.viewport.weightPreview.changed]),[0,2,3])
  assert.equal(await undo(),0)
  assert.equal(await doc(),baseline)
  await page.keyboard.press('Escape')
  await box.waitFor({state:'detached'})
  assert.equal(await undo(),0)
  assert.equal(await doc(),baseline)
  await open(position)
  await box.locator('button').last().click()
  await box.waitFor({state:'detached'})
  const bound = await doc()
  assert.equal(await undo(),1)
  const weights = () => page.evaluate(()=>Array.from({length:7},(_,i)=>OSSA.state.vertexWeights('panel','art',i)))
  assert.deepEqual(await weights(),[1,0,1,1,0,0,0].map(boneIndex=>[{boneIndex,w:1}]))
  const positions = await page.evaluate(()=>{
    const view = OSSA.viewport
    const {slot,att} = view.deformTarget()
    return [...OSSA.state.skel.computeMeshVertices(slot,att,null)]
  })
  const original = JSON.parse(baseline).skins[0].attachments.panel.art.vertices
  positions.forEach((v,i)=>assert.ok(Math.abs(v-original[i])<1e-4,'setup pose at '+i))
  await open(position)
  assert.equal(await box.count(),0)
  assert.equal(await undo(),1)
  await page.evaluate(()=>OSSA.state.undo())
  assert.equal(await doc(),baseline)
  await page.evaluate(()=>OSSA.state.redo())
  assert.equal(await doc(),bound)
  await setup()
  await open(position)
  await page.evaluate(()=>OSSA.state.selectBone('root'))
  await box.locator('button').last().click()
  await box.waitFor({state:'detached'})
  assert.equal(await undo(),0)
  await setup('weighted')
  await open(position)
  await box.locator('button').last().click()
  await box.waitFor({state:'detached'})
  assert.equal(JSON.parse(await doc()).skins[0].attachments.panel.art.vertices[12],10.0123456789)
  assert.deepEqual(await weights(),[1,0,1,1,0,0,0].map(boneIndex=>[{boneIndex,w:1}]))
  for (const mode of ['linked','ffd','locked']) {
    await setup(mode)
    const before = await doc()
    await open(position)
    assert.equal(await box.count(),0,mode)
    assert.equal(await undo(),0)
    assert.equal(await doc(),before)
  }
  await setup()
  const vertex = await page.evaluate(()=>OSSA.viewport.w2s(-110,-60))
  await overlay.click({position:vertex})
  const painted = (await weights())[0][1].w
  assert.ok(painted>0 && painted<1)
  await overlay.click({position:vertex,modifiers:['Alt']})
  assert.equal((await weights())[0].length,1)
  assert.equal(await undo(),2)
  for (const theme of ['atelier','aurora']) {
    const started = performance.now()
    const p = await page.evaluate(theme=>{
      document.documentElement.dataset.theme = theme
      const s = OSSA.state
      const mesh = {type:'mesh', path:'unused', locks:[1], uvs:[0,0,0,1,1,1],
        triangles:[0,1,2],vertices:[20,0,20.0123456789,50,70,50]}
      const names = ['a','b','c','hidden','ffd']
      const attachments = Object.fromEntries(names.map(n=>[n,{art:structuredClone(mesh)}]))
      s.loadDoc({bones:[{name:'root'},{name:'arm',parent:'root',x:29,y:8,rotation:24,length:60}],
        slots:names.map(name=>({name,bone:'root',attachment:'art'})),skins:[{name:'default',attachments}],
        animations:{walk:{deform:{default:{ffd:{art:[{time:0,vertices:[2,1]}]}}}}}},
        s.assets,{noUndo:true,hiddenSlots:['hidden']})
      s.selectSlot('a')
      s.selectBone('arm')
      s.tool = 'weight'
      s.cam = {x:0,y:0,zoom:1}
      OSSA.viewport.draw()
      return [OSSA.viewport.w2s(20,0), OSSA.viewport.w2s(70,50)]
    },theme)
    const before = await doc()
    const brush = page.locator('.weight-brush')
    await brush.locator('summary').click()
    const checks = brush.locator('input[type=checkbox]')
    await checks.nth(3).waitFor()
    assert.equal(await checks.count(),4)
    assert.equal(await checks.nth(3).isDisabled(),true)
    await checks.nth(0).check()
    await checks.nth(1).check()
    await brush.locator('summary').click()
    const bounds = await overlay.boundingBox()
    const point = p[0]
    await page.mouse.move(bounds.x + point.x, bounds.y + point.y)
    await page.mouse.down()
    await page.mouse.move(bounds.x + point.x + 10, bounds.y + point.y, {steps:5})
    await page.mouse.up()
    assert.equal(await undo(),1)
    const after = await doc()
    const meshes = JSON.parse(after).skins[0].attachments
    assert.deepEqual(meshes.a,meshes.b)
    assert.equal(meshes.a.art.bones[0],2)
    assert.equal(meshes.a.art.vertices[6],20.0123456789)
    for (const n of ['c','hidden','ffd']) assert.deepEqual(meshes[n],JSON.parse(before).skins[0].attachments[n])
    await page.evaluate(()=>OSSA.state.undo())
    assert.equal(await doc(),before)
    await page.evaluate(()=>OSSA.state.redo())
    assert.equal(await doc(),after)
    const stroke = async (mode,position) => {
      await brush.locator('summary').click()
      await brush.locator('select').selectOption(mode)
      await brush.locator('summary').click()
      await overlay.click({position})
    }
    await stroke('lock',p[1])
    const locked = await doc()
    for (const n of ['a','b']) assert.deepEqual(JSON.parse(locked).skins[0].attachments[n].art.locks,[1,2])
    await stroke('smooth',p[1])
    assert.equal(await doc(),locked)
    assert.equal(await undo(),2,'locked no-op should not affect history')
    await stroke('unlock',p[1])
    await stroke('smooth',p[1])
    const softened = JSON.parse(await doc()).skins[0].attachments
    assert.deepEqual(softened.a,softened.b)
    assert.equal(softened.a.art.bones[5],2)
    assert.equal(softened.a.art.vertices[6],20.0123456789)
    assert.equal(await undo(),4)
    const prior = await doc()
    await page.evaluate(()=>OSSA.state.smoothWeights('a','art'))
    assert.equal(JSON.parse(await doc()).skins[0].attachments.a.art.vertices[6],20.0123456789)
    await page.evaluate(()=>OSSA.state.undo())
    assert.equal(await doc(),prior)
    console.log('PASS',theme,'joint paint, lock, unlock, smooth, hidden, FFD, full precision, atomic undo/redo',Math.round(performance.now()-started),'ms')
  }
  assert.deepEqual(errors,[])
  console.log('PASS Shift + click, preview/cancel, locks, disconnected mesh, pose, undo/redo, stale target, FFD, shared mesh, brush and Alt')
} finally {
  await browser?.close()
  server.kill()
  await rm(temp,{recursive:true,force:true,maxRetries:3})
}
