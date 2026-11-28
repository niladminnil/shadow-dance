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

export const desktopPreferences = webview ? Object.freeze({
  read: () => request('read'),
  readUI: () => request('readUI'),
  write: (patch) => request('write', patch),
}) : null
