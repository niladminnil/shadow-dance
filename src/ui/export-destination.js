import { zip } from '../core/zip.js'
import { escapeHtml } from '../core/math.js'
import { createTranslator } from '../i18n/index.js'
import { exportDestinationMessages } from '../i18n/export-destination.js'

const t = createTranslator(exportDestinationMessages)
const h = (key) => escapeHtml(t(key))
const unavailable = new Set(['SecurityError', 'NotSupportedError'])

function suggestedFile(value, extension) {
  let name = String(value || 'export').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '')
  if (name.toLowerCase().endsWith(extension)) name = name.slice(0, -extension.length).replace(/[. ]+$/, '')
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = '_' + name
  return (name || 'export') + extension
}

function exportPaths(files) {
  const names = new Set()
  const windows = /^Win/i.test(globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || '')
  const keyFor = (path) => windows ? path.toLowerCase() : path
  const entries = files.map(({ name, data }) => {
    const path = String(name).replaceAll('\\', '/')
    const parts = path.split('/')
    if (parts.some((part) => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part))) {
      throw new Error(t('无法导出文件路径 {name}', { name }))
    }
    const key = keyFor(path)
    if (names.has(key)) throw new Error(t('导出文件路径重复：{name}', { name }))
    names.add(key)
    return { name: path, parts, data }
  })
  for (const { name, parts } of entries) {
    for (let i = 1; i < parts.length; i++) {
      if (names.has(keyFor(parts.slice(0, i).join('/')))) throw new Error(t('无法导出文件路径 {name}', { name }))
    }
  }
  return entries
}

async function findEntry(get) {
  try {
    return await get()
  } catch (error) {
    if (error?.name === 'NotFoundError') return null
    throw error
  }
}

async function directoryFor(root, parts, create) {
  let directory = root
  for (const part of parts) {
    directory = create
      ? await directory.getDirectoryHandle(part, { create: true })
      : await findEntry(() => directory.getDirectoryHandle(part))
    if (!directory) break
  }
  return directory
}

async function commitFile(handle, data) {
  const stream = await handle.createWritable()
  try {
    await stream.write(data)
    await stream.close()
  } catch (error) {
    try { await stream.abort() } catch { /* A failed close can already dispose of the stream. */ }
    throw error
  }
}

export function createExportDestination({
  modal, download,
  confirmOverwrite = (name, count) => window.confirm(t('替换「{name}」中已有的 {count} 个同名文件？', { name, count })),
}) {
  function confirmDownload(name, extension, folder) {
    return new Promise((resolve) => {
      const description = folder
        ? '浏览器将把这组文件保存为一个 ZIP，并使用其下载设置。'
        : '浏览器将按下载设置保存这个文件。'
      function accept() {
        resolve({ name: suggestedFile(field.value, extension), mode: 'download' })
        dialog.close()
      }
      const dialog = modal({
        title: t('用浏览器下载'),
        descriptionId: 'export-download-help',
        html: `<p id="export-download-help">${h(description)}</p>
          <label for="export-download-name">${h('文件名')}</label>
          <input type="text" id="export-download-name" value="${escapeHtml(name)}">`,
        initialFocus: '#export-download-name',
        actions: [{ label: t('取消') }, { label: t('用浏览器下载'), keep: true, action: accept }],
        onClose: () => resolve(null),
      })
      const field = dialog.root.querySelector('#export-download-name')
      field.select()
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          accept()
        }
      })
    })
  }

  function activatePicker(pick) {
    if (window.navigator?.userActivation?.isActive !== false) return pick()
    return new Promise((resolve, reject) => {
      let confirmed = false
      const dialog = modal({
        title: t('选择导出位置'),
        descriptionId: 'export-picker-help',
        html: `<p id="export-picker-help">${h('确认后将打开保存位置选择窗口。')}</p>`,
        actions: [{ label: t('取消') }, {
          label: t('选择位置…'), keep: true, action: () => {
            confirmed = true
            dialog.close()
            pick().then(resolve, reject)
          },
        }],
        onClose: () => { if (!confirmed) resolve(null) },
      })
    })
  }

  async function pickDestination(pick, fallback) {
    if (!pick) return fallback()
    try {
      return await activatePicker(pick)
    } catch (error) {
      if (error?.name === 'AbortError' || error?.name === 'NotAllowedError') return null
      if (unavailable.has(error?.name)) return fallback()
      throw error
    }
  }

  function pickFile(suggestedName, mime, extension) {
    const suffix = extension.toLowerCase().replace(/^\.?/, '.')
    const name = suggestedFile(suggestedName, suffix)
    const picker = typeof window.showSaveFilePicker === 'function' && (async () => {
      const handle = await window.showSaveFilePicker({
        id: 'ossa-export-file',
        suggestedName: name,
        types: [{ description: t('{format} 文件', { format: suffix.slice(1).toUpperCase() }), accept: { [mime]: [suffix] } }],
        excludeAcceptAllOption: true,
      })
      return { name: handle.name, mode: 'file', handle }
    })
    return pickDestination(picker, () => confirmDownload(name, suffix, false))
  }

  function pickFolder(zipSuggestedName) {
    const picker = typeof window.showDirectoryPicker === 'function' && (async () => {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'ossa-export' })
      return { name: handle.name, mode: 'folder', handle }
    })
    return pickDestination(picker, () => confirmDownload(suggestedFile(zipSuggestedName, '.zip'), '.zip', true))
  }

  async function writeFile(destination, blob) {
    if (destination.mode === 'download') download(destination.name, blob)
    else await commitFile(destination.handle, blob)
    return { name: destination.name, mode: destination.mode }
  }

  async function writeFolder(destination, files) {
    const entries = exportPaths(files)
    if (destination.mode === 'download') {
      const members = await Promise.all(entries.map(async ({ name, data }) => ({
        name, data: data instanceof Blob ? new Uint8Array(await data.arrayBuffer())
          : data instanceof ArrayBuffer ? new Uint8Array(data) : data,
      })))
      return writeFile(destination, new Blob([zip(members)], { type: 'application/zip' }))
    }

    let conflicts = 0
    const targets = []
    for (const entry of entries) {
      const fileName = entry.parts.at(-1)
      const parentPath = entry.parts.slice(0, -1)
      const directory = await directoryFor(destination.handle, parentPath, false)
      const existing = directory && await findEntry(() => directory.getFileHandle(fileName))
      if (existing) conflicts++
      targets.push({ ...entry, fileName, parentPath, directory, existing })
    }
    if (conflicts && !await confirmOverwrite(destination.name, conflicts)) return null
    for (const { data, fileName, parentPath, directory, existing } of targets) {
      const parent = directory || await directoryFor(destination.handle, parentPath, true)
      const handle = existing || await parent.getFileHandle(fileName, { create: true })
      await commitFile(handle, data)
    }
    return { name: destination.name, mode: destination.mode }
  }

  return { pickFile, pickFolder, writeFile, writeFolder }
}
