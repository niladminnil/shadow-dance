// 骨匠 OSSA — 骨骼运行时（数据模型 = Spine JSON 结构）
// 支持：骨骼/插槽/皮肤/区域/网格/权重/变形/裁剪、IK/变换约束、动画采样
import { DEG, RAD, cosD, sinD, atan2D, clamp, lerp, parseColor, applyCurve, locateKey } from './math.js'

export const TIMELINE_LABEL = {
  rotate: '旋转', translate: '平移', scale: '缩放', shear: '剪切',
  attachment: '附件', color: '颜色', twoColor: '双色',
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
        transform: bd.transform || 'normal',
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
    const walk = (b, depth) => {
      if (!b || b.__visited) return
      b.__visited = true
      b.depth = depth
      this.updateOrder.push(b.index)
      for (const ci of b.children) walk(bones[ci], depth + 1)
    }
    for (const b of bones) if (!b.parent) walk(b, 0)
    for (const b of bones) if (!b.__visited) walk(b, 0)
    for (const b of bones) delete b.__visited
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
      rotateMix: c.rotateMix == null ? 1 : c.rotateMix,
      translateMix: c.translateMix == null ? 1 : c.translateMix,
      scaleMix: c.scaleMix == null ? 1 : c.scaleMix,
      shearMix: c.shearMix == null ? 1 : c.shearMix,
    }))
    this.paths = (doc.path || []).map((c, i) => ({
      kind: 'path', index: i, name: c.name, data: c, order: c.order || 0,
      bones: (c.bones || []).map((n) => byName.get(n)).filter(Boolean),
      target: this.slotByName.get(c.target),
      positionMode: c.positionMode || 'percent', spacingMode: c.spacingMode || 'length',
      rotateMode: c.rotateMode || 'tangent', offsetRotation: c.rotation || 0,
      position: c.position || 0, spacing: c.spacing || 0,
      rotateMix: c.rotateMix == null ? 1 : c.rotateMix,
      translateMix: c.translateMix == null ? 1 : c.translateMix,
    }))
    this.constraints = [...this.iks, ...this.transforms, ...this.paths]
      .map((c, i) => { c.globalIndex = i; return c })
      .sort((a, b) => a.order - b.order || a.globalIndex - b.globalIndex)
    // 约束的 setup 值：每帧采样前必须还原，否则上一个动画的时间轴值会残留到下一个动画
    for (const c of this.constraints) {
      c.setup = {
        mix: c.mix, softness: c.softness, bendPositive: c.bendPositive,
        compress: c.compress, stretch: c.stretch, uniform: c.uniform,
        rotateMix: c.rotateMix, translateMix: c.translateMix,
        scaleMix: c.scaleMix, shearMix: c.shearMix,
      }
    }
    this.ikByName = new Map(this.iks.map((c) => [c.name, c]))

    // 皮肤
    this.skins = new Map()
    this.skinOrder = []
    for (const sk of doc.skins || []) {
      const m = new Map()
      for (const [slotName, atts] of Object.entries(sk.attachments || {})) m.set(slotName, atts)
      this.skins.set(sk.name, m)
      this.skinOrder.push(sk.name)
    }
    if (!this.skins.has('default')) { this.skins.set('default', new Map()); this.skinOrder.unshift('default') }
    this.defaultSkin = this.skins.get('default')
    this.activeSkin = 'default'

    this.animations = doc.animations || {}
    this.animNames = Object.keys(this.animations)
    this.setupWidth = (doc.skeleton && doc.skeleton.width) || 300
    this.setupHeight = (doc.skeleton && doc.skeleton.height) || 300
    this.fps = (doc.skeleton && doc.skeleton.fps) || 30

    this.time = 0
    this.animName = this.animNames[0] || null
    this.attachmentCache = new Map()
    this.resetPose()
  }

  animDuration(name) {
    const a = this.animations[name || this.animName]
    return a && a.duration ? a.duration : 0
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
  resetPose() {
    for (const b of this.bones) b.pose = { ...b.setup }
    for (const s of this.slots) {
      s.color = { ...s.setupColor }
      s.dark = s.data.dark ? parseColor(s.data.dark) : null
      s.deform = null
      s.attachmentName = s.data.attachment || null
    }
    for (const c of this.constraints) if (c.setup) Object.assign(c, c.setup)
    this.drawOrder = this.setupDrawOrder.slice()
    this.updateWorldTransform()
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
      switch (b.transform) {
        case 'onlytranslation':
          b.world.a = la; b.world.b = lb; b.world.c = lc; b.world.d = ld
          b.world.rot = rotX
          break
        case 'norotationorreflection': {
          const s = Math.abs(pa * pd - pb * pc) / (pa * pa + pc * pc || 1)
          b.world.a = pa * s; b.world.b = -pc * s
          b.world.c = pc * s; b.world.d = pa * s
          b.world.rot = atan2D(pc, pa) + rotX
          break
        }
        case 'noscale':
        case 'noscaleorreflection': {
          const det = pa * pd - pb * pc
          const sx = Math.sqrt(pa * pa + pc * pc) || 1
          const sy = det / sx
          const ra = pa / sx, rb = pb / sy, rc = pc / sx, rd = pd / sy
          b.world.a = ra * la + rb * lc; b.world.b = ra * lb + rb * ld
          b.world.c = rc * la + rd * lc; b.world.d = rc * lb + rd * ld
          b.world.rot = atan2D(rc, ra) + rotX
          break
        }
        default:
          b.world.a = pa * la + pb * lc; b.world.b = pa * lb + pb * ld
          b.world.c = pc * la + pd * lc; b.world.d = pc * lb + pd * ld
      }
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
    const saved = this.bones.map((b) => ({ ...b.pose }))
    for (const i of this.updateOrder) this.updateBoneWorld(this.bones[i])
    for (const c of this.constraints) {
      if (c.kind === 'ik') this.applyIk(c)
      else if (c.kind === 'transform') this.applyTransform(c)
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
    const snaps = []
    for (const l of layers) {
      if (!l || !this.animations[l.name]) continue
      this.applyAnimationAtTime(l.name, l.time || 0)
      snaps.push({
        alpha: clamp(l.alpha == null ? 1 : l.alpha, 0, 1),
        bones: this.bones.map((b) => ({ ...b.pose })),
        slots: this.slots.map((s) => ({
          color: { ...s.color },
          attachmentName: s.attachmentName,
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
        }
      }
      if (a >= 0.5) this.drawOrder = s.drawOrder.slice()
    }
    this.updateWorldTransform()
  }

  // ---------------------------------------------------------------- 约束
  applyIk(c) {
    if (!c.target || !c.bones.length) return
    const alpha = c.mix
    if (alpha <= 0) return
    const tx = c.target.world.x, ty = c.target.world.y
    if (c.bones.length === 1) {
      const b = c.bones[0]
      const parentRot = b.parent ? b.parent.world.rot : 0
      const baseRot = b.pose.rotation - b.pose.shearX
      let ang = atan2D(ty - b.world.y, tx - b.world.x)
      let delta = ang - (b.world.rot || 0)
      if (b.pose.scaleX < 0) delta += 180
      delta = ((delta + 180) % 360 + 360) % 360 - 180
      b.pose.rotation = baseRot + delta * alpha
      if ((c.compress || c.stretch) && b.length > 0) {
        const dd = Math.hypot(tx - b.world.x, ty - b.world.y)
        const target = b.length * Math.abs(b.pose.scaleX)
        if ((c.compress && dd < target) || (c.stretch && dd > target)) {
          const s = 1 + (dd / target - 1) * alpha
          b.pose.scaleX *= s
          if (c.uniform) b.pose.scaleY *= s
        }
      }
      this.updateSubtree(b)
      return
    }
    const b1 = c.bones[0]
    const b2 = c.bones[1]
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
        else b1.pose.scaleX *= 1 + (stretchScale - 1) * alpha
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
    if (!att.bones) {
      const b = slot.bone.world
      for (let v = start, w = offset; w < offset + (count >> 1) * stride; v += 2, w += stride) {
        const x = verts[v] || 0, y = verts[v + 1] || 0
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
        const x = verts[vi], y = verts[vi + 1], wt = verts[vi + 2]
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
    if (c.rotateMix <= 0 && c.translateMix <= 0) return
    const bones = c.bones
    if (!bones.length) return
    const data = c.data
    // 数据自检：3.8 语料里有 spacingMode=percent 但 spacing=6 的写法（6 其实是长度单位）。
    // percent 语义下 spacing 应在 0..1，超出即按长度处理。
    let spacingMode = data.spacingMode || 'length'
    let positionMode = data.positionMode || 'percent'
    if (spacingMode === 'percent' && Math.abs(c.spacing) > 1) spacingMode = 'length'
    if (positionMode === 'percent' && Math.abs(c.position) > 1) positionMode = 'fixed'
    const percentSpacing = spacingMode === 'percent'
    const tangents = (data.rotateMode || 'tangent') === 'tangent'
    const scaleMode = (data.rotateMode || 'tangent') === 'chainscale'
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
    const pos = info.mode === 'spine'
      ? this.computePathPositions(slot, att, info, spaces, spacesCount, tangents, positionMode === 'percent', percentSpacing, c.position || 0)
      : this.computePolylinePositions(slot, att, info, spaces, spacesCount, tangents, positionMode === 'percent', percentSpacing, c.position || 0)
    if (!pos) return
    let boneX = pos[0], boneY = pos[1]
    const offsetRotation = (data.rotation || 0) * DEG
    for (let i = 0, p = 3; i < boneCount; i++, p += 3) {
      const bone = bones[i]
      if (c.translateMix > 0) {
        const parent = bone.parent
        if (parent) {
          const q = parent.world
          const det = q.a * q.d - q.b * q.c
          const id = det ? 1 / det : 0
          const dx = boneX - q.x, dy = boneY - q.y
          bone.pose.x = lerp(bone.pose.x, (dx * q.d - dy * q.b) * id, c.translateMix)
          bone.pose.y = lerp(bone.pose.y, (dy * q.a - dx * q.c) * id, c.translateMix)
        } else {
          bone.pose.x = lerp(bone.pose.x, boneX, c.translateMix)
          bone.pose.y = lerp(bone.pose.y, boneY, c.translateMix)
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
    let verticesLength = info.verticesLength + 2
    const world = new Float64Array(verticesLength)
    this.computePathVertices(slot, att, 2, verticesLength - 4, world, 0, 2)
    this.computePathVertices(slot, att, 0, 2, world, verticesLength - 4, 2)
    world[verticesLength - 2] = world[0]
    world[verticesLength - 1] = world[1]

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
    if (pathLength <= 1e-6) return null
    let position = startPosition
    if (percentPosition) position *= pathLength
    else position *= pathLength / (att.lengths[curveCount - 1] || 1)
    if (percentSpacing) for (let i = 1; i < spacesCount; i++) spaces[i] *= pathLength

    const out = new Float64Array(spacesCount * 3 + 2)
    const segments = new Float64Array(10)
    let prevCurve = -1, curve = 0, curveLength = 0, segment = 0
    for (let i = 0, o = 0; i < spacesCount; i++, o += 3) {
      position += spaces[i]
      let p = position % pathLength
      if (p < 0) p += pathLength
      curve = 0
      for (;; curve++) {
        const len = curves[curve]
        if (p > len) continue
        if (curve === 0) p /= len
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
      p *= curveLength
      for (;; segment++) {
        const len = segments[segment]
        if (p > len) continue
        if (segment === 0) p /= len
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

  applyTransform(c) {    if (!c.target) return
    const t = c.target.world
    const targetRot = t.rot
    for (const b of c.bones) {
      if (c.rotateMix > 0) {
        const want = targetRot + c.offsetRotation
        let delta = want - b.world.rot
        delta = ((delta + 180) % 360 + 360) % 360 - 180
        b.pose.rotation += delta * c.rotateMix
      }
      if (c.translateMix > 0 && b.parent) {
        const p = b.parent.world
        const id = 1 / (p.a * p.d - p.b * p.c || 1)
        const tx = t.x + c.offsetX, ty = t.y + c.offsetY
        const dx = tx - p.x, dy = ty - p.y
        const lx = (dx * p.d - dy * p.b) * id
        const ly = (dy * p.a - dx * p.c) * id
        b.pose.x = lerp(b.pose.x, lx, c.translateMix)
        b.pose.y = lerp(b.pose.y, ly, c.translateMix)
      }
      if (c.scaleMix > 0) {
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
        b.pose.scaleY = lerp(b.pose.scaleY, wantY, c.scaleMix)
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
  applyAnimationAtTime(animName, time) {
    this.time = time
    this.animName = animName
    this.resetPose()
    const anim = this.animations[animName]
    if (!anim) { this.updateWorldTransform(); return }
    const t = Math.max(0, time)

    for (const [boneName, tracks] of Object.entries(anim.bones || {})) {
      const bone = this.boneByName.get(boneName)
      if (!bone) continue
      // Spine 语义：rotate/translate/shear 为相对 setup 的偏移，scale 为 setup 的倍数
      if (tracks.rotate) bone.pose.rotation = bone.setup.rotation + sampleMulti(tracks.rotate, t, ['angle'], [0])[0]
      if (tracks.translate) {
        const v = sampleMulti(tracks.translate, t, ['x', 'y'], [0, 0])
        bone.pose.x = bone.setup.x + v[0]; bone.pose.y = bone.setup.y + v[1]
      }
      if (tracks.scale) {
        const v = sampleMulti(tracks.scale, t, ['x', 'y'], [1, 1])
        bone.pose.scaleX = bone.setup.scaleX * v[0]; bone.pose.scaleY = bone.setup.scaleY * v[1]
      }
      if (tracks.shear) {
        const v = sampleMulti(tracks.shear, t, ['x', 'y'], [0, 0])
        bone.pose.shearX = bone.setup.shearX + v[0]; bone.pose.shearY = bone.setup.shearY + v[1]
      }
    }

    for (const [slotName, tracks] of Object.entries(anim.slots || {})) {
      const slot = this.slotByName.get(slotName)
      if (!slot) continue
      if (tracks.attachment) {
        const keys = tracks.attachment
        const loc = locateKey(keys, t)
        if (loc) slot.attachmentName = loc.k0.name == null ? null : loc.k0.name
      }
      if (tracks.color) {
        const keys = tracks.color
        const loc = locateKey(keys, t)
        if (loc) {
          const c0 = parseColor(loc.k0.color)
          if (loc.k1) {
            const c1 = parseColor(loc.k1.color)
            const t0 = keyTime(loc.k0), t1 = keyTime(loc.k1)
            const raw = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0
            slot.color = {
              r: lerp(c0.r, c1.r, applyCurve(loc.k0, 0, raw)),
              g: lerp(c0.g, c1.g, applyCurve(loc.k0, 1, raw)),
              b: lerp(c0.b, c1.b, applyCurve(loc.k0, 2, raw)),
              a: lerp(c0.a, c1.a, applyCurve(loc.k0, 3, raw)),
            }
          } else slot.color = c0
        }
      }
      if (tracks.twoColor) {
        const keys = tracks.twoColor
        const loc = locateKey(keys, t)
        if (loc) {
          const light0 = parseColor(loc.k0.light)
          const dark0 = parseColor(loc.k0.dark)
          if (loc.k1) {
            const light1 = parseColor(loc.k1.light)
            const dark1 = parseColor(loc.k1.dark)
            const t0 = keyTime(loc.k0), t1 = keyTime(loc.k1)
            const raw = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0
            const mix = (a, b, ch) => lerp(a[ch], b[ch], applyCurve(loc.k0, ch, raw))
            slot.color = { r: mix(light0, light1, 'r'), g: mix(light0, light1, 'g'), b: mix(light0, light1, 'b'), a: mix(light0, light1, 'a') }
            slot.dark = { r: mix(dark0, dark1, 'r'), g: mix(dark0, dark1, 'g'), b: mix(dark0, dark1, 'b'), a: mix(dark0, dark1, 'a') }
          } else {
            slot.color = light0
            slot.dark = dark0
          }
        }
      }
    }

    // 约束时间轴
    for (const [name, tracks] of Object.entries(anim.ik || {})) {
      const c = this.ikByName.get(name)
      if (!c) continue
      const keys = tracks
      const loc = locateKey(keys, t)
      if (loc) {
        const k0 = loc.k0
        if (k0.mix != null) c.mix = k0.mix
        if (k0.softness != null) c.softness = k0.softness
        if (k0.bendPositive != null) c.bendPositive = k0.bendPositive
        if (k0.compress != null) c.compress = k0.compress
        if (k0.stretch != null) c.stretch = k0.stretch
      }
    }

    // 绘制顺序
    if (anim.drawOrder) {
      const keys = anim.drawOrder
      const loc = locateKey(keys, t)
      if (loc) this.applyDrawOrderKey(loc.k0)
    }

    // 变形
    if (anim.deform) {
      for (const [skinName, slots] of Object.entries(anim.deform)) {
        for (const [slotName, atts] of Object.entries(slots)) {
          const slot = this.slotByName.get(slotName)
          if (!slot) continue
          for (const [attName, keys] of Object.entries(atts)) {
            const loc = locateKey(keys, t)
            if (!loc) continue
            const att = this.getAttachment(slot.index, attName)
            if (!att || !att.vertices) continue
            const weighted = !!att.bones
            const len = weighted ? (att.vertices.length / 3) * 2 : att.vertices.length
            let arr = new Float32Array(len)
            const deformAt = (k) => {
              if (!k) return null
              // 内部约定：deform 存的是「相对 setup 顶点的偏移」（与 Spine JSON 一致）
              const d = new Float32Array(len)
              if (k.vertices) {
                const start = k.offset || 0
                for (let i = 0; i < k.vertices.length && start + i < len; i++) d[start + i] = k.vertices[i]
              }
              return d
            }
            const d0 = deformAt(loc.k0)
            const d1 = loc.k1 ? deformAt(loc.k1) : null
            if (d0 && d1) {
              const t0 = keyTime(loc.k0), t1 = keyTime(loc.k1)
              const raw = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0
              const f = applyCurve(loc.k0, 0, raw)
              for (let i = 0; i < len; i++) arr[i] = lerp(d0[i], d1[i], f)
            } else if (d0) arr = d0
            slot.deform = { attName, data: arr }
            break
          }
        }
      }
    }

    this.updateWorldTransform()
  }

  applyDrawOrderKey(key) {
    const offsets = key.offsets
    if (!offsets) { this.drawOrder = this.setupDrawOrder.slice(); return }
    const slotCount = this.slots.length
    const drawOrder = new Array(slotCount).fill(-1)
    const unchanged = []
    let originalIndex = 0
    for (const off of offsets) {
      const slotIndex = this.slotByName.get(off.slot)?.index
      if (slotIndex == null) continue
      while (originalIndex !== slotIndex) unchanged.push(originalIndex++)
      drawOrder[originalIndex + (off.offset || 0)] = originalIndex++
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
    const cacheKey = slotIndex + '|' + name + '|' + this.activeSkin
    if (this.attachmentCache.has(cacheKey)) return this.attachmentCache.get(cacheKey)
    let att = null
    // 当前皮肤优先，其次默认皮肤，最后任意皮肤
    const active = this.skins.get(this.activeSkin)
    if (active) {
      const m = active.get(slot.name)
      if (m && m[name]) att = m[name]
    }
    if (!att) {
      const s = this.defaultSkin && this.defaultSkin.get(slot.name)
      if (s && s[name]) att = s[name]
    }
    if (!att) {
      for (const [sname, sk] of this.skins) {
        if (sname === 'default' || sname === this.activeSkin) continue
        const m = sk.get(slot.name)
        if (m && m[name]) { att = m[name]; break }
      }
    }
    if (att) {
      att.__name = name
      if (att.type === 'linkedmesh' && att.parent) {
        const parent = this.getAttachment(slotIndex, att.parent)
        if (parent) {
          att.bones = parent.bones
          att.vertices = parent.vertices
          att.uvs = parent.uvs
          att.triangles = parent.triangles
          att.hull = parent.hull
          att.width = parent.width
          att.height = parent.height
        }
      }
      this.attachmentCache.set(cacheKey, att)
    }
    return att
  }

  clearAttachmentCache() { this.attachmentCache.clear() }

  /** 当前插槽应显示的附件 */
  currentAttachment(slot) {
    return this.getAttachment(slot.index, slot.attachmentName)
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
  computeBounds() {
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
export function sampleMulti(keys, time, props, defaults = []) {
  const out = props.map((_, i) => (defaults[i] == null ? 0 : defaults[i]))
  if (!keys || !keys.length) return out
  const loc = locateKey(keys, time)
  if (!loc) return out
  const k0 = loc.k0
  const k1 = loc.k1
  for (let p = 0; p < props.length; p++) {
    const v0 = k0[props[p]] == null ? (defaults[p] == null ? 0 : defaults[p]) : k0[props[p]]
    if (!k1) { out[p] = v0; continue }
    const v1 = k1[props[p]] == null ? (defaults[p] == null ? 0 : defaults[p]) : k1[props[p]]
    const t0 = keyTime(k0), t1 = keyTime(k1)
    const raw = t1 > t0 ? clamp((time - t0) / (t1 - t0), 0, 1) : 0
    out[p] = lerp(v0, v1, applyCurve(k0, p, raw))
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
