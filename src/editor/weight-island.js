import { decodeMesh, vertexSetupWorld, worldToBoneLocal } from '../core/mesh.js'
import { pointInTriangle } from '../core/skeleton.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'

const t = createTranslator(editorMessages)

// Vertex indices define connectivity. Coincident points from separate pieces
// must never weld simply because a pose puts them at the same screen position.
export function pickWeightIsland(triangles, points, p) {
  if (!triangles?.length || triangles.length % 3 || !points?.length) return null
  const parent = Int32Array.from({ length: points.length }, (_, i) => i)
  const root = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const hits = []
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i+1], c = triangles[i+2]
    if (![a,b,c].every(v => Number.isInteger(v) && v >= 0 && v < points.length)) return null
    if (a === b || a === c || b === c) continue
    const r = root(a)
    parent[root(b)] = r
    parent[root(c)] = r
    const A = points[a], B = points[b], C = points[c]
    const area = (B.x-A.x)*(C.y-A.y) - (B.y-A.y)*(C.x-A.x)
    if (Math.abs(area) > 1e-8 && pointInTriangle(p.x,p.y,A.x,A.y,B.x,B.y,C.x,C.y)) hits.push(a)
  }
  if (!hits.length) return null
  const selected = root(hits[0])
  if (hits.some(v => root(v) !== selected)) return null
  const indices = []
  for (let i = 0; i < parent.length; i++) if (root(i) === selected) indices.push(i)
  return indices
}

// Changing the length of the influence list would shift offsets in FFD keys.
// Also refuse shared geometry, including a parent edited through its own slot.
export function sharedOrAnimated(doc, skinName, slot, name) {
  for (const anim of Object.values(doc.animations || {})) {
    if (anim.deform?.[skinName]?.[slot]?.[name]?.length ||
        anim.attachments?.[skinName]?.[slot]?.[name]?.deform?.length) return true
  }
  for (const skin of doc.skins) {
    for (const [sn, entries] of Object.entries(skin.attachments || {})) {
      for (const linked of Object.values(entries)) {
        if (linked?.type === 'linkedmesh' && linked.parent === name &&
            (linked.slot || sn) === slot && (linked.skin || 'default') === skinName) return true
      }
    }
  }
  return false
}

function boundGeometry(att, indices, world, base, target) {
  const matrix = world.get(target)
  if (!matrix || !(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) > 1e-10)) return null
  const mesh = decodeMesh(att)
  const bones = [], vertices = [], changed = new Set()
  let bi = 0, vi = 0
  for (const [i, v] of mesh.verts.entries()) {
    const count = mesh.weighted ? v.infl.length : 1
    const width = mesh.weighted ? count * 3 : 2
    if (!count || vi + width > att.vertices.length) return null
    const same = mesh.weighted ? count === 1 && v.infl[0].boneIndex === target && v.infl[0].w === 1 : base === target
    if (indices.has(i) && !same) {
      const pos = vertexSetupWorld(mesh, i, world, base)
      const local = worldToBoneLocal(world, target, pos)
      if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null
      bones.push(1, target)
      vertices.push(local.x, local.y, 1)
      changed.add(i)
    } else if (mesh.weighted) {
      // Keep untouched coefficients exactly, even sub-threshold weights.
      for (let j = bi; j < bi + count + 1; j++) bones.push(att.bones[j])
      for (let j = vi; j < vi + width; j++) vertices.push(att.vertices[j])
    } else {
      bones.push(1, base)
      vertices.push(v.x, v.y, 1)
    }
    if (mesh.weighted) bi += count + 1
    vi += width
  }
  if (vi !== att.vertices.length || bi !== (att.bones?.length || 0)) return null
  return { bones, vertices, changed }
}

export function previewWeightIsland(view, p) {
  const s = view.state
  const fail = key => s.emit('toast', { text: t(key), type: 'err' })
  const hit = view.deformTarget()
  if (!hit || s.isSlotHidden(hit.slot.name)) return fail('权重工具：先选中一个网格插槽（或用选择工具点一下网格）')
  const { slot } = hit
  const bone = s.skel.boneByName.get(s.sel.bone)
  if (!bone) return fail('权重工具：先在层级里选一根目标骨骼')
  const source = s.attachmentTarget(slot.name, slot.attachmentName)
  if (source?.att.type !== 'mesh' || sharedOrAnimated(s.doc, source.skinName, slot.name, source.name)) {
    return fail('连通赋权不修改共享网格或带变形帧的网格')
  }
  const { att } = source
  const points = view.meshScreenVerts(slot, hit.att)
  const island = pickWeightIsland(att.triangles, points, p)
  if (!island) return fail('请点在单块网格内部，避开重叠区域')
  const locked = new Set(att.locks)
  const free = new Set(island.filter(i => !locked.has(i)))
  const plan = boundGeometry(att, free, s.skel.setupWorldByIndex, slot.bone.index, bone.index)
  if (!plan) return fail('无法安全换算坐标，请检查网格和骨骼缩放')
  if (!plan.changed.size) return fail('顶点均已锁定或已完成绑定')
  const { revision, doc } = s
  const attachment = slot.attachmentName
  if (s.playing) s.setPlaying(false)
  const box = document.createElement('dialog')
  box.className = 'weight-island'
  box.setAttribute('aria-label', t('连通赋权'))
  box.style.cssText = 'margin:16px auto auto;max-width:min(94vw,480px);overflow-wrap:anywhere;background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow)'
  if (p.y < view.viewH/2) box.style.margin = 'auto auto 16px'
  const add = (tag, text) => {
    const el = document.createElement(tag)
    el.textContent = text
    box.append(el)
    return el
  }
  add('strong', t('连通赋权') + ' · ' + slot.name + ' / ' + source.name)
  add('p', t('共 {total} 点，锁定 {locked} 点。将高亮的 {n} 点全部改绑到「{bone}」并移除其余影响。', {
    total: island.length, locked: island.length - free.size, n: plan.changed.size, bone: bone.name,
  }))
  const cancel = add('button', t('取消'))
  cancel.autofocus = true
  cancel.onclick = () => box.close()
  const apply = add('button', t('绑定 100%'))
  apply.style.marginInlineStart = '8px'
  apply.onclick = () => {
    box.close()
    if (s.doc !== doc || s.revision !== revision || s.editDepth || s.sel.bone !== bone.name ||
        s.sel.slot !== slot.name || s.tool !== 'weight' || slot.attachmentName !== attachment ||
        s.skel.slotByName.get(slot.name) !== slot || s.meshAttachment(slot.name, attachment) !== att) {
      return fail('目标已变化，请重新选择网格')
    }
    s.commit('连通赋权', () => {
      att.bones = plan.bones
      att.vertices = plan.vertices
      s.skel.clearAttachmentCache()
      s.applyPose()
    })
    s.emit('keys')
    s.emit('sel')
  }
  box.onclose = () => {
    view.weightPreview = null
    box.remove()
    s.emit('overlay')
  }
  view.weightPreview = { att, changed: plan.changed }
  document.body.append(box)
  box.showModal()
  s.emit('overlay')
}
