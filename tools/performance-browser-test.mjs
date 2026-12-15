// Test cold directory sources and edited canvases in an isolated Edge profile.
// Set OSSA_BROWSER_ROOT to a previous unpacked release for a comparison run.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'sd-images-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp],
  { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
let browser
try {
  const url = await new Promise((done, fail) => {
    server.once('exit', fail)
    server.stdout.on('data', data => { const m = /http:\/\/127\.0\.0\.1:\d+\//.exec(data.toString()); if (m) done(m[0]) })
  })
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader', '--js-flags=--expose-gc'] })
  const page = await browser.newPage()
  await page.goto(url + '?locale=zh-CN')
  await page.waitForFunction(() => window.OSSA?.state.doc)
  const stats = await page.evaluate(async ({ temp, stress }) => {
    const { State } = await import('/src/editor/state.js')
    const { Panels } = await import('/src/editor/panels.js')
    const { saveSnapshot } = await import('/src/editor/directory.js')
    const { localRead, localWrite, localList, loadLocalBundle, saveProject, openProjectFile } = await import('/src/editor/io.js')
    const dir = temp + '/demo'
    const state = new State()
    state.loadDoc(state.doc, state.assets)
    const size = stress ? 1024 : 64
    const count = stress ? 32 : 8
    const stats = { size, count }
    const context = () => {
      const c = document.createElement('canvas')
      c.width = c.height = size
      return c.getContext('2d', { willReadFrequently: true })
    }
    const src = context()
    // Identical records occur across atlas pages, alternate skins and loose images.
    for (let i = 0; i < count; i++) {
      src.fillStyle = 'rgb(' + (100 + i) + ',80,160)'
      src.fillRect(0, 0, size, size)
      state.assets.addImage('im' + i, { image: await createImageBitmap(src.canvas), width: size, height: size })
    }
    const base = state.assets.images.get('im0')
    state.assets.addImage('copy', base)
    state.assets.addRegions([{ name: 'tile', page: 'atlas.png', x: 0, y: 0, width: size, height: size,
      origWidth: size, origHeight: size, offsetX: 0, offsetY: 0 }], [{ ...base, name: 'atlas.png' }])
    const initial = await saveSnapshot(state, dir)
    const old = JSON.parse(await localRead(initial.file))
    const bitmap = window.createImageBitmap, toBlob = HTMLCanvasElement.prototype.toBlob
    let bitmaps = 0, encodes = 0, urls = 0
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL
    URL.createObjectURL = (...args) => { urls++; return create(...args) }
    URL.revokeObjectURL = (...args) => { urls--; return revoke(...args) }
    window.createImageBitmap = (...args) => { bitmaps++; return bitmap(...args) }
    HTMLCanvasElement.prototype.toBlob = function (...args) { encodes++; return toBlob.apply(this, args) }
    const reopened = new State()
    let start = performance.now()
    await loadLocalBundle(reopened, initial.file)
    stats.reopenMs = Math.round(performance.now() - start)
    stats.explicitBitmapDecodes = bitmaps
    stats.objectUrlsPending = urls
    const get = (s, key) => s.assets.images.get(key).image
    const image = get(reopened, 'im0')
    stats.shared = image === get(reopened, 'copy') && reopened.assets.pages.get('atlas.png').image === image
    start = performance.now()
    const same = await saveSnapshot(reopened, dir)
    stats.resaveMs = Math.round(performance.now() - start)
    stats.resaveEncodes = encodes
    stats.resaveWrites = same.written
    const portable = await saveProject(reopened, { download: false })
    stats.portableEncodes = encodes - stats.resaveEncodes
    const portableState = new State()
    await openProjectFile(portableState, new File([portable.text], 'portable.ossa.json'))
    window.gc?.()
    const read = (s, name) => {
      src.drawImage(get(s, name), 0, 0)
      return [...src.getImageData(0, 0, 1, 1).data].join()
    }
    stats.portablePixel = read(portableState, 'im0')
    stats.sourcePixel = read(reopened, 'im0')
    const moved = await saveSnapshot(reopened, temp + '/moved')
    const restored = new State()
    await loadLocalBundle(restored, moved.file)
    stats.movedPixel = read(restored, 'im1')
    // A scrollable asset list must paint on demand, including after re-render.
    const panel = document.createElement('section')
    panel.style.cssText = 'position:fixed;top:0;left:0;width:70px;height:54px;overflow:auto;z-index:100000'
    document.body.append(panel)
    for (const i of [0, 1, 2, 3]) {
      const c = document.createElement('canvas')
      c.width = 62; c.height = 52
      c.className = 'thumb'
      c.dataset.thumb = 'i:im' + i
      c.style.cssText = 'display:block;margin-bottom:40px'
      panel.append(c)
    }
    const viewer = { state: reopened }
    Panels.prototype.paintThumbs.call(viewer, panel)
    const drawn = c => c.getContext('2d').getImageData(31, 26, 1, 1).data[3] > 0
    const waitFor = async fn => { for (let i = 0; i < 60 && !fn(); i++) await new Promise(requestAnimationFrame) }
    await waitFor(() => drawn(panel.firstChild))
    stats.visible = drawn(panel.firstChild)
    stats.cold = !drawn(panel.lastChild)
    panel.scrollTop = panel.scrollHeight
    await waitFor(() => drawn(panel.lastChild))
    stats.scrolled = drawn(panel.lastChild)
    viewer.thumbObserver?.disconnect()
    panel.remove()
    const dst = context()
    dst.drawImage(image, 0, 0)
    dst.fillStyle = '#f80102'
    dst.fillRect(0, 0, 8, 8)
    reopened.assets.images.get('im0').image = dst.canvas
    const latest = await saveSnapshot(reopened, dir)
    stats.editedWrites = latest.written
    const edited = new State()
    await loadLocalBundle(edited, latest.file)
    stats.editPixel = read(edited, 'im0')
    stats.copyPixel = read(edited, 'copy')
    dst.fillStyle = '#122334'
    dst.fillRect(0, 0, 8, 8)
    const updated = await saveSnapshot(reopened, dir)
    await loadLocalBundle(edited, updated.file)
    stats.reeditPixel = read(edited, 'im0')
    await loadLocalBundle(edited, initial.file)
    stats.oldPixel = read(edited, 'im0')
    const versions = async () => (await localList(dir)).files.length
    const previous = await versions()
    let changed = false
    try {
      await saveSnapshot(reopened, dir, { progress: () => { if (!changed) { changed = true; reopened.dirty = true } } })
    } catch { stats.staleBlocked = await versions() === previous && reopened.dirty }
    const id = old.assets.images.at(-2).image[0]
    await localWrite(dir + '/objects/' + id.slice(0, 2) + '/' + id + '.bin', 'corrupted cold source')
    try { await loadLocalBundle(reopened, initial.file) }
    catch (err) { stats.corruptOpenBlocked = err.message.includes('校验失败') && read(reopened, 'im0') === '18,35,52,255' }
    try { await saveSnapshot(reopened, dir) }
    catch (err) { stats.corruptSaveBlocked = err.message.includes('损坏') && await versions() === previous }
    return stats
  }, { temp, stress: process.env.OSSA_STRESS === '1' })
  console.log(JSON.stringify(stats))
  assert.equal(stats.portablePixel, '100,80,160,255')
  assert.equal(stats.sourcePixel, stats.portablePixel)
  assert.equal(stats.movedPixel, '101,80,160,255')
  assert.equal(stats.copyPixel, stats.sourcePixel)
  assert.equal(stats.oldPixel, stats.sourcePixel)
  assert.equal(stats.editPixel, '248,1,2,255')
  assert.equal(stats.reeditPixel, '18,35,52,255')
  assert.equal(stats.resaveWrites, 0)
  assert.equal(stats.editedWrites, 1)
  assert.ok(stats.staleBlocked && stats.corruptOpenBlocked && stats.corruptSaveBlocked)
  assert.ok(stats.visible && stats.scrolled)
  if (process.env.OSSA_PERF_LEGACY !== '1') {
    assert.equal(stats.explicitBitmapDecodes, 0)
    assert.equal(stats.resaveEncodes, 0)
    assert.equal(stats.portableEncodes, 0)
    assert.equal(stats.objectUrlsPending, 0)
    assert.ok(stats.shared && stats.cold)
  }
  console.log('PASS atlas, portable export, relocation, canvas edits, stale and corrupt snapshots' +
    (process.env.OSSA_PERF_LEGACY === '1' ? ' (legacy)' : ', cold PNGs and deferred thumbnails'))
} finally {
  await browser?.close()
  server.kill()
}
