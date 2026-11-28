// 骨匠 OSSA — 网格烘焙：把网格附件在当前姿态下栅格化成一张精灵图
// 坐标系：输出图与中心点在「插槽骨骼的局部空间」（y 向上），贴图按 UV 映射
import { decodeMesh, vertexSetupWorld } from './mesh.js'
import { regionToCanvas } from './automsh.js'

function affineFromUV(u0, v0, u1, v1, u2, v2, x0, y0, x1, y1, x2, y2) {
  const du1 = u0 - u2, dv1 = v0 - v2
  const du2 = u1 - u2, dv2 = v1 - v2
  const dx1 = x0 - x2, dy1 = y0 - y2
  const dx2 = x1 - x2, dy2 = y1 - y2
  const det = du1 * dv2 - du2 * dv1
  if (Math.abs(det) < 1e-9) return null
  const a = (dx1 * dv2 - dx2 * dv1) / det
  const c = (du1 * dx2 - du2 * dx1) / det
  const b = (dy1 * dv2 - dy2 * dv1) / det
  const d = (du1 * dy2 - du2 * dy1) / det
  return { a, b, c, d, e: x2 - a * u2 - c * v2, f: y2 - b * u2 - d * v2 }
}

/**
 * @param att 网格附件
 * @param assets 资源
 * @param skel 已 updateWorldTransform 的骨架
 * @param slot 插槽
 * @returns {canvas, x, y, width, height} 中心点与尺寸（骨骼局部空间，y 向上）
 */
export function bakeMeshToSprite(att, assets, skel, slot) {
  const mesh = decodeMesh(att)
  const region = assets.findRegion(att.path || att.__name)
  const imgRec = region ? null : assets.findImage(att.path || att.__name)
  if (!region && !imgRec) return null
  let src
  if (region) {
    const page = assets.pages.get(region.page)
    if (!page || !page.image) return null
    src = regionToCanvas(region, page).canvas
  } else {
    const c = document.createElement('canvas')
    c.width = imgRec.width; c.height = imgRec.height
    c.getContext('2d').drawImage(imgRec.image, 0, 0)
    src = c
  }
  const bone = slot.bone
  const boneIdx = bone ? bone.index : 0
  const world = skel.setupWorldByIndex
  const local = mesh.verts.map((_, i) => {
    // 世界坐标（setup 姿态）：这样烘焙图可以直接放在实体根下，不依赖骨骼层级
    return vertexSetupWorld(mesh, i, world, boneIdx)
  })
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (const p of local) {
    minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x)
    miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y)
  }
  const pad = 1
  const w = Math.max(1, Math.ceil(maxx - minx + pad * 2))
  const h = Math.max(1, Math.ceil(maxy - miny + pad * 2))
  const cx = (minx + maxx) / 2
  const cy = (miny + maxy) / 2
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  const tris = att.triangles || []
  const uvs = att.uvs || []
  const toPx = (i) => [uvs[i * 2] * src.width, uvs[i * 2 + 1] * src.height]
  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2]
    const [u0, v0] = toPx(i0), [u1, v1] = toPx(i1), [u2, v2] = toPx(i2)
    const p0 = local[i0], p1 = local[i1], p2 = local[i2]
    const X = (p) => p.x - minx + pad
    const Y = (p) => h - (p.y - miny + pad)
    const m = affineFromUV(u0, v0, u1, v1, u2, v2, X(p0), Y(p0), X(p1), Y(p1), X(p2), Y(p2))
    if (!m) continue
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(X(p0), Y(p0))
    ctx.lineTo(X(p1), Y(p1))
    ctx.lineTo(X(p2), Y(p2))
    ctx.closePath()
    ctx.clip()
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f)
    ctx.drawImage(src, 0, 0)
    ctx.restore()
  }
  return { canvas, x: cx, y: cy, width: w, height: h }
}
