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
import { parseColor, triangulate } from '../src/core/math.js'
export { MotionController } from '../src/core/controller.js'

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

  get duration() { return this.current?.duration || 0 }

  /** 立即切到某条动画，混合时长与时间单位均为秒。 */
  setAnimation(name, opts = {}) {
    if (!Object.hasOwn(this.skeleton.animations, name)) throw new Error('动画不存在: ' + name)
    const anim = this.skeleton.animations[name]
    const duration = Math.max(animationDuration(anim), Number.isFinite(anim.duration) ? anim.duration : 0)
    const prev = this.current
    const restart = prev?.name === name && !opts.restart
    if (prev && !restart) this.emit('end', { name: prev.name, time: prev.time })
    this.current = { name, time: 0, loop: opts.loop !== false, duration, started: false, complete: false }
    this._mixDur = Number.isFinite(opts.mix) && !restart ? Math.max(0, opts.mix) : 0
    this.prev = this._mixDur > 0 && prev ? { ...prev } : null
    this.mix = this.prev ? 0 : 1
    if (!restart) this.emit('start', { name, loop: this.current.loop, mix: this._mixDur })
    return this
  }

  /** 在上一条动画的一轮结束后，停留 delay 秒再进入下一条。 */
  addAnimation(name, delay = 0, loop = true, mix = this._mixDur) {
    if (!Object.hasOwn(this.skeleton.animations, name)) throw new Error('动画不存在: ' + name)
    if (!Number.isFinite(delay)) throw new RangeError('delay 必须为有限数值')
    this.queue.push({ name, loop, mix, delay: Math.max(0, delay) })
    if (!this.current && !this.queue[0].delay) this._next()
    return this
  }

  clearQueue() { this.queue.length = 0; return this }

  _next() {
    const q = this.queue.shift()
    this.setAnimation(q.name, { loop: q.loop, mix: q.mix, restart: true })
  }

  _advanceMix(dt) {
    if (!this.prev) return
    const p = this.prev
    p.time = p.loop && p.duration > 0 && !p.complete ? (p.time + dt) % p.duration : Math.min(p.time + dt, p.duration)
    this.mix = clamp(this.mix + dt / this._mixDur, 0, 1)
    if (this.mix >= 1 - 1e-12) {
      this.mix = 1
      this.prev = null
      this.emit('mixComplete', { name: this.current.name })
    }
  }

  /** 消耗跨循环、停留和队列的完整时间。每段仅触发 (from,to]，新一轮单独触发零时事件。 */
  update(dt) {
    let left = dt * this.timeScale
    if (!Number.isFinite(left)) throw new RangeError('时间步长必须为有限数值')
    const fired = []
    const eps = 1e-10
    if (left > 0) while (true) {
      const cur = this.current
      if (!cur || cur.complete) {
        const q = this.queue[0]
        if (!q) { this._advanceMix(left); break }
        const wait = Math.min(q.delay, left)
        this._advanceMix(wait)
        q.delay -= wait
        left -= wait
        if (q.delay > eps) break
        this._next()
        continue
      }
      if (!cur.started) {
        cur.started = true
        this._collectEvents(cur, -Infinity, 0, fired)
        if (cur !== this.current) continue
      }
      if (left <= 0 && cur.duration > 0) break
      const from = cur.time
      const step = Math.min(left, cur.duration - from)
      cur.time = from + step
      left = Math.max(0, left - step)
      if (cur.duration - cur.time <= eps) cur.time = cur.duration
      this._advanceMix(step)
      this._collectEvents(cur, from, cur.time, fired)
      if (cur !== this.current) continue
      if (cur.time < cur.duration) break
      cur.complete = !cur.loop || cur.duration === 0 || this.queue.length > 0
      this.emit('complete', { name: cur.name })
      if (cur !== this.current) continue
      if (this.queue.length) cur.complete = true
      if (!cur.complete) { cur.time = 0; cur.started = false }
    }
    const cur = this.current
    if (!cur) {
      this._lastLayers = null
      this.skeleton.resetPose()
    } else {
      const layers = [{ name: cur.name, time: cur.time, alpha: this.mix }]
      // The skeleton already interpolates each new layer over the last pose.
      if (this.prev) layers.unshift({ name: this.prev.name, time: this.prev.time, alpha: 1 })
      this._lastLayers = layers
      this.skeleton.applyAnimationLayers(layers)
    }
    return fired
  }

  _collectEvents(track, from, to, out) {
    for (const k of this.skeleton.animations[track.name].events || []) {
      const t = k.time || 0
      const reached = time => time > 0 ? t <= time + 1e-10 : t <= time
      if (reached(from) || !reached(to)) continue
      const def = this.skeleton.doc.events?.[k.name] || {}
      const payload = {
        name: k.name, time: t, animation: track.name,
        intValue: k.intValue ?? k.int ?? def.int,
        floatValue: k.floatValue ?? k.float ?? def.float,
        stringValue: k.stringValue ?? k.string ?? def.string,
      }
      out.push(payload)
      this.emit('event', payload)
    }
  }
}

/** 造一个运行时：doc 是 Spine/OSSA JSON（会被 normalize），atlasText 可选
 * images: { 'page.png': ImageBitmap|HTMLImageElement|{image,width,height} }
 */export function createRuntime(doc, atlasText = null, images = {}, opts = {}) {
  const assets = new Assets()
  const map = {}
  for (const [name, im] of Object.entries(images || {})) {
    if (!im) continue
    map[name] = typeof im === 'object' && 'image' in im ? im : { image: im, width: im.width || im.naturalWidth, height: im.height || im.naturalHeight }
  }
  if (atlasText) assets.addAtlas(atlasText, map)
  for (const [name, image] of Object.entries(map)) if (!assets.pages.has(name)) assets.addImage(name, image)
  const project = doc.app === 'ossa' ? doc : null
  const skeleton = new Skeleton(normalizeDoc(project?.doc ?? doc))
  const layers = opts.skinLayers ?? project?.editor?.skinLayers
  if (layers) skeleton.setSkinLayers(layers)
  skeleton.meshFlipV = opts.meshFlipV ?? project?.view?.meshFlipV ?? false
  const state = new AnimationState(skeleton)
  return { skeleton, state, assets, doc: skeleton.doc }
}

/**
 * 生成「绘制列表」：每个可见插槽一份世界顶点 + UV + 三角形索引，引擎可直接塞进自己的 batch。
 * 坐标系与项目一致（y 向上）；纹理坐标已按图集区域换算好。
 * 默认在 CPU 裁剪，并在交点插值 UV。opts.clip=false 可关闭。
 */
export function buildDrawList(skeleton, assets, opts = {}) {
  const out = [], masks = []
  for (const index of skeleton.drawOrder) {
    const slot = skeleton.slots[index]
    const att = opts.hidden?.has(slot.name) ? null : skeleton.currentAttachment(slot)
    const deform = slot.deform?.attName === slot.attachmentName ? slot.deform?.data : null
    if (att?.type === 'clipping' && opts.clip !== false) {
      const vertices = skeleton.computeMeshVertices(slot, att, deform)
      if (vertices) masks.push({ vertices, triangles: triangulate(Array.from(vertices)), end: att.end, inverse: !!att.inverse })
    } else if (att && (!att.type || ['region', 'mesh', 'linkedmesh'].includes(att.type))) {
      const draw = makeDraw(skeleton, assets, slot, att, deform, opts.meshFlipV ?? skeleton.meshFlipV)
      if (draw && draw.color.a > 0.0001) {
        for (const mask of masks) clipTriangles(draw, mask)
        if (draw.triangles.length) out.push(draw)
      }
    }
    for(let i=masks.length-1;i>=0;i--) if(masks[i].end===slot.name) masks.splice(i,1)
  }
  return out
}

function makeDraw(skeleton, assets, slot, att, deform, meshFlipV) {
  const color = { ...slot.color }
  if (att.color) {
    const tint = parseColor(att.color)
    for (const channel of ['r', 'g', 'b', 'a']) color[channel] *= tint[channel]
  }
  const entry = assets?.resolve?.(att.path || att.__name || slot.attachmentName)
  const region = entry?.kind === 'region' ? entry.region : null
  const page = region && assets.pages.get(region.page)
  const mesh = att.type === 'mesh' || att.type === 'linkedmesh'
  const src = skeleton.computeWorldVertices(slot, att, deform)
  if (!src || (mesh && !att.triangles)) return null
  const vertices = new Float32Array(src)
  const uvs = new Float32Array(mesh ? att.uvs : [0, 1, 0, 0, 1, 0, 1, 1])
  for (let i = 0; i < uvs.length; i += 2) {
    let u = uvs[i], v = uvs[i + 1]
    if (region && page) {
      if (!mesh && region.originalWidth > 0 && region.originalHeight > 0) {
        u = (region.offsetX + u * region.width) / region.originalWidth
        v = (region.originalHeight - region.offsetY - region.height + v * region.height) / region.originalHeight
        vertices[i] = src[2] + (src[4] - src[2]) * u + (src[0] - src[2]) * v
        vertices[i + 1] = src[3] + (src[5] - src[3]) * u + (src[1] - src[3]) * v
      }
      const uv = regionUV(region, page.width, page.height, u, v)
      u = uv[0]; v = uv[1]
    }
    uvs[i] = u
    uvs[i + 1] = mesh && meshFlipV ? 1 - v : v
  }
  return {
    slot: slot.name, attachment: slot.attachmentName, texture: region?.page ?? entry?.name ?? null,
    kind: mesh ? 'mesh' : 'region', vertices, uvs, triangles: new Uint32Array(mesh ? att.triangles : [0, 1, 2, 2, 3, 0]),
    color, dark: slot.dark ? { ...slot.dark } : null, blend: slot.blend || 'normal', pma: !!page?.pma,
  }
}

// Intersect with each triangle of the concave mask using Sutherland–Hodgman.
function clipTriangles(draw, mask) {
  const vertices = [], uvs = [], triangles = []
  const point = (shape, i) => {
    const p = shape.triangles[i] * 2
    return [shape.vertices[p], shape.vertices[p + 1], shape.uvs?.[p], shape.uvs?.[p + 1]]
  }
  const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  const planes=[]
  for (let m = 0; m < mask.triangles.length; m += 3) {
    const tri=[0,1,2].map(i=>point(mask,m+i))
    const sign=Math.sign(cross(...tri))
    if(sign) planes.push({tri,sign})
  }
  for (let d=0;d<draw.triangles.length;d+=3) {
    const source=[0,1,2].map(i=>point(draw,d+i))
    let pieces=mask.inverse?[source]:[]
    for(const {tri,sign} of planes) {
      const kept=[]
      for(let poly of mask.inverse?pieces:[source]) {
        // Each outside fragment is final for this triangle, then the next
        // triangle is subtracted from the retained fragments.
        for(let e=0;e<3 && poly.length;e++) {
          const dist=p=>sign*cross(tri[e],tri[(e+1)%3],p)
          const inside=[],outside=[]
          let a=poly.at(-1),da=dist(a)
          for(const b of poly) {
            const db=dist(b)
            if(da*db<0) {
              const cut=a.map((v,i)=>v+(b[i]-v)*da/(da-db))
              inside.push(cut)
              outside.push(cut)
            }
            if(db>=0) inside.push(b)
            if(db<=0) outside.push(b)
            a=b;da=db
          }
          if(mask.inverse && outside.length>=3) kept.push(outside)
          poly=inside
        }
        if(!mask.inverse && poly.length>=3) kept.push(poly)
      }
      if(mask.inverse) pieces=kept
      else for(const part of kept) pieces.push(part)
    }
    for(const poly of pieces) {
      const base=vertices.length/2
      for(const [x,y,u,v] of poly){vertices.push(x,y);uvs.push(u,v)}
      for(let i=2;i<poly.length;i++) if(Math.abs(cross(poly[0],poly[i-1],poly[i]))>1e-10) triangles.push(base,base+i-1,base+i)
    }
  }
  draw.vertices = new Float32Array(vertices)
  draw.uvs = new Float32Array(uvs)
  draw.triangles = new Uint32Array(triangles)
}
