// node tools/desktop-preferences-test.mjs
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { promisify } from 'node:util'

globalThis.window = new EventTarget()
const webview = new EventTarget()
const messages = []
webview.postMessage = message => messages.push(message)
window.chrome = { webview }
const { desktopPreferences: prefs } = await import('../src/ui/desktop-preferences.js')
function next(method) {
  const request = messages.shift()
  assert.equal(request.method, method)
  return (value, ok = true) => {
    const { id, channel } = request
    webview.dispatchEvent(new MessageEvent('message', { data: { id, channel, ok, value } }))
  }
}
function focus() {
  window.dispatchEvent(new Event('focus'))
  return next('readUI')
}
const initial = { theme: 'atelier', boneDisplay: 'a', boneSkins: 'library', language: 'ja' }
const loading = prefs.readUI()
next('readUI')(initial)
assert.deepEqual(await loading, initial)
const calls = []
const off = prefs.watchUI(delta => calls.push(delta))
focus()(initial)
await setImmediate()
assert.deepEqual(calls, [])

// An old focus response may update an independent library, never a changed theme.
const delayed = focus()
const writing = prefs.write({ ui: { theme: 'aurora' } })
next('write')(null)
await writing
delayed({ ...initial, boneSkins: 'new', language: 'en' })
await setImmediate()
assert.deepEqual(calls, [{ boneSkins: 'new' }])
const update = { ...initial, theme: 'aurora', boneSkins: 'new' }
focus()(update)
await setImmediate()
assert.equal(calls.length, 1)

// A late response or a self-write must not reapply an obsolete appearance.
const earlier = focus()
focus()({ ...update, theme: 'classic', boneDisplay: 'b' })
await setImmediate()
earlier(update)
await setImmediate()
assert.deepEqual(calls, [{ boneSkins: 'new' }, { theme: 'classic', boneDisplay: 'b' }])
const rejected = prefs.write({ ui: { theme: 'atelier' } })
next('write')(null, false)
await assert.rejects(rejected)
focus()({ ...update, theme: 'atelier', boneDisplay: 'b' })
await setImmediate()
assert.deepEqual(calls[2], { theme: 'atelier' })
const external = { ...update, theme: 'classic', boneDisplay: 'b' }
const readingTimeline = prefs.readUI()
next('readUI')(external)
await readingTimeline
const own = prefs.write({ ui: { boneDisplay: 'c' } })
const acknowledge = next('write')
const duringWrite = focus()
acknowledge(null)
await own
duringWrite(external)
await setImmediate()
assert.deepEqual(calls[3], { theme: 'classic' })
focus()({ ...external, boneDisplay: 'c' })
await setImmediate()
assert.equal(calls.length, 4)
off()
window.dispatchEvent(new Event('focus'))
assert.equal(messages.length, 0)
console.log('PASS desktop appearance change notifications and out-of-order replies')

// Swap only the WebView transport. The JS store creates the wire messages,
// and the production C# handler reads the same temporary profile after each restart.
async function checkParticleArt(test, root, options) {
  const bridge = new EventTarget()
  globalThis.chrome = { webview: bridge }
  let port = 5050
  bridge.postMessage = request => {
    const result = spawnSync(test, [root, 'art', String(++port)], {
      ...options, input: JSON.stringify(request), encoding: 'utf8'
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, result.stderr)
    const data = JSON.parse(result.stdout)
    assert.equal(data.id, request.id)
    assert.equal(data.channel, request.channel)
    bridge.dispatchEvent(new MessageEvent('message', { data }))
  }
  const { cards, storeArt, getArt, removeArt } = await import('../src/ui/particle-store.js')
  const bytes = fs.readFileSync(path.join(options.cwd, 'samples/tide-lantern/tide-lantern.png'))
  const png = 'data:image/png;base64,' + bytes.toString('base64')
  const card = {
    id: crypto.randomUUID(), name: '雾屿 ✨ «Снег»', time: Date.now(),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
    thumb: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  }
  const { layer, savePaint } = await import('../src/core/paint-layers.js')
  const layers = [{ ...layer(png, '原图'), visible: false, locked: true }, layer(png, '星')]
  const item = { ...card, png, layers: savePaint({ canvas: card, layers, active: 1 }, { x: 0, y: 0 }) }
  assert.ok(JSON.stringify(item).length > 256 * 1024, 'exercise payload above preference size limit')
  assert.deepEqual(await cards(), [])
  await storeArt(item)
  assert.deepEqual(await cards(), [card])
  assert.deepEqual(await getArt(card.id), item)
  await assert.rejects(storeArt({ ...item, name: 'replacement', png: card.thumb }), /ART_STORAGE/)
  await assert.rejects(removeArt('invalid-id'), /ART_STORAGE/)
  assert.deepEqual(await getArt(card.id), item)
  const copy = { ...card, id: crypto.randomUUID(), time: card.time + 1 }
  await storeArt({ ...copy, png })
  assert.deepEqual(await cards(), [copy, card])
  await removeArt(card.id)
  assert.equal(await getArt(card.id), null)
  assert.deepEqual(await cards(), [copy])
  await removeArt(copy.id)
  assert.deepEqual(await cards(), [])
  assert.deepEqual(fs.readdirSync(path.join(root, 'ParticleArt')), [], 'no stale revisions or temporary files')
  console.log('PASS desktop particle art across process and port changes, immutable IDs, same-name copies and deletion')
}

if (process.platform === 'win32') {
  const run = promisify(execFile)
  const cwd = path.resolve(import.meta.dirname, '..')
  const csc = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-preferences-'))
  const test = path.join(root, 'preferences-test.exe')
  const options = { cwd, windowsHide: true, timeout: 30000 }
  const check = command => run(test, [root, command], options)
  try {
    await run(csc, ['/nologo', '/codepage:65001', '/out:' + test, '/r:System.Web.Extensions.dll', '/r:System.Security.dll',
      path.join(cwd, 'pack', 'desktop-preferences.cs'), path.join(cwd, 'tools', 'desktop-preferences-test.cs')], options)
    await check('seed')
    for (const result of await Promise.allSettled([check('window1'), check('window2')])) {
      if (result.status === 'rejected') throw result.reason
    }
    await checkParticleArt(test, root, options)
    await check('verify')
    console.log('PASS desktop DPAPI round-trip, UTF-16 limits, concurrent windows, legacy settings')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
