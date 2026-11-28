// 骨匠 OSSA — 引擎无关运行时（零依赖）
// 只依赖骨架数据与 core 的纯数学模块，不碰 DOM/WebGL：Phaser/Pixi/Unity/Godot/自研引擎都能直接接
//
// 用法：
//   import { createRuntime } from './runtime/ossa-runtime.js'
//   const rt = createRuntime(doc, atlasText, { 'page.png': imageLike })
//   rt.state.on('event', e => console.log(e.name, e.time))
//   rt.state.setAnimation('idle', { loop: true, mix: 0.2 })
//   rt.state.addAnimation('attack', 0, false)   // 队列：idle 播完接 attack
//   rt.state.update(1 / 60)
//   rt.skeleton.bones[0].world   // 直接读世界变换喂给引擎

import { Skeleton } from '../src/core/skeleton.js'
import { normalizeDoc, animationDuration } from '../src/core/spine.js'
import { Assets } from '../src/core/assets.js'
import { regionUV } from '../src/render/renderer.js'

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

export class AnimationState {
  constructor(skeleton) {
    this.skeleton = skeleton
    this.queue = []         // [{name, loop, delay}]
    this.listeners = new Map()
    this.timeScale = 1
    this.current = null
    this.prev = null        // 交叉淡出中的上一条动画 {name,time,loop}
    this.mix = 1            // 当前轨道的混合权重：1 = 完全接管
    this._mixDur = 0
    this._lastLayers = null
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(fn)
    return () => this.off(type, fn)
  }

  off(type, fn) {
    const list = this.listeners.get(type)
    if (!list) return
    const i = list.indexOf(fn)
    if (i >= 0) list.splice(i, 1)
  }

  emit(type, payload) {
    for (const fn of this.listeners.get(type) || []) {
      try { fn(payload) } catch (e) { console.warn('[ossa runtime] listener error', e) }
    }
  }

  get duration() {
    return this.current ? animationDuration(this.skeleton.animations[this.current.name]) : 0
  }

  /** 立即切到某条动画；mix 为交叉淡入时长（秒） */
  setAnimation(name, opts = {}) {
    if (!this.skeleton.animations[name]) throw new Error('动画不存在: ' + name)
    const prev = this.current
    if (prev) {
      if (prev.name === name && !opts.restart) {
        // 同名重放：重置时间，但允许改 loop
        prev.time = 0
        prev.loop = opts.loop !== false
        this.mix = 1
        this.prev = null
        return this
      }
      this.emit('end', { name: prev.name, time: prev.time })
    }
    const mixDur = Math.max(0, opts.mix == null ? 0 : opts.mix)
    this.current = { name, time: 0, loop: opts.loop !== false }
    this.prev = mixDur > 0 && prev ? { name: prev.name, time: prev.time, loop: prev.loop } : null
    this._mixDur = mixDur
    this.mix = this.prev ? 0 : 1
    this.emit('start', { name, loop: this.current.loop, mix: mixDur })
    return this
  }

  /** 队列：当前动画播完（或 delay 秒后）接上 */
  addAnimation(name, delay = 0, loop = true) {
    if (!this.skeleton.animations[name]) throw new Error('动画不存在: ' + name)
    this.queue.push({ name, loop, delay: Math.max(0, delay) })
    if (!this.current) this._next()
    return this
  }

  clearQueue() { this.queue.length = 0; this._wait = null; return this }

  _next() {
    const q = this.queue.shift()
    if (!q) { this.current = null; return false }
    this.setAnimation(q.name, { loop: q.loop, mix: this._mixDur })
    return true
  }

  /** 推进时间并采样姿态；dt 单位秒。返回本次触发的事件列表 */
  update(dt) {
    const step = dt * this.timeScale
    const fired = []
    if (!this.current) {
      // 队列里的 delay：等够时间再切
      if (this.queue.length) {
        const q = this.queue[0]
        if (!this._wait || this._wait.name !== q.name) this._wait = { name: q.name, left: q.delay || 0 }
        this._wait.left -= step
        if (this._wait.left > 1e-9) { this._applyLayers(null); return fired }
        this._wait = null
        this._next()
      } else {
        this._applyLayers(null)
        return fired
      }
    }
    const cur = this.current
    const t0 = cur.time
    cur.time += step
    // 淡出中的上一条也要继续走时间，否则会僵在切换瞬间的姿态
    if (this.prev) {
      this.prev.time += step
      const pd = animationDuration(this.skeleton.animations[this.prev.name])
      if (pd > 0 && this.prev.loop) this.prev.time = ((this.prev.time % pd) + pd) % pd
    }
    const dur = animationDuration(this.skeleton.animations[cur.name])
    if (dur > 0 && cur.loop) {
      while (cur.time >= dur) {
        cur.time -= dur
        this._collectEvents(cur, 0, dur, fired)
      }
      this._collectEvents(cur, t0 >= dur ? 0 : t0, Math.min(dur, t0 + step), fired)
    } else if (dur > 0) {
      this._collectEvents(cur, t0, Math.min(dur, cur.time), fired)
      if (cur.time >= dur) {
        cur.time = dur
        this.emit('complete', { name: cur.name })
        if (this.queue.length) this._next()
      }
    }
    // 混合进度
    if (this.mix < 1 && this._mixDur > 0) {
      this.mix = clamp(this.mix + step / this._mixDur, 0, 1)
      if (this.mix >= 1) {
        this.prev = null
        this.emit('mixComplete', { name: cur.name })
      }
    }
    const layers = this.prev
      ? [{ name: this.prev.name, time: this.prev.time, alpha: 1 - this.mix }, { name: cur.name, time: cur.time, alpha: this.mix }]
      : [{ name: cur.name, time: cur.time, alpha: 1 }]
    this._applyLayers(layers)
    return fired
  }

  _applyLayers(layers) {
    this._lastLayers = layers
    if (!layers) { this.skeleton.resetPose(); return }
    this.skeleton.applyAnimationLayers(layers)
  }

  _collectEvents(track, from, to, out) {
    const anim = this.skeleton.animations[track.name]
    const keys = (anim && anim.events) || []
    for (const k of keys) {
      const t = k.time || 0
      if (t > from - 1e-9 && t <= to + 1e-9) {
        const payload = { name: k.name, time: t, animation: track.name, intValue: k.intValue, floatValue: k.floatValue, stringValue: k.stringValue }
        out.push(payload)
        this.emit('event', payload)
      }
    }
  }
}

/** 造一个运行时：doc 是 Spine/OSSA JSON（会被 normalize），atlasText 可选
 * images: { 'page.png': ImageBitmap|HTMLImageElement|{image,width,height} }
 */export function createRuntime(doc, atlasText = null, images = {}, opts = {}) {
  const assets = new Assets()
  if (atlasText) {
    const map = {}
    for (const [name, im] of Object.entries(images || {})) {
      map[name] = typeof im === 'object' && 'image' in im ? im : { image: im, width: im.width || im.naturalWidth, height: im.height || im.naturalHeight }
    }
    assets.addAtlas(atlasText, map)
  }
  const skeleton = new Skeleton(normalizeDoc(doc))
  skeleton.meshFlipV = opts.meshFlipV === true
  const state = new AnimationState(skeleton)
  return { skeleton, state, assets, doc: skeleton.doc }
}

/**
 * 生成「绘制列表」：每个可见插槽一份世界顶点 + UV + 三角形索引，引擎可直接塞进自己的 batch。
 * 坐标系与项目一致（y 向上）；纹理坐标已按图集区域换算好。
 * 说明：裁剪附件（clipping）只影响 WebGL 预览，运行时绘制列表不包含裁剪掩膜，需要引擎侧自行处理。
 */
export function buildDrawList(skeleton, assets, opts = {}) {
  const out = []
  const meshFlipV = opts.meshFlipV === true
  for (const slot of skeleton.slots) {
    const att = skeleton.currentAttachment(slot)
    if (!att) continue
    if (att.type === 'clipping' || att.type === 'boundingbox' || att.type === 'path' || att.type === 'point') continue
    const color = slot.color || { r: 1, g: 1, b: 1, a: 1 }
    if (color.a <= 0.0001) continue
    const entry = assets && assets.resolve ? assets.resolve(att.path || att.name) : null
    const region = entry && entry.kind === 'region' ? entry.region : null
    const page = region && assets ? assets.pages.get(region.page) : null
    const imgRec = !region && entry && entry.kind === 'image' && assets ? assets.images.get(entry.name) : null
    const texName = region ? region.page : imgRec ? imgRec.name : null
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    if (!att.type || att.type === 'region') {
      const verts = skeleton.computeWorldVertices(slot, att, null)
      if (!verts) continue
      const uvs = new Float32Array(8)
      const CORNERS = [[0, 1], [0, 0], [1, 0], [1, 1]]
      for (let i = 0; i < 4; i++) {
        let u = CORNERS[i][0], v = CORNERS[i][1]
        if (region && page) {
          const uv = regionUV(region, page.width, page.height, CORNERS[i][0], CORNERS[i][1])
          u = uv[0]; v = uv[1]
        }
        uvs[i * 2] = u
        uvs[i * 2 + 1] = v
      }
      out.push({
        slot: slot.data.name, attachment: slot.attachmentName, texture: texName,
        kind: 'region', vertices: verts, uvs,
        triangles: new Uint32Array([0, 1, 2, 2, 3, 0]),
        color: { ...color }, dark: slot.dark ? { ...slot.dark } : null, blend: slot.blend || 'normal',
      })
      continue
    }
    if (att.type === 'mesh' || att.type === 'linkedmesh') {
      const verts = skeleton.computeMeshVertices(slot, att, deform)
      if (!verts || !att.triangles) continue
      const src = att.uvs || []
      const uvs = new Float32Array(src.length)
      for (let i = 0; i + 1 < src.length; i += 2) {
        let u = src[i], v = src[i + 1]
        if (region && page) {
          const uv = regionUV(region, page.width, page.height, u, v)
          u = uv[0]; v = meshFlipV ? 1 - uv[1] : uv[1]
        } else if (meshFlipV) v = 1 - v
        uvs[i] = u
        uvs[i + 1] = v
      }
      out.push({
        slot: slot.data.name, attachment: slot.attachmentName, texture: texName,
        kind: 'mesh', vertices: verts, uvs, triangles: new Uint32Array(att.triangles),
        color: { ...color }, dark: slot.dark ? { ...slot.dark } : null, blend: slot.blend || 'normal',
      })
    }
  }
  return out
}
