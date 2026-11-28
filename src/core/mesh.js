// 骨匠 OSSA — 网格权重编解码（Spine 加权顶点 <-> 每顶点影响列表）
// 内部与 Spine JSON 一致：bones=[count,boneIdx,...]，vertices=[x,y,w,...]（骨骼局部坐标 + 权重）

/** 解码为 { weighted, verts:[{ x?,y?, infl?:[{boneIndex,x,y,w}] }] } */
export function decodeMesh(att) {
  const n = (att.uvs || []).length / 2
  const verts = []
  if (!att.bones) {
    const v = att.vertices || []
    for (let i = 0; i < n; i++) verts.push({ x: v[i * 2] || 0, y: v[i * 2 + 1] || 0, infl: null })
    return { weighted: false, verts }
  }
  const bones = att.bones
  const v = att.vertices || []
  let bi = 0, vi = 0
  for (let i = 0; i < n; i++) {
    const cnt = bones[bi++] || 0
    const infl = []
    for (let k = 0; k < cnt; k++) {
      infl.push({ boneIndex: bones[bi++], x: v[vi] || 0, y: v[vi + 1] || 0, w: v[vi + 2] == null ? 0 : v[vi + 2] })
      vi += 3
    }
    verts.push({ infl })
  }
  return { weighted: true, verts }
}

/** 编码回 att；少于 2 个影响或权重和为 0 的顶点会被规整 */
export function encodeMesh(att, mesh) {
  if (!mesh.weighted) {
    const flat = []
    for (const v of mesh.verts) flat.push(v.x, v.y)
    att.vertices = flat
    delete att.bones
    return
  }
  const bones = []
  const verts = []
  for (const v of mesh.verts) {
    const infl = (v.infl || []).filter((f) => f && f.w > 1e-5)
    if (!infl.length) {
      // 保底：绑到第一根骨骼，权重 1
      infl.push({ boneIndex: 0, x: v.x || 0, y: v.y || 0, w: 1 })
    }
    bones.push(infl.length)
    for (const f of infl) {
      bones.push(f.boneIndex)
      verts.push(round4(f.x), round4(f.y), round5(f.w))
    }
  }
  att.bones = bones
  att.vertices = verts
}

/** 顶点在 setup 姿态下的世界坐标（未加权：slot 骨骼；加权：Σ w·boneSetupWorld·local） */
export function vertexSetupWorld(mesh, i, setupWorldByIndex, slotBoneIndex) {
  const v = mesh.verts[i]
  if (!mesh.weighted || !v.infl) {
    const b = setupWorldByIndex.get(slotBoneIndex)
    const x = v.x, y = v.y
    if (!b) return { x, y }
    return { x: b.a * x + b.b * y + b.x, y: b.c * x + b.d * y + b.y }
  }
  let wx = 0, wy = 0
  for (const f of v.infl) {
    const b = setupWorldByIndex.get(f.boneIndex)
    if (!b) continue
    wx += (b.a * f.x + b.b * f.y + b.x) * f.w
    wy += (b.c * f.x + b.d * f.y + b.y) * f.w
  }
  return { x: wx, y: wy }
}

/** 把顶点 P（世界）写成某骨骼的局部坐标 */export function worldToBoneLocal(setupWorldByIndex, boneIndex, p) {
  const b = setupWorldByIndex.get(boneIndex)
  if (!b) return { x: p.x, y: p.y }
  const det = b.a * b.d - b.b * b.c
  const id = det ? 1 / det : 0
  const dx = p.x - b.x, dy = p.y - b.y
  return { x: (dx * b.d - dy * b.b) * id, y: (dy * b.a - dx * b.c) * id }
}

export function round4(v) { return Math.round(v * 10000) / 10000 }
export function round5(v) { return Math.round(v * 100000) / 100000 }

/**
 * 每个顶点最多保留 N 根骨骼的影响（手游/低端机常见的 4 骨上限），按权重取前 N 再归一化。
 * @returns {{changed:number, maxUsed:number}}
 */
export function limitInfluences(mesh, max = 4) {
  if (!mesh || !mesh.weighted) return { changed: 0, maxUsed: 0 }
  const n = Math.max(1, Math.round(max))
  let changed = 0
  let maxUsed = 0
  for (const v of mesh.verts) {
    const infl = (v.infl || []).filter((f) => f && f.w > 1e-6)
    if (!infl.length) continue
    if (infl.length > n) {
      infl.sort((a, b) => b.w - a.w)
      infl.length = n
      changed++
    }
    maxUsed = Math.max(maxUsed, infl.length)
    let sum = 0
    for (const f of infl) sum += f.w
    if (sum > 0) for (const f of infl) f.w /= sum
    v.infl = infl
  }
  return { changed, maxUsed }
}

/**
 * 拆分共享顶点：每个三角形拿到独立顶点副本。用于修复「同一顶点被两侧权重拉扯导致接缝糊掉」的问题。
 * 顶点位置/权重复制，uv 与 triangles 同步重建。
 */
export function splitVertices(att, mesh) {
  if (!att || !att.triangles) return { mesh, split: 0 }
  const uvs = att.uvs || []
  const outVerts = []
  const outUvs = []
  const tris = []
  const used = new Set()
  const push = (idx) => {
    const v = mesh.verts[idx]
    outVerts.push(v && v.infl ? { infl: v.infl.map((f) => ({ ...f })) } : { x: v ? v.x : 0, y: v ? v.y : 0, infl: null })
    outUvs.push(uvs[idx * 2] || 0, uvs[idx * 2 + 1] || 0)
    used.add(idx)
    return outVerts.length - 1
  }
  for (const idx of att.triangles) tris.push(push(idx))
  // 未参与三角形的顶点也保留，避免数据丢失
  for (let i = 0; i < mesh.verts.length; i++) if (!used.has(i)) push(i)
  const before = mesh.verts.length
  const after = outVerts.length
  const split = Math.max(0, after - before)
  att.triangles = tris
  att.uvs = outUvs
  return { mesh: { weighted: mesh.weighted, verts: outVerts }, split, vertices: after }
}

/** 顶点锁：锁住的顶点不参与后续权重绘制/平滑（写入 att.locks，随文档保存） */
export function setVertexLock(att, indexes, locked = true) {
  const set = new Set(att.locks || [])
  for (const i of indexes || []) {
    if (locked) set.add(i)
    else set.delete(i)
  }
  att.locks = [...set].sort((a, b) => a - b)
  return att.locks
}


