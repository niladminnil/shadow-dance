// 骨匠 OSSA — 编辑器状态、撤销、关键帧读写
import { retargetStudio } from '../core/controller.js'
import { createEmptyDoc, normalizeDoc, cloneDoc, animationDuration } from '../core/spine.js'
import { Skeleton, ensureTrack, writeKey, removeKey, sampleMulti } from '../core/skeleton.js'
import { decodeMesh, encodeMesh, vertexSetupWorld, worldToBoneLocal } from '../core/mesh.js'
import { buildAlphaMesh, regionToCanvas } from '../core/automsh.js'
import { canvasOf, createSliceSession, commitSliceSession, sliceSourceForAttachment } from '../core/sliceedit.js'
import { quickPaint } from '../core/paint-layers.js'
import { paintMessages } from '../i18n/paint.js'
import { Assets, normName } from '../core/assets.js'
import { lerp, parseColor, formatColor, deepClone, DEG, cosD, sinD } from '../core/math.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { skinComposeMessages } from '../i18n/skin-compose.js'
import { workspaceMessages } from '../i18n/workspace.js'
import { DEFAULT_CANVAS_BACKGROUND, normalizeCanvasBackgroundValue } from './canvas-background.js'
import { historyEntry } from './history.js'

const MAX_UNDO = 60

const t = createTranslator(workspaceMessages)
const tEditor = createTranslator({ ...editorMessages, ...skinComposeMessages })

// Names are supplied by the artist and may also be properties of Object.prototype.
function ownEntry(parent, name, create) {
  if (!Object.hasOwn(parent, name)) Object.defineProperty(parent, name, {
    value: create(), writable: true, enumerable: true, configurable: true,
  })
  return parent[name]
}

const boneFields = {
  rotation: ['rotate', 'angle'], x: ['translate', 'x'], y: ['translate', 'y'],
  scaleX: ['scale', 'x'], scaleY: ['scale', 'y'], shearX: ['shear', 'x'], shearY: ['shear', 'y'],
}

export class State {
  constructor() {
    this.doc = createEmptyDoc()
    this.assets = new Assets()
    this.skel = new Skeleton(this.doc)
    this.renderer = null
    this.animName = null
    this.time = 0
    this.playing = false
    this.playbackRate = 1
    this.loop = true
    this.autoKey = true
    this.tool = 'select'
    this.meshFlipV = false
    this.snap = 0.01
    this.cam = { x: 0, y: 100, zoom: 1 }
    this.view = { showBones: true, showMesh: false, showImages: true, showGrid: true, boneMode: 'all', canvasBackground: DEFAULT_CANVAS_BACKGROUND }
    this.sel = { bone: null, slot: null, activeObject: null, att: null, keys: [] }
    this.undoStack = []
    this.redoStack = []
    this.listeners = new Map()
    this.revision = 0
    this.dirty = false
    this.projectName = '未命名'
    this.spineVersion = '3.8.75'
    this.onion = false
    this.pendingEdit = null
    this.mixLayers = []
    this.mixEnabled = false
    this.hiddenSlots = new Set()
    this.brush = { size: 26, opacity: 1, color: '#ff6b6b' }
  }

  get dirty() { return this._dirty }
  set dirty(value) {
    this._dirty = !!value
    if (value) this.revision++
  }

  isSlotHidden(name) { return this.hiddenSlots.has(name) }

  toggleSlotHidden(name) {
    if (!this.skel.slotByName.has(name)) return
    this.commit('切换插槽可见性', () => {
      if (this.hiddenSlots.has(name)) this.hiddenSlots.delete(name)
      else this.hiddenSlots.add(name)
    })
    this.emit('hidden')
  }

  // ---------------------------------------------------------------- 事件
  on(evt, fn) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set())
    this.listeners.get(evt).add(fn)
    return () => this.listeners.get(evt).delete(fn)
  }

  retargetStudio(kind, oldName, newName) {
    retargetStudio(this.doc, kind, oldName, newName)
    if (kind==='slot') {
      for (const anim of Object.values(this.doc.animations)) {
        if (!anim.drawOrderFolder) continue
        for (const folder of anim.drawOrderFolder) {
          folder.slots=folder.slots.map(n=>n===oldName ? newName : n).filter(Boolean)
          for (const key of folder.keys || []) {
            if (!key.offsets) continue
            for (const off of key.offsets) if (off.slot===oldName) off.slot=newName
            key.offsets=key.offsets.filter(off=>off.slot)
          }
        }
        anim.drawOrderFolder=anim.drawOrderFolder.filter(f=>f.slots.length)
      }
    }
  }

  emit(evt, payload) {
    if (evt === 'keys' || evt === 'doc' || evt === 'rebuild' || evt === 'anim' || evt === 'play') this._duration = null
    if (this.skel && (evt === 'keys' || evt === 'doc')) this.skel.dynamics = null
    for (const fn of this.listeners.get(evt) || []) {
      try { fn(payload) } catch (e) { console.error(e) }
    }
  }

  // ---------------------------------------------------------------- 文档
  loadDoc(doc, assets, opts = {}) {
    const keep = !opts.noUndo && this.doc && (this.doc.bones.length > 1 || this.doc.slots.length)
    const prev = keep ? historyEntry(this.doc, this.undoStack.at(-1), {
      label: opts.undoLabel || '导入/打开工程',
      snapshotDir: this.snapshotDir,
      cam: { ...this.cam }, meshFlipV: this.meshFlipV,
      assets: this.assets || null,
      animName: this.animName,
      time: this.time,
      projectName: this.projectName,
      hiddenSlots: [...this.hiddenSlots],
      skinLayers: [...this.skel.skinLayers],
      canvasBackground: this.view.canvasBackground,
      sel: { ...this.sel, keys: [] },
    }) : null
    const nextDoc = normalizeDoc(doc || createEmptyDoc())
    const nextSkeleton = new Skeleton(nextDoc)
    const hiddenSlots = new Set(opts.hiddenSlots || [])
    this.doc = nextDoc
    this.snapshotDir=null
    this.assets = assets || new Assets()
    this.animName = typeof opts.initialAnimation === 'string' && Object.hasOwn(this.doc.animations, opts.initialAnimation)
      ? opts.initialAnimation : Object.keys(this.doc.animations)[0] || null
    this.time = 0
    this.sel = { bone: null, slot: null, activeObject: null, att: null, keys: [] }
    this.undoStack = []
    this.redoStack = []
    this.hiddenSlots = hiddenSlots
    const { canvasBackground = DEFAULT_CANVAS_BACKGROUND } = opts
    this.view.canvasBackground = normalizeCanvasBackgroundValue(canvasBackground)
    this.revision++
    this.dirty = false
    this.projectName = opts.name ?? this.projectName
    this.skel = nextSkeleton
    this.skel.setSkinLayers(Array.isArray(opts.skinLayers) ? opts.skinLayers : [opts.skin])
    this.applyPose()
    this.emit('doc')
    this.emit('rebuild')
    this.emit('anim')
    // 导入/打开新工程也能 Ctrl+Z 回到上一个工程（含资源）
    if (prev) this.undoStack.push(prev)
  }

  rebuild(opts = {}) {
    const bone = this.sel.bone
    const slot = this.sel.slot
    const skinLayers = this.skel.skinLayers
    this.skel = new Skeleton(this.doc)
    this.skel.setSkinLayers(skinLayers)
    if (!opts.clearSelection) {
      if (bone && this.skel.boneByName.has(bone)) this.sel.bone = bone
      else if (bone) this.sel.bone = null
      if (slot && this.skel.slotByName.has(slot)) this.sel.slot = slot
      else if (slot) this.sel.slot = null
      if (this.sel.activeObject && !this.sel[this.sel.activeObject]) this.sel.activeObject = null
    }
    this.applyPose()
    this.emit('rebuild')
  }

  applyPose() {
    if (this.mixEnabled && this.mixLayers.length) {
      const layers = this.mixLayers
        .filter((l) => l.name && this.doc.animations[l.name])
        .map((l) => {
          const dur = animationDuration(this.doc.animations[l.name]) || 1
          const raw = Math.max(0, this.time + (l.offset || 0))
          return { name: l.name, alpha: l.alpha, time: dur > 0 ? raw % dur : 0 }
        })
      if (layers.length) { this.skel.applyAnimationLayers(layers); return }
    }
    if (this.animName && this.skel.animations[this.animName]) {
      this.skel.applyAnimationAtTime(this.animName, this.time)
    } else {
      this.skel.time = this.time
      this.skel.animName = null
      this.skel.resetPose()
    }
  }

  // ---------------------------------------------------------------- 动画混合
  setMixEnabled(v) {
    this.mixEnabled = !!v
    if (this.mixEnabled && !this.mixLayers.length && this.animName) {
      this.mixLayers = [{ name: this.animName, alpha: 1, offset: 0 }]
    }
    this.applyPose()
    this.emit('mix')
    this.emit('anim')
  }

  addMixLayer(name) {
    this.mixLayers.push({ name: name || this.animName || '', alpha: 0.5, offset: 0 })
    this.applyPose()
    this.emit('mix')
  }

  removeMixLayer(i) {
    this.mixLayers.splice(i, 1)
    if (!this.mixLayers.length) this.mixEnabled = false
    this.applyPose()
    this.emit('mix')
  }

  setMixLayer(i, patch) {
    const l = this.mixLayers[i]
    if (!l) return
    Object.assign(l, patch)
    this.applyPose()
    this.emit('mix')
  }

  duration() {
    if (!this.animName) return 0
    const a = this.doc.animations[this.animName]
    if (!a) return 0
    if (!this.playing || this.pendingEdit) return animationDuration(a)
    const cached = this._duration
    if (cached && cached.anim === a && cached.revision === this.revision) return cached.value
    const value = animationDuration(a)
    this._duration = { anim: a, revision: this.revision, value }
    return value
  }

  fps() { return (this.doc.skeleton && this.doc.skeleton.fps) || 30 }

  animNames() { return Object.keys(this.doc.animations || {}) }

  setAnim(name, opts = {}) {
    this.animName = name || null
    if (!this.animName) {
      if (this.playing) this.setPlaying(false)
      if (this.mixEnabled) this.setMixEnabled(false)
    }
    this.time = opts.time != null ? opts.time : 0
    this.sel.keys = []
    this.applyPose()
    this.emit('anim')
    this.emit('time')
  }

  setTime(t, opts = {}) {
    const d = this.duration()
    this.time = Math.max(0, Math.min(d > 0 ? d : t, t))
    if (!opts.noApply) this.applyPose()
    this.emit('time')
  }

  setPlaying(p) {
    this.playing = p
    this.emit('play')
  }

  setPlaybackRate(rate) {
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) return false
    this.playbackRate = rate
    return true
  }

  advancePlayback(seconds) {
    if (!this.playing || !this.animName || !Number.isFinite(seconds) || seconds <= 0) return false
    const duration = this.duration()
    const next = this.time + seconds * this.playbackRate
    if (!(duration > 0) || !Number.isFinite(next)) return false
    if (next < duration) this.setTime(next)
    else if (this.loop) this.setTime(next % duration)
    else {
      this.setTime(duration)
      this.setPlaying(false)
    }
    return true
  }

  // ---------------------------------------------------------------- 撤销
  beginEdit(label = '编辑', { assets = false } = {}) {
    this.editDepth = (this.editDepth || 0) + 1
    if (this.editDepth > 1) {
      const outer = this.undoStack.at(-1)
      if (assets && outer && !outer.assets) outer.assets = this.assets
      return
    }
    this.undoStack.push(historyEntry(this.doc, this.undoStack.at(-1), {
      label,
      ...(assets ? { assets: this.assets } : {}),
      animName: this.animName,
      time: this.time,
      hiddenSlots: [...this.hiddenSlots],
      skinLayers: [...this.skel.skinLayers],
      canvasBackground: this.view.canvasBackground,
      sel: { ...this.sel, keys: [] },
    }))
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift()
    this.redoStack.length = 0
    this.pendingEdit = label
  }

  endEdit() {
    this.editDepth = Math.max(0, (this.editDepth || 0) - 1)
    if (this.editDepth > 0) return
    this.pendingEdit = null
    this.dirty = true
    this.emit('doc')
  }

  /** 一次性提交的修改 */
  commit(label, fn) {
    // The existing snapshot is the rollback point. Keep only stack references,
    // including a possibly evicted oldest entry and the previous redo branch.
    const outer = !this.editDepth
    const undo = outer && this.undoStack.slice(), redo = outer && this.redoStack.slice()
    const dirty = this.dirty, revision = this.revision
    this.beginEdit(label)
    const previous = this.undoStack.at(-1)
    try {
      fn()
    } catch (error) {
      if (outer) {
        this.editDepth = 0
        this.pendingEdit = null
        this.undoStack = undo
        this.redoStack = redo
        this._dirty = dirty
        this.revision = revision
        this.restoreHistory(previous, false)
      } else this.editDepth--
      throw error
    }
    this.endEdit()
  }

  restoreHistory(s, markDirty = true) {
    this.doc = s.doc
    if (s.hiddenSlots) this.hiddenSlots = new Set(s.hiddenSlots)
    if (s.cam) this.cam = { ...s.cam }
    if ('meshFlipV' in s) this.meshFlipV = s.meshFlipV
    if ('snapshotDir' in s) this.snapshotDir = s.snapshotDir
    if (s.assets) this.assets = s.assets
    if (s.projectName != null) this.projectName = s.projectName
    this.animName = s.animName
    this.time = s.time
    this.view.canvasBackground = s.canvasBackground ?? null
    this.sel = { ...this.sel, ...s.sel, keys: [] }
    this.skel = new Skeleton(this.doc)
    this.skel.setSkinLayers(s.skinLayers ?? [s.activeSkin])
    this.applyPose()
    if (markDirty) this.dirty = true
    this.emit('doc'); this.emit('assets'); this.emit('rebuild'); this.emit('anim'); this.emit('time')
  }

  undo() {
    const s = this.undoStack.pop()
    if (!s) { this.emit('toast', { text: t('没有可撤销的操作'), type: 'err' }); return }
    this.redoStack.push(historyEntry(this.doc, s, {
      label: s.label, assets: this.assets, animName: this.animName,
      ...('snapshotDir' in s ? { snapshotDir: this.snapshotDir, cam: { ...this.cam }, meshFlipV: this.meshFlipV } : {}),
      hiddenSlots: [...this.hiddenSlots],
      time: this.time, projectName: this.projectName, skinLayers: [...this.skel.skinLayers], canvasBackground: this.view.canvasBackground,
      sel: { ...this.sel, keys: [] },
    }))
    this.restoreHistory(s)
    this.emit('toast', { text: t("已撤销：{arg1}", { arg1: t(tEditor(s.label)) }) })
  }

  redo() {
    const s = this.redoStack.pop()
    if (!s) { this.emit('toast', { text: t('没有可重做的操作'), type: 'err' }); return }
    this.undoStack.push(historyEntry(this.doc, s, {
      label: s.label, assets: this.assets, animName: this.animName,
      ...('snapshotDir' in s ? { snapshotDir: this.snapshotDir, cam: { ...this.cam }, meshFlipV: this.meshFlipV } : {}),
      hiddenSlots: [...this.hiddenSlots],
      time: this.time, projectName: this.projectName, skinLayers: [...this.skel.skinLayers], canvasBackground: this.view.canvasBackground,
      sel: { ...this.sel, keys: [] },
    }))
    this.restoreHistory(s)
    this.emit('toast', { text: t("已重做：{arg1}", { arg1: t(tEditor(s.label)) }) })
  }

  // ---------------------------------------------------------------- 选择
  selectBone(name, add = false) {
    this.sel.bone = name
    this.sel.activeObject = name ? 'bone' : null
    if (!add && !this.sel.slot) {
      // 没有选中插槽时，顺手选中该骨骼的第一个插槽（不覆盖已有的插槽选择，权重绘制要用）
      const slot = name ? this.skel.slots.find((s) => s.bone && s.bone.name === name) : null
      this.sel.slot = slot ? slot.name : null
    }
    if (!name) this.sel.slot = null
    this.emit('sel')
  }

  selectSlot(name, add = false) {
    this.sel.slot = name
    const slot = name ? this.skel.slotByName.get(name) : null
    if (slot) {
      if (slot.bone) this.sel.bone = slot.bone.name
      this.sel.activeObject = 'slot'
    } else if (this.sel.activeObject === 'slot') {
      this.sel.activeObject = null
    }
    this.emit('sel')
  }

  selectKey(keys) {
    this.sel.keys = keys || []
    this.emit('sel')
  }

  // ---------------------------------------------------------------- 皮肤
  setSkin(name) { return this.setSkinLayers([name]) }

  setSkinLayers(names) {
    const selected = [...new Set((Array.isArray(names) ? names : []).filter((name) => this.skel.skins.has(name)))]
    if (!selected.length) selected.push('default')
    if (selected.length === this.skel.skinLayers.length &&
        selected.every((name, index) => name === this.skel.skinLayers[index])) return true
    this.commit('组合皮肤', () => {
      this.skel.setSkinLayers(selected)
      this.applyPose()
    })
    this.emit('skin')
    this.emit('sel')
    this.emit('anim')
    return true
  }

  // ---------------------------------------------------------------- 关键帧剪贴板
  /** 按引用取关键帧数组 */
  trackKeys(ref) {
    const anim = this.doc.animations[this.animName]
    if (!anim) return null
    if (ref.group === 'bone') {
      const t = (anim.bones || {})[ref.name]
      return t ? t[ref.track] || null : null
    }
    if (ref.group === 'slot') {
      const t = (anim.slots || {})[ref.name]
      return t ? t[ref.track] || null : null
    }
    if (ref.group === 'deform') {
      return anim.deform?.[ref.skinName ?? 'default']?.[ref.name]?.[ref.track] || null
    }
    if (ref.group === 'studioInputs') return anim.studioInputs?.[ref.name] || null
    if (ref.group === 'ik' || ref.group === 'transform') return anim[ref.group]?.[ref.name] || null
    if (ref.group === 'path') {
      const path=(anim.paths || anim.path)?.[ref.name]
      return Array.isArray(path) ? path : path?.[ref.track] || null
    }
    if (ref.group === 'physics' || ref.group==='slider') return anim[ref.group]?.[ref.name]?.[ref.track] || null
    if (ref.group === 'events') return anim.events || null
    if (ref.group === 'drawOrder') return anim.drawOrder || null
    return null
  }

  /** 确保某个引用对应的关键帧数组存在（用于粘贴） */
  ensureTrackFor(ref) {
    const anim = this.doc.animations[this.animName]
    if (!anim) return null
    if (ref.group === 'bone') return ensureTrack(anim, 'bones', ref.name, ref.track)
    if (ref.group === 'slot') return ensureTrack(anim, 'slots', ref.name, ref.track)
    if (ref.group === 'deform') {
      const slots = ownEntry(anim.deform ||= {}, ref.skinName ?? 'default', () => ({}))
      const atts = ownEntry(slots, ref.name, () => ({}))
      return ownEntry(atts, ref.track, () => [])
    }
    if (ref.group === 'studioInputs') return ownEntry(anim.studioInputs ||= {}, ref.name, () => [])
    if (ref.group === 'ik' || ref.group === 'transform') return ownEntry(anim[ref.group] ||= {}, ref.name, () => [])
    if (ref.group === 'path') {
      const table=anim.paths || anim.path || (anim.paths={})
      if (Array.isArray(table[ref.name])) table[ref.name]={position:table[ref.name]}
      return ownEntry(ownEntry(table,ref.name,()=>({})),ref.track,()=>[])
    }
    if (ref.group === 'physics' || ref.group==='slider') return ownEntry(ownEntry(anim[ref.group] ||= {}, ref.name, () => ({})), ref.track, () => [])
    if (ref.group === 'events') return anim.events ||= []
    if (ref.group === 'drawOrder') {
      if (!anim.drawOrder) anim.drawOrder = []
      return anim.drawOrder
    }
    return null
  }

  selectAllKeys() {
    const anim = this.doc.animations[this.animName]
    if (!anim) return 0
    const refs = []
    for (const row of this.timelineRows({ allBones: true })) {
      for (const key of row.keys || []) refs.push({
        group: row.kind, name: row.name, track: row.track, time: key.time || 0,
        ...(row.skinName != null ? { skinName: row.skinName } : {}),
      })
    }
    this.sel.keys = refs
    this.emit('sel')
    return refs.length
  }

  copyKeys() {
    const refs = this.sel.keys || []
    if (!refs.length) return 0
    const items = []
    for (const ref of refs) {
      const keys = this.trackKeys(ref)
      if (!keys) continue
      const k = keys.find((x) => Math.abs((x.time || 0) - ref.time) < 1e-4)
      if (k) items.push({ ...ref, time: k.time || 0, data: deepClone(k) })
    }
    if (!items.length) return 0
    const minT = Math.min(...items.map((i) => i.time))
    this.clipboard = { items: items.map((i) => ({ ...i, rel: i.time - minT })) }
    return items.length
  }

  pasteKeys(atTime) {
    if (!this.clipboard || !this.clipboard.items.length) return 0
    if (!this.animName) return 0
    const t0 = atTime == null ? this.time : atTime
    this.beginEdit('粘贴关键帧')
    let n = 0
    for (const it of this.clipboard.items) {
      const keys = this.ensureTrackFor(it)
      if (!keys) continue
      const time = Math.round((t0 + it.rel) * 10000) / 10000
      const exists = keys.find((k) => Math.abs((k.time || 0) - time) < 1e-4)
      const data = deepClone(it.data)
      for (const handles of data.curveAbsolute || []) {
        if (!handles) continue
        handles[0] += time - it.time
        handles[2] += time - it.time
      }
      data.time = time
      if (exists) keys[keys.indexOf(exists)] = data
      else keys.push(data)
      keys.sort((a, b) => (a.time || 0) - (b.time || 0))
      n++
    }
    this.endEdit()
    this.applyPose()
    this.emit('keys')
    return n
  }

  // ---------------------------------------------------------------- 骨骼编辑
  /** 写骨骼 pose；若在有动画状态下且开启自动帧，则同时写关键帧 */
  setBonePose(boneName, field, value, opts = {}) {
    const bone = this.skel.boneByName.get(boneName)
    if (!bone) return
    if (!Number.isFinite(value)) return
    if (field === 'length') {
      bone.data.length = value
      bone.length = value
      this.dirty = true
      this.emit('sel')
      return
    }
    if (!Object.hasOwn(boneFields, field)) return
    if (!this.animName) {
      bone.data[field] = bone.setup[field] = value
      this.skel.computeSetupWorld()
      this.dirty = true
    }
    this.skel.dynamics = null
    bone.pose[field] = value
    this.skel.updateWorldTransform()
    if (this.animName && (opts.key || this.autoKey)) this.keyBoneField(boneName, field, opts.time)
    this.emit('sel')
    this.emit('pose')
  }

  /** 把 pose 反算成关键帧存储值（Spine：rotate/translate/shear 为偏移，scale 为倍数） */
  keyValueFor(bone, field) {
    const pose = bone.pose
    switch (field) {
      case 'rotation': return pose.rotation - bone.setup.rotation
      case 'x': return pose.x - bone.setup.x
      case 'y': return pose.y - bone.setup.y
      case 'scaleX': return bone.setup.scaleX ? pose.scaleX / bone.setup.scaleX : pose.scaleX
      case 'scaleY': return bone.setup.scaleY ? pose.scaleY / bone.setup.scaleY : pose.scaleY
      case 'shearX': return pose.shearX - bone.setup.shearX
      case 'shearY': return pose.shearY - bone.setup.shearY
      default: return pose[field]
    }
  }

  keyBoneField(boneName, field, time, notify=true, sourceBone=null) {
    const anim = this.doc.animations[this.animName]
    if (!anim) return
    const bone = sourceBone || this.skel.boneByName.get(boneName)
    if (!bone) return
    const t = time == null ? this.time : time
    if (!Object.hasOwn(boneFields, field)) return
    const [base, prop] = boneFields[field]
    const tracks = ownEntry(anim.bones ||= {}, boneName, () => ({}))
    // The evaluator prioritizes a split axis over the combined track.
    const split = prop === 'angle' ? null : [base + prop, base + prop.toUpperCase()].find(k => Array.isArray(tracks[k]))
    const createAxis = !split && !tracks[base] && prop !== 'angle' &&
      Object.keys(tracks).some(k => k.toLowerCase() === base + (prop === 'x' ? 'y' : 'x'))
    const trackName = split || (createAxis ? base + prop : base)
    const keys = tracks[trackName] ||= []
    const val = this.keyValueFor(bone, field)
    let key = keys.find((k) => Math.abs((k.time || 0) - t) < 1e-4)
    if (!key) {
      // Inserting X between keys must not reset the sampled Y to zero (or vice versa).
      const initial = {}
      if (keys.length && trackName === base && prop !== 'angle') {
        const d = base === 'scale' ? 1 : 0
        const [x, y] = sampleMulti(keys, t, ['x', 'y'], [d, d])
        Object.assign(initial, { x, y })
      }
      key = writeKey(keys, t, initial)
    }
    key[trackName === base ? prop : 'value'] = round(val)
    if (base === 'rotate' && key.value != null) key.value = key.angle
    this.dirty = true
    if(notify)this.emit('keys')
  }

  keyBoneAll(boneName, time) {
    const t = time == null ? this.time : time
    for (const f of Object.keys(boneFields)) this.keyBoneField(boneName, f, t)
    this.emit('keys')
  }

  keySelection(time) {
    if (!this.animName) { this.emit('toast', { text: t('请先选择或新建一个动画'), type: 'err' }); return 0 }
    const names = this.sel.bone ? [this.sel.bone] : this.skel.slots.filter((s) => s.name === this.sel.slot).map((s) => s.bone && s.bone.name).filter(Boolean)
    if (!names.length) { this.emit('toast', { text: t('先选中一根骨骼'), type: 'err' }); return 0 }
    this.beginEdit('打关键帧')
    for (const n of names) this.keyBoneAll(n, time)
    this.endEdit()
    this.emit('toast', { text: t("已在 {arg1}s 为 {arg2} 打帧", { arg1: fmtTime(time == null ? this.time : time), arg2: names.join(', ') }), type: 'ok' })
    return names.length
  }

  deleteSelectedKeys() {
    const keys = this.sel.keys || []
    if (!keys.length) { this.emit('toast', { text: t('没有选中关键帧'), type: 'err' }); return }
    this.beginEdit('删除关键帧')
    for (const k of keys) {
      const track = this.trackKeys(k)
      if (track) removeKey(track, k.time)
    }
    this.endEdit()
    this.sel.keys = []
    this.applyPose()
    this.emit('keys'); this.emit('sel')
  }

  // ---------------------------------------------------------------- 结构编辑
  addBone(parentName, opts = {}) {
    const name = this.uniqueName('bone')
    const b = { name, parent: parentName || undefined, x: opts.x || 0, y: opts.y || 0, rotation: opts.rotation || 0, length: opts.length || 0 }
    this.beginEdit('新建骨骼')
    this.doc.bones.push(b)
    this.endEdit()
    this.rebuild()
    this.selectBone(name)
    this.emit('toast', { text: t("已新建骨骼 {name}", { name }), type: 'ok' })
    return name
  }

  renameBone(oldName, newName) {
    newName = String(newName || '').trim()
    if (!newName || newName === oldName) return
    if (this.skel.boneByName.has(newName)) { this.emit('toast', { text: t('名称已存在'), type: 'err' }); return }
    this.beginEdit('重命名骨骼')
    const b = this.doc.bones.find((x) => x.name === oldName)
    if (b) b.name = newName
    for (const other of this.doc.bones) if (other.parent === oldName) other.parent = newName
    for (const s of this.doc.slots) if (s.bone === oldName) s.bone = newName
    for (const c of [...(this.doc.ik || []), ...(this.doc.transform || [])]) {
      if (c.target === oldName) c.target = newName
      if (c.bones) c.bones = c.bones.map((n) => (n === oldName ? newName : n))
    }
    for (const c of this.doc.path || []) {
      if (c.bones) c.bones = c.bones.map((n) => (n === oldName ? newName : n))
    }
    for (const c of this.doc.physics || []) if (c.bone === oldName) c.bone = newName
    for (const skin of this.doc.skins) {
      if (skin.bones) skin.bones = skin.bones.map(n => n === oldName ? newName : n)
    }
    for (const anim of Object.values(this.doc.animations || {})) {
      if (anim.bones && anim.bones[oldName]) { anim.bones[newName] = anim.bones[oldName]; delete anim.bones[oldName] }
    }
    this.retargetStudio('bone', oldName, newName)
    this.endEdit()
    this.rebuild()
    this.selectBone(newName)
    this.emit('hier')
  }

  renameSlot(oldName, newName) {
    newName = String(newName || '').trim()
    if (!newName || newName === oldName) return { ok: true, from: oldName, to: newName }
    if (this.doc.slots.some((s) => s.name === newName)) {
      this.emit('toast', { text: t('插槽名已存在'), type: 'err' })
      return { ok: false, code: 'CONFLICT', message: t('插槽名已存在') }
    }
    this.beginEdit('重命名插槽')
    const slot = this.doc.slots.find((s) => s.name === oldName)
    if (slot) slot.name = newName
    for (const skin of this.doc.skins || []) {
      const a = skin.attachments || {}
      if (a[oldName]) { a[newName] = a[oldName]; delete a[oldName] }
      for (const atts of Object.values(a)) for (const att of Object.values(atts)) {
        if (att.type === 'clipping' && att.end === oldName) att.end = newName
        if (att.type === 'linkedmesh' && att.slot === oldName) att.slot = newName
      }
    }
    for (const c of this.doc.path || []) if (c.target === oldName) c.target = newName
    for (const anim of Object.values(this.doc.animations || {})) {
      if (anim.slots && anim.slots[oldName]) { anim.slots[newName] = anim.slots[oldName]; delete anim.slots[oldName] }
      for (const table of [anim.deform, anim.attachments]) for (const slots of Object.values(table || {})) {
        if (Object.hasOwn(slots, oldName)) { slots[newName] = slots[oldName]; delete slots[oldName] }
      }
      for (const k of anim.drawOrder || []) for (const offset of k.offsets || []) {
        if (offset.slot === oldName) offset.slot = newName
      }
    }
    this.retargetStudio('slot', oldName, newName)
    if (this.hiddenSlots.delete(oldName)) this.hiddenSlots.add(newName)
    if (this.sel && this.sel.slot === oldName) this.sel.slot = newName
    this.endEdit()
    this.rebuild()
    this.emit('hier')
    this.emit('tree')
    return { ok: true, from: oldName, to: newName }
  }

  linkedSlotDependency(removed) {
    for (const skin of this.doc.skins) for (const [slot,items] of Object.entries(skin.attachments)) {
      if (removed.includes(slot)) continue
      for (const [key,att] of Object.entries(items)) if (att.type==='linkedmesh' && removed.includes(att.slot)) {
        const message='插槽 '+att.slot+' 正被 '+skin.name+'/'+slot+'/'+key+' 的链接网格引用，请先解除链接'
        this.emit('toast',{text:message,type:'err'})
        return {ok:false,code:'LINKED_MESH_IN_USE',message}
      }
    }
  }

  deleteBone(name) {
    const bone = this.skel.boneByName.get(name)
    if (!bone) return { ok: false, code: 'NOT_FOUND', message: t('骨骼不存在：') + name }
    if (bone.children.length) {
      const names = bone.children.map((i) => (this.skel.bones[i] ? this.skel.bones[i].name : String(i)))
      this.emit('toast', { text: t('请先删除子骨骼'), type: 'err' })
      return { ok: false, code: 'HAS_CHILDREN', message: t('骨骼还有子骨骼：') + names.join(', ') }
    }
    const removedIndex = this.doc.bones.findIndex((b) => b.name === name)
    const slotNames = this.doc.slots.filter((s) => s.bone === name).map((s) => s.name)
    const issue=this.linkedSlotDependency(slotNames)
    if (issue) return issue
    this.beginEdit('删除骨骼')
    for (const sn of slotNames) this.hiddenSlots.delete(sn)
    // 加权网格用「骨骼数组下标」引用骨骼，删骨骼会让后面所有下标前移，必须先记下受影响的顶点
    const orphans = this.collectOrphanVertices(removedIndex)
    this.doc.bones = this.doc.bones.filter((b) => b.name !== name)
    this.doc.slots = this.doc.slots.filter((s) => s.bone !== name)
    for (const skin of this.doc.skins) {
      for (const sn of slotNames) delete skin.attachments[sn]
      for (const items of Object.values(skin.attachments)) for (const att of Object.values(items)) {
        if (att.type === 'clipping' && slotNames.includes(att.end)) delete att.end
      }
    }
    const boneRefs = (c) => c.target === name || (c.bones || []).includes(name)
    this.doc.ik = (this.doc.ik || []).filter((c) => !boneRefs(c))
    this.doc.transform = (this.doc.transform || []).filter((c) => !boneRefs(c))
    this.doc.path = (this.doc.path || []).filter((c) => !slotNames.includes(c.target) && !(c.bones || []).includes(name))
    if (this.doc.physics) this.doc.physics = this.doc.physics.filter(c => c.bone !== name)
    for (const skin of this.doc.skins) if (skin.bones) skin.bones = skin.bones.filter(n => n !== name)
    for (const anim of Object.values(this.doc.animations || {})) {
      if (anim.bones) delete anim.bones[name]
      if (anim.slots) for (const sn of slotNames) delete anim.slots[sn]
      if (anim.deform) for (const skin of Object.values(anim.deform)) for (const sn of slotNames) delete skin[sn]
      if (anim.attachments) for (const skin of Object.values(anim.attachments)) for (const sn of slotNames) delete skin[sn]
      for (const k of anim.drawOrder || []) if (k.offsets) k.offsets = k.offsets.filter(o => !slotNames.includes(o.slot))
      for (const key of Object.keys(anim.physics || {})) if (key && !this.doc.physics?.some(c => c.name === key)) delete anim.physics[key]
      for (const group of ['ik', 'transform', 'paths', 'path']) {
        if (!anim[group]) continue
        for (const key of Object.keys(anim[group])) {
          const c = (this.doc.ik || []).find((x) => x.name === key) || (this.doc.transform || []).find((x) => x.name === key) || (this.doc.path || []).find((x) => x.name === key)
          if (!c) delete anim[group][key]
        }
        if (!Object.keys(anim[group]).length) delete anim[group]
      }
    }
    this.remapMeshBoneIndices(removedIndex)
    this.retargetStudio('bone', name, null)
    for (const sn of slotNames) this.retargetStudio('slot', sn, null)
    this.endEdit()
    this.rebuild()
    this.rebindOrphanVertices(orphans)
    this.selectBone(null)
    return { ok: true, deleted: name, slots: slotNames.length, reboundVertices: orphans.length }
  }

  /** 当前文档里所有加权网格附件 */
  meshAttachments() {
    const out = []
    for (const skin of this.doc.skins || []) {
      for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
        for (const [attName, att] of Object.entries(atts || {})) {
          if (att && att.bones && att.type !== 'linkedmesh') out.push({ skin, slotName, attName, att })
        }
      }
    }
    return out
  }

  /** 删骨骼前：记录「只被这根骨骼驱动」的顶点世界位置，删除后按插槽骨骼补绑 */
  collectOrphanVertices(removedIndex) {
    const list = []
    const world = this.skel.setupWorldByIndex
    for (const { slotName, attName, att } of this.meshAttachments()) {
      const mesh = decodeMesh(att)
      const slot = this.skel.slotByName.get(slotName)
      const baseIdx = slot && slot.bone ? slot.bone.index : -1
      for (let vi = 0; vi < mesh.verts.length; vi++) {
        const infl = mesh.verts[vi].infl || []
        if (infl.length && !infl.every((f) => f.boneIndex === removedIndex)) continue
        const P = vertexSetupWorld(mesh, vi, world, baseIdx)
        list.push({ slotName, attName, vi, x: P.x, y: P.y })
      }
    }
    return list
  }

  /** 删骨骼后：把所有加权网格里的骨骼下标前移，并丢掉指向已删骨骼的影响 */
  remapMeshBoneIndices(removedIndex) {
    for (const { att } of this.meshAttachments()) {
      const bones = att.bones
      const weights = att.vertices || []
      const nb = []
      const nw = []
      let bi = 0, vi = 0
      while (bi < bones.length) {
        const n = bones[bi++] | 0
        const kept = []
        for (let k = 0; k < n; k++) {
          const idx = bones[bi++]
          const x = weights[vi], y = weights[vi + 1], w = weights[vi + 2]
          vi += 3
          if (idx === removedIndex) continue
          kept.push(idx > removedIndex ? idx - 1 : idx, x == null ? 0 : x, y == null ? 0 : y, w == null ? 0 : w)
        }
        nb.push(kept.length / 4)
        for (let k = 0; k < kept.length; k += 4) {
          nb.push(kept[k])
          nw.push(kept[k + 1], kept[k + 2], kept[k + 3])
        }
      }
      att.bones = nb
      att.vertices = nw
    }
  }

  /** 把孤立顶点补绑到插槽骨骼，保持世界位置 */
  rebindOrphanVertices(orphans) {
    if (!orphans || !orphans.length) return
    const world = this.skel.setupWorldByIndex
    const byAtt = new Map()
    for (const o of orphans) {
      const key = o.slotName + '|' + o.attName
      if (!byAtt.has(key)) byAtt.set(key, [])
      byAtt.get(key).push(o)
    }
    for (const skin of this.doc.skins || []) {
      for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
        for (const [attName, att] of Object.entries(atts || {})) {
          const list = byAtt.get(slotName + '|' + attName)
          if (!list || !att || !att.bones) continue
          const slot = this.skel.slotByName.get(slotName)
          if (!slot || !slot.bone) continue
          const boneIndex = slot.bone.index
          const mesh = decodeMesh(att)
          for (const o of list) {
            const v = mesh.verts[o.vi]
            if (!v) continue
            const l = worldToBoneLocal(world, boneIndex, { x: o.x, y: o.y })
            v.infl = [{ boneIndex, x: l.x, y: l.y, w: 1 }]
          }
          encodeMesh(att, mesh)
        }
      }
    }
    this.skel.clearAttachmentCache()
    this.dirty = true
    this.emit('keys')
  }

  reparentBone(name, newParent) {
    if (name === newParent) return
    const b = this.doc.bones.find((x) => x.name === name)
    if (!b) return
    // 防止成环
    let p = this.skel.boneByName.get(newParent)
    while (p) { if (p.name === name) { this.emit('toast', { text: t('不能挂到自己的子级下'), type: 'err' }); return } p = p.parent }
    this.beginEdit('修改父级')
    if (newParent) b.parent = newParent
    else delete b.parent
    this.endEdit()
    this.rebuild()
  }

  uniqueName(base) {
    const names = new Set(this.doc.bones.map((b) => b.name))
    let i = 1
    let n = base
    while (names.has(n)) n = base + i++
    return n
  }

  // ---------------------------------------------------------------- 插槽/附件
  addSlot(boneName, attachmentName, opts = {}) {
    const name = this.uniqueSlotName(opts.slotName || attachmentName || 'slot')
    this.beginEdit('新建插槽')
    this.doc.slots.push({ name, bone: boneName, attachment: attachmentName || null, color: 'ffffffff' })
    this.endEdit()
    this.rebuild()
    this.selectSlot(name)
    return name
  }

  uniqueSlotName(base) {
    const names = new Set(this.doc.slots.map((s) => s.name))
    let i = 1
    let n = base
    while (names.has(n)) n = base + '_' + i++
    return n
  }

  deleteSlot(name) {
    const slot = this.skel.slotByName.get(name)
    if (!slot) return
    const issue=this.linkedSlotDependency([name])
    if (issue) return issue
    this.beginEdit('删除插槽')
    this.hiddenSlots.delete(name)
    this.doc.slots = this.doc.slots.filter((s) => s.name !== name)
    for (const skin of this.doc.skins) {
      delete skin.attachments[name]
      for (const atts of Object.values(skin.attachments)) for (const att of Object.values(atts)) {
        if (att.type === 'clipping' && att.end === name) delete att.end
      }
    }
    const paths = (this.doc.path || []).filter(c => c.target === name)
    this.doc.path = (this.doc.path || []).filter(c => c.target !== name)
    for (const anim of Object.values(this.doc.animations || {})) {
      if (anim.slots) delete anim.slots[name]
      if (anim.deform) for (const skin of Object.values(anim.deform)) delete skin[name]
      if (anim.attachments) for (const skin of Object.values(anim.attachments)) delete skin[name]
      for (const k of anim.drawOrder || []) if (k.offsets) k.offsets = k.offsets.filter(o => o.slot !== name)
      for (const c of paths) if (anim.paths) delete anim.paths[c.name]
    }
    this.retargetStudio('slot', name, null)
    this.endEdit()
    this.rebuild()
    this.selectSlot(null)
  }

  moveSlot(name, delta) {
    const i = this.doc.slots.findIndex((s) => s.name === name)
    if (i < 0) return
    const j = i + delta
    if (j < 0 || j >= this.doc.slots.length) return
    this.beginEdit('调整绘制顺序')
    const [s] = this.doc.slots.splice(i, 1)
    this.doc.slots.splice(j, 0, s)
    this.endEdit()
    this.rebuild()
  }

  setSlotAttachment(slotName, attName) {
    const slot = this.doc.slots.find((s) => s.name === slotName)
    if (!slot) return
    slot.attachment = attName
    this.rebuild()
  }

  /** 从资源创建区域附件（挂到骨骼，自动建插槽） */
  attachRegion(boneName, region, opts = {}) {
    const attName = opts.name || region.name
    const w = region.originalWidth || region.width
    const h = region.originalHeight || region.height
    const att = {
      type: 'region', path: region.name,
      x: opts.x != null ? opts.x : 0, y: opts.y != null ? opts.y : 0,
      rotation: opts.rotation || 0, scaleX: 1, scaleY: 1,
      width: w, height: h, color: 'ffffffff',
    }
    this.beginEdit('添加附件')
    let slot = this.doc.slots.find((s) => s.bone === boneName && !s.attachment)
    if (!slot) {
      const name = this.uniqueSlotName(region.name)
      slot = { name, bone: boneName, attachment: attName, color: 'ffffffff' }
      this.doc.slots.push(slot)
    } else {
      slot.attachment = attName
    }
    const skin = this.doc.skins.find((s) => s.name === 'default') || this.doc.skins[0]
    skin.attachments[slot.name] = skin.attachments[slot.name] || {}
    skin.attachments[slot.name][attName] = att
    this.endEdit()
    this.rebuild()
    this.selectSlot(slot.name)
    return { slot: slot.name, att: attName }
  }

  deleteAttachment(slotName, attName) {
    const target = this.attachmentTarget(slotName, attName)
    if (!target) return
    this.beginEdit('删除附件')
    delete target.skin.attachments[slotName][attName]
    for (const anim of Object.values(this.doc.animations || {})) {
      for (const table of [anim.deform, anim.attachments]) {
        const attachments = table?.[target.skinName]?.[slotName]
        if (attachments) delete attachments[attName]
      }
    }
    const slot = this.doc.slots.find((s) => s.name === slotName)
    if (slot?.attachment === attName && !this.doc.skins.some(s => s.attachments?.[slotName]?.[attName])) slot.attachment = null
    this.endEdit()
    this.rebuild()
  }

  // ---------------------------------------------------------------- 权重
  /** Resolve against the same visible layers, slot key and linked-mesh timeline as the evaluator. */
  attachmentTarget(slotName, attName, { geometry = false } = {}) {
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return null
    let att = this.skel.getAttachment(slot.index, attName ?? slot.attachmentName)
    const source = att && this.skel.attachmentSource.get(att)
    if (!source) return null
    let { skin: skinName, name } = source
    const timeline = source.timeline || source
    if (geometry && att.type === 'linkedmesh') {
      const visited = new Set()
      while (att?.type === 'linkedmesh') {
        if (visited.has(att)) return null
        visited.add(att)
        name = att.parent
        skinName = att.skin || 'default'
        slotName = att.slot || slotName
        att = this.skel.resolveAttachment(slotName, name, skinName)
      }
    }
    const skin = this.doc.skins.find(s => s.name === skinName)
    return att && skin ? { att, skin, name, skinName, timeline } : null
  }

  meshAttachment(slotName, attName) {
    return this.attachmentTarget(slotName, attName, { geometry: true })?.att || null
  }

  /** 顶点权重列表（默认姿态下），返回 [{boneIndex, w}] */
  vertexWeights(slotName, attName, vi) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return []
    const mesh = decodeMesh(att)
    const v = mesh.verts[vi]
    if (!v) return []
    if (!mesh.weighted) return [{ boneIndex: this.doc.bones.findIndex((b) => b.name === this.skel.slotByName.get(slotName).bone.name), w: 1 }]
    return v.infl.map((f) => ({ boneIndex: f.boneIndex, w: f.w }))
  }

  /**
   * 刷权重：targets=[{vi, strength}]，boneName 目标骨骼，delta 权重增量。
   * 自动把未加权网格转成加权（先 100% 绑到插槽骨骼）。
   */
  paintWeights(slotName, attName, targets, boneName, delta) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return 0
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return 0
    const boneIdx = this.doc.bones.findIndex((b) => b.name === boneName)
    if (boneIdx < 0) return 0
    const baseIdx = this.doc.bones.findIndex((b) => b.name === (slot.bone ? slot.bone.name : ''))
    const mesh = decodeMesh(att)
    const world = this.skel.setupWorldByIndex
    if (!mesh.weighted) {
      // Preserve *all* unpainted vertices when the first stroke changes the encoding.
      for (const v of mesh.verts) v.infl = [{ boneIndex: baseIdx, x: v.x, y: v.y, w: 1 }]
      mesh.weighted = true
    }
    let changed = 0
    for (const t of targets) {
      const vi = t.vi
      const v = mesh.verts[vi]
      if (!v || att.locks?.includes(vi)) continue
      const P = vertexSetupWorld(mesh, vi, world, baseIdx)
      const infl = v.infl
      let f = infl.find((x) => x.boneIndex === boneIdx)
      if (!f) {
        if (delta <= 0) continue
        f = { boneIndex: boneIdx, x: 0, y: 0, w: 0 }
        infl.push(f)
      }
      f.w = Math.max(0, Math.min(1, f.w + delta * (t.strength == null ? 1 : t.strength)))
      // 清掉 0 权重（至少留一个）
      for (let i = infl.length - 1; i >= 0; i--) {
        if (infl[i].w <= 1e-5 && infl.length > 1) infl.splice(i, 1)
      }
      let total = infl.reduce((a, b) => a + b.w, 0)
      if (total <= 1e-6) {
        infl.length = 0
        infl.push({ boneIndex: boneIdx, x: 0, y: 0, w: 1 })
        total = 1
      }
      for (const x of infl) {
        x.w = x.w / total
        const l = worldToBoneLocal(world, x.boneIndex, P)
        x.x = l.x; x.y = l.y
      }
      changed++
    }
    if (changed) {
      mesh.weighted = true
      encodeMesh(att, mesh)
      this.dirty = true
      this.skel.clearAttachmentCache()
      this.applyPose()
      this.emit('keys')
    }
    return changed
  }

  /** 把网格顶点全部绑到某根骨骼（权重 1） */
  bindMeshToBone(slotName, attName, boneName) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return
    const boneIdx = this.doc.bones.findIndex((b) => b.name === boneName)
    if (boneIdx < 0) return
    const slot = this.skel.slotByName.get(slotName)
    const baseIdx = this.doc.bones.findIndex((b) => b.name === (slot && slot.bone ? slot.bone.name : ''))
    const mesh = decodeMesh(att)
    // 用「当前姿态」的世界矩阵，保证绑定前后顶点世界位置不变（约束已生效）
    this.skel.updateWorldTransform()
    const world = new Map()
    for (const b of this.skel.bones) world.set(b.index, b.world)
    for (let vi = 0; vi < mesh.verts.length; vi++) {
      const v = mesh.verts[vi]
      const P = vertexSetupWorld(mesh, vi, world, baseIdx)
      const l = worldToBoneLocal(world, boneIdx, P)
      v.infl = [{ boneIndex: boneIdx, x: l.x, y: l.y, w: 1 }]
    }
    mesh.weighted = true
    encodeMesh(att, mesh)
    this.skel.clearAttachmentCache()
    this.applyPose()
    this.dirty = true
    this.emit('keys')
  }

  /** 按贴图 alpha 轮廓重建网格（比规则网格贴合外形） */
  convertRegionToContourMesh(slotName, attName, opts = {}) {
    const { skin, att } = this.attachmentTarget(slotName, attName) || {}
    if (!att || att.type === 'linkedmesh') return null
    const region = this.assets.findRegion(att.path || attName)
    if (!region) return null
    const page = this.assets.pages.get(region.page)
    if (!page || !page.image) return null
    const rc = regionToCanvas(region, page)
    const built = buildAlphaMesh(rc.canvas, opts)
    if (!built) return null
    const w = region.originalWidth || region.width
    const h = region.originalHeight || region.height
    const sx = att.scaleX == null ? 1 : att.scaleX
    const sy = att.scaleY == null ? 1 : att.scaleY
    const rot = (att.rotation || 0) * DEG
    const cos = Math.cos(rot), sin = Math.sin(rot)
    const verts = []
    const uvs = []
    for (const [px, py] of built.points) {
      const lx0 = (px - w / 2) * sx
      const ly0 = (h / 2 - py) * sy
      const lx = lx0 * cos - ly0 * sin + (att.x || 0)
      const ly = lx0 * sin + ly0 * cos + (att.y || 0)
      verts.push(round4(lx), round4(ly))
      uvs.push(round5(px / w), round5(py / h))
    }
    this.beginEdit('按轮廓重建网格')
    skin.attachments[slotName][attName] = {
      type: 'mesh', path: att.path || attName, uvs, triangles: built.triangles.slice(),
      vertices: verts, width: w, height: h, hull: 0,
      ...(att.color ? { color: att.color } : {}),
    }
    // 清掉旧的 deform 关键帧（拓扑变了）
    for (const anim of Object.values(this.doc.animations || {})) {
      const atts = anim.deform?.[skin.name]?.[slotName]
      if (atts) delete atts[attName]
      const modern = anim.attachments?.[skin.name]?.[slotName]?.[attName]
      if (modern) delete modern.deform
    }
    this.endEdit()
    this.skel.clearAttachmentCache()
    this.rebuild()
    return { vertices: built.points.length, triangles: built.triangles.length / 3, coverage: built.coverage, contours: built.contourCount }
  }

  /** 按距离自动绑权重（每个顶点取最近的 N 根骨骼，反平方加权） */
  autoBindMesh(slotName, attName, opts = {}) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return 0
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return 0
    const maxInf = Math.max(1, Math.min(4, opts.maxInfluences || 2))
    const mesh = decodeMesh(att)
    this.skel.updateWorldTransform()
    const world = new Map()
    for (const b of this.skel.bones) world.set(b.index, b.world)
    const baseIdx = this.doc.bones.findIndex((b) => b.name === (slot.bone ? slot.bone.name : ''))
    const cand = this.skel.bones.map((b) => {
      const w = b.world
      const len = Math.abs(b.length * (b.pose.scaleX || 1))
      return { index: b.index, x: w.x, y: w.y, dx: w.a * len, dy: w.c * len, len }
    })
    let changed = 0
    for (let vi = 0; vi < mesh.verts.length; vi++) {
      const v = mesh.verts[vi]
      const P = vertexSetupWorld(mesh, vi, world, baseIdx)
      const scored = cand.map((c) => {
        let t = 0
        const denom = c.dx * c.dx + c.dy * c.dy
        if (denom > 1e-6) t = Math.max(0, Math.min(1, ((P.x - c.x) * c.dx + (P.y - c.y) * c.dy) / denom))
        const dx = P.x - (c.x + c.dx * t)
        const dy = P.y - (c.y + c.dy * t)
        return { index: c.index, d: Math.hypot(dx, dy) }
      }).sort((a, b) => a.d - b.d).slice(0, maxInf)
      let total = 0
      for (const s of scored) { s.w = 1 / ((s.d + 2) * (s.d + 2)); total += s.w }
      v.infl = scored.map((s) => {
        const l = worldToBoneLocal(world, s.index, P)
        return { boneIndex: s.index, x: l.x, y: l.y, w: s.w / total }
      })
      changed++
    }
    mesh.weighted = true
    encodeMesh(att, mesh)
    this.skel.clearAttachmentCache()
    this.applyPose()
    this.dirty = true
    this.emit('keys')
    return changed
  }

  /** 骨骼当前世界 X（没有骨骼时回 0） */
  setupWorldX(boneName) {
    const b = this.skel.boneByName.get(boneName)
    return b ? b.world.x : 0
  }

  /** 权重平滑（拉普拉斯）：沿网格邻接平均，重新归一化，保持当前世界位置 */
  smoothWeights(slotName, attName, opts = {}) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return null
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return null
    const mesh = decodeMesh(att)
    if (!mesh.weighted) return { changed: 0, note: t('需要先有权重') }
    const baseIdx = this.doc.bones.findIndex((b) => b.name === (slot.bone ? slot.bone.name : ''))
    this.skel.updateWorldTransform()
    const world = new Map()
    for (const b of this.skel.bones) world.set(b.index, b.world)
    const n = mesh.verts.length
    // 邻接表
    const adj = Array.from({ length: n }, () => new Set())
    const tris = att.triangles || []
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], b = tris[i + 1], c = tris[i + 2]
      adj[a].add(b); adj[a].add(c)
      adj[b].add(a); adj[b].add(c)
      adj[c].add(a); adj[c].add(b)
    }
    const W = mesh.verts.map((v) => {
      const m = new Map()
      for (const inf of v.infl || []) m.set(inf.boneIndex, (m.get(inf.boneIndex) || 0) + inf.w)
      return m
    })
    const iters = Math.max(1, Math.min(20, opts.iterations || 2))
    const strength = Math.max(0.05, Math.min(0.95, opts.strength == null ? 0.5 : opts.strength))
    for (let it = 0; it < iters; it++) {
      const next = W.map((m) => new Map(m))
      for (let vi = 0; vi < n; vi++) {
        const neighbors = adj[vi]
        if (!neighbors.size) continue
        const bones = new Map()
        for (const nb of neighbors) for (const [b, w] of W[nb]) bones.set(b, (bones.get(b) || 0) + w / neighbors.size)
        const out = new Map()
        const keys = new Set([...W[vi].keys(), ...bones.keys()])
        for (const b of keys) {
          const own = W[vi].get(b) || 0
          out.set(b, (1 - strength) * own + strength * (bones.get(b) || 0))
        }
        next[vi] = out
      }
      for (let vi = 0; vi < n; vi++) W[vi] = next[vi]
    }
    // 只保留最多 4 个影响并归一化
    let changed = 0
    for (let vi = 0; vi < n; vi++) {
      const P = vertexSetupWorld(mesh, vi, world, baseIdx)
      const list = [...W[vi].entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).filter(([, w]) => w > 1e-4)
      const total = list.reduce((a, [, w]) => a + w, 0) || 1
      mesh.verts[vi].infl = list.map(([boneIndex, w]) => {
        const l = worldToBoneLocal(world, boneIndex, P)
        return { boneIndex, x: l.x, y: l.y, w: w / total }
      })
      changed++
    }
    encodeMesh(att, mesh)
    this.skel.clearAttachmentCache()
    this.applyPose()
    this.dirty = true
    this.emit('keys')
    return { changed, iterations: iters, strength }
  }

  /** 权重镜像：沿竖直轴把另一侧顶点的权重按“镜像骨骼”搬过来（重算局部坐标，不跑位） */
  mirrorWeights(slotName, attName, opts = {}) {
    const att = this.meshAttachment(slotName, attName)
    if (!att || att.type !== 'mesh') return null
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return null
    const mesh = decodeMesh(att)
    if (!mesh.weighted) return { changed: 0, note: t('需要先有权重') }
    const axisX = opts.axisX == null ? 0 : opts.axisX
    const baseIdx = this.doc.bones.findIndex((b) => b.name === (slot.bone ? slot.bone.name : ''))
    this.skel.updateWorldTransform()
    const world = new Map()
    for (const b of this.skel.bones) world.set(b.index, b.world)
    // 骨骼镜像映射：反射后的位置最近的骨骼
    const bones = this.skel.bones
    const mirrorBone = new Map()
    for (const b of bones) {
      const mx = 2 * axisX - b.world.x, my = b.world.y
      let best = b.index, bestD = Infinity
      for (const c of bones) {
        const d = (c.world.x - mx) * (c.world.x - mx) + (c.world.y - my) * (c.world.y - my)
        if (d < bestD) { bestD = d; best = c.index }
      }
      mirrorBone.set(b.index, best)
    }
    // 顶点位置与镜像后的最近顶点
    const P = []
    for (let vi = 0; vi < mesh.verts.length; vi++) P.push(vertexSetupWorld(mesh, vi, world, baseIdx))
    const n = P.length
    const mirrorVert = new Array(n)
    for (let vi = 0; vi < n; vi++) {
      const mx = 2 * axisX - P[vi].x, my = P[vi].y
      let best = vi, bestD = Infinity
      for (let j = 0; j < n; j++) {
        const d = (P[j].x - mx) * (P[j].x - mx) + (P[j].y - my) * (P[j].y - my)
        if (d < bestD) { bestD = d; best = j }
      }
      mirrorVert[vi] = best
    }
    let changed = 0
    for (let vi = 0; vi < n; vi++) {
      const src = mesh.verts[mirrorVert[vi]]
      if (!src.infl || !src.infl.length) continue
      if (Math.abs(P[vi].x - axisX) < 1e-3) continue // 中轴上的顶点不动
      mesh.verts[vi].infl = src.infl.map((inf) => {
        const boneIndex = mirrorBone.get(inf.boneIndex)
        const l = worldToBoneLocal(world, boneIndex, P[vi])
        return { boneIndex, x: l.x, y: l.y, w: inf.w }
      })
      changed++
    }
    encodeMesh(att, mesh)
    this.skel.clearAttachmentCache()
    this.applyPose()
    this.dirty = true
    this.emit('keys')
    return { changed, axisX }
  }

  // ---------------------------------------------------------------- 切片编辑会话
  /** 从当前插槽的附件打开切片编辑器 */
  openSliceSession(slotName = this.sel.slot, attName = null) {
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return { error: t('先选中一个插槽') }
    const name = attName || slot.attachmentName
    const att = this.skel.getAttachment(slot.index, name)
    if (!att) return { error: t('这个插槽没有可编辑的附件') }
    if (att.type === 'linkedmesh') return { error: t('linkedmesh 附属附件不能单独编辑，请编辑它的父附件') }
    if (att.type && !['region', 'mesh'].includes(att.type)) return { error: t('目前只能编辑区域/网格附件') }
    return this.createSliceSessionFor(att, name, slotName)
  }

  createSliceSessionFor(att, attName, slotName, mode) {
    const session = createSliceSession(this.assets, { ...att, __name: attName }, { mode })
    if (session.error) return { ...session, error: sliceError(session.error) }
    Object.assign(session, { att, attName, slotName, doc: this.doc, revision: this.revision })
    return session
  }

  /** 从资源面板选中区域打开：优先找引用它的附件，没有附件就只编辑图集区域 */
  openSliceForRegion(regionName) {
    const image = this.assets.images.get(regionName)
    const region = this.assets.regions.get(regionName) || (!image && this.assets.findRegion(regionName))
    if (!region) {
      const sourceImage = image || this.assets.findImage(regionName)
      if (!sourceImage) return { error: t('找不到这个图集区域/图片') }
      return this.createSliceSessionFor({ path: sourceImage.name, type: 'region' }, sourceImage.name, null, 'image')
    }
    for (const skin of this.doc.skins || []) {
      for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
        for (const [attName, att] of Object.entries(atts || {})) {
          if (att.dstRegion === region.name && att.dstExportRect) {
            return this.createSliceSessionFor(att, attName, slotName)
          }
        }
      }
    }
    return this.createSliceSessionFor({ path: region.name, type: 'region' }, region.name, null, 'region')
  }

  /** 把切片编辑会话提交回图集/工程 */
  applySliceSession(session) {
    if (!session || session.doc !== this.doc || session.revision !== this.revision || session.assets !== this.assets) {
      return { ok: false, error: t('工程已改变，请重新打开切片') }
    }
    const record = session.mode === 'image' ? this.assets.images.get(session.imageName) : this.assets.pages.get(session.pageName)
    const original = session.sourceImage || session.sourcePage
    if (!record || record !== original || record.image !== session.sourceSurface ||
        (session.regionName && this.assets.regions.get(session.regionName) !== session.sourceRegion)) {
      return { ok: false, error: t('切片资源已改变，请重新打开切片') }
    }
    const result = commitSliceSession(this, session)
    return result.error ? { ...result, error: sliceError(result.error) } : result
  }

  // ---------------------------------------------------------------- 画笔（在切片上直接重画）
  /** 返回可绘制的目标：把区域附件复制成独立图片（不动原始图集），之后直接画在这张图上 */
  ensurePaintTarget(slotName, point = null) {
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return null
    const attName = slot.attachmentName
    const att = this.skel.currentAttachment(slot)
    if (!att) return null
    if (att.type && !['region', 'mesh'].includes(att.type)) return { error: t('目前只能在区域/网格附件上画') }
    if (att.dstRegion || att.dstFrameBox) {
      return { error: t('饥荒帧有原始帧矩形/顶点，请用工具栏「切片编辑」画；快速画笔不会更新导出帧') }
    }
    const source = sliceSourceForAttachment(this.assets, att)
    if (!source) return { error: t('找不到这张图的贴图区域') }
    const pixel = point && this.worldToAttachmentPixel(slotName, att, point.x, point.y, source.rect.w, source.rect.h)
    const radius = this.brush.size / 2
    if (point && (!pixel || pixel.x < -radius || pixel.y < -radius || pixel.x > source.rect.w + radius || pixel.y > source.rect.h + radius)) {
      return { outside: true }
    }
    let canvas
    try {
      if (source.mode === 'region') canvas = regionToCanvas(source.region, source.page).canvas
      else {
        canvas = canvasOf(source.image.width, source.image.height)
        canvas.getContext('2d').drawImage(source.image.image, 0, 0)
      }
    } catch { return { error: t('无法读取切片像素') } }

    const stack=(source.image||source.page).paint
    const quick=stack&&quickPaint(stack,canvas,t('快速画笔'))
    if(stack&&!quick)return {error:createTranslator(paintMessages)('图层容量不足')}

    const privateImage = source.image && att.path === source.image.name && att.path.startsWith('paint_') &&
      !this.doc.skins.some((skin) => Object.values(skin.attachments || {}).some((atts) =>
        Object.entries(atts).some(([key, other]) => other !== att &&
          sliceSourceForAttachment(this.assets, { ...other, __name: key })?.image === source.image)))
    let name = privateImage ? att.path : 'paint_' + slotName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    if (!privateImage) {
      const base = name
      let suffix = 2
      while (this.assets._normImages.has(normName(name)) || this.assets._normRegions.has(normName(name))) name = `${base}_${suffix++}`
    }
    const assets = this.assets.clone()
    if (privateImage) assets.removeImage(name)
    const record=assets.addImage(name, { image: canvas, width: canvas.width, height: canvas.height })
    if(quick)record.paint=quick.paint
    this.beginEdit('画笔', { assets: true })
    this.assets = assets
    att.path = name
    this.skel.clearAttachmentCache()
    this.endEdit()
    this.emit('assets')
    return { canvas, quick, width: canvas.width, height: canvas.height, att, attName, slotName, doc: this.doc, assets, pixel }
  }

  /** 世界坐标 → 附件图像的像素坐标 */
  worldToAttachmentPixel(slotName, att, wx, wy, width = att.width, height = att.height) {
    const slot = this.skel.slotByName.get(slotName)
    if (!slot) return null
    if (att.type === 'mesh') {
      const deform = slot.deform?.attName === att.__name ? slot.deform.data : null
      const verts = this.skel.computeMeshVertices(slot, att, deform)
      const uvs = att.uvs || []
      const triangles = att.triangles || []
      for (let i = 0; i + 2 < triangles.length; i += 3) {
        const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2
        const ax = verts[a], ay = verts[a + 1]
        const bx = verts[b] - ax, by = verts[b + 1] - ay
        const cx = verts[c] - ax, cy = verts[c + 1] - ay
        const det = bx * cy - by * cx
        if (!Number.isFinite(det) || Math.abs(det) < 1e-9) continue
        const x = wx - ax, y = wy - ay
        const v = (x * cy - y * cx) / det, w = (bx * y - by * x) / det
        if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue
        const u = 1 - v - w
        const tx = u * uvs[a] + v * uvs[b] + w * uvs[c]
        const ty = u * uvs[a + 1] + v * uvs[b + 1] + w * uvs[c + 1]
        return { x: tx * width, y: (this.meshFlipV ? 1 - ty : ty) * height }
      }
      return null
    }
    const wm = slot.bone.world
    const det = wm.a * wm.d - wm.b * wm.c
    const id = det ? 1 / det : 0
    const dx = wx - wm.x, dy = wy - wm.y
    const lx = (dx * wm.d - dy * wm.b) * id
    const ly = (dy * wm.a - dx * wm.c) * id
    const ax = lx - (att.x || 0)
    const ay = ly - (att.y || 0)
    const rot = -(att.rotation || 0) * DEG
    const cos = Math.cos(rot), sin = Math.sin(rot)
    const sx = att.scaleX == null ? 1 : att.scaleX
    const sy = att.scaleY == null ? 1 : att.scaleY
    const rx = ax * cos - ay * sin
    const ry = ax * sin + ay * cos
    const imgX = (rx / ((sx || 1) * (att.width || width || 1)) + 0.5) * (width || 1)
    const imgY = (0.5 - ry / ((sy || 1) * (att.height || height || 1))) * (height || 1)
    return { x: imgX, y: imgY }
  }

  stampPaint(target, x, y, pressure = 1) {
    const ctx = target.quick?.ctx || target.canvas.getContext('2d')
    const p = Math.max(0.15, Math.min(1, pressure || 0.5))
    const r = Math.max(0.6, (this.brush.size || 26) / 2 * p)
    const c = parseColor(this.brush.color || '#ff6b6b')
    const a = (this.brush.opacity == null ? 1 : this.brush.opacity) * p
    const col = `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},`
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, col + a + ')')
    g.addColorStop(0.65, col + a * 0.85 + ')')
    g.addColorStop(1, col + '0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    target.quick?.refresh(x,y,r)
  }

  clippingOf(slotName) {
    const target = this.attachmentTarget(slotName)
    return target?.att.type === 'clipping' ? target : null
  }

  maskWorldPoints(slotName) {
    const c = this.clippingOf(slotName)
    if (!c) return []
    const slot = this.skel.slotByName.get(slotName)
    const b = slot && slot.bone ? slot.bone.world : { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }
    const v = c.att.vertices || []
    const out = []
    for (let i = 0; i + 1 < v.length; i += 2) out.push({ x: b.a * v[i] + b.b * v[i + 1] + b.x, y: b.c * v[i] + b.d * v[i + 1] + b.y })
    return out
  }

  _maskLocal(slotName, wx, wy) {
    const slot = this.skel.slotByName.get(slotName)
    const b = slot && slot.bone ? slot.bone.world : { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }
    const det = b.a * b.d - b.b * b.c
    const id = det ? 1 / det : 0
    const dx = wx - b.x, dy = wy - b.y
    return { x: round4((dx * b.d - dy * b.b) * id), y: round4((dy * b.a - dx * b.c) * id) }
  }

  setMaskPoint(slotName, index, wx, wy) {
    const c = this.clippingOf(slotName)
    if (!c) return
    const l = this._maskLocal(slotName, wx, wy)
    c.att.vertices[index * 2] = l.x
    c.att.vertices[index * 2 + 1] = l.y
    c.att.vertexCount = c.att.vertices.length / 2
    this.skel.clearAttachmentCache()
    this.dirty = true
    this.emit('keys')
  }

  deleteMaskPoint(slotName, index) {
    const c = this.clippingOf(slotName)
    if (!c || (c.att.vertices || []).length <= 6) return false
    c.att.vertices.splice(index * 2, 2)
    c.att.vertexCount = c.att.vertices.length / 2
    this.skel.clearAttachmentCache()
    this.dirty = true
    this.emit('keys')
    return true
  }

  addMaskPoint(slotName) {
    const c = this.clippingOf(slotName)
    if (!c) return false
    const pts = this.maskWorldPoints(slotName)
    if (pts.length < 2) return false
    let best = 0, bestLen = -1
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len > bestLen) { bestLen = len; best = i }
    }
    const a = pts[best], b = pts[(best + 1) % pts.length]
    const mid = this._maskLocal(slotName, (a.x + b.x) / 2, (a.y + b.y) / 2)
    c.att.vertices.splice((best + 1) * 2, 0, mid.x, mid.y)
    c.att.vertexCount = c.att.vertices.length / 2
    this.skel.clearAttachmentCache()
    this.dirty = true
    this.emit('keys')
    return true
  }

  // ---------------------------------------------------------------- 网格
  defaultSkin() {
    return this.doc.skins.find((s) => s.name === 'default') || this.doc.skins[0]
  }

  /** 把区域附件转成可变形网格（保留原位置/旋转/缩放） */
  convertRegionToMesh(slotName, attName, rows = 3, cols = 3) {
    const { skin, att } = this.attachmentTarget(slotName, attName) || {}
    if (!att || att.type === 'linkedmesh') return null
    if (att.type === 'mesh') return att
    const w = att.width || 64
    const h = att.height || 64
    const verts = []
    const uvs = []
    const tris = []
    const rot = (att.rotation || 0) * DEG
    const cos = Math.cos(rot), sin = Math.sin(rot)
    const sx = att.scaleX == null ? 1 : att.scaleX
    const sy = att.scaleY == null ? 1 : att.scaleY
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const u = i / cols, v = j / rows
        let x = (u - 0.5) * w * sx
        let y = (0.5 - v) * h * sy
        const rx = x * cos - y * sin
        const ry = x * sin + y * cos
        verts.push(round4(rx + (att.x || 0)), round4(ry + (att.y || 0)))
        uvs.push(round5(u), round5(v))
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i
        const b = a + 1
        const c = a + cols + 1
        const d = c + 1
        tris.push(a, b, c, b, d, c)
      }
    }
    this.beginEdit('转换为网格')
    const mesh = {
      type: 'mesh', path: att.path || attName, uvs, triangles: tris, vertices: verts,
      width: w, height: h, hull: 0, edges: [],
    }
    if (att.color) mesh.color = att.color
    skin.attachments[slotName][attName] = mesh
    this.endEdit()
    this.rebuild()
    return mesh
  }

  /** 在当前动画/时间上写一个顶点的 deform 偏移（未加权网格用） */
  setDeformOffset(slotName, attName, vertexIndex, dx, dy, keysRef) {
    return this.setDeformPair(slotName, attName, vertexIndex * 2, dx, dy, keysRef)
  }

  /** 直接写 deform 数组里的一对 (x,y)（加权网格按影响序号算下标） */
  setDeformPair(slotName, attName, di, dx, dy, keysRef) {
    const anim = this.doc.animations[this.animName]
    if (!anim) return null
    const target = this.attachmentTarget(slotName, attName)
    if (!target?.att.vertices) return null
    const { att, timeline } = target
    const len = att.bones ? (att.vertices.length / 3) * 2 : att.vertices.length
    if (!Number.isInteger(di) || di < 0 || di + 1 >= len) return null
    const keys = this.ensureTrackFor({ group: 'deform', skinName: timeline.skin, name: timeline.slot || slotName, track: timeline.name })
    const t = this.time
    let key = keys.find((k) => Math.abs((k.time || 0) - t) < 1e-4)
    if (!key) {
      const deform = this.skel.slotByName.get(slotName)?.deform
      const vertices = deform?.attName === attName ? Array.from(deform.data) : new Array(len).fill(0)
      key = writeKey(keys, t, { vertices })
    }
    if (key.offset || key.vertices?.length !== len) {
      const src = key.vertices || []
      key.vertices = Array.from({ length: len }, (_, i) => src[i - (key.offset || 0)] ?? 0)
      delete key.offset
    }
    key.vertices[di] = round4(dx)
    key.vertices[di + 1] = round4(dy)
    if (keysRef) keysRef.push(key)
    this.dirty = true
    return key
  }

  // ---------------------------------------------------------------- 动画管理
  addAnimation(name) {
    name = name || this.uniqueAnimName('animation')
    this.beginEdit('新建动画')
    this.doc.animations[name] = {}
    this.endEdit()
    this.rebuild()
    this.setAnim(name)
    return name
  }

  uniqueAnimName(base) {
    let i = 1
    let n = base
    while (this.doc.animations[n]) n = base + i++
    return n
  }

  renameAnimation(oldName, newName) {
    newName = String(newName || '').trim()
    if (!newName || newName === oldName) return
    if (this.doc.animations[newName]) { this.emit('toast', { text: t('动画名已存在'), type: 'err' }); return }
    this.beginEdit('重命名动画')
    const a = this.doc.animations[oldName]
    delete this.doc.animations[oldName]
    this.doc.animations[newName] = a
    if (this.animName === oldName) this.animName = newName
    this.retargetStudio('anim', oldName, newName)
    this.endEdit()
    this.rebuild()
    this.emit('anim')
  }

  deleteAnimation(name) {
    this.beginEdit('删除动画')
    delete this.doc.animations[name]
    this.retargetStudio('anim', name, null)
    this.endEdit()
    const names = Object.keys(this.doc.animations)
    this.setAnim(names[0] || null)
    this.rebuild()
    this.emit('anim')
  }

  duplicateAnimation(name) {
    const src = this.doc.animations[name]
    if (!src) return
    const newName = this.uniqueAnimName(name + ' copy')
    this.beginEdit('复制动画')
    this.doc.animations[newName] = cloneDoc(src)
    this.endEdit()
    this.rebuild()
    this.setAnim(newName)
    this.emit('anim')
  }

  // ---------------------------------------------------------------- 视图
  setCanvasBackground(value) {
    const background = normalizeCanvasBackgroundValue(value)
    if (value != null && !background) return false
    if (this.view.canvasBackground === background) return true
    this.commit('画布背景', () => { this.view.canvasBackground = background })
    this.emit('view')
    return true
  }

  fitView(viewW, viewH) {
    let bb = this.skel.computeBounds()
    const sk = this.doc.skeleton || {}
    // 空工程：按画布尺寸取景，避免只有 100×100 的兜底范围导致镜头忽大忽小
    if (!(this.doc.slots && this.doc.slots.length) && sk.width && sk.height) {
      bb = { x: -sk.width / 2, y: -sk.height / 2, w: sk.width, h: sk.height }
    } else if (!(bb.w > 1)) {
      bb = this.skel.computeBoneBounds()
    }
    const w = Math.max(20, bb.w), h = Math.max(20, bb.h)
    this.cam.zoom = Math.min(viewW / w, viewH / h) * 0.78
    this.cam.zoom = Math.max(0.02, Math.min(60, this.cam.zoom))
    this.cam.x = bb.x + bb.w / 2
    this.cam.y = bb.y + bb.h / 2
    this.emit('cam')
  }

  zoomAt(screenX, screenY, factor, viewW, viewH) {
    const before = this.screenToWorld(screenX, screenY, viewW, viewH)
    this.cam.zoom = Math.max(0.02, Math.min(80, this.cam.zoom * factor))
    const after = this.screenToWorld(screenX, screenY, viewW, viewH)
    this.cam.x += before.x - after.x
    this.cam.y += before.y - after.y
    this.emit('cam')
  }

  screenToWorld(sx, sy, viewW, viewH) {
    return {
      x: (sx - viewW / 2) / this.cam.zoom + this.cam.x,
      y: this.cam.y - (sy - viewH / 2) / this.cam.zoom,
    }
  }

  worldToScreen(x, y, viewW, viewH) {
    return {
      x: (x - this.cam.x) * this.cam.zoom + viewW / 2,
      y: viewH / 2 - (y - this.cam.y) * this.cam.zoom,
    }
  }

  // ---------------------------------------------------------------- 时间轴行
  pathStatus(attachment) { return this.skel.pathStatus(attachment, t) }

  timelineRows({ allBones = false } = {}) {
    const rows = []
    const anim = this.doc.animations[this.animName]
    if (!anim) return rows
    const boneTracks = anim.bones || {}
    const names = !allBones && this.sel.bone && boneTracks[this.sel.bone] ? [this.sel.bone] : Object.keys(boneTracks)
    const label = { rotate: t('旋转'), translate: t('平移'), scale: t('缩放'), shear: t('剪切') }
    for (const boneName of names) {
      const tracks = boneTracks[boneName]
      const active = Object.keys(tracks).filter(k => Array.isArray(tracks[k]) && tracks[k].length)
      if (!active.length) continue
      rows.push({ kind: 'boneHead', name: boneName, label: boneName, indent: 0 })
      for (const tn of active) {
        const axis = /^(translate|scale|shear)(x|y)$/.exec(tn.toLowerCase())
        const title = axis ? label[axis[1]] + ' ' + axis[2].toUpperCase() : label[tn] || tn
        rows.push({ kind: 'bone', name: boneName, track: tn, label: title, keys: tracks[tn], indent: 1 })
      }
    }
    for (const [slotName, tracks] of Object.entries(anim.slots || {})) {
      const active = Object.keys(tracks).filter((k) => tracks[k] && tracks[k].length)
      if (!active.length) continue
      rows.push({ kind: 'slotHead', name: slotName, label: slotName, indent: 0 })
      const sl = { attachment: t('附件'), color: t('颜色'), twoColor: t('双色') }
      for (const tn of active) rows.push({ kind: 'slot', name: slotName, track: tn, label: sl[tn] || tn, keys: tracks[tn], indent: 1 })
    }
    if (anim.deform) {
      for (const [skinName, slots] of Object.entries(anim.deform)) {
        for (const [slotName, atts] of Object.entries(slots)) {
          for (const [attName, keys] of Object.entries(atts)) {
            if (!keys || !keys.length) continue
            rows.push({ kind: 'deform', name: slotName, track: attName, label: t("变形 · {attName}", { attName }) + (skinName === 'default' ? '' : ' · ' + skinName), keys, indent: 1, skinName })
          }
        }
      }
    }
    for (const [name, keys] of Object.entries(anim.studioInputs || {})) {
      if (Array.isArray(keys) && keys.length) rows.push({ kind: 'studioInputs', name, track: 'value', label: 'ƒ · ' + name, keys, indent: 0 })
    }
    for (const kind of ['ik','transform','path']) for (const [name, tracks] of Object.entries(kind==='path'?anim.paths||anim.path||{}:anim[kind]||{})) {
      for (const [track, keys] of Object.entries(Array.isArray(tracks)?{[kind==='path'?'position':'mix']:tracks}:tracks || {})) {
        if (Array.isArray(keys) && keys.length) rows.push({kind,name,track,label:name+' · '+kind+' '+track,keys,indent:0})
      }
    }
    for(const kind of ['physics','slider']) for (const [name, tracks] of Object.entries(anim[kind] || {})) {
      for (const [track, keys] of Object.entries(tracks || {})) {
        if (Array.isArray(keys) && keys.length) rows.push({ kind, name, track, label: name + ' · ' + track, keys, indent: 0 })
      }
    }
    if (anim.drawOrder && anim.drawOrder.length) rows.push({ kind: 'drawOrder', name: '@drawOrder', track: 'drawOrder', label: t('绘制顺序'), keys: anim.drawOrder, indent: 0 })
    if (anim.events && anim.events.length) rows.push({ kind: 'events', name: '@events', track: 'events', label: t('事件'), keys: anim.events, indent: 0 })
    return rows
  }
}

function round(v) { return Math.round(v * 10000) / 10000 }
function round4(v) { return Math.round(v * 10000) / 10000 }
function round5(v) { return Math.round(v * 100000) / 100000 }
function fmtTime(t) { return (Math.round(t * 1000) / 1000).toFixed(2) }

export { fmtTime }

function sliceError(message) {
  const size = /^切片宽度和高度不能超过 (\d+) 像素$/.exec(message)
  return size ? t('切片宽度和高度不能超过 {limit} 像素', { limit: size[1] }) : t(message)
}
