// 往返一致性深度对比：原始 JSON → normalize → serialize → normalize，逐字段比对
// 用法: node tools/diff_docs.mjs <bundle.json> [更多文件...]
// 或:   node tools/diff_docs.mjs --all  （跑 batch_manifest 里全部工程）
import fs from 'node:fs'
import path from 'node:path'
import { normalizeDoc, serializeDoc, animationDuration } from '../src/core/spine.js'

const NUM_TOL = 0.002

function canonCurve(c) {
  if (c === 'stepped') return 'stepped'
  if (Array.isArray(c)) {
    if (typeof c[0] === 'number') return JSON.stringify([c.map((x) => Math.round(x * 1e4) / 1e4)])
    return JSON.stringify(c.map((sub) => sub.map((x) => Math.round(x * 1e4) / 1e4)))
  }
  return JSON.stringify(c)
}

function flat(obj, prefix = '', out = new Map()) {
  if (prefix.endsWith('.curve') || prefix === 'curve') { out.set(prefix, canonCurve(obj)); return out }
  if (obj == null) return out
  if (Array.isArray(obj)) {
    if (obj.every((x) => typeof x === 'number')) out.set(prefix, obj.map((x) => Math.round(x * 1e4) / 1e4))
    else obj.forEach((x, i) => flat(x, `${prefix}[${i}]`, out))
    return out
  }
  if (typeof obj === 'object') {
    for (const k of Object.keys(obj)) flat(obj[k], prefix ? `${prefix}.${k}` : k, out)
    return out
  }
  out.set(prefix, typeof obj === 'number' ? Math.round(obj * 1e4) / 1e4 : obj)
  return out
}

function cmpValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= NUM_TOL
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!cmpValue(a[i], b[i])) return false
    return true
  }
  return a === b
}

function diffDocs(a, b) {
  const fa = flat(a)
  const fb = flat(b)
  const missing = []   // 原始有、导出没有
  const extra = []     // 导出多出来
  const changed = []   // 值不同
  for (const [k, v] of fa) {
    if (!fb.has(k)) { missing.push(k); continue }
    if (!cmpValue(v, fb.get(k))) changed.push({ key: k, a: v, b: fb.get(k) })
  }
  for (const k of fb.keys()) if (!fa.has(k)) extra.push(k)
  return { missing, extra, changed }
}

function countsOf(key) {
  const g = key.split('.')[0]
  return g
}

function run(file, version = '3.8.75') {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  const d1 = normalizeDoc(JSON.parse(JSON.stringify(raw)))
  const out = serializeDoc(d1, { version })
  const d2 = normalizeDoc(JSON.parse(JSON.stringify(out)))
  const res = diffDocs(d1, d2)
  const byGroup = {}
  for (const [arr, tag] of [[res.missing, 'missing'], [res.extra, 'extra'], [res.changed.map((c) => c.key), 'changed']]) {
    for (const k of arr) {
      const g = countsOf(k)
      byGroup[g] = byGroup[g] || { missing: 0, extra: 0, changed: 0 }
      byGroup[g][tag]++
    }
  }
  return { file, version, bones: d1.bones.length, slots: d1.slots.length, anims: Object.keys(d1.animations).length, res, byGroup }
}

const args = process.argv.slice(2)
const all = args.includes('--all')
let files = args.filter((a) => !a.startsWith('--'))
if (all && process.env.ANIMCLI_TEST_CORPUS_DIR) {
  const manifestPath = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'batch_manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  files = manifest.map((m) => path.join(process.env.ANIMCLI_TEST_CORPUS_DIR, m.base.replace(/^\/?corpus\//, ''), m.json))
} else if (all) {
  files = ['paper-robot', 'tide-lantern'].map((name) => path.join(import.meta.dirname, '..', 'samples', name, name + '.json'))
}

let totalDiffs = 0
const rows = []
for (const f of files) {
  for (const v of ['3.8.75', '4.2.0']) {
    try {
      const r = run(f, v)
      const n = r.res.missing.length + r.res.extra.length + r.res.changed.length
      totalDiffs += n
      rows.push(r)
      const detail = []
      for (const [g, c] of Object.entries(r.byGroup)) {
        if (c.missing || c.extra || c.changed) detail.push(`${g}(缺${c.missing} 多${c.extra} 变${c.changed})`)
      }
      console.log(`${n === 0 ? 'OK  ' : 'DIFF'} ${v} ${path.basename(path.dirname(f))}/${path.basename(f)}  ${detail.join(' ')}`)
      if (n && (process.env.VERBOSE || n < 12)) {
        for (const k of r.res.missing.slice(0, 6)) console.log('    - 缺:', k)
        for (const k of r.res.extra.slice(0, 6)) console.log('    + 多:', k)
        for (const c of r.res.changed.slice(0, 8)) console.log('    ~ 变:', c.key, JSON.stringify(c.a), '->', JSON.stringify(c.b))
      }
    } catch (e) {
      console.log('ERR ', v, f, e.message)
    }
  }
}
const bad = rows.filter((r) => r.res.missing.length + r.res.extra.length + r.res.changed.length > 0)
console.log(`\n工程 ${files.length} 个，检查 ${rows.length} 组（3.8.75 + 4.2.0），有差异 ${bad.length} 组，差异条目合计 ${totalDiffs}`)
if (bad.length) {
  const agg = {}
  for (const r of bad) for (const k of [...r.res.missing, ...r.res.extra, ...r.res.changed.map((c) => c.key)]) {
    const g = k.split('.')[0]
    agg[g] = (agg[g] || 0) + 1
  }
  console.log('差异分组：', agg)
}
