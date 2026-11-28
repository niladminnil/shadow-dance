// AI 的 AIPrivateData（PostScript）解释器回归：栈机/路径/颜色/CTM + 真样本
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert'
import { tokenizePS, interpretPostScript, postscriptToSvg, psBBox } from '../src/core/postscript.js'
import { pdfToSvg, aiPostScriptOf } from '../src/core/pdf.js'
import { decodePng } from './pngdiff.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const AI = process.env.ANIMCLI_TEST_AI_SAMPLE
let pass = 0
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓', name) } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1 }
}

// —— 1. 词法：过程/数组/字典/字符串/注释 ——
t('切词：过程体、字典、嵌套括号字符串', () => {
  const toks = tokenizePS('/a { 1 2 add } def << /K 1 >> pop (x(y)z) (a\\n b)')
  assert.equal(toks[0].t, 'lit')
  assert.equal(toks[1].t, 'proc')
  assert.equal(toks[1].v.length, 3)
  assert.equal(toks[2].t, 'op')
  assert.equal(toks[2].v, 'def')
  assert.equal(toks[3].t, 'dict')
  assert.equal(toks.find((x) => x.t === 'str').v, 'x(y)z')
})

// —— 2. 过程自执行 / def / exec / 算术 ——
t('解释：def + 过程自执行 + 算术', () => {
  const r = interpretPostScript('/two { 1 1 add } def two 10 10 m 20 20 L 20 10 L f')
  assert.equal(r.paths.length, 1, '过程定义不应产生路径，只有一根三角形')
  assert.ok(r.ops.def >= 1)
})

// —— 3. 颜色：RGB / CMYK / 灰度 / Xa ——
t('颜色：rg / k / g / Xa 各自落到 fill', () => {
  const mk = (head) => interpretPostScript(head + ' 0 0 m 10 0 L 10 10 L f').paths[0]
  assert.equal(mk('1 0 0 rg').fill, '#ff0000')
  assert.equal(mk('0 0 0 1 k').fill, '#000000')
  assert.equal(mk('0.5 g').fill, '#808080')
  assert.equal(mk('0 1 0 Xa').fill, '#00ff00')
  assert.equal(mk('0 0 0 1 Xa').fill, '#000000', 'Xa 给 4 个参数应按 CMYK')
  assert.equal(mk('1 0 0 0 Xa').fill, '#00ffff', 'CMYK 纯青应换算成 #00ffff')
})

// —— 3b. 图像：RGB / 内联 / imagemask / 16 位 / 索引色 / colorimage 分平面 ——
const embedded = (svg) => {
  const m = svg.match(/href="data:image\/png;base64,([^"]+)"/)
  assert.ok(m, 'SVG 里应内嵌 PNG')
  return decodePng(Buffer.from(m[1], 'base64'))
}
const px = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)]

t('图像：RGB 8 位像素与 ImageMatrix 平移', () => {
  const hex = ['FF0000', '00FF00', '0000FF', 'FFFF00'].join('')
  const ps = `<< /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB /ImageMatrix [2 0 0 2 10 10] /DataSource <${hex}> >> image`
  const r = interpretPostScript(ps)
  assert.equal(r.images.length, 1)
  const s = postscriptToSvg(ps)
  const img = embedded(s.svg)
  assert.equal(img.width, 2)
  assert.equal(px(img, 0, 0).join(','), '255,0,0,255')
  assert.equal(px(img, 1, 0).join(','), '0,255,0,255')
  assert.equal(px(img, 0, 1).join(','), '0,0,255,255')
  assert.equal(px(img, 1, 1).join(','), '255,255,0,255')
})

t('图像：内联 BI…ID…EI（尖括号包裹的十六进制）', () => {
  const hex = ['FF0000', '00FF00', '0000FF', 'FFFF00'].join('')
  const s = postscriptToSvg(`BI /W 2 /H 2 /BPC 8 /CS /RGB /IM [2 0 0 2 0 0] ID <${hex}> EI`)
  const img = embedded(s.svg)
  assert.equal(px(img, 0, 0).join(','), '255,0,0,255')
  assert.equal(px(img, 1, 1).join(','), '255,255,0,255')
})

t('图像：imagemask 1 位 + Decode 反色', () => {
  const ps = '1 0 0 setrgbcolor << /Width 2 /Height 2 /BitsPerComponent 1 /ImageMatrix [2 0 0 2 0 0] /Decode [1 0] /DataSource <40> >> imagemask'
  const img = embedded(postscriptToSvg(ps).svg)
  assert.equal(px(img, 0, 0).join(','), '255,0,0,255')
  assert.equal(px(img, 1, 0)[3], 0, 'Decode 反色后第 2 位应透明')
})

t('图像：16 位灰度 / 索引色', () => {
  const g = embedded(postscriptToSvg('<< /Width 2 /Height 2 /BitsPerComponent 16 /ColorSpace /DeviceGray /ImageMatrix [2 0 0 2 0 0] /DataSource <0000FFFF0000FFFF> >> image').svg)
  assert.equal(px(g, 0, 0)[0], 0)
  assert.equal(px(g, 1, 0)[0], 255)
  const idx = embedded(postscriptToSvg('<< /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 1 <FF000000FF00>] /ImageMatrix [2 0 0 2 0 0] /DataSource <00010000> >> image').svg)
  assert.equal(px(idx, 0, 0).join(','), '255,0,0,255')
  assert.equal(px(idx, 1, 0).join(','), '0,255,0,255')
})

t('图像：colorimage 三分量分平面', () => {
  const ps = '2 2 8 [2 0 0 2 0 0] <FF000000> <00FF0000> <0000FF00> colorimage'
  const img = embedded(postscriptToSvg(ps).svg)
  assert.equal(px(img, 0, 0).join(','), '255,0,0,255')
  assert.equal(px(img, 1, 0).join(','), '0,255,0,255')
  assert.equal(px(img, 0, 1).join(','), '0,0,255,255')
})

// —— 3c. 裁剪：W/W* 保留为 SVG clipPath ——
t('裁剪：W + n 生成 clipPath，后续绘制被包裹', () => {
  const s = postscriptToSvg('1 0 0 setrgbcolor 0 0 100 100 re f 0 0 50 50 re W n 0 0 1 setrgbcolor 0 0 100 100 re f')
  assert.equal(s.clipOps, 1)
  assert.match(s.svg, /<clipPath id="clip\d+">/)
  assert.match(s.svg, /<g clip-path="url\(#clip\d+\)">/)
  assert.ok(s.svg.indexOf('fill="#0000ff"') > s.svg.indexOf('clipPath'), '蓝色应画在裁剪组里')
})

// —— 3d. 渐变：轴向 / 径向 / 采样函数 ——
t('渐变：轴向 ShadingType2（指数函数）', () => {
  const fn = '<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>'
  const s = postscriptToSvg(`0 0 100 100 re W n << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function ${fn} >> sh`)
  assert.match(s.svg, /<linearGradient id="grad\d+"/)
  assert.match(s.svg, /stop-color="#ff0000"/)
  assert.match(s.svg, /stop-color="#0000ff"/)
  assert.match(s.svg, /<(g clip-path="url\(#clip\d+\)")?><rect/)
})

t('渐变：径向 ShadingType3 + 采样 FunctionType0', () => {
  const fn = '<< /FunctionType 0 /Domain [0 1] /Size [2] /BitsPerSample 8 /DataSource <FF00000000FF> >>'
  const s = postscriptToSvg(`0 0 100 100 re W n << /ShadingType 3 /ColorSpace /DeviceRGB /Coords [50 50 0 50 50 50] /Function ${fn} >> sh`)
  assert.match(s.svg, /<radialGradient id="grad\d+"/)
  assert.match(s.svg, /stop-color="#ff0000"/)
  assert.match(s.svg, /stop-color="#0000ff"/)
})

// —— 4. CTM：translate / scale / gsave-grestore ——
t('CTM：平移缩放与状态恢复', () => {
  const r = interpretPostScript('10 10 translate 2 2 scale 0 0 m 10 0 L 10 10 L f')
  const bb = psBBox(r.paths)
  assert.equal(Math.round(bb.x), 10)
  assert.equal(Math.round(bb.w), 20)
  const g = interpretPostScript('gsave 5 5 translate 0 0 m 10 0 L f grestore 0 0 m 10 0 L f')
  assert.equal(g.paths.length, 2)
  const second = g.paths[1].subpaths[0].cmds[0][1]
  assert.equal(Math.round(second[0]), 0, 'grestore 后应回到原点')
  assert.equal(Math.round(second[1]), 0)
})

// —— 5. 变体与短算子 ——
t('路径变体：v / y / re / 短算子 m L C f', () => {
  for (const src of ['0 0 m 5 5 10 0 v f', '0 0 m 5 5 10 5 y f', '0 0 10 10 re f', '0 0 m 10 0 L 10 10 C f']) {
    assert.equal(interpretPostScript(src).paths.length, 1, src)
  }
})

// —— 6. 未知算子不致命 ——
t('未知算子：跳过并计数，不抛异常', () => {
  const r = interpretPostScript('foo 1 bar 0 0 m 5 5 L f')
  assert.equal(r.paths.length, 1)
  assert.ok(r.warnings.includes('foo') && r.warnings.includes('bar'))
})

// —— 7. 纯 PostScript 空内容：信息明确 ——
t('空内容：抛“没有可绘制的路径”', () => {
  assert.throws(() => postscriptToSvg('0 0 m'), /没有可绘制的路径/)
})

// —— 8. 真样本：AI 私有块 + 全量路径 ——
const aiBytes = AI && fs.existsSync(AI) ? new Uint8Array(fs.readFileSync(AI)) : null
if (!aiBytes) {
  console.log('  · 跳过真样本：未配置可读的 ANIMCLI_TEST_AI_SAMPLE')
} else {
  const run = async () => {
    const psText = await aiPostScriptOf(aiBytes)
    assert.ok(psText.startsWith('%!PS-Adobe'), '应解出 PostScript')
    assert.ok(psText.includes('%%BoundingBox'))
    const r = interpretPostScript(psText)
    assert.equal(r.paths.length, 2019, `路径数应为 2019，实际 ${r.paths.length}`)
    assert.equal(r.ops.f, 2019)
    assert.equal(r.textOps, 0)
    const bb = psBBox(r.paths)
    const decl = psText.match(/%%BoundingBox:\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/).slice(1).map(Number)
    assert.ok(Math.abs(bb.x - decl[0]) < 10 && Math.abs(bb.y - decl[1]) < 10, `bbox 左/下偏差过大 ${bb.x},${bb.y}`)
    assert.ok(Math.abs(bb.x + bb.w - decl[2]) < 10 && Math.abs(bb.y + bb.h - decl[3]) < 10, 'bbox 右/上偏差过大')

    const svgRes = await pdfToSvg(aiBytes)
    assert.equal(svgRes.source, 'ai-postscript')
    assert.equal(svgRes.paths, 2019)
    assert.ok(svgRes.svg.startsWith('<svg'), '输出 SVG')
    assert.ok(!/NaN|Infinity/.test(svgRes.svg), 'SVG 里不应出现 NaN/Infinity')
    assert.ok(svgRes.svg.length > 500000, 'SVG 内容过短')
    const colors = new Set(svgRes.svg.match(/fill="#[0-9a-f]{6}"/g) || [])
    assert.ok(colors.size > 20, `填充色种类过少：${colors.size}`)
    pass++
    console.log(`  ✓ AI 真样本：2019 条路径 / ${colors.size} 种填充色 / ${svgRes.width}×${svgRes.height}`)
  }
  await run().catch((e) => { console.error('  ✗ AI 真样本\n   ', e.message); process.exitCode = 1 })
}

if (!process.exitCode) console.log(`\n${pass} 项通过`)
