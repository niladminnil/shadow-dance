import { escapeHtml } from '../core/math.js'
import { createTranslator } from '../i18n/index.js'
import { skinComposeMessages } from '../i18n/skin-compose.js'

const t = createTranslator(skinComposeMessages)
const h = (key, params) => escapeHtml(t(key, params))
const partLabels = new Map([
  ['clothes', '衣服'],
  ['hair', '发型'],
  ['decoration', '饰品'],
])

function skinGroups(skins) {
  const base = { key: 'base', label: t('基础皮肤'), skins: [] }
  const parts = new Map()
  for (const skin of skins) {
    const slash = skin.name.indexOf('/')
    if (slash < 1) {
      base.skins.push(skin)
      continue
    }
    const folder = skin.name.slice(0, slash)
    const key = folder.toLowerCase()
    if (key === 'full_skins') continue
    if (!parts.has(key)) parts.set(key, { key, label: partLabels.has(key) ? t(partLabels.get(key)) : folder, skins: [] })
    parts.get(key).skins.push(skin)
  }
  const sorted = [...partLabels.keys(), ...parts.keys()]
  return [base, ...[...new Set(sorted)].map((name) => parts.get(name)).filter(Boolean)]
}

function defaultPart(group) {
  if (group.key === 'base') {
    return group.skins.find((skin) => /^(skin[_ -]?base|base[_ -]?skin|base)$/i.test(skin.name))?.name
      || group.skins.find((skin) => skin.name === 'default')?.name || ''
  }
  const preferred = {
    clothes: /^clothes\/normal$/i,
    hair: /^hair\/normal$/i,
    decoration: /^decoration\/(null|none)$/i,
  }[group.key]
  return group.skins.find((skin) => preferred?.test(skin.name))?.name || ''
}

function matchingPart(group, current) {
  if (!current) return ''
  let name = ''
  let best = 0
  for (const skin of group.skins) {
    let matches = 0
    let entries = 0
    for (const [slot, attachments] of Object.entries(skin.attachments || {})) {
      for (const [key, attachment] of Object.entries(attachments)) {
        entries++
        const existing = current.attachments?.[slot]?.[key]
        if (existing && (existing.path || existing.name || key) === (attachment.path || attachment.name || key)) matches++
      }
    }
    if (matches === entries && matches > best) {
      name = skin.name
      best = matches
    }
  }
  return name
}

function option(skin, shortName = false) {
  const name = shortName ? skin.name.slice(skin.name.indexOf('/') + 1) : skin.name
  const hasAttachments = Object.values(skin.attachments || {}).some((entries) => Object.keys(entries || {}).length)
  const label = !hasAttachments && /^(null|none)$/i.test(name) ? t('空皮肤 · {name}', { name }) : name
  return `<option value="${escapeHtml(skin.name)}">${escapeHtml(label)}</option>`
}

export function showSkinCompose({ state, modal, recommendSkinLayers }) {
  const doc = state.doc
  const skins = doc.skins?.length ? doc.skins : [{ name: 'default', attachments: {} }]
  const groups = skinGroups(skins)
  const canCombine = groups.length > 1
  const dialog = modal({
    title: t('组合皮肤'),
    width: 560,
    descriptionId: 'skin-compose-description',
    initialFocus: canCombine ? '#skin-compose-single-mode' : '#skin-compose-single',
    html: `
      <div class="skin-compose">
        <p id="skin-compose-description">${h('选择整套皮肤，或把衣服、发型和饰品叠加到同一骨架。')}</p>
        ${canCombine ? `<fieldset class="skin-compose-mode">
          <legend>${h('外观模式')}</legend>
          <label><input type="radio" id="skin-compose-single-mode" name="skin-compose-mode" value="single" checked> ${h('单个皮肤')}</label>
          <label><input type="radio" name="skin-compose-mode" value="parts"> ${h('部件组合')}</label>
        </fieldset>` : ''}
        <label class="skin-compose-row" id="skin-compose-single-row">
          <span>${h('皮肤')}</span>
          <select id="skin-compose-single">${skins.map((skin) => option(skin)).join('')}</select>
        </label>
        ${canCombine ? `<div class="skin-compose-grid" id="skin-compose-parts" hidden>
          ${groups.map(({ label, skins }, index) => `<label class="skin-compose-row">
            <span>${escapeHtml(label)}</span>
            <select data-skin-compose-part="${index}">
              <option value="">${h('不添加')}</option>
              ${skins.map((skin) => option(skin, index > 0)).join('')}
            </select>
          </label>`).join('')}
          <p>${h('后面的皮肤优先用于同名附件。')}</p>
        </div>` : ''}
        <p id="skin-compose-status" role="status"></p>
      </div>
    `,
    actions: [
      { label: t('恢复推荐外观'), keep: true, action: () => setSelection(recommendSkinLayers(doc), true) },
      { label: t('取消') },
      { label: t('应用'), keep: true, action: apply },
    ],
  })

  const singleRow = dialog.root.querySelector('#skin-compose-single-row')
  const single = dialog.root.querySelector('#skin-compose-single')
  const parts = dialog.root.querySelector('#skin-compose-parts')
  const partSelectors = [...dialog.root.querySelectorAll('[data-skin-compose-part]')]
  const modes = [...dialog.root.querySelectorAll('input[name="skin-compose-mode"]')]
  const status = dialog.root.querySelector('#skin-compose-status')
  let pending = []

  function selectedMode() { return modes.find((radio) => radio.checked)?.value || 'single' }

  function refreshMode() {
    const combined = selectedMode() === 'parts'
    singleRow.hidden = combined
    if (parts) parts.hidden = !combined
  }

  function updatePending() {
    pending = selectedMode() === 'parts'
      ? partSelectors.map((selector) => selector.value).filter(Boolean)
      : [single.value]
    if (!pending.length) pending = ['default']
    status.textContent = ''
  }

  function setSelection(layers, recommended = false) {
    const names = Array.isArray(layers) ? layers : []
    pending = names.length ? names.slice() : ['default']
    single.value = names.findLast((name) => skins.some((skin) => skin.name === name)) || skins[0].name
    if (canCombine) {
      const combined = names.length > 1
      for (const radio of modes) radio.checked = radio.value === (combined ? 'parts' : 'single')
      const current = combined ? null : skins.find((skin) => skin.name === single.value)
      for (let i = 0; i < partSelectors.length; i++) {
        const group = groups[i]
        const chosen = names.findLast((name) => group.skins.some((skin) => skin.name === name))
        partSelectors[i].value = chosen || (combined ? '' : matchingPart(group, current) || defaultPart(group))
      }
    }
    refreshMode()
    status.textContent = recommended ? t('已选推荐外观。点击「应用」确认。') : ''
  }

  function apply() {
    if (state.doc !== doc) {
      status.textContent = t('当前工程已更换，请重新打开组合皮肤。')
      return
    }
    state.setSkinLayers(pending)
    dialog.close()
  }

  for (const radio of modes) radio.addEventListener('change', () => { refreshMode(); updatePending() })
  for (const selector of [single, ...partSelectors]) selector.addEventListener('change', updatePending)
  setSelection(state.skel.skinLayers)
  // Keeping focus on the mode control when possible makes the keyboard path predictable.
  const checkedMode = modes.find((radio) => radio.checked)
  if (checkedMode) checkedMode.focus()
  dialog.root.querySelector('.modal-foot button:last-child')?.classList.add('primary')
  return dialog
}
