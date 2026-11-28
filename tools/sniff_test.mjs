// 拖入格式嗅探回归：魔数优先、扩展名兜底、不支持格式要给出可执行提示
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { sniffBytes, magicFormat, isImageName, spineBinaryVersion } from '../src/core/sniff.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }
const head = (p, n = 256) => new Uint8Array(fs.readFileSync(p).subarray(0, n))

// 1) 图片格式按魔数识别（构造文件头即可）
{
  assert.equal(magicFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), 'png')
  assert.equal(magicFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg')
  assert.equal(magicFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'gif')
  const webp = new Uint8Array([...'RIFF'.split('').map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ...'WEBP'.split('').map((c) => c.charCodeAt(0))])
  assert.equal(magicFormat(webp), 'webp')
  ok('魔数：PNG / JPEG / GIF / WebP')
}

// 2) 改名文件也认得：PK 头 + .bin 仍判为 zip
{
  const pk = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
  const s = sniffBytes(pk, 'pack.bin')
  assert.equal(s.format, 'zip')
  assert.equal(s.by, 'magic')
  assert.equal(s.supported, true)
  ok('改名 zip（.bin）按魔数识别')
}

// 3) 文本类：Spine json / atlas / scml
{
  const json = new Uint8Array(Buffer.from('{"skeleton":{"spine":"4.2.0"},"bones":[]}'))
  assert.equal(sniffBytes(json, 'a.json').format, 'json')
  const db = new Uint8Array(Buffer.from('{"frameRate":24,"name":"hero","version":"5.5","armature":[{"type":"Armature","name":"Hero"}]}'))
  const sdb = sniffBytes(db, 'hero_ske.json')
  assert.equal(sdb.format, 'dragonbones', '带 armature 的 JSON 应识别为 DragonBones')
  assert.equal(sdb.supported, true)
  const atlas = new Uint8Array(Buffer.from('a.png\nsize: 64,64\n'))
  assert.equal(sniffBytes(atlas, 'a.atlas').format, 'atlas')
  const scml = new Uint8Array(Buffer.from('<?xml version="1.0"?><spriter_data><folder/></spriter_data>'))
  const s = sniffBytes(scml, 'x.scml')
  assert.equal(s.format, 'scml')
  const svg = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))
  assert.equal(sniffBytes(svg, 'x.svg').format, 'svg')
  ok('文本类：json / atlas / scml / svg')
}

// 4) 不支持的格式必须给出提示而不是静默
{
  const swf = new Uint8Array([0x46, 0x57, 0x53, 0x0a, 0, 0, 0, 0]) // FWS
  const s = sniffBytes(swf, 'a.swf')
  assert.equal(s.format, 'swf')
  assert.equal(s.supported, false)
  assert.match(s.hint, /GIF|PNG/)

  const fgui = new Uint8Array(Buffer.from('FGUIxxxx'))
  const f = sniffBytes(fgui, 'pkg.skel')
  assert.equal(f.format, 'fgui')
  assert.equal(f.supported, false)
  assert.match(f.hint, /FairyGUI/)

  const bin = new Uint8Array(Buffer.from('SPINE-BINARY-PLACEHOLDER'))
  const sk = sniffBytes(bin, 'skeleton.skel')
  assert.equal(sk.format, 'spine-binary')
  assert.equal(sk.supported, true)
  ok('不支持格式：SWF / FairyGUI；.skel 已转为可解析')
}

// 5) 真实样本交叉验证（素材库存在才跑）
{
  const root = process.env.ANIMCLI_TEST_CORPUS_DIR
  const found = {}
  const want = { psd: '.psd', pdf: '.pdf', cdr: '.cdr', swf: '.swf', fla: '.fla', skel: '.skel' }
  if (root && fs.existsSync(root)) {
    const walk = (dir, depth) => {
      if (depth > 6) return
      let ents = []
      try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of ents) {
        if (Object.keys(want).length === Object.keys(found).length) return
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p, depth + 1)
        else {
          const ext = path.extname(e.name).toLowerCase().slice(1)
          if (want[ext] && !found[ext]) found[ext] = p
        }
      }
    }
    walk(root, 0)
  }
  const checks = [
    ['psd', 'psd'], ['pdf', 'pdf'], ['cdr', 'cdr'], ['swf', 'swf'], ['fla', 'fla'],
  ]
  for (const [ext, kind] of checks) {
    if (!found[ext]) continue
    const s = sniffBytes(head(found[ext]), found[ext])
    assert.equal(s.format, kind, `${ext} 应识别为 ${kind}，实际 ${s.format}`)
  }
  if (found.skel) {
    const s = sniffBytes(head(found.skel), found.skel)
    // 此可选语料库的 .skel 原为 FairyGUI 包，魔数为 FGUI
    assert.equal(s.format, 'fgui')
    assert.equal(s.supported, false)
  }
  const hero = process.env.ANIMCLI_TEST_SPINE_SAMPLE_DIR && path.join(process.env.ANIMCLI_TEST_SPINE_SAMPLE_DIR, 'hero0001.skel')
  if (hero && fs.existsSync(hero)) {
    const s = sniffBytes(head(hero), hero)
    assert.equal(s.format, 'spine-binary')
    assert.equal(s.supported, true)
    assert.equal(spineBinaryVersion(head(hero)), '3.8.97')
  }
  ok(`真实样本：${Object.keys(found).join(' / ') || '无'} 均可识别`)
}

// 6) 扩展名分类
{
  assert.ok(isImageName('A.PNG'))
  assert.ok(isImageName('b.webp'))
  assert.ok(!isImageName('c.psd'))
  ok('图片扩展名分类（大小写不敏感）')
}

console.log(`\n${pass} / 6 通过`)

