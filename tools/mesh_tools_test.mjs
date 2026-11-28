// 网格权重工程化工具回归：影响上限 / 顶点拆分 / 顶点锁
import assert from 'node:assert'
import { decodeMesh, encodeMesh, limitInfluences, splitVertices, setVertexLock } from '../src/core/mesh.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }

function quad() {
  // 两三角形、6 骨影响，权重不等（0.4/0.3/0.2/0.1 + 两个小项）
  const att = {
    uvs: [0, 1, 0, 0, 1, 0, 1, 1],
    triangles: [0, 1, 2, 0, 2, 3],
    bones: [
      4, 0, 0, 0, 0.4, 1, 0, 0, 0.3, 2, 0, 0, 0.2, 3, 0, 0, 0.1,
      6, 0, 0, 0, 0.35, 1, 0, 0, 0.25, 2, 0, 0, 0.2, 3, 0, 0, 0.1, 4, 0, 0, 0.06, 5, 0, 0, 0.04,
    ],
    vertices: [],
  }
  // bones 数组里内联的 x,y,w 已在上面写满，这里 vertices 只是占位
  return att
}

// 直接构造解码对象，绕开上面手写 bones 的繁琐
function meshWith(weightsList) {
  const verts = weightsList.map((ws) => ({ infl: ws.map((w, i) => ({ boneIndex: i, x: 0, y: 0, w })) }))
  return { weighted: true, verts }
}

// 1) 影响上限：只留最大的 4 个并重新归一
{
  const m = meshWith([
    [0.4, 0.3, 0.2, 0.05, 0.03, 0.02],
    [1, 0, 0, 0, 0, 0],
  ])
  const r = limitInfluences(m, 4)
  assert.equal(r.changed, 1)
  assert.equal(m.verts[0].infl.length, 4)
  const sum = m.verts[0].infl.reduce((s, f) => s + f.w, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9, '归一后权重和为 1，实际 ' + sum)
  assert.deepEqual(m.verts[0].infl.map((f) => f.boneIndex), [0, 1, 2, 3])
  ok('影响上限：取前 N 名并归一化')
}

// 2) 上限大于实际影响数时不动
{
  const m = meshWith([[0.6, 0.4]])
  const r = limitInfluences(m, 4)
  assert.equal(r.changed, 0)
  assert.equal(r.maxUsed, 2)
  ok('影响上限：不足上限时保持原样')
}

// 3) 顶点拆分：每个三角形独立顶点，uv/三角形同步
{
  const m = meshWith([[1], [1], [1], [1]])
  const att = { uvs: [0, 1, 0, 0, 1, 0, 1, 1], triangles: [0, 1, 2, 0, 2, 3] }
  const r = splitVertices(att, m)
  assert.equal(r.split, 2, '共享的 0/2 各复制一份')
  assert.equal(att.uvs.length / 2, 6)
  assert.equal(att.triangles.length, 6)
  // 每个三角形的顶点索引唯一
  assert.notEqual(att.triangles[2], att.triangles[0])
  assert.notEqual(att.triangles[3], att.triangles[0])
  // UV 与原始顶点一致
  const uvOf = (vi) => [att.uvs[vi * 2], att.uvs[vi * 2 + 1]]
  assert.deepEqual(uvOf(att.triangles[0]), [0, 1])
  assert.deepEqual(uvOf(att.triangles[2]), [1, 0])
  ok('顶点拆分：三角形不再共享顶点且 UV 正确')
}

// 4) 拆分后可再编码回 Spine 格式并解码一致
{
  const m = meshWith([[0.7, 0.3], [1], [1], [1]])
  const att = { uvs: [0, 1, 0, 0, 1, 0, 1, 1], triangles: [0, 1, 2, 0, 2, 3] }
  const r = splitVertices(att, m)
  encodeMesh(att, r.mesh)
  const back = decodeMesh(att)
  assert.equal(back.verts.length, r.vertices)
  assert.equal(back.verts[0].infl.length, 2)
  ok('顶点拆分：编码回 Spine 后可无损解码')
}

// 5) 顶点锁：增删、越界去重、持久在 att 上
{
  const att = { uvs: [0, 1, 0, 0, 1, 0, 1, 1], triangles: [0, 1, 2, 0, 2, 3] }
  let locks = setVertexLock(att, [2, 1, 2], true)
  assert.deepEqual(locks, [1, 2])
  locks = setVertexLock(att, [1], false)
  assert.deepEqual(locks, [2])
  ok('顶点锁：写入 / 解锁 / 去重')
}

console.log(`\n${pass} / 5 通过`)
