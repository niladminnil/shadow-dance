// Spine 3.8 二进制 .skel 回归：结构完整性 + 图集交叉验证 + 批量语料 + 编码回写
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { parseSkel } from '../src/core/skel.js'
import { parseAtlas } from '../src/core/atlas.js'
import { serializeDoc, normalizeDoc } from '../src/core/spine.js'
import { decodeMesh } from '../src/core/mesh.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }
const root = process.env.ANIMCLI_TEST_SPINE_CORPUS_DIR
const proj = process.env.ANIMCLI_TEST_SPINE_SAMPLE_DIR
const has = proj && fs.existsSync(proj + '/hero0001.skel')

if (!has) {
  console.log('  - 未配置可读的 ANIMCLI_TEST_SPINE_SAMPLE_DIR，跳过真实样本用例')
} else {
  const bytes = new Uint8Array(fs.readFileSync(proj + '/hero0001.skel'))
  const r = parseSkel(bytes)
  const doc = r.doc

  // 1) 头部与主体结构
  assert.equal(r.version, '3.8.97')
  assert.equal(doc.bones.length, 84)
  assert.equal(doc.slots.length, 25)
  assert.deepEqual(Object.keys(doc.animations), ['Attack01', 'Attack02', 'BeAttack', 'Idle', 'Run'])
  assert.equal(doc.ik.length, 6)
  ok('头部 / 骨骼 / 插槽 / 动画 / IK 数量')

  // 2) 附件路径全部能在图集里找到
  const atlas = parseAtlas(fs.readFileSync(proj + '/hero0001.atlas', 'utf8'))
  const names = new Set(atlas.regions.map((x) => x.name))
  let atts = 0
  for (const skin of doc.skins) for (const m of Object.values(skin.attachments)) for (const a of Object.values(m)) {
    atts++
    assert.ok(names.has(a.path), `附件 ${a.name} 的 path ${a.path} 不在图集里`)
  }
  assert.equal(atts, 28)
  ok('28 个附件的 path 与图集区域一一对应')

  // 3) 网格结构：骨骼索引数与权重数一致，权重归一
  let meshes = 0
  for (const skin of doc.skins) for (const m of Object.values(skin.attachments)) for (const a of Object.values(m)) {
    if (a.type !== 'mesh' && a.type !== 'linkedmesh') continue
    meshes++
    const dm = decodeMesh(a)
    let i = 0
    if (a.bones) {
      let total = 0
      while (i < a.bones.length) { const c = a.bones[i++]; total += c; i += c }
      assert.equal(total * 3, a.vertices.length, `网格 ${a.name} 影响数与权重量不符`)
    }
    for (const v of dm.verts) {
      if (!v.infl) continue
      const sum = v.infl.reduce((s, f) => s + f.w, 0)
      assert.ok(Math.abs(sum - 1) < 0.02, `网格 ${a.name} 顶点权重和 ${sum}`)
    }
  }
  assert.ok(meshes >= 10)
  ok(`网格 ${meshes} 个：索引/权重/归一化自洽`)

  // 4) 动画关键帧时间单调、曲线合法
  for (const [name, anim] of Object.entries(doc.animations)) {
    const times = []
    for (const tracks of Object.values(anim.bones || {})) for (const keys of Object.values(tracks)) {
      let prev = -1
      for (const k of keys) {
        assert.ok(Number.isFinite(k.time) && k.time >= prev, `${name} 时间轴不单调`)
        prev = k.time
        if (Array.isArray(k.curve)) assert.equal(k.curve.length, 4)
      }
      times.push(prev)
    }
    if (times.length) assert.ok(Math.max(...times) > 0, `${name} 没有关键帧`)
  }
  ok('5 条动画的时间轴单调、贝塞尔曲线四分量')

  // 5) 编码回写：serializeDoc -> normalizeDoc 不炸，网格仍可解码
  const json = serializeDoc(doc)
  const back = normalizeDoc(JSON.parse(JSON.stringify(json)))
  assert.equal(back.bones.length, doc.bones.length)
  assert.equal(Object.keys(back.animations).length, Object.keys(doc.animations).length)
  ok('serializeDoc / normalizeDoc 往返')

  // 6) 强制错误字节序会被拒绝，或读出与真实几何不符的顶点。
  let bad
  try { bad = parseSkel(bytes, { little: true }) }
  catch (error) { assert.match(error.message, /Invalid Spine 3.8 float/) }
  const firstMesh = (d) => {
    for (const skin of d.skins) for (const m of Object.values(skin.attachments)) for (const a of Object.values(m)) if (a.type === 'mesh' && a.bones) return a
    return null
  }
  if (bad) {
    const bm = firstMesh(bad.doc)
    assert.ok(bm && (!Number.isFinite(bm.vertices[0]) || Math.abs(bm.vertices[0]) > 1e6), '强制小端应读出非物理的顶点值')
  }
  const gm = firstMesh(doc)
  assert.ok(gm && Math.abs(gm.vertices[0]) < 1e6, '自动判定后顶点坐标应正常')
  ok('端序自动判定（标准大端）')

  // 7) 批量语料：抽 40 个工程全部可解析且不自相矛盾
  const files = []
  const walk = (d, n) => {
    if (n > 6 || files.length >= 40) return
    let es = []
    try { es = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, n + 1)
      else if (/\.skel$/i.test(e.name) && files.length < 40) files.push(p)
    }
  }
  if (root) walk(root, 0)
  let n = 0
  for (const f of files) {
    const rr = parseSkel(new Uint8Array(fs.readFileSync(f)))
    assert.ok(rr.doc.bones.length > 0, `${f} 骨骼为空`)
    assert.ok(rr.doc.slots.length > 0, `${f} 插槽为空`)
    for (const b of rr.doc.bones) assert.ok(Number.isFinite(b.x) && Number.isFinite(b.rotation), `${f} 骨骼数值非法`)
    n++
  }
  if (root) {
    assert.ok(n >= 10, '抽样工程数量不足')
    ok(`批量 ${n} 个真实工程全部解析通过`)
  }
}

console.log(`\n${pass} / ${pass + (has ? 0 : 1)} 通过`)
if (!has) console.log('跳过：未配置 Spine 二进制样本')
