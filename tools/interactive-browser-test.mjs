// Launch a fresh offline browser context on the actual HTML file. The server
// exits before playback, so no editor scripts, service workers or network help.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-interactive-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = await new Promise((resolve, reject) => {
    let text = ''
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Server exit ' + code)))
    server.stdout.on('data', chunk => {
      text += chunk
      const match = /http:\/\/127\.0\.0\.1:\d+\//.exec(text)
      if (match) resolve(match[0])
    })
  })
  browser = await chromium.launch({
    channel: process.env.OSSA_BROWSER || 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'],
  })
  const editor = await browser.newPage()
  await editor.route(url + 'test-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await editor.goto(url + 'test-host')
  const unsafe = '影舞</script><script>window.injected=true</script><img src="https://example.invalid/bad"> & "导出"'
  const { html, type, same } = await editor.evaluate(async unsafe => {
    const { State } = await import('/src/editor/state.js')
    const { Assets } = await import('/src/core/assets.js')
    const { exportInteractive } = await import('/src/ui/interactive-export.js')
    const state = new State(), assets = new Assets()
    function square(color) {
      const image = document.createElement('canvas')
      image.width = image.height = 12
      const ctx = image.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 12, 12)
      return { image, width: 12, height: 12 }
    }
    assets.addImage('red.png', square('red'))
    assets.addImage('marker.png', square('lime'))
    assets.addAtlas(['sheet.png', 'size: 12,12', 'filter: Linear,Linear', 'repeat: none', 'ocean',
      '  xy: 0,0', '  size: 12,12', '  orig: 12,12', '  offset: 0,0', '  index: -1'].join('\n'), {
      'sheet.png': square('blue'),
    })
    const doc = {
      bones: [{ name: 'root' }, { name: 'hand', parent: 'root', x: -12 }],
      slots: [
        { name: 'body', attachment: 'cloth', bone: 'hand' },
        { name: 'mark', attachment: 'green', bone: 'root' },
        { name: 'hidden', attachment: 'red', bone: 'root' },
      ],
      skins: [
        { name: 'default', attachments: {
          body: { cloth: { type: 'region', path: 'red', width: 12, height: 12 } },
          mark: { green: { type: 'region', path: 'marker', width: 8, height: 8, x: 12 } },
          hidden: { red: { type: 'region', path: 'red', width: 10, height: 10, x: 12 } },
        } },
        { name: 'sea', attachments: { body: { cloth: { type: 'region', path: 'ocean', width: 12, height: 12 } } } },
      ],
      animations: {
        idle: { duration: 1 },
        wave: { bones: { root: { translate: [{ time: 0, y: 10 }, { time: 1, y: 10 }] } } },
        [unsafe]: { duration: 1, events: [{ name: unsafe, time: 0.1, string: unsafe }] },
      },
      studio: {
        inputs: [
          { name: 'mouse', min: 0, max: 1, value: 0, listener: 'pointerX' },
          { name: 'press', min: 0, max: 1, value: 0, listener: 'pressed' },
          { name: unsafe, min: 0, max: 1, value: 0 },
        ],
        drivers: [
          { input: 'mouse', from: 0, to: 1, low: 0, high: 8, target: 'hand', field: 'x' },
          { input: unsafe, from: 0, to: 1, low: 0, high: 5, target: 'hand', field: 'y' },
        ],
        transitions: [
          { from: 'idle', to: 'wave', input: 'press', op: '>', threshold: 0.5, fade: 0.4 },
          { from: 'wave', to: 'idle', input: 'press', op: '<', threshold: 0.5, fade: 0.3 },
        ],
      },
    }
    state.loadDoc(doc, assets, { name: unsafe, hiddenSlots: ['hidden'], skin: 'sea' })
    state.dirty = true
    const before = JSON.stringify(state.doc)
    const { blob } = await exportInteractive(state)
    return { html: await blob.text(), type: blob.type, same: before === JSON.stringify(state.doc) && state.dirty }
  }, unsafe)
  assert.equal(same, true)
  assert.match(type, /^text\/html/)
  assert.ok(!html.includes(unsafe))
  const file = join(temp, '离线互动播放器.html')
  await writeFile(file, html)

  // Also exercise the real studio action, export destination, and packed sample.
  await editor.addInitScript(() => { window.showSaveFilePicker = undefined })
  await editor.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await editor.waitForFunction(() => window.OSSA?.state.doc.bones.length === 21)
  await editor.evaluate(() => {
    const item = OSSA.studio.exports().find(item => item.label.endsWith('HTML'))
    if (!item) throw new Error('Missing HTML export entry')
    window.exporting = item.action()
  })
  const [download] = await Promise.all([
    editor.waitForEvent('download'), editor.locator('#export-download-name').press('Enter'),
  ])
  await editor.evaluate(() => window.exporting)
  assert.match(download.suggestedFilename(), /\.html$/i)
  const sampleFile = join(temp, 'paper-robot.html')
  await download.saveAs(sampleFile)
  await editor.close()
  server.kill()

  const context = await browser.newContext({ offline: true, viewport: { width: 1120, height: 740 } })
  const page = await context.newPage()
  const requests = [], errors = []
  page.on('request', request => { if (!request.url().startsWith('data:')) requests.push(request.url()) })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 300)) })
  page.setDefaultTimeout(10000)
  const fileUrl = pathToFileURL(file).href
  await page.goto(fileUrl)
  await page.waitForFunction(() => document.querySelector('#state').textContent || document.querySelector('[role=alert]'))
  assert.equal(await page.locator('[role=alert]').allTextContents().then(a => a.join()), '')
  assert.equal(await page.locator('#title').textContent(), unsafe)
  assert.equal(await page.locator('#inputs input').count(), 3)
  assert.equal(await page.locator('#edges li').count(), 2)
  assert.equal(await page.locator('#clip').inputValue(), 'idle')
  assert.equal(await page.locator('img, iframe, object').count(), 0)
  const canvas = page.locator('#stage')
  const pixelStats = () => canvas.evaluate(stage => {
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.canvas.width = 220
    ctx.canvas.height = 170
    ctx.drawImage(stage, 0, 0, 220, 170)
    const pixels = ctx.getImageData(0, 0, 220, 170).data
    let blue = 0, green = 0, red = 0, x = 0, y = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 240) continue
      if (pixels[i] > 245) red++
      if (pixels[i + 1] > 245) green++
      if (pixels[i + 2] > 245) {
        blue++
        x += i / 4 % 220
        y += Math.floor(i / 4 / 220)
      }
    }
    return { red, green, blue, x: x / blue, y: y / blue }
  })
  const start = await pixelStats()
  assert.ok(start.blue > 100 && start.green > 100 && !start.red, JSON.stringify(start))
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2)
  await page.waitForFunction(() => Number(document.querySelector('#inputs output').value) > 0.8)
  assert.ok((await pixelStats()).x > start.x + 5)
  await page.mouse.down()
  const waitForState = name => page.waitForFunction(name => document.querySelector('#state').textContent === name, name)
  await waitForState('idle → wave')
  await waitForState('wave')
  assert.ok((await pixelStats()).y < start.y - 5)
  await page.mouse.up()
  await waitForState('wave → idle')
  await waitForState('idle')
  console.log('PASS 双击离线 HTML、内嵌图集和独立 PNG、活动皮肤、隐藏插槽、指针驱动与双向渐变')

  await page.locator('#toggle').click()
  const time = await page.locator('#clock').textContent()
  await page.locator('#inputs input').last().evaluate(input => {
    input.value = '1'
    input.dispatchEvent(new Event('input'))
  })
  await page.waitForFunction(() => [...document.querySelectorAll('#inputs output')].at(-1).value === '1')
  assert.ok((await pixelStats()).y < start.y - 5)
  assert.equal(await page.locator('#clock').textContent(), time)
  await page.locator('#reset').click()
  await page.waitForFunction(() => [...document.querySelectorAll('#inputs output')].every(output => output.value === '0'))
  assert.deepEqual(await pixelStats(), start)
  await page.locator('#auto').uncheck()
  await page.locator('#clip').selectOption(unsafe)
  await waitForState(unsafe)
  await page.locator('#clip').selectOption('wave')
  await page.locator('#toggle').click()
  await page.waitForFunction(() => parseFloat(document.querySelector('#clock').textContent) > 0.1)
  assert.equal(await page.locator('#state').textContent(), 'wave')
  await page.locator('#auto').check()
  await waitForState('idle')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('#fit').click()
  await page.waitForFunction(() => document.querySelector('#stage').width === 390)
  assert.ok((await pixelStats()).green > 100)
  assert.equal(await page.evaluate(() => !!window.injected), false)
  assert.deepEqual(requests, [fileUrl])
  assert.deepEqual(errors, [])
  console.log('PASS 暂停编辑、手动参数、重置、动作选择、自动转换开关、移动尺寸、脚本转义和零联网')

  const sampleUrl = pathToFileURL(sampleFile).href
  await page.goto(sampleUrl)
  await waitForState('idle')
  assert.deepEqual(await page.locator('#clip option').allTextContents(), ['idle', 'walk', 'wave'])
  assert.equal(await page.locator('#parameters').isVisible(), false)
  await page.locator('#clip').selectOption('walk')
  await waitForState('walk')
  const visible = await canvas.evaluate(stage => {
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(stage, 0, 0, 300, 150)
    const pixels = ctx.getImageData(0, 0, 300, 150).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 200 && pixels[i + 1] > 25) count++
    }
    return count
  })
  assert.ok(visible > 500, '纸盒信使图集出帧')
  assert.deepEqual(requests, [fileUrl, sampleUrl])
  assert.deepEqual(errors, [])
  console.log('PASS 工作室导出入口、纸盒信使三动作、真实图集与离线渲染')
} finally {
  await browser?.close()
  if (!server.killed) server.kill()
}
