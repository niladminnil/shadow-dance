import assert from 'node:assert/strict'
import { createTranslator, defaultLocale, formatDecimal, formatShortcut, initializeLocale, languages, locale, normalizeLocale, onLocaleChange, productName } from '../src/i18n/index.js'
import { agentMessages } from '../src/i18n/agent.js'
import { dstImportMessages } from '../src/i18n/dst-import.js'
import { exportDestinationMessages } from '../src/i18n/export-destination.js'
import { editorMessages } from '../src/i18n/editor.js'
import { formatMessages, localizeFormat } from '../src/i18n/formats.js'
import { sliceControlMessages } from '../src/i18n/slice-controls.js'
import { sliceRotationMessages } from '../src/i18n/slice-rotation.js'
import { workspaceMessages } from '../src/i18n/workspace.js'
import { cliHelp } from '../src/i18n/cli.js'
import { sniffBytes } from '../src/core/sniff.js'

const placeholders = (message) => [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
const translations = [workspaceMessages, editorMessages, formatMessages, agentMessages, sliceControlMessages, sliceRotationMessages, dstImportMessages, exportDestinationMessages]
for (const dictionary of translations) {
  for (const [key, variants] of Object.entries(dictionary)) {
    assert.equal(variants.length, Object.keys(languages).length - 1, key)
    for (const variant of variants) {
      assert(variant.trim(), key)
      assert.deepEqual(placeholders(variant), placeholders(key), key)
    }
  }
}

assert.equal(normalizeLocale('ZH-Hans'), defaultLocale)
assert.equal(normalizeLocale('JA-jp'), 'ja')
assert.equal(normalizeLocale('de-AT'), 'de')
assert.equal(normalizeLocale('fr-CA'), null)
assert.equal(normalizeLocale('__proto__'), null)
const notifications = []
const unsubscribe = onLocaleChange((selected) => notifications.push(selected))
const t = createTranslator({
  '文件：{name}': ['File: {name}', 'ファイル：{name}', 'Файл: {name}', 'Datei: {name}'],
})
const name = '<user & имя>{name}'
const format = sniffBytes(new Uint8Array(), 'example.unknown')
assert.equal(locale, defaultLocale)
assert.equal(productName(), '影舞')
assert.equal(formatDecimal(1.25), '1.25')
assert.equal(formatShortcut('Ctrl+Shift+Z'), 'Ctrl+Shift+Z')
assert.equal(t('文件：{name}', { name }), '文件：' + name)
assert.equal(t('untranslated value'), 'untranslated value')
for (const [selected, prefix, nameOfProduct] of [
  ['en', 'File: ', 'Shadow Dance'],
  ['ja', 'ファイル：', '影の舞'],
  ['ru', 'Файл: ', 'Танец теней'],
  ['de', 'Datei: ', 'Schattentanz'],
]) {
  await initializeLocale({ readUI: async () => ({ language: selected }) })
  assert.equal(locale, selected)
  assert.equal(productName(), nameOfProduct)
  assert.equal(createTranslator(workspaceMessages)('影舞'), nameOfProduct)
  assert(cliHelp(selected).includes(nameOfProduct))
  assert.equal(t('文件：{name}', { name }), prefix + name)
  assert.equal(localizeFormat(format).format, format.format)
  assert.notEqual(localizeFormat(format).label, format.label)
}
await initializeLocale({ readUI: () => Promise.reject(new Error('Unavailable desktop store')) })
assert.equal(locale, 'de')
assert.equal(formatDecimal(1.25), '1,25')
assert.equal(formatShortcut('Ctrl+Shift+Z'), 'Strg+Umschalt+Z')
assert.equal(formatShortcut('Home / End / Delete'), 'Pos1 / Ende / Entf')
assert.match(cliHelp('de-DE'), /Allgemeine Optionen/)
assert.equal(cliHelp('fr'), null)
unsubscribe()
assert.deepEqual(notifications, ['en', 'ja', 'ru', 'de'])

console.log('五语词条、品牌、CLI 帮助、数字格式、快捷键显示与设置回退通过')
