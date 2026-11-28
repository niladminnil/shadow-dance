import assert from 'node:assert/strict'
import { unzip } from '../src/core/zip.js'
import { createExportDestination } from '../src/ui/export-destination.js'

const downloads = []
const missing = () => new DOMException('Entry does not exist', 'NotFoundError')
const calls = []

function file(name, { fail = null } = {}) {
  return {
    name,
    async createWritable() {
      calls.push(`open:${name}`)
      return {
        async write(data) {
          calls.push(`write:${name}`)
          if (fail === 'write') throw new Error('write failed')
          this.data = data
        },
        async close() {
          calls.push(`close:${name}`)
          if (fail === 'close') throw new Error('close failed')
        },
        async abort() { calls.push(`abort:${name}`) },
      }
    },
  }
}

function folder(name, initialFiles = []) {
  const files = new Map(initialFiles.map((entry) => [entry.name, entry]))
  const dirs = new Map()
  return {
    name, files, dirs,
    async getFileHandle(child, { create = false } = {}) {
      if (dirs.has(child)) throw new DOMException('Expected file', 'TypeMismatchError')
      if (!files.has(child) && create) files.set(child, file(child))
      if (!files.has(child)) throw missing()
      return files.get(child)
    },
    async getDirectoryHandle(child, { create = false } = {}) {
      if (files.has(child)) throw new DOMException('Expected directory', 'TypeMismatchError')
      if (!dirs.has(child) && create) dirs.set(child, folder(child))
      if (!dirs.has(child)) throw missing()
      return dirs.get(child)
    },
  }
}

let dialogOptions, field
function modal(options) {
  dialogOptions = options
  field = { value: 'chosen', select() {}, addEventListener() {} }
  return { root: { querySelector: () => field }, close: () => options.onClose() }
}

let allowOverwrite = false
const chooser = createExportDestination({
  modal,
  download: (name, blob) => downloads.push({ name, blob }),
  confirmOverwrite(name, count) {
    assert.equal(name, 'exports')
    assert.equal(count, 1)
    return allowOverwrite
  },
})

globalThis.window = {
  navigator: { userActivation: { isActive: true } },
  showSaveFilePicker(options) {
    assert.equal(options.suggestedName, '_CON.png')
    assert.deepEqual(options.types[0].accept, { 'image/png': ['.png'] })
    calls.push('picker')
    return Promise.resolve(file('changed.png'))
  },
}
const selection = chooser.pickFile('CON.png', 'image/png', '.png')
assert.deepEqual(calls, ['picker'], 'native picker must be triggered within the initiating event')
const destination = await selection
assert.deepEqual(await chooser.writeFile(destination, new Blob(['pixel'])), { name: 'changed.png', mode: 'file' })
assert.deepEqual(calls.splice(0), ['picker', 'open:changed.png', 'write:changed.png', 'close:changed.png'])

window.showSaveFilePicker = async () => { throw new DOMException('Cancelled', 'AbortError') }
assert.equal(await chooser.pickFile('project.png', 'image/png', '.png'), null)
assert.equal(dialogOptions, undefined, 'picker cancellation must not open the fallback')

for (const fail of ['write', 'close']) {
  const handle = file('failed.png', { fail })
  await assert.rejects(chooser.writeFile({ name: handle.name, mode: 'file', handle }, new Blob(['pixel'])), /failed/)
  assert.equal(calls.at(-1), 'abort:failed.png')
  calls.length = 0
}

const target = folder('exports', [file('texture.png')])
window.showDirectoryPicker = async (options) => {
  assert.equal(options.mode, 'readwrite')
  return target
}
const destFolder = await chooser.pickFolder('project.zip')
const members = [
  { name: 'nested/animation.json', data: '{"frames":[]}' },
  { name: 'texture.png', data: new Blob(['pixel']) },
]
assert.equal(await chooser.writeFolder(destFolder, members), null)
assert.deepEqual(calls, [])
assert.equal(target.dirs.size, 0)

allowOverwrite = true
assert.deepEqual(await chooser.writeFolder(destFolder, members), { name: 'exports', mode: 'folder' })
assert.ok(target.dirs.get('nested').files.has('animation.json'))
assert.deepEqual(calls.splice(0), [
  'open:animation.json', 'write:animation.json', 'close:animation.json',
  'open:texture.png', 'write:texture.png', 'close:texture.png',
])
await assert.rejects(chooser.writeFolder(destFolder, [{ name: '../outside', data: 'data' }]))
await assert.rejects(chooser.writeFolder(destFolder, [{ name: 'first', data: '' }, { name: 'first/second', data: '' }]))
assert.deepEqual(calls, [])

delete window.showDirectoryPicker
const fallback = chooser.pickFolder('project.zip')
assert.match(dialogOptions.html, /project\.zip/)
field.value = 'my package'
dialogOptions.actions.at(-1).action()
const downloaded = await chooser.writeFolder(await fallback, members)
assert.deepEqual(downloaded, { name: 'my package.zip', mode: 'download' })
assert.equal(downloads[0].name, 'my package.zip')
const archive = await unzip(await downloads[0].blob.arrayBuffer())
assert.equal(new TextDecoder().decode(archive['nested/animation.json']), '{"frames":[]}')
assert.equal(new TextDecoder().decode(archive['texture.png']), 'pixel')

delete window.showSaveFilePicker
const cancelledFallback = chooser.pickFile('clip.gif', 'image/gif', '.gif')
dialogOptions.onClose()
assert.equal(await cancelledFallback, null)
assert.equal(downloads.length, 1)

console.log('导出位置选择、取消、目录覆盖确认、文件写入及 ZIP 回退测试通过')
