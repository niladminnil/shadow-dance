export const defaultLocale = 'zh-CN'
export const languages = Object.freeze({
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
  ru: 'Русский',
  de: 'Deutsch',
})

const columns = { en: 0, ja: 1, ru: 2, de: 3 }
const productNames = {
  'zh-CN': '影舞',
  en: 'Shadow Dance',
  ja: '影の舞',
  ru: 'Танец теней',
  de: 'Schattentanz',
}
const preferenceKey = 'yingwu.ui.language'
const listeners = new Set()

export function normalizeLocale(value) {
  if (typeof value !== 'string') return null
  const language = value.toLowerCase().split('-')[0]
  if (language === 'zh') return defaultLocale
  return Object.hasOwn(columns, language) ? language : null
}

function storedLocale() {
  try { return normalizeLocale(globalThis.localStorage?.getItem(preferenceKey)) } catch { return null }
}

const query = new URLSearchParams(globalThis.location?.search)
const override = query.get('headless') === '1' ? null : normalizeLocale(query.get('locale'))
export let locale = query.get('headless') === '1' ? defaultLocale : override || storedLocale() || defaultLocale

export function productName(language = locale) {
  return productNames[normalizeLocale(language) || defaultLocale]
}

const decimalFormatters = new Map()

export function formatDecimal(value, digits = 2) {
  const key = locale + ':' + digits
  let formatter = decimalFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false,
    })
    decimalFormatters.set(key, formatter)
  }
  return formatter.format(value)
}

const germanKeys = {
  Ctrl: 'Strg', Shift: 'Umschalt', Space: 'Leertaste', Del: 'Entf', Delete: 'Entf',
  Home: 'Pos1', End: 'Ende', Enter: 'Eingabe',
}

export function formatShortcut(shortcut) {
  return locale === 'de'
    ? shortcut.replace(/\b(Ctrl|Shift|Space|Del|Delete|Home|End|Enter)\b/g, (key) => germanKeys[key])
    : shortcut
}

export function createTranslator(messages) {
  return (key, parameters) => {
    const line = Object.hasOwn(messages, key) ? messages[key][columns[locale]] : undefined
    return parameters
      ? (line ?? key).replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(parameters, name) ? String(parameters[name]) : match)
      : line ?? key
  }
}

export function onLocaleChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setLocale(value) {
  const changed = value !== locale
  locale = value
  if (globalThis.document) document.documentElement.lang = value
  if (changed) for (const listener of listeners) listener(value)
}

export async function initializeLocale(preferences) {
  const desktop = override ? null : await preferences?.readUI().catch(() => null)
  setLocale(override || normalizeLocale(desktop?.language) || locale)
}

export async function selectLocale(language, preferences) {
  const next = normalizeLocale(language)
  if (!next) return false
  const url = new URL(location.href)
  if (url.searchParams.has('locale')) {
    url.searchParams.delete('locale')
    history.replaceState(history.state, '', url)
  }
  setLocale(next)
  let saved = false
  try {
    localStorage.setItem(preferenceKey, next)
    saved = true
  } catch { /* The desktop store can still persist the selected language. */ }
  if (preferences) {
    try {
      await preferences.write({ ui: { language: next } })
      return true
    } catch { return false }
  }
  return saved
}

const staticLabels = new WeakMap()

export function translateStatic(root, translate) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    let labels = staticLabels.get(element)
    if (!labels) {
      labels = element.dataset.i18n.split(' ').map((attribute) => {
        if (attribute !== 'text') return { attribute, key: element.getAttribute(attribute) }
        const node = [...element.childNodes].find((child) => child.nodeType === 3 && child.data.trim())
        return node ? { node, key: node.data.trim(), source: node.data } : null
      }).filter(Boolean)
      staticLabels.set(element, labels)
    }
    for (const { node, attribute, key, source } of labels) {
      if (!key) continue
      const text = translate(key)
      if (node) node.data = source.replace(key, () => text)
      else element.setAttribute(attribute, text)
    }
  }
}
