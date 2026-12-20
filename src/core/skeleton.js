// 骨匠 OSSA — 骨骼运行时（数据模型 = Spine JSON 结构）
// 支持：骨骼/插槽/皮肤/区域/网格/权重/变形/裁剪、IK/变换约束、动画采样
import { DEG, RAD, cosD, sinD, atan2D, clamp, lerp, normalizeAngle, parseColor, applyCurve, curveFn, locateKey } from './math.js'
import { animationDuration } from './spine.js'
import { sampleParticles } from './particles.js'
import { applyControls, applyDynamics, inputValues } from './motion.js'
import { mapTransform, applySlider, spineBezier } from './spine43.js'

export const TIMELINE_LABEL = {
  rotate: '旋转', translate: '平移', scale: '缩放', shear: '剪切',
  attachment: '附件', color: '颜色', twoColor: '双色', rgb: '颜色', rgb2: '双色', alpha: '透明度',
  translatex: '平移 X', translatey: '平移 Y', scalex: '缩放 X', scaley: '缩放 Y', shearx: '剪切 X', sheary: '剪切 Y', inherit: '继承',
  deform: '变形', drawOrder: '绘制顺序', events: '事件', ik: 'IK', transform: '变换',
}

// ------------------------------------------------------------------ 工具
export function boneParentIndex(doc) {
  const idx = new Map()
  doc.bones.forEach((b, i) => idx.set(b.name, i))
  return idx
}

function sortedKeys(keys) {
  return keys.slice().sort((a, b) => (a.time || 0) - (b.time || 0))
}

function keyTime(k) { return k.time == null ? 0 : k.time }

function keyed(keys, time) {
  // JSON decimal times and their SKEL float32 counterparts differ by a
  // fraction of one tick. Snap only to the very next matching key.
  if (!Array.isArray(keys) || !keys.length) return null
  const first=keyTime(keys[0])
  if (time<first && Math.fround(first)!==time) return null
  const loc=locateKey(keys,time)
  return loc.k1 && Math.fround(keyTime(loc.k1))===time ? locateKey(keys,keyTime(loc.k1)) : loc
}

function sampleValue({ k0, k1 }, channel, time, start, end, useSpine=true) {
  if (!k1) return start
  const span = keyTime(k1) - keyTime(k0)
  if (span <= 0) return start
  const progress = clamp((time - keyTime(k0)) / span, 0, 1)
  if (k0.curve === 'inverse-stepped') return progress > 0 ? end : start
  const handles = k0.curve == null ? k0.curveAbsolute?.[channel] : null
  if (Array.isArray(handles) && handles.length === 4) {
    if (useSpine) return spineBezier(time,keyTime(k0),keyTime(k1),start,end,handles)
    const [time1, value1, time2, value2] = handles
    // Cubic time and value are independent. The value can leave and return to
    // the same endpoint, which a normalized progress curve cannot represent.
    const t = curveFn((time1 - keyTime(k0)) / span, 1 / 3,
      (time2 - keyTime(k0)) / span, 2 / 3)(progress)
    const u = 1 - t
    return u ** 3 * start + 3 * u * u * t * value1 + 3 * u * t * t * value2 + t ** 3 * end
  }
  if (useSpine && Array.isArray(k0.curve) && k0.curve.length===4 && typeof k0.curve[0]==='number') {
    return lerp(start,end,spineBezier(progress,0,1,0,1,k0.curve))
  }
  return lerp(start, end, applyCurve(k0, channel, progress))
}

// resetPose already supplied the setup values. Empty tracks need no work.
// Locate a combined key once, retaining separate time curves and split-axis priority.
function axisValue(pair, split, channel, prop, fallback, t) {
  const loc = split ? keyed(split, t) : pair
  if (!loc) return fallback
  const key = split ? 'value' : prop
  return sampleValue(loc, split ? 0 : channel, t, loc.k0[key] ?? fallback, loc.k1?.[key] ?? fallback)
}
function applyAxes(bone, t, x, y, combined, splitX, splitY, scale) {
  const keys = keyed(combined, t), fallback = scale ? 1 : 0
  const dx = axisValue(keys, splitX, 0, 'x', fallback, t)
  const dy = axisValue(keys, splitY, 1, 'y', fallback, t)
  bone.pose[x] = scale ? bone.setup[x] * dx : bone.setup[x] + dx
  bone.pose[y] = scale ? bone.setup[y] * dy : bone.setup[y] + dy
}

function sampleFields(keys, time, fields) {
  const key = keyed(keys, time)
  if (!key) return null
  return fields.map((read, channel) => sampleValue(key, channel, time, read(key.k0), read(key.k1 || key.k0)))
}

const fields = ['r', 'g', 'b', 'a']
const modernTransform = [
  (k) => k.mixRotate ?? k.rotateMix ?? 1,
  (k) => k.mixX ?? k.translateMix ?? 1,
  (k) => k.mixY ?? k.mixX ?? k.translateMix ?? 1,
  (k) => k.mixScaleX ?? k.scaleMix ?? 1,
  (k) => k.mixScaleY ?? k.mixScaleX ?? k.scaleMix ?? 1,
  (k) => k.mixShearY ?? k.shearMix ?? 1,
]
const modernPath = modernTransform.slice(0, 3)

function sampleSlotColor(slot, keys, time, light, dark, alpha) {
  const key = keyed(keys, time)
  if (!key) return
  const firstLight = parseColor(key.k0[light] || 'ffffffff')
  const lastLight = key.k1 ? parseColor(key.k1[light] || 'ffffffff') : firstLight
  const lightChannels = alpha ? 4 : 3
  for (let i = 0; i < lightChannels; i++) {
    const field = fields[i]
    slot.color[field] = sampleValue(key, i, time, firstLight[field], lastLight[field])
  }
  if (dark) {
    const firstDark = parseColor(key.k0[dark] || '000000')
    const lastDark = key.k1 ? parseColor(key.k1[dark] || '000000') : firstDark
    slot.dark = { r: 0, g: 0, b: 0, a: 1 }
    for (let i = 0; i < 3; i++) {
      const field = fields[i]
      slot.dark[field] = sampleValue(key, lightChannels + i, time, firstDark[field], lastDark[field])
    }
  }
}

function sequenceIndex(sequence, key, time) {
  const count = sequence.count
  if (!key) return clamp(sequence.setup ?? 0, 0, count - 1)
  const index = key.index ?? 0
  const elapsed = key.delay > 0 ? Math.floor((time - keyTime(key)) / key.delay + 1e-6) : 0
  const next = index + elapsed
  const cycle = (frame, length) => ((frame % length) + length) % length
  const bounce = (frame) => {
    if (count < 2) return 0
    const period = 2 * count - 2
    const n = cycle(frame, period)
    return n < count ? n : period - n
  }
  switch (String(key.mode).toLowerCase()) {
    case 'once': return clamp(next, 0, count - 1)
    case 'loop': return cycle(next, count)
    case 'pingpong': return bounce(next)
    case 'oncereverse': return count - 1 - clamp(next, 0, count - 1)
    case 'loopreverse': return count - 1 - cycle(next, count)
    case 'pingpongreverse': return count - 1 - bounce(next)
    default: return clamp(index, 0, count - 1)
  }
}

// ------------------------------------------------------------------ Skeleton
export class Skeleton {
  constructor(doc) {
    this.doc = doc
    this.build()
  }

  build() {
    const doc = this.doc
    const bones = []
    const byName = new Map()
    for (const bd of doc.bones || []) {
      const b = {
        index: bones.length,
        name: bd.name,
        parentIndex: -1,
        parent: null,
        children: [],
        length: bd.length || 0,
        transform: String(bd.inherit || bd.transform || 'normal').toLowerCase(),
        skinRequired: !!bd.skin,
        data: bd,
        setup: {
          x: bd.x || 0, y: bd.y || 0, rotation: bd.rotation || 0,
          scaleX: bd.scaleX == null ? 1 : bd.scaleX,
          scaleY: bd.scaleY == null ? 1 : bd.scaleY,
          shearX: bd.shearX || 0, shearY: bd.shearY || 0,
        },
        pose: null,
        world: { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, rot: 0 },
        ax: 0, ay: 0, arot: 0, asx: 1, asy: 1, ashx: 0, ashy: 0,
      }
      bones.push(b)
      byName.set(bd.name, b)
    }
    for (const b of bones) {
      const bd = b.data
      if (bd.parent != null) {
        const p = byName.get(bd.parent)
        if (p) { b.parent = p; b.parentIndex = p.index; p.children.push(b.index) }
        else console.warn('缺少父骨骼', bd.parent)
      }
    }
    this.bones = bones
    this.boneByName = byName
    // 拓扑序（父在前），用于世界变换；不改变骨骼数组下标（权重按原下标引用）
    this.updateOrder = []
    const pending=bones.filter(b=>!b.parent).reverse()
    while (pending.length) {
      const b=pending.pop()
      b.depth=b.parent ? b.parent.depth+1 : 0
      this.updateOrder.push(b.index)
      for (let i=b.children.length-1;i>=0;i--) pending.push(bones[b.children[i]])
    }
    if (this.updateOrder.length!==bones.length) {
      const error=new Error('骨骼父子引用形成循环，无法求值 '+bones.find(b=>b.depth==null)?.name)
      error.code='BONE_CYCLE'
      throw error
    }
    this.computeSetupWorld()

    // 插槽
    this.slots = (doc.slots || []).map((sd, i) => {
      const bone = byName.get(sd.bone)
      return {
        index: i, name: sd.name, boneIndex: bone ? bone.index : -1, bone,
        data: sd,
        setupColor: parseColor(sd.color || 'ffffffff'),
        color: parseColor(sd.color || 'ffffffff'),
        dark: sd.dark ? parseColor(sd.dark) : null,
        attachmentName: sd.attachment || null,
        blend: sd.blend || 'normal',
        deform: null,
      }
    })
    this.slotByName = new Map(this.slots.map((s) => [s.name, s]))
    this.setupDrawOrder = this.slots.map((s) => s.index)
    this.drawOrder = this.setupDrawOrder.slice()

    // 约束
    this.iks = (doc.ik || []).map((c, i) => ({
      kind: 'ik', index: i, name: c.name, data: c,
      order: c.order || 0,
      bones: (c.bones || []).map((n) => byName.get(n)).filter(Boolean),
      target: byName.get(c.target),
      mix: c.mix == null ? 1 : c.mix,
      softness: c.softness || 0,
      bendPositive: c.bendPositive !== false,
      compress: !!c.compress, stretch: !!c.stretch, uniform: !!c.uniform,
    }))
    this.transforms = (doc.transform || []).map((c, i) => ({
      kind: 'transform', index: i, name: c.name, data: c, order: c.order || 0,
      bones: (c.bones || []).map((n) => byName.get(n)).filter(Boolean),
      target: byName.get(c.target),
      local: !!c.local, relative: !!c.relative,
      offsetRotation: c.rotation || 0, offsetX: c.x || 0, offsetY: c.y || 0,
      offsetScaleX: c.scaleX || 0, offsetScaleY: c.scaleY || 0, offsetShearY: c.shearY || 0,
      rotateMix: modernTransform[0](c),
      translateMix: modernTransform[1](c), translateMixY: modernTransform[2](c),
      scaleMix: modernTransform[3](c), scaleMixY: modernTransform[4](c),
      shearMix: modernTransform[5](c),
    }))
    this.paths = (doc.path || []).map((c, i) => ({
      kind: 'path', index: i, name: c.name, data: c, order: c.order || 0,
      bones: (c.bones || []).map((n) => byName.get(n)).filter(Boolean),
      target: this.slotByName.get(c.target),
      positionMode: c.positionMode || 'percent', spacingMode: c.spacingMode || 'length',
      rotateMode: c.rotateMode || 'tangent', offsetRotation: c.rotation || 0,
      position: c.position || 0, spacing: c.spacing || 0,
      rotateMix: modernPath[0](c),
      translateMix: modernPath[1](c), translateMixY: modernPath[2](c),
    }))
    this.sliders = (doc.slider || []).map((c,index)=>({
      kind:'slider', index, data:c, name:c.name, order:c.order || 0, bones:[], target:byName.get(c.bone),
      mix:c.mix ?? 1, time:c.time ?? 0,
    }))
    this.sliderByName = new Map(this.sliders.map(c=>[c.name,c]))
    this.constraints = [...this.iks, ...this.transforms, ...this.paths, ...this.sliders]
      .map((c, i) => { c.globalIndex = i; return c })
      .sort((a, b) => a.order - b.order || a.globalIndex - b.globalIndex)
    // 约束的 setup 值：每帧采样前必须还原，否则上一个动画的时间轴值会残留到下一个动画
    for (const c of this.constraints) {
      c.setup = {
        mix: c.mix, softness: c.softness, bendPositive: c.bendPositive,
        compress: c.compress, stretch: c.stretch, uniform: c.uniform,
        rotateMix: c.rotateMix, translateMix: c.translateMix, translateMixY: c.translateMixY,
        scaleMix: c.scaleMix, scaleMixY: c.scaleMixY, shearMix: c.shearMix,
        position: c.position, spacing: c.spacing, time:c.time,
      }
    }
    this.ikByName = new Map(this.iks.map((c) => [c.name, c]))
    this.transformByName = new Map(this.transforms.map((c) => [c.name, c]))
    this.pathByName = new Map(this.paths.map((c) => [c.name, c]))

    // 皮肤
    this.skins = new Map()
    this.skinOrder = []
    this.skinMembership = new Map()
    for (const sk of doc.skins || []) {
      const m = new Map()
      for (const [slotName, atts] of Object.entries(sk.attachments || {})) m.set(slotName, atts)
      this.skins.set(sk.name, m)
      this.skinOrder.push(sk.name)
      this.skinMembership.set(sk.name, {
        bones: new Set(sk.bones || []), ik: new Set(sk.ik || []),
        transform: new Set(sk.transform || []), path: new Set(sk.path || []), physics: new Set(sk.physics || []),
        slider: new Set(sk.slider || []),
      })
    }
    if (!this.skins.has('default')) { this.skins.set('default', new Map()); this.skinOrder.unshift('default') }
    this.defaultSkin = this.skins.get('default')

    this.animations = doc.animations || {}
    this.animNames = Object.keys(this.animations)
    this.setupWidth = (doc.skeleton && doc.skeleton.width) || 300
    this.setupHeight = (doc.skeleton && doc.skeleton.height) || 300
    this.fps = (doc.skeleton && doc.skeleton.fps) || 30

    this.time = 0
    this.animName = this.animNames[0] || null
    this.attachmentCache = new Map()
    this.attachmentSource = new WeakMap()
    this.setSkinLayers(['default'])
    this.resetPose()
  }

  get activeSkin() { return this.skinLayers.at(-1) }

  set activeSkin(name) { this.setSkinLayers([name]) }

  setSkinLayers(names) {
    this.skinLayers = [...new Set((names || []).filter((name) => this.skins.has(name)))]
    if (!this.skinLayers.length) this.skinLayers = ['default']
    this.skinLookupOrder = [...new Set([...this.skinLayers].reverse().concat('default'))]
    const membership = { bones: new Set(), ik: new Set(), transform: new Set(), path: new Set(), physics: new Set(), slider:new Set() }
    for (const name of this.skinLayers) {
      const selected = this.skinMembership.get(name)
      if (!selected) continue
      for (const kind of Object.keys(membership)) for (const item of selected[kind]) membership[kind].add(item)
    }
    this.activeSkinMembership = membership
    this.attachmentCache.clear()
  }

  animDuration(name) {
    const a = this.animations[name || this.animName]
    return a ? animationDuration(a) : 0
  }

  /** setup 姿态的世界矩阵（权重绘制 / 顶点编辑用） */
  computeSetupWorld() {
    this.setupWorldByIndex = new Map()
    for (const i of this.updateOrder) {
      const b = this.bones[i]
      const p = b.parent
      const s = b.setup
      const rotX = s.rotation + s.shearX
      const rotY = s.rotation + 90 + s.shearY
      const la = cosD(rotX) * s.scaleX
      const lb = cosD(rotY) * s.scaleY
      const lc = sinD(rotX) * s.scaleX
      const ld = sinD(rotY) * s.scaleY
      let a = la, bb = lb, c = lc, d = ld, x = s.x, y = s.y
      if (p) {
        const q = this.setupWorldByIndex.get(p.index)
        a = q.a * la + q.b * lc
        bb = q.a * lb + q.b * ld
        c = q.c * la + q.d * lc
        d = q.c * lb + q.d * ld
        x = q.a * s.x + q.b * s.y + q.x
        y = q.c * s.x + q.d * s.y + q.y
      }
      const m = { a, b: bb, c, d, x, y }
      this.setupWorldByIndex.set(b.index, m)
      b.setupWorld = m
    }
  }

  // ---------------------------------------------------------------- pose
  resetPose(update = true) {
    const skinBones = this.activeSkinMembership.bones
    for (const index of this.updateOrder) {
      const b = this.bones[index]
      const p = b.setup
      b.pose = { x:p.x, y:p.y, rotation:p.rotation, scaleX:p.scaleX, scaleY:p.scaleY,
        shearX:p.shearX, shearY:p.shearY, inherit:b.transform }
      b.active = b.parent?.active !== false && (!b.skinRequired || skinBones.has(b.name))
    }
    if (skinBones.size) {
      for (const name of skinBones) for (let bone = this.boneByName.get(name); bone; bone = bone.parent) bone.active = true
      for (const index of this.updateOrder) {
        const b = this.bones[index]
        if (!b.skinRequired && b.parent?.active !== false) b.active = true
      }
    }
    for (const s of this.slots) {
      s.color = { ...s.setupColor }
      s.dark = s.data.dark ? parseColor(s.data.dark) : null
      s.deform = null
      s.sequenceFrame = null
      s.attachmentName = s.data.attachment || null
    }
    for (const c of this.constraints) if (c.setup) Object.assign(c, c.setup)
    this.drawOrder = this.setupDrawOrder.slice()
    if (update) this.updateWorldTransform()
  }

  updateBoneWorld(b) {
    const p = b.parent
    const pose = b.pose
    const rotX = pose.rotation + pose.shearX
    const rotY = pose.rotation + 90 + pose.shearY
    const la = cosD(rotX) * pose.scaleX
    const lb = cosD(rotY) * pose.scaleY
    const lc = sinD(rotX) * pose.scaleX
    const ld = sinD(rotY) * pose.scaleY
    if (!p) {
      b.world.a = la; b.world.b = lb; b.world.c = lc; b.world.d = ld
      b.world.x = pose.x; b.world.y = pose.y
      b.world.rot = rotX
    } else {
      const pa = p.world.a, pb = p.world.b, pc = p.world.c, pd = p.world.d
      b.world.x = pa * pose.x + pb * pose.y + p.world.x
      b.world.y = pc * pose.x + pd * pose.y + p.world.y
      b.world.rot = p.world.rot + rotX
      const inherit = pose.inherit || b.transform
      switch (inherit) {
        case 'onlytranslation':
          b.world.a = la; b.world.b = lb; b.world.c = lc; b.world.d = ld
          b.world.rot = rotX
          break
        case 'norotationorreflection': {
          const sx = Math.hypot(pa, pc)
          const heading = sx > 1e-8 ? Math.atan2(pc, pa) : Math.atan2(-pb, pd)
          const sy = sx > 1e-8 ? Math.abs(pa * pd - pb * pc) / sx : Math.hypot(pb, pd)
          const co = Math.cos(heading), si = Math.sin(heading)
          const xx = sx * co * co + sy * si * si
          const xy = (sx - sy) * si * co
          const yy = sx * si * si + sy * co * co
          b.world.a = xx * la + xy * lc; b.world.b = xx * lb + xy * ld
          b.world.c = xy * la + yy * lc; b.world.d = xy * lb + yy * ld
          break
        }
        case 'noscale':
        case 'noscaleorreflection': {
          const cos = cosD(pose.rotation), sin = sinD(pose.rotation)
          const x = pa * cos + pb * sin, y = pc * cos + pd * sin
          const length = Math.hypot(x, y)
          const ax = length > 1e-8 ? x / length : cos
          const ay = length > 1e-8 ? y / length : sin
          const sign = inherit === 'noscale' && pa * pd - pb * pc < 0 ? -1 : 1
          const bx = -ay * sign, by = ax * sign
          b.world.a = (ax * cosD(pose.shearX) + bx * sinD(pose.shearX)) * pose.scaleX
          b.world.b = (ax * cosD(pose.shearY + 90) + bx * sinD(pose.shearY + 90)) * pose.scaleY
          b.world.c = (ay * cosD(pose.shearX) + by * sinD(pose.shearX)) * pose.scaleX
          b.world.d = (ay * cosD(pose.shearY + 90) + by * sinD(pose.shearY + 90)) * pose.scaleY
          break
        }
        default:
          b.world.a = pa * la + pb * lc; b.world.b = pa * lb + pb * ld
          b.world.c = pc * la + pd * lc; b.world.d = pc * lb + pd * ld
      }
      b.world.rot = atan2D(b.world.c, b.world.a)
    }
    // applied transform（近似分解，供 IK 使用）
    if (!p) {
      b.ax = pose.x; b.ay = pose.y; b.arot = pose.rotation
      b.asx = pose.scaleX; b.asy = pose.scaleY; b.ashx = pose.shearX; b.ashy = pose.shearY
    } else {
      const pa = p.world.a, pb = p.world.b, pc = p.world.c, pd = p.world.d
      const id = 1 / (pa * pd - pb * pc || 1)
      const dx = b.world.x - p.world.x, dy = b.world.y - p.world.y
      b.ax = (dx * pd - dy * pb) * id
      b.ay = (dy * pa - dx * pc) * id
      b.arot = pose.rotation; b.asx = pose.scaleX; b.asy = pose.scaleY
      b.ashx = pose.shearX; b.ashy = pose.shearY
    }
  }

  updateWorldTransform() {
    // 约束会回写 bone.pose（IK 会直接改旋转/缩放）。同一帧里 updateWorldTransform 可能被调用多次
    // （重建、刷新、导出），若把回写结果留在 pose 上，下一次就会在「已约束」的值上再算一遍，越刷越偏。
    // 做法：入场先存一份 pose，约束求解完再把 pose 还原，只把世界矩阵留给渲染。
    const saved = this.constraints.length ? this.bones.map((b) => ({ ...b.pose })) : null
    for (const i of this.updateOrder) this.updateBoneWorld(this.bones[i])
    const membership = this.activeSkinMembership
    for (const c of this.constraints) {
      if (c.data.skin && !membership[c.kind].has(c.name)) continue
      if (c.target?.active === false || c.target?.bone?.active === false || c.bones.some((bone) => !bone.active)) continue
      if (c.kind === 'ik') this.applyIk(c)
      else if (c.kind === 'transform') c.data.properties ? mapTransform(this,c) : this.applyTransform(c)
      else if (c.kind === 'slider') applySlider(this,c)
      else if (c.kind === 'path') this.applyPath(c)
    }
    if (this.constraints.length) {
      for (let i = 0; i < this.bones.length; i++) Object.assign(this.bones[i].pose, saved[i])
    }
  }

  updateSubtree(bone) {
    const stack = [bone.index]
    while (stack.length) {
      const i = stack.pop()
      const b = this.bones[i]
      this.updateBoneWorld(b)
      for (const c of b.children) stack.push(c)
    }
  }

  /**
   * 多动画混合（预览用）：每层先完整采样，再按 alpha 从 setup 逐层混合。
   * 骨骼：位置/缩放/剪切线性插值，角度走最短路径；插槽颜色插值；
   * 附件 / 变形 / 绘制顺序由 alpha ≥ 0.5 的最上层决定。
   */
  applyAnimationLayers(layers) {
    const active = layers.filter(l => l && (l.alpha ?? 1) > 0 && Object.hasOwn(this.animations, l.name))
    if (active.length === 1 && (active[0].alpha ?? 1) >= 1) {
      return this.applyAnimationAtTime(active[0].name, active[0].time || 0)
    }
    const snaps = []
    for (const l of active) {
      this.applyAnimationAtTime(l.name, l.time || 0, false)
      snaps.push({
        alpha: clamp(l.alpha == null ? 1 : l.alpha, 0, 1),
        bones: this.bones.map((b) => ({ ...b.pose })),
        slots: this.slots.map((s) => ({
          color: { ...s.color }, dark: s.dark ? { ...s.dark } : null,
          attachmentName: s.attachmentName, sequenceFrame: s.sequenceFrame,
          deform: s.deform ? { attName: s.deform.attName, data: s.deform.data } : null,
        })),
        drawOrder: this.drawOrder.slice(),
      })
    }
    if (!snaps.length) { this.resetPose(); return }
    this.resetPose()
    for (const s of snaps) {
      const a = s.alpha
      if (a <= 0) continue
      for (let i = 0; i < this.bones.length; i++) {
        const p = this.bones[i].pose
        const q = s.bones[i]
        p.x = lerp(p.x, q.x, a)
        p.y = lerp(p.y, q.y, a)
        let d = q.rotation - p.rotation
        d = ((d + 180) % 360 + 360) % 360 - 180
        p.rotation += d * a
        p.scaleX = lerp(p.scaleX, q.scaleX, a)
        p.scaleY = lerp(p.scaleY, q.scaleY, a)
        p.shearX = lerp(p.shearX, q.shearX, a)
        p.shearY = lerp(p.shearY, q.shearY, a)
        if (a >= 0.5) p.inherit = q.inherit
      }
      for (let i = 0; i < this.slots.length; i++) {
        const slot = this.slots[i]
        const q = s.slots[i]
        slot.color.r = lerp(slot.color.r, q.color.r, a)
        slot.color.g = lerp(slot.color.g, q.color.g, a)
        slot.color.b = lerp(slot.color.b, q.color.b, a)
        slot.color.a = lerp(slot.color.a, q.color.a, a)
        if (a >= 0.5) {
          slot.attachmentName = q.attachmentName
          slot.deform = q.deform
          slot.dark = q.dark
          slot.sequenceFrame = q.sequenceFrame
        }
      }
      if (a >= 0.5) this.drawOrder = s.drawOrder.slice()
    }
    this.updateWorldTransform()
    applyDynamics(this, this.animName, this.time, sampleMulti)
  }

  // ---------------------------------------------------------------- 约束
  applyIk(c) {
    if (!c.target || !c.bones.length) return
    const alpha = c.mix
    if (alpha <= 0) return
    const tx = c.target.world.x, ty = c.target.world.y
    if (c.bones.length === 1) {
      const b = c.bones[0]
      const { pose } = b
      const inherit = pose.inherit || b.transform
      const inheritedAxes = b.parent && inherit === 'normal'
      const usePoseAxis = inheritedAxes || !b.parent || inherit === 'onlytranslation'
      let dx = tx - b.world.x
      let dy = ty - b.world.y
      if (inheritedAxes) {
        // The bone rotates and measures reach in its parent's coordinates.
        // Invert the whole parent matrix to account for scale, shear and reflection.
        const local = this.parentWorldToLocal(b, tx, ty)
        dx = local.x - pose.x
        dy = local.y - pose.y
      }
      const axis = usePoseAxis ? pose.rotation + pose.shearX : b.world.rot
      const rotation = usePoseAxis ? pose.rotation : pose.rotation - pose.shearX
      let delta = atan2D(dy, dx) - axis
      if (b.pose.scaleX < 0) delta += 180
      pose.rotation = rotation + normalizeAngle(delta) * alpha
      if (c.compress || c.stretch) {
        const distance = Math.hypot(dx, dy)
        const reach = b.length * Math.abs(pose.scaleX)
        if (reach > 0 && ((c.compress && distance < reach) || (c.stretch && distance > reach))) {
          const scale = 1 + (distance / reach - 1) * alpha
          pose.scaleX *= scale
          if (c.uniform) pose.scaleY *= scale
          else if (c.data.scaleY === 'volume' && scale>1e-6) pose.scaleY /= scale
        }
      }
      this.updateSubtree(b)
      return
    }
    const b1 = c.bones[0]
    const b2 = c.bones[1]
    if (/^4\.3\b/.test(this.doc.skeleton?.spine) && b2.parent===b1 && b1.pose.inherit==='normal' && b2.pose.inherit==='normal' &&
        b2.length>1e-5 && Math.abs(b2.pose.x)>1e-5 && b1.pose.scaleX>0 && b1.pose.scaleY>0 && b2.pose.scaleX>0) {
      // Solve in the chain parent's plane. For anisotropic scaling the tip
      // describes an ellipse. Solve for cos(elbow) and keep the nearest
      // feasible flexion when the target lies outside the reach envelope.
      const pt=this.parentWorldToLocal(b1,tx,ty)
      const dx=pt.x-b1.pose.x, dy=pt.y-b1.pose.y
      const sx=b1.pose.scaleX, sy=b1.pose.scaleY, l=b2.length*b2.pose.scaleX
      const firstX=b2.pose.x*sx, firstY=Math.abs(sx-sy)>1e-4 || c.stretch ? 0 : b2.pose.y*sy
      const first=Math.hypot(firstX,firstY), angle=Math.atan2(firstY,firstX)
      const rx=l*sx, ry=l*sy
      let distance=Math.hypot(dx,dy)
      const fade=Math.max(0,c.softness)*sx*(1+b2.pose.scaleX)/2
      if (fade>0 && distance>first+rx-fade) {
        const progress=clamp((distance-first-rx+fade)/(2*fade),0,1)
        distance=first+rx-fade*(1-progress)**2
      }
      if (distance>first+rx && c.stretch) {
        const multiplier=lerp(1,distance/(first+rx),alpha)
        b1.pose.scaleX*=multiplier
        if (c.uniform) b1.pose.scaleY*=multiplier
        else if (c.data.scaleY==='volume') b1.pose.scaleY/=multiplier
      }
      const a=rx*rx-ry*ry,b=first*rx,k=first**2+ry**2-distance**2
      const discriminant=b*b-a*k
      const cos=clamp(discriminant<0 ? -b/a : -k/(b+Math.sqrt(discriminant)), -1,1)
      const elbow=Math.acos(cos)*(c.bendPositive ? 1 : -1)
      const upper=Math.atan2(dy,dx)-Math.atan2(ry*Math.sin(elbow),first+rx*cos)-angle
      b1.pose.rotation+=normalizeAngle(upper*RAD-b1.pose.rotation)*alpha
      b2.pose.rotation+=normalizeAngle((elbow+angle)*RAD-b2.pose.shearX-b2.pose.rotation)*alpha
      if (!firstY) b2.pose.y=0
      this.updateSubtree(b1)
      return
    }
    const p1x = b1.world.x, p1y = b1.world.y
    const p2x = b2.world.x, p2y = b2.world.y
    let l1 = Math.hypot(p2x - p1x, p2y - p1y)
    let l2 = b2.length * Math.abs(b2.pose.scaleX) * (Math.abs(b1.pose.scaleX) || 1)
    if (l2 <= 1e-5) l2 = Math.hypot(p2x - p1x, p2y - p1y) * 0.5
    if (l1 <= 1e-5) l1 = 1e-5
    const bend = c.bendPositive ? 1 : -1
    let dx = tx - p1x, dy = ty - p1y
    let d = Math.hypot(dx, dy)
    let stretchScale = 1
    if (d > l1 + l2) {
      if (c.stretch) {
        stretchScale = d / (l1 + l2)
        if (c.uniform) { b1.pose.scaleX *= 1 + (stretchScale - 1) * alpha; b1.pose.scaleY *= 1 + (stretchScale - 1) * alpha }
        else {
          const ratio = 1 + (stretchScale - 1)*alpha
          b1.pose.scaleX *= ratio
          if (c.data.scaleY === 'volume') b1.pose.scaleY /= ratio
        }
      }
      d = Math.min(d, l1 + l2) - 1e-4
    } else if (d < Math.abs(l1 - l2)) d = Math.abs(l1 - l2) + 1e-4
    if (d <= 1e-4) return
    const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1)
    const a1 = Math.acos(cosA)
    const targetAngle = Math.atan2(dy, dx)
    const base1 = b1.pose.rotation - b1.pose.shearX
    const base2 = b2.pose.rotation - b2.pose.shearX
    // 让骨骼朝向目标：父级世界角 + (targetAngle - bend*a1)
    const want1 = targetAngle - bend * a1
    let delta1 = ((want1 * RAD - b1.world.rot + 180) % 360 + 360) % 360 - 180
    const parentRot1 = b1.parent ? b1.parent.world.rot : 0
    b1.pose.rotation = base1 + delta1 * alpha
    this.updateSubtree(b1)
    // 第二根骨骼指向目标
    const ang2 = Math.atan2(ty - b2.world.y, tx - b2.world.x) * RAD
    let delta2 = ang2 - b2.world.rot
    delta2 = ((delta2 + 180) % 360 + 360) % 360 - 180
    b2.pose.rotation = base2 + delta2 * alpha
    this.updateSubtree(b2)
    void parentRot1
  }

  // ---------------------------------------------------------------- 路径约束
  /**
   * 路径数据自检：
   *  - spine：闭合、点数 = 3×曲线数（Spine 运行时的精确布局）
   *  - polyline：其它情况但点数 ≥ 2，按逐点折线近似（能摆骨，非精确曲线）
   *  - null：数据不足
   */
  pathInfo(att) {
    if (!att || att.type !== 'path') return null
    const vc = att.vertexCount || (att.vertices || []).length / 2
    const curves = (att.lengths || []).length
    if (vc < 2) return null
    if (att.closed && curves && vc === curves * 3) {
      return { mode: 'spine', verticesLength: vc * 2, curveCount: curves, vc }
    }
    if (!att.closed && curves > 1 && vc === curves * 3 && /^4\./.test(this.doc.skeleton?.spine || '')) {
      return { mode: 'spine-open', verticesLength: vc * 2, curveCount: curves - 1, vc }
    }
    return { mode: 'polyline', vc, curves, reason: att.closed ? `闭合路径点数 ${vc} ≠ 3×${curves}` : `开放路径（${vc} 点 / ${curves} 段）按折线近似` }
  }

  /** 路径点数的可读描述（给 UI 用） */
  pathStatus(att, translate) {
    const info = this.pathInfo(att)
    const t = translate || ((key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name]))
    if (!info) return { ok: false, text: t('点数不足，无法作为路径') }
    const points = info.vc
    if (info.mode === 'spine') {
      return { ok: true, text: t('精确求解（闭合，{points} 点 / {curves} 段）', { points, curves: info.curveCount }) }
    }
    if (info.mode === 'spine-open') {
      return { ok: true, text: t('贝塞尔路径（{points} 点 / {curves} 段）', { points, curves: info.curveCount }) }
    }
    const curves = info.curves
    return {
      ok: true,
      text: t('折线近似（{points} 点 / {curves} 段）', { points, curves }),
      reason: t(att.closed ? '闭合路径点数 {points} ≠ 3×{curves}' : '开放路径（{points} 点 / {curves} 段）按折线近似', { points, curves }),
    }
  }

  /** 按 float 区间取 path 顶点的世界坐标（兼容加权） */
  computePathVertices(slot, att, start, count, out, offset, stride) {
    const verts = att.vertices || []
    const deform = slot.deform?.attName === slot.attachmentName ? slot.deform.data : null
    if (!att.bones) {
      const b = slot.bone.world
      for (let v = start, w = offset; w < offset + (count >> 1) * stride; v += 2, w += stride) {
        const x = (verts[v] || 0) + (deform?.[v] || 0)
        const y = (verts[v + 1] || 0) + (deform?.[v + 1] || 0)
        out[w] = b.a * x + b.b * y + b.x
        out[w + 1] = b.c * x + b.d * y + b.y
      }
      return
    }
    let bi = 0, vi = 0
    let skip = 0
    while (skip < start / 2) { const n = att.bones[bi++]; bi += n; vi += n * 3; skip++ }
    let w = offset
    for (let k = start / 2; k < (start + count) / 2; k++) {
      const n = att.bones[bi++]
      let wx = 0, wy = 0
      for (let j = 0; j < n; j++) {
        const bone = this.bones[att.bones[bi++]]
        const delta = vi * 2 / 3
        const x = verts[vi] + (deform?.[delta] || 0)
        const y = verts[vi + 1] + (deform?.[delta + 1] || 0)
        const wt = verts[vi + 2]
        vi += 3
        if (!bone) continue
        wx += (bone.world.a * x + bone.world.b * y + bone.world.x) * wt
        wy += (bone.world.c * x + bone.world.d * y + bone.world.y) * wt
      }
      out[w] = wx; out[w + 1] = wy
      w += stride
    }
  }

  applyPath(c) {
    const slot = c.target
    if (!slot) return
    const att = this.currentAttachment(slot)
    const info = this.pathInfo(att)
    if (!info) return
    if (c.rotateMix <= 0 && c.translateMix <= 0 && c.translateMixY <= 0) return
    const bones = c.bones
    if (!bones.length) return
    const data = c.data
    // 数据自检：3.8 语料里有 spacingMode=percent 但 spacing=6 的写法（6 其实是长度单位）。
    // percent 语义下 spacing 应在 0..1，超出即按长度处理。
    let spacingMode = data.spacingMode || 'length'
    let positionMode = data.positionMode || 'percent'
    const modern=/^4\./.test(this.doc.skeleton?.spine)
    if (!modern && spacingMode === 'percent' && Math.abs(c.spacing) > 1) spacingMode = 'length'
    if (!modern && positionMode === 'percent' && Math.abs(c.position) > 1) positionMode = 'fixed'
    const percentSpacing = spacingMode === 'percent'
    const tangents = (data.rotateMode || 'tangent') === 'tangent'
    const scaleMode = (data.rotateMode || 'tangent').toLowerCase() === 'chainscale'
    const lengthSpacing = spacingMode === 'length'
    const boneCount = bones.length
    const spacesCount = tangents ? boneCount : boneCount + 1
    const spaces = new Array(spacesCount).fill(0)
    const lengths = new Array(boneCount).fill(0)
    const spacing = c.spacing || 0
    if (scaleMode || !percentSpacing) {
      for (let i = 0, n = spacesCount - 1; i < n; i++) {
        const bone = bones[i]
        const setupLength = bone.length
        if (setupLength < 1e-5) { spaces[i + 1] = 0; continue }
        const x = setupLength * bone.world.a
        const y = setupLength * bone.world.c
        const len = Math.hypot(x, y)
        lengths[i] = len
        spaces[i + 1] = percentSpacing ? spacing : (lengthSpacing ? setupLength + spacing : spacing) * (len / setupLength)
      }
    } else {
      for (let i = 1; i < spacesCount; i++) spaces[i] = spacing
    }
    const pos = info.mode !== 'polyline'
      ? this.computePathPositions(slot, att, info, spaces, spacesCount, tangents, positionMode === 'percent', percentSpacing, c.position || 0)
      : this.computePolylinePositions(slot, att, info, spaces, spacesCount, tangents, positionMode === 'percent', percentSpacing, c.position || 0)
    if (!pos) return
    if (modern) {
      // All constrained bones start from the *same* unconstrained world pose.
      // Re-solving descendants inside the loop would compound scale on chains.
      const anchors=new Set(bones.map(b=>b.index))
      const handed=slot.bone.world.a*slot.bone.world.d-slot.bone.world.c*slot.bone.world.b<0 ? -1 : 1
      let x=pos[0],y=pos[1]
      for (let i=0;i<boneCount;i++) {
        const idx=i*3, bone=bones[i], w=bone.world
        const dx=pos[idx+3]-x,dy=pos[idx+4]-y
        w.x=lerp(w.x,x,c.translateMix)
        w.y=lerp(w.y,y,c.translateMixY)
        x=pos[idx+3]
        y=pos[idx+4]
        const direction=tangents ? pos[idx+2] : (spaces[i+1]===0 ? pos[idx+5] : Math.atan2(dy,dx))
        // A collapsed X axis has no heading. Use the remaining basis and
        // float32 angular precision to select the correct mirrored half-turn.
        const collapsed = w.a===0 && w.c===0 && (w.b!==0 || w.d!==0)
        const reference = collapsed ? (Math.abs(Math.fround(Math.atan2(-w.b,w.d)))>=Math.PI/2 ? 180 : 0) : w.rot
        const delta=normalizeAngle(direction*RAD+(data.rotation||0)*handed-reference)
        if (!scaleMode && !tangents && !data.rotation) {
          const length=bone.length*Math.hypot(w.a,w.c)
          x+=(length*Math.cos(direction)-dx)*c.rotateMix
          y+=(length*Math.sin(direction)-dy)*c.rotateMix
        }
        const turn=delta*c.rotateMix
        const co=cosD(turn),si=sinD(turn)
        const {a,b,c:cy,d}=w
        const factor=scaleMode && lengths[i]>1e-7 ? lerp(1,Math.hypot(dx,dy)/lengths[i],c.rotateMix) : 1
        w.a=(a*co-cy*si)*factor
        w.c=(a*si+cy*co)*factor
        w.b=b*co-d*si
        w.d=b*si+d*co
        w.rot=atan2D(w.c,w.a)
      }
      for(const index of this.updateOrder) {
        const b=this.bones[index]
        if(!anchors.has(index) && anchors.has(b.parentIndex)) {
          this.updateBoneWorld(b)
          anchors.add(index)
        }
      }
      return
    }
    let boneX = pos[0], boneY = pos[1]
    const offsetRotation = (data.rotation || 0) * DEG
    for (let i = 0, p = 3; i < boneCount; i++, p += 3) {
      const bone = bones[i]
      if (c.translateMix > 0 || c.translateMixY > 0) {
        const parent = bone.parent
        if (parent) {
          const q = parent.world
          const det = q.a * q.d - q.b * q.c
          const id = det ? 1 / det : 0
          const dx = boneX - q.x, dy = boneY - q.y
          bone.pose.x = lerp(bone.pose.x, (dx * q.d - dy * q.b) * id, c.translateMix)
          bone.pose.y = lerp(bone.pose.y, (dy * q.a - dx * q.c) * id, c.translateMixY)
        } else {
          bone.pose.x = lerp(bone.pose.x, boneX, c.translateMix)
          bone.pose.y = lerp(bone.pose.y, boneY, c.translateMixY)
        }
        this.updateSubtree(bone)
      }
      const x = pos[p], y = pos[p + 1]
      const dx = x - boneX, dy = y - boneY
      if (scaleMode && c.rotateMix > 0) {
        const len = lengths[i]
        if (len) {
          const s = (Math.hypot(dx, dy) / len - 1) * c.rotateMix + 1
          bone.pose.scaleX *= s
          bone.pose.scaleY *= s
          this.updateSubtree(bone)
        }
      }
      boneX = x; boneY = y
      if (c.rotateMix > 0) {
        let target
        if (tangents) target = pos[p - 1]
        else if (spaces[i + 1] === 0) target = pos[p + 2]
        else target = Math.atan2(dy, dx)
        target += offsetRotation
        const cur = Math.atan2(bone.world.c, bone.world.a)
        let d = target - cur
        d = Math.atan2(Math.sin(d), Math.cos(d))
        bone.pose.rotation += d * RAD * c.rotateMix
        this.updateSubtree(bone)
      }
    }
  }

  computePathPositions(slot, att, info, spaces, spacesCount, tangents, percentPosition, percentSpacing, startPosition) {
    const curveCount = info.curveCount
    const open = info.mode === 'spine-open'
    const verticesLength = curveCount * 6 + 2
    const world = new Float64Array(verticesLength)
    if (open) {
      // The leading and trailing editor points are outside the cubic spans.
      this.computePathVertices(slot, att, 2, verticesLength, world, 0, 2)
    } else {
      this.computePathVertices(slot, att, 2, verticesLength - 4, world, 0, 2)
      this.computePathVertices(slot, att, 0, 2, world, verticesLength - 4, 2)
      world[verticesLength - 2] = world[0]
      world[verticesLength - 1] = world[1]
    }

    const curves = new Float64Array(curveCount)
    let pathLength = 0
    let x1 = world[0], y1 = world[1]
    let cx1 = 0, cy1 = 0, cx2 = 0, cy2 = 0, x2 = 0, y2 = 0
    let tmpx = 0, tmpy = 0, dddfx = 0, dddfy = 0, ddfx = 0, ddfy = 0, dfx = 0, dfy = 0
    for (let i = 0, w = 2; i < curveCount; i++, w += 6) {
      cx1 = world[w]; cy1 = world[w + 1]; cx2 = world[w + 2]; cy2 = world[w + 3]
      x2 = world[w + 4]; y2 = world[w + 5]
      tmpx = (x1 - cx1 * 2 + cx2) * 0.1875
      tmpy = (y1 - cy1 * 2 + cy2) * 0.1875
      dddfx = ((cx1 - cx2) * 3 - x1 + x2) * 0.09375
      dddfy = ((cy1 - cy2) * 3 - y1 + y2) * 0.09375
      ddfx = tmpx * 2 + dddfx
      ddfy = tmpy * 2 + dddfy
      dfx = (cx1 - x1) * 0.75 + tmpx + dddfx * 0.16666667
      dfy = (cy1 - y1) * 0.75 + tmpy + dddfy * 0.16666667
      pathLength += Math.hypot(dfx, dfy)
      dfx += ddfx; dfy += ddfy; ddfx += dddfx; ddfy += dddfy
      pathLength += Math.hypot(dfx, dfy)
      dfx += ddfx; dfy += ddfy
      pathLength += Math.hypot(dfx, dfy)
      dfx += ddfx + dddfx; dfy += ddfy + dddfy
      pathLength += Math.hypot(dfx, dfy)
      curves[i] = pathLength
      x1 = x2; y1 = y2
    }
    const fixedSpeed=att.constantSpeed===false && att.lengths?.[curveCount-1]>0
    if (fixedSpeed) {
      for(let i=0;i<curveCount;i++) curves[i]=att.lengths[i]
      pathLength=curves[curveCount-1]
    }
    if (pathLength <= 1e-6) return null
    let position = startPosition
    if (percentPosition) position *= pathLength
    else if (!/^4\./.test(this.doc.skeleton?.spine || '')) position *= pathLength / (att.lengths[curveCount - 1] || 1)
    if (percentSpacing) for (let i = 1; i < spacesCount; i++) spaces[i] *= pathLength

    const out = new Float64Array(spacesCount * 3 + 2)
    const segments = new Float64Array(10)
    let prevCurve = -1, curve = 0, curveLength = 0, segment = 0
    for (let i = 0, o = 0; i < spacesCount; i++, o += 3) {
      position += spaces[i]
      if (open && (position < 0 || position >= pathLength)) {
        const before = position < 0
        const end = before ? 0 : verticesLength - 2
        const handle = before ? 2 : end - 2
        const dir = before ? 1 : -1
        const angle = Math.atan2(dir * (world[handle + 1] - world[end + 1]), dir * (world[handle] - world[end]))
        const delta = before ? position : position - pathLength
        out[o] = world[end] + delta * Math.cos(angle)
        out[o + 1] = world[end + 1] + delta * Math.sin(angle)
        out[o + 2] = angle
        continue
      }
      let p = position % pathLength
      if (p < 0) p += pathLength
      curve = 0
      for (;; curve++) {
        const len = curves[curve]
        if (p > len) continue
        if (curve === 0) p = len ? p/len : 0
        else {
          const prev = curves[curve - 1]
          p = (p - prev) / (len - prev)
        }
        break
      }
      if (curve !== prevCurve) {
        prevCurve = curve
        const ii = curve * 6
        x1 = world[ii]; y1 = world[ii + 1]
        cx1 = world[ii + 2]; cy1 = world[ii + 3]
        cx2 = world[ii + 4]; cy2 = world[ii + 5]
        x2 = world[ii + 6]; y2 = world[ii + 7]
        tmpx = (x1 - cx1 * 2 + cx2) * 0.03
        tmpy = (y1 - cy1 * 2 + cy2) * 0.03
        dddfx = ((cx1 - cx2) * 3 - x1 + x2) * 0.006
        dddfy = ((cy1 - cy2) * 3 - y1 + y2) * 0.006
        ddfx = tmpx * 2 + dddfx
        ddfy = tmpy * 2 + dddfy
        dfx = (cx1 - x1) * 0.3 + tmpx + dddfx * 0.16666667
        dfy = (cy1 - y1) * 0.3 + tmpy + dddfy * 0.16666667
        curveLength = Math.hypot(dfx, dfy)
        segments[0] = curveLength
        for (let j = 1; j < 8; j++) {
          dfx += ddfx; dfy += ddfy; ddfx += dddfx; ddfy += dddfy
          curveLength += Math.hypot(dfx, dfy)
          segments[j] = curveLength
        }
        dfx += ddfx; dfy += ddfy
        curveLength += Math.hypot(dfx, dfy)
        segments[8] = curveLength
        dfx += ddfx + dddfx; dfy += ddfy + dddfy
        curveLength += Math.hypot(dfx, dfy)
        segments[9] = curveLength
        segment = 0
      }
      if (fixedSpeed) {
        this.addCurvePosition(p,x1,y1,cx1,cy1,cx2,cy2,x2,y2,out,o,tangents || (i>0 && spaces[i]===0))
        continue
      }
      p *= curveLength
      segment=0
      for (;; segment++) {
        const len = segments[segment]
        if (p > len) continue
        if (segment === 0) p = len ? p/len : 0
        else {
          const prev = segments[segment - 1]
          p = segment + (p - prev) / (len - prev)
        }
        break
      }
      this.addCurvePosition(p * 0.1, x1, y1, cx1, cy1, cx2, cy2, x2, y2, out, o, tangents || (i > 0 && spaces[i] === 0))
    }
    return out
  }

  /** 路径折线近似：直接沿所有路径点走，按弧长摆骨（用于开放/非自洽数据） */
  computePolylinePositions(slot, att, info, spaces, spacesCount, tangents, percentPosition, percentSpacing, startPosition) {
    const n = info.vc
    const world = new Float64Array(n * 2)
    this.computePathVertices(slot, att, 0, n * 2, world, 0, 2)
    const cum = new Float64Array(n)
    let total = 0
    for (let i = 1; i < n; i++) {
      total += Math.hypot(world[i * 2] - world[(i - 1) * 2], world[i * 2 + 1] - world[(i - 1) * 2 + 1])
      cum[i] = total
    }
    if (total <= 1e-6) return null
    let position = startPosition
    if (percentPosition) position *= total
    else position *= total / ((att.lengths && att.lengths[att.lengths.length - 1]) || total)
    if (percentSpacing) for (let i = 1; i < spacesCount; i++) spaces[i] *= total

    const out = new Float64Array(spacesCount * 3)
    let seg = 0
    for (let i = 0, o = 0; i < spacesCount; i++, o += 3) {
      const p = Math.max(0, Math.min(total, position + spaces[i]))
      position = p
      while (seg < n - 2 && p > cum[seg + 1]) seg++
      while (seg > 0 && p < cum[seg]) seg--
      const a = seg, b = Math.min(n - 1, seg + 1)
      const segLen = cum[b] - cum[a]
      const t = segLen > 1e-9 ? (p - cum[a]) / segLen : 0
      out[o] = world[a * 2] + (world[b * 2] - world[a * 2]) * t
      out[o + 1] = world[a * 2 + 1] + (world[b * 2 + 1] - world[a * 2 + 1]) * t
      out[o + 2] = Math.atan2(world[b * 2 + 1] - world[a * 2 + 1], world[b * 2] - world[a * 2])
    }
    void tangents
    return out
  }

  addCurvePosition(p, x1, y1, cx1, cy1, cx2, cy2, x2, y2, out, o, tangents) {
    if (p === 0 || Number.isNaN(p)) {
      out[o] = x1; out[o + 1] = y1
      out[o + 2] = Math.atan2(cy1 - y1, cx1 - x1)
      return
    }
    const tt = p * p, ttt = tt * p, u = 1 - p
    const uu = u * u, uuu = uu * u
    const ut = u * p, ut3 = ut * 3, uut3 = u * ut3, utt3 = ut3 * p
    const x = x1 * uuu + cx1 * uut3 + cx2 * utt3 + x2 * ttt
    const y = y1 * uuu + cy1 * uut3 + cy2 * utt3 + y2 * ttt
    out[o] = x
    out[o + 1] = y
    if (tangents) {
      if (p < 0.001) out[o + 2] = Math.atan2(cy1 - y1, cx1 - x1)
      else out[o + 2] = Math.atan2(y - (y1 * uu + cy1 * ut * 2 + cy2 * tt), x - (x1 * uu + cx1 * ut * 2 + cx2 * tt))
    }
  }

  applyTransform(c) {
    if (!c.target) return
    const t = c.target.world
    const targetRot = t.rot
    for (const b of c.bones) {
      if (c.rotateMix !== 0) {
        const want = targetRot + c.offsetRotation
        let delta = want - b.world.rot
        delta = ((delta + 180) % 360 + 360) % 360 - 180
        b.pose.rotation += delta * c.rotateMix
      }
      if (c.translateMix !== 0 || c.translateMixY !== 0) {
        const tx = t.x + t.a * c.offsetX + t.b * c.offsetY
        const ty = t.y + t.c * c.offsetX + t.d * c.offsetY
        const x = lerp(b.world.x, tx, c.translateMix)
        const y = lerp(b.world.y, ty, c.translateMixY)
        const local = this.parentWorldToLocal(b, x, y)
        b.pose.x = local.x
        b.pose.y = local.y
      }
      if (c.scaleMix !== 0 || c.scaleMixY !== 0) {
        // 目标的世界缩放：带剪切/反射时要按轴向分解，符号由行列式决定
        const det = t.a * t.d - t.b * t.c
        const wantWX = Math.hypot(t.a, t.c) + c.offsetScaleX
        const wantWY = Math.hypot(t.b, t.d) + c.offsetScaleY
        const signY = det < 0 ? -1 : 1
        // 骨骼 pose.scale 是局部量，得先除父骨骼的世界缩放，否则在缩放过的父骨骼下会被放大成平方
        const p = b.parent ? b.parent.world : null
        const pSX = p ? Math.hypot(p.a, p.c) || 1 : 1
        const pSY = p ? Math.hypot(p.b, p.d) || 1 : 1
        const wantX = wantWX / pSX
        const wantY = (wantWY / pSY) * signY
        b.pose.scaleX = lerp(b.pose.scaleX, wantX, c.scaleMix)
        b.pose.scaleY = lerp(b.pose.scaleY, wantY, c.scaleMixY)
      }
      if (c.shearMix > 0) {
        // 目标剪切：从目标世界矩阵解出 Y 轴偏角，再折算成本骨骼的局部 shearY
        const worldShear = Math.atan2(t.d, t.b) * RAD - 90 + c.offsetShearY
        const parentRot = b.parent ? b.parent.world.rot : 0
        const wantLocal = worldShear - parentRot - b.pose.rotation
        let delta = wantLocal - b.pose.shearY
        delta = ((delta + 180) % 360 + 360) % 360 - 180
        b.pose.shearY += delta * c.shearMix
      }
      this.updateSubtree(b)
    }
  }

  // ---------------------------------------------------------------- 动画
  /** 采样动画并写入 pose。time 单位秒。 */
  applyAnimationAtTime(animName, time, dynamics = true, editPose = null) {
    this.time = time
    this.animName = animName
    this.resetPose(false)
    const anim = this.animations[animName]
    if (!anim) { this.updateWorldTransform(); return }
    const t = Math.max(0, time)

    for (const [boneName, tracks] of Object.entries(anim.bones || {})) {
      const bone = this.boneByName.get(boneName)
      if (!bone) continue
      if (tracks.rotate) {
        const loc = keyed(tracks.rotate, t)
        if (loc) bone.pose.rotation = bone.setup.rotation + sampleValue(loc, 0, t, loc.k0.angle ?? 0, loc.k1?.angle ?? 0)
      }
      if (tracks.translate || tracks.translatex || tracks.translatey || tracks.translateX || tracks.translateY)
        applyAxes(bone, t, 'x', 'y', tracks.translate, tracks.translatex || tracks.translateX, tracks.translatey || tracks.translateY, false)
      if (tracks.scale || tracks.scalex || tracks.scaley || tracks.scaleX || tracks.scaleY)
        applyAxes(bone, t, 'scaleX', 'scaleY', tracks.scale, tracks.scalex || tracks.scaleX, tracks.scaley || tracks.scaleY, true)
      if (tracks.shear || tracks.shearx || tracks.sheary || tracks.shearX || tracks.shearY)
        applyAxes(bone, t, 'shearX', 'shearY', tracks.shear, tracks.shearx || tracks.shearX, tracks.sheary || tracks.shearY, false)
      const inherit = keyed(tracks.inherit, t)?.k0.inherit
      if (inherit) bone.pose.inherit = String(inherit).toLowerCase()
    }

    for (const [slotName, tracks] of Object.entries(anim.slots || {})) {
      const slot = this.slotByName.get(slotName)
      if (!slot) continue
      const attachment = keyed(tracks.attachment, t)
      if (attachment) slot.attachmentName = attachment.k0.name ?? null
      sampleSlotColor(slot, tracks.color || tracks.rgba, t, 'color', null, true)
      sampleSlotColor(slot, tracks.rgb, t, 'color', null, false)
      sampleSlotColor(slot, tracks.twoColor || tracks.rgba2, t, 'light', 'dark', true)
      sampleSlotColor(slot, tracks.rgb2, t, 'light', 'dark', false)
      if (tracks.alpha) slot.color.a = sampleMulti(tracks.alpha, t, ['value'], [slot.color.a])[0]
    }

    for (const [name, keys] of Object.entries(anim.ik || {})) {
      const c = this.ikByName.get(name)
      const key = keyed(keys, t)
      if (!c || !key) continue
      const [mix, softness] = sampleMulti(keys, t, ['mix', 'softness'], [1, 0])
      c.mix = mix
      c.softness = softness
      c.bendPositive = key.k0.bendPositive !== false
      c.compress = !!key.k0.compress
      c.stretch = !!key.k0.stretch
    }
    for (const [name, keys] of Object.entries(anim.transform || {})) {
      const c = this.transformByName.get(name)
      if (!c || !Array.isArray(keys)) continue
      const modern = keys.some((key) => key.curveAbsolute || key.mixX != null || key.mixRotate != null || key.mixScaleX != null)
      if (modern) {
        const values = sampleFields(keys, t, modernTransform)
        if (values) [c.rotateMix, c.translateMix, c.translateMixY, c.scaleMix, c.scaleMixY, c.shearMix] = values
      } else {
        const values = sampleFields(keys, t, [(k) => k.rotateMix ?? 1, (k) => k.translateMix ?? 1,
          (k) => k.scaleMix ?? 1, (k) => k.shearMix ?? 1])
        if (values) {
          [c.rotateMix, c.translateMix, c.scaleMix, c.shearMix] = values
          c.translateMixY = c.translateMix
          c.scaleMixY = c.scaleMix
        }
      }
    }
    for (const [name, tracks] of Object.entries(anim.paths || anim.path || {})) {
      const c = this.pathByName.get(name)
      if (!c) continue
      const position = Array.isArray(tracks) ? tracks : tracks.position
      const positionValue = sampleFields(position, t, [(k) => k.value ?? k.position ?? 0])
      const spacingValue = sampleFields(tracks.spacing, t, [(k) => k.value ?? k.spacing ?? 0])
      const mixes = sampleFields(tracks.mix, t, modernPath)
      if (positionValue) c.position = positionValue[0]
      if (spacingValue) c.spacing = spacingValue[0]
      if (mixes) [c.rotateMix, c.translateMix, c.translateMixY] = mixes
    }

    for (const [name,tracks] of Object.entries(anim.slider || {})) {
      const c=this.sliderByName.get(name)
      if (c) for (const key of ['time','mix']) {
        if (keyed(tracks[key],t)) c[key]=sampleMulti(tracks[key],t,['value'],[1])[0]
      }
    }
    const drawOrder = keyed(anim.drawOrder, t)
    if (drawOrder) this.applyDrawOrderKey(drawOrder.k0)
    this.applyFolders(anim.drawOrderFolder,t)

    if (anim.deform || anim.attachments) {
      for (const slot of this.slots) {
        const attachment = this.getAttachment(slot.index, slot.attachmentName)
        if (!attachment) continue
        const source = this.attachmentSource.get(attachment)
        const timeline = source && (source.timeline || source)
        if (!timeline) continue
        const deform = keyed(anim.deform?.[timeline.skin]?.[timeline.slot || slot.name]?.[timeline.name], t)
        if (deform && attachment.vertices) {
          const length = attachment.bones ? attachment.vertices.length * 2 / 3 : attachment.vertices.length
          const from = deform.k0.vertices || [], to = deform.k1?.vertices || []
          const fromOffset = deform.k0.offset || 0, toOffset = deform.k1?.offset || 0
          const span = deform.k1 ? keyTime(deform.k1) - keyTime(deform.k0) : 0
          const progress = span > 0 ? clamp((t - keyTime(deform.k0)) / span, 0, 1) : 0
          const curve = deform.k0.curve
          const weight = Array.isArray(curve) && curve.length===4 && typeof curve[0]==='number' && /^4\./.test(this.doc.skeleton?.spine)
            ? spineBezier(progress,0,1,0,1,curve) : applyCurve(deform.k0,0,progress)
          const vertices = new Float32Array(length)
          for (let i = 0; i < length; i++) {
            vertices[i] = lerp(from[i - fromOffset] || 0, to[i - toOffset] || 0, weight)
          }
          slot.deform = { attName: slot.attachmentName, data: vertices }
        }
        if (attachment.sequence) {
          const tracks = anim.attachments?.[source.skin]?.[slot.name]?.[source.name]
            || anim.attachments?.[timeline.skin]?.[timeline.slot || slot.name]?.[timeline.name]
          const sequence = keyed(tracks?.sequence, t)?.k0
          slot.sequenceFrame = sequenceIndex(attachment.sequence, sequence, t)
        }
      }
    }

    editPose?.(this)
    if (!this.rawPose) applyControls(this, anim, t, sampleMulti)
    this.updateWorldTransform()
    if (dynamics) applyDynamics(this, animName, t, sampleMulti)
  }

  applyFolders(folders,t) {
    for (const folder of folders || []) {
      const key=keyed(folder.keys,t)
      if (!key) continue
      const members=folder.slots.map(name=>this.slotByName.get(name)?.index)
      const indices=new Set(members)
      if (members.includes(undefined) || indices.size!==members.length) continue
      const base=this.drawOrder
      this.applyDrawOrderKey(key.k0,members)
      let i=0
      const order=this.drawOrder
      this.drawOrder=base.map(slot=>indices.has(slot) ? members[order[i++]] : slot)
    }
  }

  applyDrawOrderKey(key,members=this.setupDrawOrder) {
    const offsets = key.offsets
    if (!offsets) { this.drawOrder = members.map((_,i)=>i); return }
    const slotCount = members.length
    const drawOrder = new Array(slotCount).fill(-1)
    const unchanged = []
    let originalIndex = 0
    const sorted = offsets.map((entry) => {
      const index=this.slotByName.get(entry.slot)?.index
      return { ...entry, index:members===this.setupDrawOrder ? index : members.indexOf(index) }
    })
      .filter((entry) => entry.index != null).sort((a, b) => a.index - b.index)
    for (const off of sorted) {
      const target = off.index + (off.offset || 0)
      if (off.index < originalIndex || !Number.isInteger(target) || target < 0 ||
          target >= slotCount || drawOrder[target] !== -1) continue
      while (originalIndex < off.index) unchanged.push(originalIndex++)
      drawOrder[target] = originalIndex++
    }
    while (originalIndex < slotCount) unchanged.push(originalIndex++)
    for (let i = slotCount - 1; i >= 0; i--) {
      if (drawOrder[i] === -1) drawOrder[i] = unchanged.pop()
    }
    this.drawOrder = drawOrder
  }

  // ---------------------------------------------------------------- 附件
  getAttachment(slotIndex, name) {
    if (!name) return null
    const slot = this.slots[slotIndex]
    if (!slot) return null
    const cacheKey = JSON.stringify([slotIndex, name])
    if (this.attachmentCache.has(cacheKey)) return this.attachmentCache.get(cacheKey)
    let attachment
    for (const skin of this.skinLookupOrder) {
      attachment = this.resolveAttachment(slot.name, name, skin)
      if (attachment) break
    }
    this.attachmentCache.set(cacheKey, attachment || null)
    return attachment || null
  }

  resolveAttachment(slotName, name, skin, visiting = new Set()) {
    const attachments = this.skins.get(skin)?.get(slotName)
    if (!attachments || !Object.hasOwn(attachments, name)) return null
    const attachment = attachments[name]
    if (!attachment || visiting.has(attachment)) return null
    // A preview may resolve previously hidden frames. Keep the lookup name available to
    // renderers without adding a new serializable field to the author's attachment.
    if (!Object.hasOwn(attachment,'__name')) {
      Object.defineProperty(attachment,'__name',{value:name,writable:true,configurable:true})
    } else if (attachment.__name!==name) attachment.__name=name
    const source = { skin, name, slot: slotName }
    if (attachment.type === 'linkedmesh' && attachment.parent) {
      visiting.add(attachment)
      const parentSkin = attachment.skin || 'default'
      const parent = this.resolveAttachment(attachment.slot || slotName, attachment.parent, parentSkin, visiting)
      visiting.delete(attachment)
      if (parent) {
        for (const key of ['bones', 'vertices', 'uvs', 'triangles', 'hull']) attachment[key] = parent[key]
        attachment.width ??= parent.width
        attachment.height ??= parent.height
        if (attachment.timelines !== false && attachment.deform !== false) {
          const parentSource = this.attachmentSource.get(parent)
          source.timeline = parentSource.timeline || parentSource
        }
      }
    }
    this.attachmentSource.set(attachment, source)
    return attachment
  }

  // On-demand access keeps particle previews and standalone playback on the same curves.
  sampleInputs() {
    return inputValues(this,this.animations[this.animName],this.time,sampleMulti)
  }

  clearAttachmentCache() { this.attachmentCache.clear() }

  /** 当前插槽应显示的附件 */
  currentAttachment(slot) {
    if (slot.bone?.active === false) return null
    const attachment = this.getAttachment(slot.index, slot.attachmentName)
    const sequence = attachment?.sequence
    if (!Number.isInteger(sequence?.count) || sequence.count <= 0) return attachment
    const frame = slot.sequenceFrame ?? sequenceIndex(sequence)
    const suffix = String((sequence.start ?? 1) + frame).padStart(clamp(sequence.digits ?? 0, 0, 16), '0')
    return { ...attachment, path: (attachment.path || attachment.__name) + suffix }
  }

  /** 附件轮廓（骨骼局部坐标，setup 姿态下未加权），用于选中框 */
  attachmentLocalOutline(att, slot) {
    if (!att) return null
    if (att.type === 'region' || !att.type) {
      const corners = regionCorners(att)
      const out = []
      const b = slot.bone
      for (let i = 0; i < 8; i += 2) {
        out.push(b.world.a * corners[i] + b.world.b * corners[i + 1] + b.world.x)
        out.push(b.world.c * corners[i] + b.world.d * corners[i + 1] + b.world.y)
      }
      return out
    }
    return null
  }

  /** 计算附件世界顶点（Float32Array），region 返回 8 个数 */
  computeWorldVertices(slot, att, deform) {
    const bone = slot.bone
    if (!att) return null
    if (!att.type || att.type === 'region') {
      const c = regionCorners(att)
      const out = new Float32Array(8)
      for (let i = 0; i < 8; i += 2) {
        out[i] = bone.world.a * c[i] + bone.world.b * c[i + 1] + bone.world.x
        out[i + 1] = bone.world.c * c[i] + bone.world.d * c[i + 1] + bone.world.y
      }
      return out
    }
    if (att.type === 'mesh' || att.type === 'linkedmesh') return this.computeMeshVertices(slot, att, deform)
    return null
  }

  computeMeshVertices(slot, mesh, deform) {
    const verts = mesh.vertices || []
    const bonesArr = mesh.bones
    if (!bonesArr) {
      const n = verts.length
      const out = new Float32Array(n)
      const b = slot.bone.world
      for (let i = 0; i < n; i += 2) {
        let vx = verts[i], vy = verts[i + 1]
        if (deform) { vx += deform[i] || 0; vy += deform[i + 1] || 0 }
        out[i] = b.a * vx + b.b * vy + b.x
        out[i + 1] = b.c * vx + b.d * vy + b.y
      }
      return out
    }
    const count = bonesArr.length
    let vertexCount = 0
    for (let i = 0; i < count; i += 1) { /* placeholder */ }
    // bones 结构: [count, boneIdx, count, boneIdx, ...]
    vertexCount = 0
    for (let i = 0; i < bonesArr.length;) { const n = bonesArr[i++]; i += n; vertexCount++ }
    const out = new Float32Array(vertexCount * 2)
    let bi = 0, vi = 0, oi = 0, di = 0
    for (let v = 0; v < vertexCount; v++) {
      const n = bonesArr[bi++]
      let wx = 0, wy = 0
      for (let k = 0; k < n; k++) {
        const boneIndex = bonesArr[bi++]
        const bone = this.bones[boneIndex]
        let x = verts[vi], y = verts[vi + 1]
        const weight = verts[vi + 2]
        if (deform) { x += deform[di] || 0; y += deform[di + 1] || 0 }
        vi += 3
        di += 2
        if (!bone) continue
        wx += (bone.world.a * x + bone.world.b * y + bone.world.x) * weight
        wy += (bone.world.c * x + bone.world.d * y + bone.world.y) * weight
      }
      out[oi++] = wx; out[oi++] = wy
    }
    return out
  }

  // ---------------------------------------------------------------- 选择/命中
  boneWorldToLocal(bone, x, y) {
    const { a, b, c, d } = bone.world
    const id = 1 / (a * d - b * c || 1)
    const dx = x - bone.world.x, dy = y - bone.world.y
    return { x: (dx * d - dy * b) * id, y: (dy * a - dx * c) * id }
  }

  parentWorldToLocal(bone, x, y) {
    const p = bone.parent
    if (!p) return { x, y }
    return this.boneWorldToLocal(p, x, y)
  }

  hitTestAttachment(x, y) {
    for (let i = this.drawOrder.length - 1; i >= 0; i--) {
      const slot = this.slots[this.drawOrder[i]]
      if (!slot) continue
      const att = this.currentAttachment(slot)
      if (!att) continue
      const verts = this.computeWorldVertices(slot, att, slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null)
      if (!verts) continue
      const tris = att.type === 'mesh' || att.type === 'linkedmesh' ? att.triangles : [0, 1, 2, 2, 3, 0]
      if (!tris) continue
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 2, b = tris[t + 1] * 2, c = tris[t + 2] * 2
        if (pointInTriangle(x, y, verts[a], verts[a + 1], verts[b], verts[b + 1], verts[c], verts[c + 1])) {
          return { slot, attachment: att }
        }
      }
    }
    return null
  }

  boneLengthWorld(bone) {
    return Math.abs(bone.length * bone.pose.scaleX)
  }

  /** 当前姿态下所有可见附件的世界包围盒 */
  computeBounds(includeEffects=true) {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
    for (const slot of this.slots) {
      const att = this.currentAttachment(slot)
      if (!att || att.type === 'clipping' || att.type === 'boundingbox' || att.type === 'path' || att.type === 'point') continue
      const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
      const v = this.computeWorldVertices(slot, att, deform)
      if (!v) continue
      for (let i = 0; i < v.length; i += 2) {
        minx = Math.min(minx, v[i]); maxx = Math.max(maxx, v[i])
        miny = Math.min(miny, v[i + 1]); maxy = Math.max(maxy, v[i + 1])
      }
    }
    if(includeEffects) for(const group of sampleParticles(this)) {
      for(const {x,y,size} of group.particles){
        const r=size*(group.emitter.halo?1.5:Math.SQRT1_2)
        minx=Math.min(minx,x-r); maxx=Math.max(maxx,x+r)
        miny=Math.min(miny,y-r); maxy=Math.max(maxy,y+r)
      }
      if(group.ribbon)for(const {x,y,dx,dy} of group.ribbon){
        minx=Math.min(minx,x-Math.abs(dx)); maxx=Math.max(maxx,x+Math.abs(dx))
        miny=Math.min(miny,y-Math.abs(dy)); maxy=Math.max(maxy,y+Math.abs(dy))
      }
    }
    if (!Number.isFinite(minx)) return { x: 0, y: 0, w: 100, h: 100 }
    return { x: minx, y: miny, w: Math.max(1, maxx - minx), h: Math.max(1, maxy - miny) }
  }

  /** 骨骼树包围盒（没有附件时兜底） */
  computeBoneBounds() {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
    for (const b of this.bones) {
      minx = Math.min(minx, b.world.x); maxx = Math.max(maxx, b.world.x)
      miny = Math.min(miny, b.world.y); maxy = Math.max(maxy, b.world.y)
    }
    if (!Number.isFinite(minx)) return { x: -50, y: -50, w: 100, h: 100 }
    return { x: minx, y: miny, w: Math.max(1, maxx - minx), h: Math.max(1, maxy - miny) }
  }

  /** 当前姿态下所有骨骼世界坐标 */
  boneWorldPos(index) {
    const b = this.bones[index]
    return b ? { x: b.world.x, y: b.world.y, rot: b.world.rot } : null
  }
}

// ------------------------------------------------------------------ helpers
export function regionCorners(att) {
  const w = (att.width || 0) / 2, h = (att.height || 0) / 2
  const sx = att.scaleX == null ? 1 : att.scaleX
  const sy = att.scaleY == null ? 1 : att.scaleY
  const rot = (att.rotation || 0) * DEG
  const cos = Math.cos(rot), sin = Math.sin(rot)
  const x = att.x || 0, y = att.y || 0
  const lx = [-w * sx, -w * sx, w * sx, w * sx]
  const ly = [-h * sy, h * sy, h * sy, -h * sy]
  const out = new Float32Array(8)
  for (let i = 0; i < 4; i++) {
    out[i * 2] = lx[i] * cos - ly[i] * sin + x
    out[i * 2 + 1] = lx[i] * sin + ly[i] * cos + y
  }
  return out
}

export function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
  const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
  const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
  const neg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9
  const pos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9
  return !(neg && pos)
}

/** 多通道关键帧采样，返回数组（每通道） */
export function sampleMulti(keys, time, props, defaults = [], useSpine=true) {
  const out = props.map((_, i) => (defaults[i] == null ? 0 : defaults[i]))
  if (!keys || !keys.length) return out
  const loc = keyed(keys, time)
  if (!loc) return out
  const k0 = loc.k0
  const k1 = loc.k1
  for (let p = 0; p < props.length; p++) {
    const v0 = k0[props[p]] == null ? (defaults[p] == null ? 0 : defaults[p]) : k0[props[p]]
    if (!k1) { out[p] = v0; continue }
    const v1 = k1[props[p]] == null ? (defaults[p] == null ? 0 : defaults[p]) : k1[props[p]]
    const channel = props.length === 1 && props[p] === 'y' ? 1 : p
    out[p] = sampleValue(loc, channel, time, v0, v1, useSpine)
  }
  return out
}

/** 获取/创建某属性关键帧数组 */
export function ensureTrack(anim, group, name, track) {
  if (!anim[group]) anim[group] = {}
  if (!anim[group][name]) anim[group][name] = {}
  if (!anim[group][name][track]) anim[group][name][track] = []
  return anim[group][name][track]
}

export function writeKey(keys, time, values) {
  keys.sort((a, b) => keyTime(a) - keyTime(b))
  let k = keys.find((x) => Math.abs(keyTime(x) - time) < 1e-4)
  if (!k) {
    k = { time, ...values }
    // 默认平滑曲线
    keys.push(k)
    keys.sort((a, b) => keyTime(a) - keyTime(b))
  } else Object.assign(k, values)
  return k
}

export function removeKey(keys, time) {
  const i = keys.findIndex((x) => Math.abs(keyTime(x) - time) < 1e-4)
  if (i >= 0) { keys.splice(i, 1); return true }
  return false
}

export { sortedKeys, keyTime }
