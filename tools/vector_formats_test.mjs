// 矢量/DTP 格式：AI（PDF 容器 + PostScript 私有数据）、CDR（X4+ zip + 缩略图）、PDF 流过滤器
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { pdfToSvg } from '../src/core/pdf.js'
import { unzip } from '../src/core/zip.js'
import { sniffBytes } from '../src/core/sniff.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }
const ai = process.env.ANIMCLI_TEST_AI_SAMPLE

// 1) CDR：X4+ 是 zip，必须能找到缩略图（当前导入策略=整图预览）
{
  const filename = path.join(import.meta.dirname, '..', 'samples', 'test_shapes.cdr')
  const bytes = fs.readFileSync(filename)
  const entries = await unzip(bytes)
  const names = Object.keys(entries)
  assert.ok(names.includes('content/riffData.cdr'))
  const thumb = entries['metadata/thumbnails/page1.bmp'] || entries['metadata/thumbnails/thumbnail.bmp']
  assert.ok(thumb && thumb.length > 0, 'CDR 没有缩略图')
  // BMP 头：14 字节文件头 + DIB 头，宽高在 18/22 偏移
  const w = Buffer.from(thumb).readInt32LE(18), h = Math.abs(Buffer.from(thumb).readInt32LE(22))
  assert.ok(w > 0 && h > 0, 'CDR 缩略图尺寸非法')
  ok(`CDR zip 包：${names.length} 个条目，缩略图 ${w}×${h}`)

  const s = sniffBytes(bytes.subarray(0, 8), filename)
  assert.equal(s.format, 'cdr')
  assert.equal(s.supported, true)
}

// 2) AI：容器是 PDF；Illustrator 把矢量放在 AIPrivateData（PostScript），现已能解释
if (ai && fs.existsSync(ai)) {
  const bytes = new Uint8Array(fs.readFileSync(ai))
  assert.equal(sniffBytes(bytes.subarray(0, 8), '图形1.ai').format, 'pdf')
  const result = await pdfToSvg(bytes)
  assert.equal(result.source, 'ai-postscript', '应走 PostScript 私有数据')
  assert.equal(result.paths, 2019)
  assert.ok(result.width > 900 && result.height > 900)
  assert.ok(result.svg.length > 500000)
  ok(`AI（AIPrivateData PostScript）：${result.paths} 条路径 / ${result.width}×${result.height}`)
} else console.log('  - 无 AI 样本，跳过')

// 3) PDF 真实样本回归（过滤器改动后仍能出路径）
{
  const bundled = new URL('../samples/test_vector_flate.pdf', import.meta.url)
  const vector = await pdfToSvg(new Uint8Array(fs.readFileSync(bundled)))
  assert.equal(vector.paths, 3, 'Flate 压缩矢量路径数')
  ok('PDF 内置样例：3 条矢量路径')
  const pdfs = []
  const walk = (d, n) => {
    if (n > 6 || pdfs.length >= 4) return
    let es = []
    try { es = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, n + 1)
      else if (/\.pdf$/i.test(e.name) && pdfs.length < 4) pdfs.push(p)
    }
  }
  const corpus = process.env.ANIMCLI_TEST_CORPUS_DIR
  if (corpus) walk(corpus, 0)
  let good = 0
  for (const p of pdfs) {
    try { const r = await pdfToSvg(new Uint8Array(fs.readFileSync(p))); if (r.paths > 0) good++ } catch { /* 有的 PDF 只有文字 */ }
  }
  if (pdfs.length) {
    assert.ok(good >= 1, `PDF 样本没有一条解析成功（${pdfs.length} 个）`)
    ok(`PDF 回归：${good}/${pdfs.length} 个样本解析出矢量路径`)
  }
}

console.log(`\n${pass} / 3 通过`)
