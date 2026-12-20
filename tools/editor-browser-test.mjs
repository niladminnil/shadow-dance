// Real controls, native downloads/file chooser and browser mouse events.
// OSSA is read only to inspect model results and project canvas coordinates.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-editor-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = await new Promise((resolve, reject) => {
    let buffer = ''
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Server exit ' + code)))
    server.stdout.on('data', chunk => {
      buffer += chunk
      const site = /http:\/\/127\.0\.0\.1:\d+\//.exec(buffer)
      if (site) resolve(site[0])
    })
  })
  browser = await chromium.launch({ channel: process.env.OSSA_BROWSER || 'msedge', headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1660, height: 1080 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message) })
  page.on('dialog', dialog => dialog.accept())
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined
    localStorage.setItem('studio.autosave', 'off')
  })
  const rootButton = page.locator('#hierarchy-body [data-bone="root"] .row-select')
  const field = page.locator('input.num[data-scope="bone"][data-prop="x"]')
  const anim = page.locator('#anim-select')
  const auto = page.locator('#btn-autokey')
  const keys = () => page.evaluate(() => {
    const s = OSSA.state
    return s.doc.animations[s.animName]?.bones?.root || {}
  })
  const pose = () => page.evaluate(() => {
    const s = OSSA.state, bone = s.skel.boneByName.get('root')
    return [s.doc.bones[0].x, bone.setup.x, bone.pose.x, bone.world.x]
  })
  async function setX(value) {
    await field.click()
    await field.fill(String(value))
    await field.press('Tab')
    assert.equal(Number(await field.inputValue()), value)
  }
  async function menu(name) {
    await page.locator('button[data-menu=file]').click()
    await page.locator('#ctxmenu').getByText(name, { exact: false }).first().click()
  }
  async function start() {
    await page.goto(url + '?locale=zh-CN')
    await rootButton.waitFor()
    assert.equal(await anim.inputValue(), 'idle')
  }
  await start()
  await page.locator('[data-anim="idle"]').hover()
  await page.locator('[data-anim="idle"] button[data-act="del"]').click()
  assert.equal(await anim.inputValue(), '')
  await rootButton.click()
  await setX(123)
  assert.deepEqual(await pose(), [123,123,123,123])
  await rootButton.click()
  await page.keyboard.press('Control+z')
  assert.deepEqual(await pose(), [0,0,0,0])
  await page.keyboard.press('Control+Shift+z')
  assert.deepEqual(await pose(), [123,123,123,123])
  await menu('保存工程（.ossa.json）')
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-download-name').press('Enter')])
  const file = join(temp, 'setup.ossa.json')
  await download.saveAs(file)
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.doc.bones[0].x, 123)
  assert.equal(saved.view.animName, null)
  assert.deepEqual(saved.doc.animations, {})
  await start()
  assert.deepEqual(await pose(), [0,0,0,0])
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), menu('打开工程…')])
  await picker.setFiles(file)
  await page.waitForFunction(() => OSSA.state.doc.bones[0].x === 123)
  await rootButton.click()
  assert.equal(await anim.inputValue(), '')
  assert.deepEqual(await pose(), [123,123,123,123])
  assert.equal(Number(await field.inputValue()), 123)
  console.log('PASS B1 默认空工程删除 idle、设置初始姿态、撤销重做、实际下载并重新打开')

  await page.locator('#anim-add').click()
  assert.ok(await anim.inputValue())
  await rootButton.click()
  assert.equal(await auto.getAttribute('aria-pressed'), 'true')
  await auto.click()
  assert.equal(await auto.getAttribute('aria-pressed'), 'false')
  await setX(100)
  assert.deepEqual(await pose(), [123,123,100,100])
  assert.deepEqual(await keys(), {})
  await page.locator('#btn-key').click()
  assert.equal((await keys()).translate[0].x, -23)
  await setX(90)
  assert.equal((await keys()).translate[0].x, -23)
  await page.locator('#btn-key').click()
  assert.equal((await keys()).translate.length, 1)
  assert.equal((await keys()).translate[0].x, -33)
  await auto.click()
  await setX(130)
  assert.equal((await keys()).translate[0].x, 7)
  await anim.selectOption('')
  assert.deepEqual(await pose(), [123,123,123,123])
  await anim.selectOption({ index: 1 })
  assert.deepEqual(await pose(), [123,123,130,130])
  console.log('PASS B2 关闭自动帧后空轨与已有键均只预览、手动打帧、恢复自动帧')

  await rootButton.click()
  await page.locator('#btn-mode-dope').click()
  const point = time => page.evaluate(time => {
    const tl = OSSA.timeline
    const i = tl.rows.findIndex(r => r.kind === 'bone' && r.name === 'root' && r.track === 'rotate')
    if (i < 0) throw new Error('旋转轨不可见')
    const rect = tl.canvas.getBoundingClientRect()
    const x = rect.x + tl.t2x(time), y = rect.y + (tl.rowY(i) + tl.rowY(i + 1)) / 2
    if (x >= rect.right || y >= rect.bottom) throw new Error('关键帧在可见区外')
    return { x, y }
  }, time)
  const times = async () => (await keys()).rotate.map(k => k.time || 0)
  const begin = await point(1)
  await page.mouse.dblclick(begin.x, begin.y)
  assert.deepEqual(await times(), [0,1])
  await page.mouse.move(begin.x, begin.y)
  await page.mouse.down()
  for (const time of [1.2, 1.5, 1.8]) {
    const p = await point(time)
    await page.mouse.move(p.x, p.y, { steps: 4 })
    assert.deepEqual(await times(), [0,time])
  }
  await page.mouse.up()
  await page.keyboard.press('Control+z')
  assert.deepEqual(await times(), [0,1])
  await page.keyboard.press('Control+Shift+z')
  assert.deepEqual(await times(), [0,1.8])
  console.log('PASS C 摄影表连续拖动 1 → 1.2 → 1.5 → 1.8 秒，一次撤销及重做')

  const middle = await point(0.5)
  await page.mouse.dblclick(middle.x, middle.y)
  assert.deepEqual(await times(), [0,0.5,1.8])
  const last = await point(1.8)
  await page.mouse.click(middle.x, middle.y)
  await page.keyboard.down('Shift')
  await page.mouse.click(last.x, last.y)
  await page.keyboard.up('Shift')
  assert.equal(await page.evaluate(() => OSSA.state.sel.keys.length), 2)
  await page.mouse.move(middle.x, middle.y)
  await page.mouse.down()
  const shifted = await point(0.309)
  await page.mouse.move(shifted.x, shifted.y, { steps: 5 })
  await page.mouse.up()
  assert.deepEqual(await times(), [0,0.3,1.6])
  await page.keyboard.press('Control+z')
  assert.deepEqual(await times(), [0,0.5,1.8])
  await page.mouse.move(middle.x, middle.y)
  await page.mouse.down()
  const beyond = await point(1.9)
  await page.mouse.move(beyond.x, beyond.y, { steps: 12 })
  assert.deepEqual(await times(), [0,1.8,1.9])
  const back = await point(1.6)
  await page.mouse.move(back.x, back.y, { steps: 3 })
  assert.deepEqual(await times(), [0,1.6,1.8])
  await page.keyboard.down('Alt')
  await page.mouse.move(back.x + 3, back.y)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  const raw = await times()
  assert.ok(raw[1] > 1.6 && raw[1] < 1.6 + 1/30, 'Alt 拖动应保留非整帧时间')
  assert.equal(raw[2], 1.8)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await times(), [0,0.5,1.8])
  const started = performance.now()
  const original = await page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const inspect = page.locator('#inspector-body [data-act="curve-y"]')
  await inspect.click()
  assert.deepEqual(await page.evaluate(()=>{
    const {state:s,timeline:t} = OSSA
    return [t.mode,t.graph.chosen.row.track,t.graph.chosen.channel,s.sel.keys.length,s.channelFocus.prop]
  }),['graph','translate',1,1,'y'])
  assert.equal(await inspect.getAttribute('aria-current'),'true')
  const toX = await page.evaluate(()=>{
    const t = OSSA.timeline, rect = t.canvas.getBoundingClientRect()
    const index = t.graph.list.findIndex(c=>c.row.track==='translate' && c.channel===0)
    return [index,rect.x+76,rect.y+71+index*21]
  })
  assert.ok(toX[0]>=0, 'the paired X channel remains visible')
  await page.mouse.click(toX[1],toX[2])
  assert.equal(await page.locator('#inspector-body [data-act="curve-x"]').getAttribute('aria-current'),'true')
  await page.locator('#btn-mode-dope').click()
  await page.mouse.click(middle.x,middle.y)
  assert.equal(await page.evaluate(()=>OSSA.state.channelFocus.name),'root')
  assert.equal(await page.evaluate(()=>JSON.stringify(OSSA.state.doc)),original)
  console.log('PASS D inspector Y → curve → inspector X → sheet without editing',Math.round(performance.now()-started),'ms')
  assert.deepEqual(errors, [])
  console.log('PASS C Shift 多键、帧吸附、双向跨键、Alt 非整帧拖动与撤销')
} finally {
  await browser?.close()
  server.kill()
}
