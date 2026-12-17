// Exercise real editor controls, using OSSA only to locate a joint and observe results.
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
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('studio.autosave', 'off'))
  await page.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(() => window.OSSA?.state?.skel?.boneByName.has('torso'))
  const viewport = page.locator('#viewport')
  const pivot = () => page.evaluate(() => {
    const { state, viewport } = OSSA
    const { x, y } = state.skel.boneByName.get('torso').world
    const local = viewport.w2s(x, y), bounds = viewport.overlay.getBoundingClientRect()
    return { x: bounds.left + local.x, y: bounds.top + local.y }
  })
  const snapshot = () => page.evaluate(() => {
    const s = OSSA.state
    return { cam: s.cam, bone: s.sel.bone, slot: s.sel.slot, tool: s.tool, anim: s.animName, time: s.time,
      keys: s.doc.animations[s.animName].bones.torso, undo: s.undoStack.length, dirty: s.dirty }
  })
  await page.selectOption('#anim-select', 'idle')
  await page.click('#btn-autokey')
  await page.click('#btn-zoom-in')
  const start = await pivot()
  await page.mouse.move(start.x, start.y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(start.x + 13, start.y - 9)
  await page.mouse.up({ button: 'middle' })
  await viewport.press('q')
  const joint = await pivot()
  await page.mouse.click(joint.x, joint.y)
  const initial = await snapshot()
  assert.equal(initial.bone, 'torso')

  for (const theme of ['atelier', 'aurora', 'classic']) {
    await page.click('#btn-next')
    const before = await snapshot()
    assert.ok(before.time > 0)
    await page.click('#btn-theme')
    await page.click('[data-theme-option=' + theme + ']')
    await page.keyboard.press('Escape')
    await page.waitForFunction(id => document.documentElement.dataset.theme === id &&
      OSSA.viewport.viewW === OSSA.viewport.w && OSSA.viewport.viewH === OSSA.viewport.h, theme)
    assert.deepEqual(await snapshot(), before, theme)
    if (theme !== 'classic') {
      const corners = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect()
        const tools = box('#toolbar .tool-group')
        const stage = box('#viewport')
        return {
          vertical: tools.height > tools.width,
          inspectorLeft: box('#inspector-panel').right <= stage.left,
          transportBelow: box('.tl-transport').top >= box('#tl-body').bottom - 1,
          width: stage.width,
        }
      })
      assert.equal(corners.vertical, theme === 'atelier')
      assert.equal(corners.inspectorLeft, theme === 'aurora')
      assert.equal(corners.transportBelow, theme === 'aurora')
      await page.click('[data-library=assets]')
      assert.ok(await page.isVisible('#assets-panel'))
      assert.equal(await page.isVisible('#hierarchy-panel'), false)
      await page.click('#btn-sidebars')
      assert.equal(await page.isVisible('#assets-panel'), false)
      assert.ok((await viewport.boundingBox()).width > corners.width)
      await page.click('#btn-sidebars')
      assert.ok(await page.isVisible('#assets-panel'))
      await page.click('[data-library=hierarchy]')
      assert.deepEqual(await snapshot(), before)
    } else {
      assert.equal(await page.isVisible('#btn-sidebars'), false)
      assert.ok(await page.isVisible('#assets-panel'))
      assert.ok(await page.isVisible('#hierarchy-panel'))
    }
    await page.locator('#inspector-panel input.num[data-scope=bone][data-prop=x]').waitFor()
    await page.click('#bone-display')
    await page.locator('#sd-bone-panel').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('#sd-bone-panel').waitFor({ state: 'hidden' })

    // Hit-test again after each layout change, then drag the selected bone on the canvas.
    await viewport.press('q')
    await viewport.press('Escape')
    assert.equal((await snapshot()).bone, null)
    const p = await pivot()
    await page.mouse.click(p.x, p.y)
    assert.equal((await snapshot()).bone, 'torso')
    await page.click('#toolbar [data-tool=translate]')
    assert.equal((await snapshot()).tool, 'translate')
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x + 18, p.y, { steps: 4 })
    await page.mouse.up()
    assert.ok(Math.abs((await pivot()).x - p.x - 18) < 1)
    assert.equal((await snapshot()).undo, initial.undo)
    await page.click('#btn-key')
    assert.equal((await snapshot()).keys.translate.length, 1)
    await viewport.press('Control+z')
    assert.deepEqual((await snapshot()).keys, initial.keys)

    await viewport.press('v')
    await page.locator('#viewport.clean-preview').waitFor()
    await page.click('#btn-play')
    await page.waitForFunction(time => OSSA.state.playing && OSSA.state.time !== time, before.time)
    await page.click('#btn-play')
    assert.equal(await page.getAttribute('#btn-play', 'aria-pressed'), 'false')
    await viewport.press('Escape')
    assert.equal(await page.evaluate(() => !!OSSA.state.view.cleanPreview), false)
    await page.click('#btn-first')
    assert.equal((await snapshot()).time, 0)
    assert.deepEqual((await snapshot()).cam, initial.cam)
    assert.equal((await snapshot()).bone, 'torso')
  }
  assert.deepEqual(errors, [])
  console.log('工作区切换、相机保留、骨骼面板、选骨与拖动、打帧撤销、净览和播放通过')
} finally {
  await browser?.close()
  server.kill()
}
