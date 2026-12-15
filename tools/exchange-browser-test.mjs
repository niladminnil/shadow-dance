// Optional real-browser round trip. Set OSSA_PLAYWRIGHT to the Playwright module
// or expose it through NODE_PATH. Downloads live only in the browser context.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-exchange-'))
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  page.setDefaultTimeout(15000)
  // Exercise the editor's ZIP fallback without opening native file dialogs.
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined
    window.showDirectoryPicker = undefined
    localStorage.setItem('studio.autosave', 'off')
  })
  await page.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(() => window.OSSA?.state.doc.bones.length > 3)
  await page.evaluate(async () => {
    const { state } = OSSA
    const { Assets } = await import('/src/core/assets.js')
    const assets = new Assets()
    for (const [name, color] of [['red', '#f00'], ['green', '#0f0'], ['blue', '#00f']]) {
      const image = document.createElement('canvas')
      image.width = 12
      image.height = 8
      const ctx = image.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, image.width, image.height)
      assets.addImage(name + '.png', { image, width: image.width, height: image.height })
    }
    state.loadDoc({
      skeleton: { fps: 2 },
      bones: [{ name: 'root' }, { name: 'hand', parent: 'root', x: 24 }],
      slots: [{ name: 'base', bone: 'root', attachment: 'body' }, { name: 'tip', bone: 'hand', attachment: 'mark' }],
      skins: [{ name: 'default', attachments: {
        base: { body: { type: 'region', path: 'red', width: 12, height: 8 } },
        tip: { mark: { type: 'region', path: 'green', width: 12, height: 8 } },
      } }],
      animations: {
        walk: { bones: { root: { translate: [{ time: 0, x: 0 }, { time: 1, x: 12 }] } } },
        wait: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.5, angle: 0 }] } } },
      },
    }, assets, { name: 'Actor & test' })
    const { unzip, zip } = await import('/src/core/zip.js')
    const { importFiles } = await import('/src/editor/io.js')
    const { State } = await import('/src/editor/state.js')
    const text = data => new TextDecoder().decode(data)
    const pixels = async data => {
      const png = data instanceof Uint8Array
      const image = png ? await createImageBitmap(new Blob([data], { type: 'image/png' })) : data
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      if (png) image.close()
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const stats = { red: 0, green: 0, blue: 0, visible: 0, blueLeft: null }
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] === 0) continue
        stats.visible++
        if (rgba[i] === 255 && !rgba[i + 1] && !rgba[i + 2]) stats.red++
        if (!rgba[i] && rgba[i + 1] === 255 && !rgba[i + 2]) stats.green++
        if (!rgba[i] && !rgba[i + 1] && rgba[i + 2] === 255) {
          stats.blue++
          stats.blueLeft = Math.min(stats.blueLeft ?? Infinity, i / 4 % canvas.width)
        }
      }
      return stats
    }
    const exchange = window.exchange = {
      text, pixels, unzip, target: new State(),
      import(files) {
        const bytes = zip(Object.entries(files).map(([name, data]) => ({ name, data })))
        exchange.pending = importFiles(exchange.target, [{ name: 'test.zip', file: new File([bytes], 'test.zip') }],
          OSSA.renderer, { chooseEntity: OSSA.studio.chooseEntity })
      },
    }
  })
  async function download(kind) {
    await page.evaluate(kind => {
      const actions = OSSA.studio.exports()
      const item = kind === 'db' ? actions.find(a => a.label.startsWith('DragonBones'))
        : kind === 'scml' ? actions.find(a => a.label.startsWith('Spriter'))
        : actions.filter(a => a.label.startsWith('Unity / Godot'))[kind === 'variants' ? 2 : 0]
      if (!item || item.disabled) throw new Error('Unavailable export action ' + kind)
      exchange.exporting = item.action()
    }, kind)
    const field = page.locator('#export-download-name')
    await field.waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), field.press('Enter')])
    assert.match(download.suggestedFilename(), /\.zip$/i)
    const data = await readFile(await download.path())
    await page.evaluate(async ({ kind, data }) => {
      await exchange.exporting
      exchange[kind] = await exchange.unzip(Uint8Array.from(atob(data), c => c.charCodeAt(0)))
    }, { kind, data: data.toString('base64') })
  }
  async function choose(kind, cancel = false) {
    const modal = page.locator('#modal-root.open')
    await modal.getByText(kind, { exact: false }).first().waitFor()
    const select = modal.locator('select')
    assert.deepEqual(await select.locator('option').allTextContents(), ['decoy', 'Actor & test'])
    await select.selectOption('Actor & test')
    await modal.getByRole('button', { name: cancel ? '取消' : '导入', exact: true }).click()
    assert.equal(await page.evaluate(() => exchange.pending), !cancel)
  }
  await download('db')
  const db = await page.evaluate(async () => {
    const { db, text, pixels } = exchange
    const json = name => JSON.parse(text(db[name]))
    const skeleton = json('character_ske.json')
    const pages = []
    for (const name of Object.keys(db).filter(k => k.startsWith('character_tex_')).sort()) {
      const atlas = json(name)
      const stats = await pixels(db[atlas.imagePath])
      pages.push([atlas.SubTexture[0].name, stats.red, stats.green])
    }
    skeleton.armature.unshift({ name: 'decoy', bone: [{ name: 'unused' }] })
    db['character_ske.json'] = JSON.stringify(skeleton)
    exchange.original = exchange.target.doc
    exchange.import(db)
    return pages
  })
  assert.deepEqual(db, [['red', 96, 0], ['green', 0, 96]])
  await choose('DragonBones', true)
  assert.equal(await page.evaluate(() => exchange.target.doc === exchange.original), true)
  await page.evaluate(() => exchange.import(exchange.db))
  await choose('DragonBones')
  const reopened = await page.evaluate(async () => {
    const { target, pixels } = exchange
    target.setAnim('walk')
    target.setTime(0.5)
    const colors = []
    for (const name of ['red', 'green']) {
      const region = target.assets.findRegion(name)
      const stats = await pixels(target.assets.pages.get(region.page).image)
      colors.push([name, stats.red, stats.green])
    }
    return { pages: target.assets.pages.size, x: target.skel.boneByName.get('root').pose.x,
      clips: Object.keys(target.doc.animations), colors }
  })
  assert.deepEqual(reopened, { pages: 2, x: 6, clips: ['walk', 'wait'], colors: db })
  console.log('PASS DragonBones 多页 PNG 写出、取消、角色选择、回读像素与姿态')

  // Skin variant uses a deforming mesh while the unchanged green slot falls back to default.
  await page.evaluate(() => {
    const { state } = OSSA
    state.doc.skins.push({ name: 'blue', attachments: { base: { body: {
      type: 'mesh', path: 'blue', uvs: [0, 1, 1, 1, 1, 0, 0, 0],
      triangles: [0, 1, 2, 2, 3, 0], vertices: [-6,-4,6,-4,6,4,-6,4], hull: 4,
    } } } })
    state.doc.animations.walk.deform = { blue: { base: { body: [
      { time: 0, vertices: Array(8).fill(0) }, { time: 1, vertices: [4,0,4,0,4,0,4,0] },
    ] } } }
    state.rebuild()
    state.setSkin('blue')
  })
  await download('scml')
  const baked = await page.evaluate(async () => {
    const { scml, text, pixels } = exchange
    const xml = new DOMParser().parseFromString(text(scml['character.scml']), 'application/xml')
    const entity = xml.querySelector('entity')
    const decoy = entity.cloneNode(true)
    decoy.setAttribute('name', 'decoy')
    decoy.setAttribute('id', '8')
    decoy.querySelector('animation').setAttribute('name', 'wrong')
    entity.before(decoy)
    scml['character.scml'] = new XMLSerializer().serializeToString(xml)
    const frames = await Promise.all(Array.from(xml.querySelectorAll('folder file'), f => pixels(scml[f.getAttribute('name')])))
    exchange.original = exchange.target.doc
    exchange.import(scml)
    return frames
  })
  assert.deepEqual(baked.map(f => f.blueLeft), [2,10,18,2,2])
  assert.ok(baked.every(f => f.visible === 192 && f.green === 96 && f.blue === 96))
  await choose('Spriter', true)
  assert.equal(await page.evaluate(() => exchange.target.doc === exchange.original), true)
  await page.evaluate(() => exchange.import(exchange.scml))
  await choose('Spriter')
  const frames = await page.evaluate(async () => {
    const { target, pixels } = exchange
    const results = [], origins = []
    for (const [clip, time] of [['walk', 0], ['walk', 0.5], ['walk', 1], ['wait', 0], ['wait', 0.5]]) {
      target.setAnim(clip)
      target.setTime(time)
      const att = target.skel.currentAttachment(target.skel.slots[0])
      results.push(await pixels(target.assets.images.get(att.path).image))
      const bounds = target.skel.computeBounds()
      origins.push([-bounds.x, bounds.y + bounds.h])
    }
    return { clips: Object.keys(target.doc.animations), count: target.assets.images.size, results, origins }
  })
  assert.deepEqual(frames, { clips: ['walk', 'wait'], count: 5, results: baked, origins: Array(5).fill([8, 6]) })
  console.log('PASS Spriter 多实体选择、动态网格逐帧 SCML、两动作五张透明图回读')

  await download('current')
  await download('variants')
  const game = await page.evaluate(async () => {
    const { current, variants, text, pixels } = exchange
    const root = 'Resources/ShadowDance/'
    const manifest = JSON.parse(text(current[root + 'manifest.json']))
    const { variants: skins } = JSON.parse(text(variants['skins.json']))
    if (skins[1].frames.length!==5 || !skins[1].frames.every(f=>f.changed>0 && variants[skins[1].folder+f.file])) throw new Error('逐帧差异图缺失')
    const currentFrames = []
    for (const clip of manifest.clips) for (let i = 0; i < clip.count; i++) {
      currentFrames.push(await pixels(current[root + clip.prefix + i + '.png']))
    }
    const first = await pixels(variants[skins[0].folder + root + 'clip0/f0.png'])
    const second = await pixels(variants[skins[1].folder + root + 'clip0/f0.png'])
    const diff = await pixels(variants[skins[1].folder + 'skin-diff.png'])
    const players = skins.every(s => variants[s.folder + 'Unity/ShadowDancePlayer.cs']?.length &&
      variants[s.folder + 'Godot/shadow_dance_player.gd']?.length)
    return { active: OSSA.state.skel.skinLayers, recorded: manifest.skinLayers, currentFrames, players,
      pivot: [manifest.pivotX, manifest.pivotY],
      names: skins.map(s => s.skin), red: first.red, blue: second.blue, visible: diff.visible, changed: skins[1].diff.changed }
  })
  assert.deepEqual(game, { active: ['blue'], recorded: ['blue'], currentFrames: baked, players: true, pivot: [8, 6],
    names: ['default', 'blue'], red: 96, blue: 96, visible: 96, changed: 96 })
  assert.deepEqual(errors, [])
  console.log('PASS Unity / Godot 活动皮肤、批量变体与 96 像素差异图')
} finally {
  await browser?.close()
  server.kill()
}
