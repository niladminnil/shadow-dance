// 萤火 — 页面内命令注册表（阶段 2）：写命令 / dry-run / diff / txn
// 每个命令：{ write, schema, run(state, args) }
import { cloneDoc, serializeDoc, docStats } from '../core/spine.js'
import { decodeMesh, encodeMesh, limitInfluences, splitVertices, setVertexLock } from '../core/mesh.js'
import { beginStroke, endStroke, stampPath, usedBounds, sessionSummary } from '../core/sliceedit.js'
import { localWrite, markProjectSaved, saveProject } from '../editor/io.js'

export function snapshotDoc(state) {
  // 过滤运行时注解（__name 等）：它们由渲染缓存写入，若混进快照会让 contentHash 随“有没有渲染过”变化
  return JSON.parse(JSON.stringify(state.doc, (k, v) => (k && k.startsWith('__') ? undefined : v)))
}

export function diffDoc(before, after) {
  const out = { added: [], removed: [], changed: [] }
  const walk = (a, b, p, depth) => {
    if (depth > 4) return
    if (a === b) return
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
      if (a !== b) out.changed.push({ path: p, before: a, after: b })
      return
    }
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})])
    for (const k of keys) {
      const av = a ? a[k] : undefined
      const bv = b ? b[k] : undefined
      const np = p ? p + '.' + k : k
      if (av === undefined) out.added.push({ path: np })
      else if (bv === undefined) out.removed.push({ path: np })
      else if (typeof av === 'object' && typeof bv === 'object' && av && bv) walk(av, bv, np, depth + 1)
      else if (av !== bv) out.changed.push({ path: np, before: av, after: bv })
    }
  }
  walk(before, after, '', 0)
  const cap = (arr, n = 50) => arr.slice(0, n)
  return { added: cap(out.added), removed: cap(out.removed), changed: cap(out.changed), counts: { added: out.added.length, removed: out.removed.length, changed: out.changed.length } }
}

export function makeCommands(state, context = {}) {
  const runEdit = (label, fn) => {
    state.beginEdit(label)
    try { return fn() } finally { state.endEdit() }
  }
  const cmds = {
    'slice.open': {
      write: false,
      editsSession: true,
      schema: { slot: 'string?', att: 'string?', region: 'string?' },
      run: (a) => {
        const session = a.region ? state.openSliceForRegion(a.region) : state.openSliceSession(a.slot, a.att)
        if (!session || session.error) throw Object.assign(new Error(session?.error || 'open failed'), { code: 'NOT_FOUND' })
        context.sliceSession = session
        return sessionSummary(session)
      },
    },
    'slice.stroke': {
      write: false,
      editsSession: true,
      schema: {
        points: 'array', size: 'number?', hardness: 'number?', opacity: 'number?',
        flow: 'number?', spacing: 'number?', color: 'string?', eraser: 'boolean?',
      },
      run: (a) => {
        const sliceSession = context.sliceSession
        if (!sliceSession) throw Object.assign(new Error('call slice.open first'), { code: 'NO_SESSION' })
        if (!Array.isArray(a.points) || !a.points.length) throw Object.assign(new Error('points required'), { code: 'USAGE' })
        const pts = a.points.map((p) => Array.isArray(p)
          ? { x: +p[0], y: +p[1], p: p.length > 2 ? +p[2] : 1 }
          : { x: +p?.x, y: +p?.y, p: p?.p == null ? 1 : +p.p })
        if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.p))) {
          throw Object.assign(new Error('invalid point'), { code: 'USAGE' })
        }
        const brush = {
          size: a.size || 32, hardness: a.hardness == null ? 0.65 : a.hardness,
          opacity: a.opacity == null ? 0.95 : a.opacity, flow: a.flow == null ? 0.9 : a.flow,
          spacing: a.spacing == null ? 0.12 : a.spacing, color: a.color || '#ff6b6b', eraser: !!a.eraser,
        }
        beginStroke(sliceSession)
        stampPath(sliceSession, pts, brush)
        endStroke(sliceSession)
        return { ...sessionSummary(sliceSession), used: usedBounds(sliceSession) }
      },
    },
    'slice.apply': {
      write: true,
      schema: {},
      run: () => {
        if (!context.sliceSession) throw Object.assign(new Error('call slice.open first'), { code: 'NO_SESSION' })
        const r = state.applySliceSession(context.sliceSession)
        if (!r || r.ok === false) throw Object.assign(new Error((r && r.error) || 'apply failed'), { code: 'APPLY_FAILED' })
        context.sliceSession = null
        return { ...r, canvas: undefined }
      },
    },
    'slice.info': {
      write: false,
      schema: {},
      run: () => {
        const sliceSession = context.sliceSession
        if (!sliceSession) return null
        return { ...sessionSummary(sliceSession), used: usedBounds(sliceSession) }
      },
    },
    'bone.create': {
      write: true,
      schema: { name: 'string?', parent: 'string?', x: 'number?', y: 'number?' },
      run: (a) => {
        const generated = state.addBone(a.parent || a.parentName || null, { x: a.x || 0, y: a.y || 0 })
        let name = generated
        if (a.name && a.name !== generated) {
          const clash = state.doc.bones.find((b) => b.name === a.name)
          if (!clash) { state.renameBone(generated, a.name); name = a.name }
          else name = clash.name
        }
        return { name, parent: a.parent || null }
      },
    },
    'bone.update': {
      write: true,
      schema: { name: 'string', x: 'number?', y: 'number?', rotation: 'number?', scaleX: 'number?', scaleY: 'number?' },
      run: (a) => {
        const b = state.doc.bones.find((x) => x.name === a.name)
        if (!b) throw Object.assign(new Error('bone not found: ' + a.name), { code: 'NOT_FOUND' })
        runEdit('修改骨骼', () => {
          for (const k of ['x', 'y', 'rotation', 'scaleX', 'scaleY']) if (a[k] != null) b[k] = a[k]
        })
        state.rebuild()
        return { name: a.name }
      },
    },
    'bone.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => {
        const r = state.deleteBone(a.name)
        // 不能「返回成功但其实什么都没删」：代理会据此以为改完了
        if (!r || r.ok === false) throw Object.assign(new Error(r ? r.message : '删除失败'), { code: r ? r.code : 'DELETE_FAILED' })
        return r
      },
    },
    'slot.create': {
      write: true,
      schema: { name: 'string?', bone: 'string', attachment: 'string?' },
      run: (a) => ({ name: state.addSlot(a.bone, a.attachment || null, { slotName: a.name }) }),
    },
    'slot.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => { state.deleteSlot(a.name); return { name: a.name } },
    },
    'slot.rename': {
      write: true,
      schema: { from: 'string', to: 'string' },
      run: (a) => {
        const r = state.renameSlot(a.from, a.to)
        if (r && r.ok === false) throw Object.assign(new Error(r.message), { code: r.code })
        return { from: a.from, to: a.to }
      },
    },
    'anim.create': {
      write: true,
      schema: { name: 'string' },
      run: (a) => ({ name: runEdit('新建动画', () => state.addAnimation(a.name)) }),
    },
    'anim.rename': {
      write: true,
      schema: { from: 'string', to: 'string' },
      run: (a) => { state.renameAnimation(a.from, a.to); return { from: a.from, to: a.to } },
    },
    'anim.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => { state.deleteAnimation(a.name); return { name: a.name } },
    },
    'keyframe.insert': {
      write: true,
      schema: { anim: 'string?', bone: 'string', track: 'string', time: 'number', value: 'number?' },
      run: (a) => {
        if (a.anim) state.setAnim(a.anim)
        const b = state.doc.bones.find((x) => x.name === a.bone)
        if (!b) throw Object.assign(new Error('bone not found: ' + a.bone), { code: 'NOT_FOUND' })
        const alias = { translate: 'y', transpose: 'y', rotate: 'rotation', scale: 'scaleXY', scaling: 'scaleXY' }
        const track = alias[a.track] || a.track
        state.beginEdit('打关键帧')
        try {
          if (track === 'scaleXY') {
            const v = a.value == null ? 1 : a.value
            state.setBonePose(a.bone, 'scaleX', v, { time: a.time })
            state.setBonePose(a.bone, 'scaleY', v, { time: a.time })
          } else if (a.value != null) state.setBonePose(a.bone, track, a.value, { time: a.time })
          else state.keyBoneField(a.bone, track, a.time)
        } finally { state.endEdit() }
        const anim = state.doc.animations[state.animName]
        const fieldToTrack = { rotation: 'rotate', x: 'translate', y: 'translate', scaleX: 'scale', scaleY: 'scale', scaleXY: 'scale', shear: 'shear' }
        const trackName = fieldToTrack[track] || track
        const keys = anim && anim.bones && anim.bones[a.bone] && anim.bones[a.bone][trackName]
        return { anim: state.animName, bone: a.bone, track: trackName, keys: (keys || []).length }
      },
    },
    'doc.validate': {
      write: false,
      schema: {},
      run: () => {
        const errors = []
        const bones = new Set(state.doc.bones.map((b) => b.name))
        for (const s of state.doc.slots) if (!bones.has(s.bone)) errors.push({ code: 'SLOT_BONE_MISSING', slot: s.name, bone: s.bone })
        for (const a of state.doc.animations ? Object.keys(state.doc.animations) : []) void a
        return { ok: errors.length === 0, errors }
      },
    },
    'scene.query': {
      write: false,
      schema: { select: 'string?', depth: 'number?' },
      run: (a) => {
        const depth = a.depth == null ? 2 : Math.max(0, Math.min(20, a.depth))
        const sel = a.select || 'all'
        const list = []
        const walk = (name, d) => {
          const b = state.doc.bones.find((x) => x.name === name)
          if (!b) return
          list.push({ type: 'bone', name: b.name, parent: b.parent || null, x: b.x || 0, y: b.y || 0, depth: d })
          if (d < depth) for (const c of state.doc.bones) if ((c.parent || null) === name) walk(c.name, d + 1)
        }
        for (const b of state.doc.bones) if (!b.parent) walk(b.name, 0)
        const out = { bones: list.length ? list : state.doc.bones.map((b) => ({ type: 'bone', name: b.name, parent: b.parent || null })) }
        if (sel === 'all' || sel === 'slots') out.slots = state.doc.slots.map((s) => ({ name: s.name, bone: s.bone, attachment: s.attachment || null }))
        if (sel === 'all' || sel === 'anims') out.animations = Object.keys(state.doc.animations || {})
        if (sel === 'all') out.current = { anim: state.animName, time: state.time, project: state.projectName }
        return out
      },
    },
    'project.crop': {
      write: false,
      schema: { name: 'string', x: 'number', y: 'number', w: 'number', h: 'number' },
      run: (a) => {
        const r = state.assets.findRegion(a.name)
        const page = r && state.assets.pages.get(r.page)
        if (!page || !page.image) throw new Error('找不到区域/页面')
        const c = document.createElement('canvas')
        c.width = Math.max(1, Math.round(a.w || r.width)); c.height = Math.max(1, Math.round(a.h || r.height))
        const ctx = c.getContext('2d')
        ctx.drawImage(page.image, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height)
        return { dataUrl: c.toDataURL('image/png'), region: r }
      },
    },
    'project.assets': {
      write: false,
      schema: {},
      run: () => ({
        pages: [...state.assets.pages.values()].map((p) => ({ name: p.name, width: p.width, height: p.height, hasImage: !!p.image })),
        regions: state.assets.regionList.slice(0, 20).map((r) => ({ name: r.name, page: r.page, x: r.x, y: r.y, width: r.width, height: r.height, originalWidth: r.originalWidth, originalHeight: r.originalHeight, u: r.u, v: r.v })),
      }),
    },
    'project.save': {
      write: true,
      external: true,
      schema: { path: 'string' },
      run: async (a, { dryRun }) => {
        if (typeof a.path !== 'string' || !a.path.trim()) throw Object.assign(new Error('path required'), { code: 'USAGE' })
        const saved = await saveProject(state, { download: false })
        if (dryRun) return { name: saved.name, path: a.path, bytes: new TextEncoder().encode(saved.text).length }
        const result = await localWrite(a.path, saved.text)
        markProjectSaved(state, saved.revision)
        return { ...result, name: saved.name }
      },
    },
    'project.info': {
      write: false,
      schema: {},
      run: () => ({ project: state.projectName, bones: state.doc.bones.length, slots: state.doc.slots.length, anims: Object.keys(state.doc.animations || {}), stats: docStats(state.doc) }),
    },
    'doc.stats': { write: false, schema: {}, run: () => docStats(state.doc) },
    'undo': { write: true, schema: {}, run: () => { state.undo(); return { undone: true } } },
    'redo': { write: true, schema: {}, run: () => { state.redo(); return { redone: true } } },
    'export.spine': {
      write: false,
      schema: {},
      run: () => ({ text: JSON.stringify(serializeDoc(state.doc), null, 1), bytes: JSON.stringify(serializeDoc(state.doc)).length }),
    },
    'project.exportPackage': {
      write: false,
      schema: { version: 'string?', pack: 'boolean?', maxSize: 'number?', rotate: 'boolean?', padding: 'number?', filter: 'string?' },
      run: async (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('export needs browser'), { code: 'NO_DOM' })
        const { exportSpine } = await import('../editor/io.js')
        const res = await exportSpine(state, a.version || '3.8.75', {
          download: false, pack: a.pack, maxSize: a.maxSize, rotate: a.rotate, padding: a.padding, filter: a.filter,
        })
        return { name: res.name, bytes: res.bytes, fileNames: res.fileNames, pages: res.pages, packed: res.packed, zipBase64: bytesToBase64(res.data) }
      },
    },
    'project.exportDst': {
      write: false,
      schema: { fps: 'number?', maxSize: 'number?', padding: 'number?', name: 'string?' },
      run: async (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('export needs browser'), { code: 'NO_DOM' })
        const { exportDst } = await import('../editor/io.js')
        const res = await exportDst(state, { download: false, fps: a.fps, maxSize: a.maxSize, padding: a.padding, name: a.name })
        return { name: res.name, bytes: res.bytes, pages: res.pages, symbols: res.symbols, frames: res.frames, animations: res.animations, fps: res.fps, frameRates: res.frameRates, debug: res.debug, preview0: res.preview0, zipBase64: bytesToBase64(res.data) }
      },
    },
    'mesh.limitInfluences': {
      write: true,
      schema: { slot: 'string', attachment: 'string?', max: 'number?' },
      run: (a) => {
        const { att, slot } = findMeshAtt(a.slot, a.attachment)
        const m = decodeMesh(att)
        if (!m.weighted) throw Object.assign(new Error('附件不是加权网格'), { code: 'NOT_WEIGHTED' })
        const r = limitInfluences(m, a.max == null ? 4 : a.max)
        encodeMesh(att, m)
        state.rebuild()
        return { slot, attachment: slot.attachment, changed: r.changed, maxUsed: r.maxUsed }
      },
    },
    'mesh.splitVertices': {
      write: true,
      schema: { slot: 'string', attachment: 'string?' },
      run: (a) => {
        const { att, slot } = findMeshAtt(a.slot, a.attachment)
        const m = decodeMesh(att)
        const r = splitVertices(att, m)
        encodeMesh(att, r.mesh)
        // 拆分后旧锁索引失效，清空
        delete att.locks
        state.rebuild()
        return { slot, attachment: slot.attachment, vertices: r.vertices, split: r.split }
      },
    },
    'mesh.lock': {
      write: true,
      schema: { slot: 'string', attachment: 'string?', indexes: 'number[]', locked: 'boolean?' },
      run: (a) => {
        const { att, slot } = findMeshAtt(a.slot, a.attachment)
        const locks = setVertexLock(att, a.indexes, a.locked !== false)
        return { slot, attachment: slot.attachment, locks }
      },
    },
    'anim.select': {
      write: true,
      schema: { name: 'string', time: 'number?' },
      run: (a) => { state.setAnim(a.name); if (a.time != null) state.time = a.time; return { anim: a.name, time: state.time } },
    },
    'image.slime': {
      write: true,
      schema: { name: 'string?', bone: 'string?', width: 'number?', height: 'number?', color: 'string?', slotName: 'string?' },
      run: (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('image tools need browser'), { code: 'NO_DOM' })
        const name = a.name || 'slime'
        const w = a.width || 256
        const h = a.height || 256
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        drawSlime(c, a.color)
        const imgName = name + '.png'
        const bone = a.bone || 'body'
        const slotName = a.slotName || name
        const skin = (state.doc.skins || []).find((s) => s.name === 'default') || (state.doc.skins || [])[0]
        if (!skin) throw Object.assign(new Error('no skin'), { code: 'NO_SKIN' })
        state.beginEdit('生成图片', { assets: true })
        const assets = state.assets.clone()
        assets.removeImage(imgName)
        assets.addImage(imgName, { image: c, width: w, height: h })
        state.assets = assets
        skin.attachments = skin.attachments || {}
        skin.attachments[slotName] = skin.attachments[slotName] || {}
        skin.attachments[slotName][imgName] = { type: 'region', width: w, height: h, x: 0, y: 0, path: imgName }
        const exist = (state.doc.slots || []).find((s) => s.name === slotName)
        if (exist) exist.attachment = imgName
        else state.doc.slots.push({ name: slotName, bone, attachment: imgName, color: 'ffffffff' })
        state.endEdit()
        state.rebuild()
        return { image: imgName, slot: slotName, bone, width: w, height: h }
      },
    },
  }
  return cmds
}

function findMeshAtt(slotName, attName) {
  const slot = (state.doc.slots || []).find((s) => s.name === slotName)
  if (!slot) throw Object.assign(new Error('没有该插槽: ' + slotName), { code: 'NO_SLOT' })
  const skin = (state.doc.skins || []).find((s) => s.name === 'default') || (state.doc.skins || [])[0]
  const map = (skin && skin.attachments && skin.attachments[slotName]) || {}
  const name = attName || slot.attachment
  const att = map[name]
  if (!att || att.type !== 'mesh') throw Object.assign(new Error('插槽没有网格附件: ' + name), { code: 'NO_MESH' })
  return { att, slot }
}

function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  const CH = 0x8000
  for (let i = 0; i < u8.length; i += CH) bin += String.fromCharCode.apply(null, u8.subarray(i, i + CH))
  return btoa(bin)
}

function drawSlime(canvas, color) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const cx = w / 2
  const base = h * 0.78
  const top = h * 0.24
  const half = w * 0.36
  const g = ctx.createLinearGradient(0, top, 0, base)
  const c1 = color || '#7ee787'
  g.addColorStop(0, c1)
  g.addColorStop(0.55, '#3fb950')
  g.addColorStop(1, '#1f6f34')
  ctx.beginPath()
  ctx.moveTo(cx - half, base - h * 0.10)
  ctx.bezierCurveTo(cx - half * 1.15, top + h * 0.34, cx - half * 0.55, top, cx, top)
  ctx.bezierCurveTo(cx + half * 0.55, top, cx + half * 1.15, top + h * 0.34, cx + half, base - h * 0.10)
  ctx.bezierCurveTo(cx + half * 0.9, base + h * 0.06, cx - half * 0.9, base + h * 0.06, cx - half, base - h * 0.10)
  ctx.closePath()
  ctx.fillStyle = g
  ctx.fill()
  // 高光
  ctx.beginPath()
  ctx.ellipse(cx - half * 0.42, top + h * 0.22, w * 0.10, h * 0.05, -0.5, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.fill()
  // 眼睛
  const eyeY = top + h * 0.30
  for (const dx of [-w * 0.09, w * 0.09]) {
    ctx.beginPath()
    ctx.ellipse(cx + dx, eyeY, w * 0.052, h * 0.058, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(cx + dx + w * 0.012, eyeY + h * 0.006, w * 0.024, h * 0.030, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#12341f'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx + dx + w * 0.026, eyeY - h * 0.006, w * 0.008, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255,255,255,0.95)'
    ctx.fill()
  }
  // 嘴
  ctx.beginPath()
  ctx.arc(cx, eyeY + h * 0.10, w * 0.035, 0.15 * Math.PI, 0.85 * Math.PI)
  ctx.strokeStyle = '#12341f'
  ctx.lineWidth = Math.max(2, w * 0.012)
  ctx.stroke()
}