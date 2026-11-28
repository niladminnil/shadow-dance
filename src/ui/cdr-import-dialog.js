// CDR 拖入时选择整图或分层导入。
import { createTranslator } from '../i18n/index.js'
import { formatMessages } from '../i18n/formats.js'

const t = createTranslator(formatMessages)

export function chooseCdrImportMode(opts = {}) {
  if (typeof document === 'undefined' || !document.body) return Promise.resolve('single')
  const paths = Number.isFinite(opts.paths) ? Math.max(0, Math.round(opts.paths)) : 0
  return new Promise((resolve) => {
    const opener = document.activeElement
    const dialog = document.createElement('dialog')
    dialog.className = 'import-choice'
    dialog.setAttribute('aria-labelledby', 'import-choice-title')
    dialog.setAttribute('aria-describedby', 'import-choice-detail')
    dialog.returnValue = 'cancel'
    dialog.innerHTML = `
      <h2 id="import-choice-title"></h2>
      <p id="import-choice-detail"></p>
      <form method="dialog" class="import-choice-actions">
        <button autofocus value="single"><strong></strong><span></span></button>
        <button value="split"><strong></strong><span></span></button>
        <button class="import-choice-cancel" value="cancel"></button>
      </form>`
    const label = (selector, message, vars) => {
      dialog.querySelector(selector).textContent = t(message, vars)
    }
    label('#import-choice-title', '导入 CDR 矢量')
    label('#import-choice-detail', '检测到 {paths} 条矢量路径，可选择整图或独立图层。', { paths })
    label('[value="single"] strong', '整图导入')
    label('[value="single"] span', '生成一张贴图和一个图层')
    label('[value="split"] strong', '按对象分拆')
    label('[value="split"] span', paths > 600 ? '每个对象成为独立图层，处理时间较长' : '每个对象成为独立图层')
    label('[value="cancel"]', '取消')
    dialog.addEventListener('close', () => {
      const mode = ['single', 'split'].includes(dialog.returnValue) ? dialog.returnValue : 'cancel'
      dialog.remove()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
      resolve(mode)
    }, { once: true })
    document.body.appendChild(dialog)
    dialog.showModal()
  })
}
