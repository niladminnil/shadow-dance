const webview = window.chrome?.webview
const channel = 'yingwu:preferences'
const pending = new Map()
let sequence = 0

if (webview) {
  webview.addEventListener('message', ({ data }) => {
    if (data?.channel !== channel || !pending.has(data.id)) return
    const { resolve, reject, timer } = pending.get(data.id)
    pending.delete(data.id)
    clearTimeout(timer)
    if (data.ok) resolve(data.value)
    else reject(new Error('桌面设置暂时不可用'))
  })
}

function request(method, patch) {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('桌面设置响应超时'))
    }, 2500)
    pending.set(id, { resolve, reject, timer })
    try { webview.postMessage({ channel, method, id, patch }) } catch (error) {
      clearTimeout(timer)
      pending.delete(id)
      reject(error)
    }
  })
}

// Each window uses a different loopback port, so storage events cannot carry
// preferences between desktop instances. Refresh only when focus returns.
const watched = ['theme', 'boneDisplay', 'boneSkins'].map(key => ({ key, revision: 0 }))
const listeners = new Set()
let revision = 0

async function readUI(notify = false) {
  const stamp = ++revision
  const fields = watched.filter(field => !field.writing)
  const ui = await request('readUI')
  const changes = {}
  for (const field of fields) {
    const value = ui?.[field.key]
    if (stamp < field.revision || typeof value !== 'string') continue
    // A read for another setting (such as timeline units) must not consume
    // a change before appearance listeners receive the next focus event.
    if (!notify && listeners.size && field.value !== undefined) continue
    if (notify && field.value !== value) changes[field.key] = value
    field.revision = stamp
    field.value = value
  }
  if (Object.keys(changes).length) {
    for (const callback of listeners) callback(changes)
  }
  return ui
}

async function write(patch) {
  const stamp = ++revision
  const ui = { ...patch?.ui }
  const fields = watched.filter(field => typeof ui[field.key] === 'string')
  for (const field of fields) {
    field.revision = stamp
    field.writing = true
  }
  try {
    const result = await request('write', patch)
    for (const field of fields) {
      if (field.revision === stamp) field.value = ui[field.key]
    }
    return result
  } finally {
    for (const field of fields) {
      if (field.revision === stamp) field.writing = false
    }
  }
}

const refreshUI = () => { readUI(true).catch(() => {}) }
function watchUI(callback) {
  if (!listeners.size) window.addEventListener('focus', refreshUI)
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
    if (!listeners.size) window.removeEventListener('focus', refreshUI)
  }
}

export const desktopPreferences = webview ? Object.freeze({
  read: () => request('read'),
  readUI: () => readUI(),
  write,
  watchUI,
}) : null
