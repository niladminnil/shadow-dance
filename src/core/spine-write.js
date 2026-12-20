// Spine JSON 使用两种曲线坐标系。4.x 每个通道单独记录时间和值，3.8 共用一条单位曲线。
import { curveFn, curveOf, locateKey, parseColor, formatColor } from './math.js'
import { spineBezier } from './spine43.js'

const entries = value => Object.entries(value || {})
const pick = (value, keys) => Object.fromEntries(keys.filter(k => value[k] != null).map(k => [k, value[k]]))
const put = (map, key, value) => {
  Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true })
  return value
}
const child = (map, key) => Object.hasOwn(map, key) ? map[key] : put(map, key, {})
const hasContent = value => value && (typeof value !== 'object' || Object.values(value).some(hasContent))
const when = key => key.time ?? 0
const timeKey = k => ({ time: when(k) })
const vector = (...names) => values => Object.fromEntries(names.map((name, i) => [name, values[i]]))
const close = (a, b) => Math.abs(a - b) < 1e-9

function context(version, trace) {
  const target = /^(3\.8|4\.[0123])(?:\.|$)/.exec(version)?.[1]
  if (!target) throw new RangeError('不支持的 Spine JSON 版本 ' + version + '，请选择 3.8、4.0、4.1、4.2 或 4.3')
  const dropped = new Set(), converted = new Set()
  return {
    modern: target !== '3.8', attachments: target >= '4.1', physics: target >= '4.2', v43: target === '4.3',
    drop(message) { dropped.add(message); trace?.({code:'SPINE_OMIT',...this.ref,message}) },
    convert(message) { converted.add(message); trace?.({code:'SPINE_CONVERT',...this.ref,message}) },
    report() {
      return {
        adapter: 'spine-json', version, dropped: [...dropped], converted: [...converted],
        lossless: !dropped.size && !converted.size, warnings: [...dropped, ...converted],
      }
    },
  }
}

function handles(k, next, channel, a, b) {
  const curve = curveOf(k, channel)
  if (!curve) return k.curveAbsolute?.[channel]
  if (curve === 'stepped') return null
  const t = when(k), span = when(next) - t
  return [t + curve[0] * span, a + curve[1] * (b - a), t + curve[2] * span, a + curve[3] * (b - a)]
}

// 如果不同通道不能用同一条单位曲线表示，返回 false 并仅烘焙受影响的区间。
function writeCurve(out, k, next, a, b, ctx, channelMap) {
  if (k.curve === 'stepped') { out.curve = 'stepped'; return true }
  const span = when(next) - when(k)
  if (span <= 0 || !(k.curve || k.curveAbsolute)) return true
  const points = a.map((v, i) => handles(k, next, channelMap?.[i] ?? i, v, b[i]))
  if (!points.some(Boolean)) return true
  if (ctx.modern) {
    out.curve = points.flatMap((cp, i) => cp || [when(k), a[i], when(next), b[i]])
    return true
  }
  let common
  for (const [i, cp] of points.entries()) {
    const delta = b[i] - a[i]
    if (close(delta, 0)) {
      if (cp && !(close(cp[1], a[i]) && close(cp[3], b[i]))) return false
      continue
    }
    let c = cp ? [(cp[0] - when(k)) / span, (cp[1] - a[i]) / delta, (cp[2] - when(k)) / span, (cp[3] - a[i]) / delta] : [0, 0, 1, 1]
    if (close(c[0], c[1]) && close(c[2], c[3])) c = [0, 0, 1, 1]
    if (common && c.some((v, j) => !close(v, common[j]))) return false
    common = c
  }
  if (common) [out.curve, out.c2, out.c3, out.c4] = common
  return true
}

function sample(keys, t, read, fallback, channelMap) {
  if (!keys?.length || t < when(keys[0])) return fallback
  const { k0, k1 } = locateKey(keys, t)
  const a = read(k0)
  if (!k1 || k0.curve === 'stepped' || t === when(k0)) return a
  const b = read(k1), span = when(k1) - when(k0), f = (t - when(k0)) / span
  return a.map((v, i) => {
    const cp = handles(k0, k1, channelMap?.[i] ?? i, v, b[i])
    if (!cp) return v + f * (b[i] - v)
    if (k0.curveAbsolute) return spineBezier(t,when(k0),when(k1),v,b[i],cp)
    const x = curveFn((cp[0] - when(k0)) / span, 1/3, (cp[2] - when(k0)) / span, 2/3)(f)
    const u = 1 - x
    return u ** 3 * v + 3 * u * u * x * cp[1] + 3 * u * x * x * cp[3] + x ** 3 * b[i]
  })
}

// 限制畸形超长时间轴的内存开销。保留所有原关键帧时间和阶跃前的值。
function bake(lists, read) {
  const keys = lists.flat(), times = new Set(keys.map(when))
  let first = Infinity, last = -Infinity
  for (const k of keys) {
    first = Math.min(first, when(k))
    last = Math.max(last, when(k))
  }
  const frames = Math.min(120000, Math.ceil((last - first) * 60))
  for (let i = 1; i < frames; i++) times.add(first + i * (last - first) / frames)
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      const time = when(list[i])
      if (time > first && (i === 0 || list[i - 1].curve === 'stepped')) {
        times.add(Math.max(first, time - 1e-5))
      }
    }
  }
  return [...times].sort((a, b) => a - b).map(time => ({ time, ...read(time) }))
}

function timeline(keys, ctx, path, read, write, channelMap) {
  const frames = []
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], next = keys[i + 1], a = read(k)
    const frame = { time: when(k), ...write(a, k) }
    frames.push(frame)
    if (!next) continue
    if (!writeCurve(frame, k, next, a, read(next), ctx, channelMap)) {
      ctx.convert(path + ' 的独立曲线或回弹已按时间采样转换')
      const segment = [k, next]
      frames.push(...bake([segment], time => write(sample(segment, time, read, null, channelMap), k)).slice(1, -1))
    }
  }
  return frames
}

function inherit(value) {
  return ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection']
    .find(v => v.toLowerCase() === String(value).toLowerCase()) || 'normal'
}

function boneTracks(tracks, ctx, path) {
  const out = {}
  if (tracks.rotate?.length) {
    out.rotate = timeline(tracks.rotate, ctx, path + '.rotate', k => [k.angle ?? k.value ?? 0], vector(ctx.modern ? 'value' : 'angle'))
  }
  if (tracks.inherit?.length) {
    if (ctx.physics) out.inherit = tracks.inherit.map(k => ({ time: when(k), inherit: inherit(k.inherit) }))
    else ctx.drop(path + '.inherit 动态继承需要 Spine 4.2')
  }
  for (const kind of ['translate', 'scale', 'shear']) {
    const x = tracks[kind + 'x'] || tracks[kind + 'X'], y = tracks[kind + 'y'] || tracks[kind + 'Y']
    const both = tracks[kind], fallback = kind === 'scale' ? 1 : 0
    const scalar = k => [k.value ?? fallback], pair = k => [k.x ?? fallback, k.y ?? fallback]
    const write = vector('x', 'y'), label = path + '.' + kind
    if (!x?.length && !y?.length) {
      if (both?.length) out[kind] = timeline(both, ctx, label, pair, write)
    } else if (ctx.modern) {
      for (const [i, axis, split] of [[0, 'x', x], [1, 'y', y]]) {
        const keys = split?.length ? split : both
        if (keys?.length) out[kind + axis] = timeline(keys, ctx, label + axis,
          split?.length ? scalar : k => [pair(k)[i]], vector('value'), [split?.length ? 0 : i])
      }
    } else if ((!x?.length || !y?.length) && !both?.length) {
      out[kind] = timeline(x?.length ? x : y, ctx, label, scalar, ([value]) =>
        x?.length ? { x: value, y: fallback } : { x: fallback, y: value })
      ctx.convert(label + ' 分轴转为双轴，另一轴使用设置姿势')
    } else {
      const lists = [x, y, both].filter(keys => keys?.length)
      out[kind] = bake(lists, t => {
        const base = sample(both, t, pair, [fallback, fallback])
        return { x: x?.length ? sample(x, t, scalar, [fallback])[0] : base[0],
          y: y?.length ? sample(y, t, scalar, [fallback])[0] : base[1] }
      })
      ctx.convert(label + ' 独立分轴已采样合并为双轴')
    }
  }
  for (const [kind, keys] of entries(tracks)) {
    if (keys?.length && !/^(rotate|inherit|(translate|scale|shear)[xyXY]?)$/.test(kind)) ctx.drop(path + '.' + kind + ' 未知骨骼轨道')
  }
  return out
}

function colorValues(hex, alpha) {
  const { r, g, b, a } = parseColor(hex)
  return alpha ? [r, g, b, a] : [r, g, b]
}
function hex([r, g, b, a]) { return formatColor({ r, g, b, a }, a != null) }

function slotTracks(tracks, slot, ctx, path) {
  const out = {}
  if (tracks.attachment?.length) out.attachment = tracks.attachment.map(k => ({ time: when(k), name: k.name ?? null }))
  const rows = []
  for (const [key, alias] of [['rgba', 'color'], ['rgb'], ['rgba2', 'twoColor'], ['rgb2'], ['alpha']]) {
    const keys = tracks[key] || (alias && tracks[alias])
    if (!keys?.length) continue
    const rgba = key.startsWith('rgba'), two = key.endsWith('2'), count = rgba ? 4 : 3
    const read = k => key === 'alpha' ? [k.value ?? 0] : two
      ? [...colorValues(k.light, rgba), ...colorValues(k.dark || '000000', false)] : colorValues(k.color, rgba)
    const write = values => key === 'alpha' ? { value: values[0] } : two
      ? { light: hex(values.slice(0, count)), dark: hex(values.slice(count)) } : { color: hex(values) }
    rows.push({ key, alias, keys, read, write, two, count })
  }
  if (ctx.modern || rows.every(r => r.alias)) {
    for (const r of rows) out[ctx.modern ? r.key : r.alias] = timeline(r.keys, ctx, path + '.' + r.key, r.read, r.write)
  } else {
    const two = rows.some(r => r.two)
    out[two ? 'twoColor' : 'color'] = bake(rows.map(r => r.keys), t => {
      const light = colorValues(slot?.color, true)
      let dark = colorValues(slot?.dark || '000000', false)
      for (const row of rows) {
        const values = sample(row.keys, t, row.read, null)
        if (!values) continue
        if (row.key === 'alpha') light[3] = values[0]
        else {
          for (let i = 0; i < row.count; i++) light[i] = values[i]
          if (row.two) dark = values.slice(row.count)
        }
      }
      return two ? { light: hex(light), dark: hex(dark) } : { color: hex(light) }
    })
    ctx.convert(path + ' 独立颜色及透明度已采样合并为 8 位颜色')
  }
  for (const [kind, keys] of entries(tracks)) {
    if (keys?.length && !['attachment','color','twoColor','rgb','rgba','rgb2','rgba2','alpha'].includes(kind)) ctx.drop(path + '.' + kind + ' 未知插槽轨道')
  }
  return out
}

const mixNames = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']
const oldNames = ['rotateMix', 'translateMix', 'scaleMix', 'shearMix']
function mixes(k, ctx, label, path) {
  const r = k.mixRotate ?? k.rotateMix ?? 1, x = k.mixX ?? k.translateMix ?? 1, y = k.mixY ?? k.translateMixY ?? x
  const sx = k.mixScaleX ?? k.scaleMix ?? 1, sy = k.mixScaleY ?? k.scaleMixY ?? sx, shear = k.mixShearY ?? k.shearMix ?? 1
  if (ctx.modern) return path ? [r, x, y] : [r, x, y, sx, sy, shear]
  if (x !== y || (!path && sx !== sy)) ctx.drop(label + ' 的 Y 轴混合已改用 X 轴混合')
  return path ? [r, x] : [r, x, sx, shear]
}
function mixWriter(ctx, path) {
  return vector(...(ctx.modern ? mixNames.slice(0, path ? 3 : 6) : oldNames.slice(0, path ? 2 : 4)))
}
function mixTrack(keys, ctx, label, path = false) {
  const isModern = keys.some(k => k.curveAbsolute || mixNames.some(name => k[name] != null))
  const map = ctx.modern === isModern ? null : ctx.modern ? [0,1,1,2,2,3] : [0,1,3,5]
  if (!ctx.modern && keys.some(k => {
    const handles = k.curveAbsolute || (Array.isArray(k.curve?.[0]) && k.curve)
    return handles && ((handles[2] && JSON.stringify(handles[1]) !== JSON.stringify(handles[2])) ||
      (!path && handles[4] && JSON.stringify(handles[3]) !== JSON.stringify(handles[4])))
  })) ctx.drop(label + ' 的 Y 轴混合曲线已改用 X 轴曲线')
  return timeline(keys, ctx, label, k => mixes(k, ctx, label, path), mixWriter(ctx, path), map)
}

function attachmentTracks(out, anim, ctx, label) {
  for (const [skin, slots] of entries(anim.deform)) for (const [slot, attachments] of entries(slots)) {
    for (const [name, keys] of entries(attachments)) {
      if (!keys?.length) continue
      const result = keys.map((key, i) => {
        const frame = { time: when(key), ...pick(key, ['offset','vertices']) }
        if (keys[i + 1]) writeCurve(frame, key, keys[i + 1], [0], [1], ctx)
        return frame
      })
      const table = child(child(child(out, ctx.attachments ? 'attachments' : 'deform'), skin), slot)
      if (ctx.attachments) child(table, name).deform = result
      else put(table, name, result)
    }
  }
  for (const [skin, slots] of entries(anim.attachments)) for (const [slot, attachments] of entries(slots)) {
    for (const [name, tracks] of entries(attachments)) {
      if (!tracks.sequence?.length) continue
      if (!ctx.attachments) { ctx.drop(label + '/' + skin + '/' + slot + '/' + name + ' 序列轨道需要 Spine 4.1+'); continue }
      const table = child(child(child(child(out, 'attachments'), skin), slot), name)
      table.sequence = tracks.sequence.map(k => ({ time: when(k), ...pick(k, ['mode','index','delay']) }))
    }
  }
}

const eventFields = ['int','float','string','volume','balance']
const properties = ['inertia','strength','damping','mass','wind','gravity','mix']
function animation(anim, ctx, label, slots) {
  const out = {}
  for (const [name, tracks] of entries(anim.bones)) {
    ctx.ref={animation:label,bone:name}
    const result = boneTracks(tracks, ctx, label + '.bones.' + name)
    if (Object.keys(result).length) put(child(out, 'bones'), name, result)
  }
  for (const [name, tracks] of entries(anim.slots)) {
    ctx.ref={animation:label,slot:name}
    const result = slotTracks(tracks, slots.get(name), ctx, label + '.slots.' + name)
    if (Object.keys(result).length) put(child(out, 'slots'), name, result)
  }
  for (const [name, keys] of entries(anim.ik)) {
    ctx.ref={animation:label,group:'ik',name}
    if (keys?.length) put(child(out, 'ik'), name, timeline(keys, ctx, label + '.ik.' + name,
      k => [k.mix ?? 1, k.softness ?? 0], ([mix, softness], k) => ({ mix, softness, ...pick(k, ['bendPositive','compress','stretch']) })))
  }
  for (const [name, keys] of entries(anim.transform)) {
    ctx.ref={animation:label,group:'transform',name}
    if (ctx.excluded.has(name) || (ctx.v43 && !ctx.transforms.has(name))) {
      ctx.drop(label + '.transform.' + name + ' 缺少可导出的变换约束')
      continue
    }
    if (keys?.length) put(child(out, 'transform'), name, mixTrack(keys, ctx, label + '.transform.' + name))
  }
  for (const [name, data] of entries(anim.paths || anim.path)) {
    ctx.ref={animation:label,group:'paths',name}
    const tracks = Array.isArray(data) ? { position: data } : data, table = {}
    const path = label + '.path.' + name
    for (const field of ['position', 'spacing']) {
      if (tracks[field]?.length) table[field] = timeline(tracks[field], ctx, path + '.' + field,
        k => [k.value ?? k[field] ?? 0], vector(ctx.modern ? 'value' : field))
    }
    if (tracks.mix?.length) table.mix = mixTrack(tracks.mix, ctx, path + '.mix', true)
    if (Object.keys(table).length) put(child(out, 'path'), name, table)
  }
  for (const [name, tracks] of entries(anim.physics)) {
    ctx.ref={animation:label,group:'physics',name}
    if (!ctx.physics) { ctx.drop(label + '.physics.' + name + ' 物理轨道需要 Spine 4.2'); continue }
    for (const [kind, keys] of entries(tracks)) {
      if (!keys?.length) continue
      const path = label + '.physics.' + name + '.' + kind
      if (!properties.includes(kind) && kind !== 'reset') { ctx.drop(path + ' 未知物理轨道'); continue }
      child(child(out, 'physics'), name)[kind] = kind === 'reset' ? keys.map(timeKey)
        : timeline(keys, ctx, path, k => [k.value ?? 0], vector('value'))
    }
  }
  ctx.ref={animation:label}
  if (anim.color && ctx.v43) out.color = anim.color
  if (anim.color && !ctx.v43 && anim.color !== 'ffffffff') ctx.drop(label+' 动作颜色需要 Spine 4.3')
  for (const [name, tracks] of entries(anim.slider)) {
    ctx.ref={animation:label,group:'slider',name}
    if (!ctx.v43 || !ctx.sliders.has(name)) { ctx.drop(label+'.slider.'+name+' 滑块轨需要有效的 Spine 4.3 滑块'); continue }
    for (const [field,keys] of entries(tracks)) {
      if (!['time','mix'].includes(field)) { ctx.drop(label+'.slider.'+name+' 未知属性 '+field); continue }
      if (keys?.length) child(child(out,'slider'),name)[field] = timeline(keys,ctx,label+'.slider.'+name+'.'+field,k=>[k.value ?? 1],vector('value'))
    }
  }
  ctx.ref={animation:label}
  if (anim.drawOrderFolder?.length) {
    if (ctx.v43) out.drawOrderFolder = anim.drawOrderFolder.map(f=>({slots:f.slots.slice(),keys:f.keys.map(k=>({time:when(k),...pick(k,['offsets'])}))}))
    else ctx.drop(label+' 分组层序需要 Spine 4.3')
  }
  attachmentTracks(out, anim, ctx, label)
  if (anim.drawOrder?.length) out.drawOrder = anim.drawOrder.map(k => ({ time: when(k), ...pick(k, ['offsets']) }))
  if (anim.events?.length) out.events = anim.events.map(k => ({ time: when(k), name: k.name, ...pick(k, eventFields) }))
  if (hasContent(anim.studioInputs)) ctx.drop(label + '.studioInputs 参数动画仅供影舞使用，不写出')
  if (anim.dst) ctx.drop(label + '.dst 原生逐帧数据仅供影舞使用，不写出')
  if (anim.duration > 0) {
    let last = 0
    const visit = value => {
      if (Array.isArray(value)) { if (value.length) last = Math.max(last, when(value.at(-1))); return }
      if (value && typeof value === 'object') Object.values(value).forEach(visit)
    }
    visit(out)
    for (const folder of out.drawOrderFolder || []) visit(folder.keys)
    if (last + 1e-4 < anim.duration) ctx.drop(label + ' 的显式时长会缩短至最后一个关键帧')
  }
  return out
}

function vertices(at) {
  const values = at.vertices || []
  if (!at.bones) return values.slice()
  const result = []
  for (let i = 0, j = 0; i < at.bones.length;) {
    const count = at.bones[i++]
    if (!Number.isInteger(count) || count < 0 || count > at.bones.length - i || j + count * 3 > values.length) {
      throw new Error('加权顶点的骨骼索引和权重数量不一致')
    }
    result.push(count)
    for (let n = 0; n < count; n++) result.push(at.bones[i++], values[j++], values[j++], values[j++])
  }
  return result
}

function attachment(at, name, ctx, label) {
  const type = at.type || 'region'
  const out = type === 'region' ? {} : { type }
  if (at.path && at.path !== name) out.path = at.path
  if (at.color) out.color = at.color
  if (at.sequence) {
    if (ctx.attachments) out.sequence = pick(at.sequence, ['count','start','digits','setup'])
    else {
      const suffix = (at.sequence.start ?? 1) + (at.sequence.setup ?? 0)
      out.path = (at.path || name) + String(suffix).padStart(Math.min(64, at.sequence.digits ?? 0), '0')
      ctx.convert(label + ' 的序列图像已固定为设置帧')
    }
  }
  if (type === 'region' || type === 'point') {
    Object.assign(out, pick(at, ['x','y','rotation']))
    if (type === 'region') Object.assign(out, pick(at, ['width','height','scaleX','scaleY']))
  } else if (type === 'linkedmesh') {
    if (at.slot && !ctx.v43) {
      if (!at.vertices || !at.triangles || !at.uvs) throw new Error(label+' 跨槽链接请导出为 Spine 4.3，或先转换为独立网格')
      ctx.convert(label+' 跨槽链接以独立网格写出，不再跟随源变形')
      return attachment({...at,type:'mesh'},name,ctx,label)
    }
    if (ctx.v43 && at.slot) out.slot = at.slot
    Object.assign(out, pick(at, ['parent','skin','width','height']))
    if ((at.timelines ?? at.deform) === false) out[ctx.attachments ? 'timelines' : 'deform'] = false
  } else if (type === 'mesh') {
    Object.assign(out, pick(at, ['uvs','triangles','hull','edges','width','height','dstRegion','dstFrame','dstFrameBox','dstExportRect']))
    out.vertices = vertices(at)
  } else if (['clipping','boundingbox','path'].includes(type)) {
    out.vertexCount = at.vertexCount ?? (at.vertices || []).length / 2
    out.vertices = vertices(at)
    if (type === 'clipping') Object.assign(out, pick(at, ['end']))
    if (type === 'clipping' && ctx.v43) Object.assign(out,pick(at,['convex','inverse']))
    if (type === 'clipping' && at.inverse && !ctx.v43) ctx.drop(label+' 逆向裁剪需要 Spine 4.3')
    if (type === 'path') Object.assign(out, pick(at, ['closed','constantSpeed','lengths']))
  } else { ctx.drop(label + ' 不支持的附件类型 ' + type); return null }
  return out
}

function encode(doc, version, trace) {
  const ctx = context(version, trace), meta = doc.skeleton || {}
  ctx.excluded = new Set()
  ctx.transforms = new Set()
  ctx.sliders = new Set()
  const skeleton = { ...pick(meta, ['hash','x','y','width','height','fps','images','audio']), spine: version }
  if (ctx.physics && meta.referenceScale != null) skeleton.referenceScale = meta.referenceScale
  else if (meta.referenceScale != null && meta.referenceScale !== 100) ctx.drop('referenceScale 参考缩放需要 Spine 4.2')
  if (hasContent(doc.studio)) ctx.drop('studio 参数、驱动、状态、镜头与音频编排仅供影舞使用，不写出')
  const out = { skeleton, bones: [], slots: [], skins: [], events: {}, animations: {} }
  for (const b of doc.bones || []) {
      ctx.ref={bone:b.name}
    const bone = pick(b, ['name','parent','skin','color'])
    for (const field of ['length','x','y','rotation','shearX','shearY']) if (b[field]) bone[field] = b[field]
    for (const field of ['scaleX','scaleY']) if (b[field] != null && b[field] !== 1) bone[field] = b[field]
    const mode = inherit(b.inherit ?? b.transform)
    if (mode !== 'normal') bone[ctx.physics ? 'inherit' : 'transform'] = mode
    if (ctx.physics) Object.assign(bone, pick(b, ['icon','visible']))
    else if (b.icon || b.visible === false) ctx.drop('骨骼图标或可见性需要 Spine 4.2')
    if (ctx.v43) Object.assign(bone, pick(b, ['iconSize','iconRotation']))
    else if ((b.iconSize != null && b.iconSize !== 1) || b.iconRotation) ctx.drop('骨骼图标尺寸和旋转需要 Spine 4.3')
    out.bones.push(bone)
  }
  for (const s of doc.slots || []) {
      ctx.ref={slot:s.name}
    const slot = pick(s, ['name','bone','attachment','color','dark','blend'])
    if (ctx.physics) Object.assign(slot, pick(s, ['visible']))
    else if (s.visible === false) ctx.drop('插槽可见性需要 Spine 4.2')
    out.slots.push(slot)
  }
  const common = ['name','order','bones','target','skin']
  if (doc.ik?.length) out.ik = doc.ik.map(c => pick(c, [...common,'mix','softness','bendPositive','compress','stretch','uniform']))
  for (const [i,c] of (doc.ik || []).entries()) if (c.scaleY === 'volume') {
      ctx.ref={group:'ik',name:c.name}
    if (ctx.v43) out.ik[i].scaleY = c.scaleY
    else ctx.drop(c.name+' IK 保持面积需要 Spine 4.3')
  }
  for (const c of doc.slider || []) {
      ctx.ref={group:'slider',name:c.name,bone:c.bone}
    if (!ctx.v43) { ctx.drop('slider.'+c.name+' 滑块需要 Spine 4.3'); continue }
    if (!Object.hasOwn(doc.animations || {},c.animation)) {ctx.drop('slider.'+c.name+' 动作不存在 '+c.animation);continue}
    ctx.sliders.add(c.name)
    const slide = pick(c,['name','order','skin','loop','additive','animation','mix','time','max'])
    if (c.bone) Object.assign(slide,pick(c,['bone','property','local','from','to','scale']))
    ;(out.slider ||= []).push(slide)
  }
  for (const kind of ['transform','path']) {
    if (!doc[kind]?.length) continue
    const path = kind === 'path'
    const fields = path ? ['positionMode','spacingMode','rotateMode','position','spacing'] : ['local','relative','x','y','scaleX','scaleY','shearY']
    out[kind] = doc[kind].filter(c=>{
      ctx.ref={group:kind,name:c.name}
      if (path) return true
      if (!ctx.v43 && c.properties) {
        ctx.drop('transform.'+c.name+' 的属性映射需要 Spine 4.3')
        ctx.excluded.add(c.name)
        return false
      }
      ctx.transforms.add(c.name)
      return true
    }).map(c => {
      const label = kind + '.' + c.name
      ctx.ref={group:kind,name:c.name}
      const item = pick(c, [...common,'rotation',...fields])
      if (!path && ctx.v43) Object.assign(item,pick(c,['properties','localSource','localTarget','clamp','additive']))
      if (!ctx.modern && item.spacingMode === 'proportional') {
        item.spacingMode = 'percent'
        ctx.convert(label + ' 比例间距已转为百分比')
      }
      return Object.assign(item, mixWriter(ctx, path)(mixes(c, ctx, label, path)))
    })
  }
  if (doc.physics?.length) {
    if (ctx.physics) out.physics = doc.physics.map(c => {
      ctx.ref={group:'physics',name:c.name,bone:c.bone}
      const body = pick(c, ['name','bone','order','skin','x','y','rotate','scaleX','shearX','limit','fps',...properties,...properties.map(p => p + 'Global')])
      if (c.scaleY && c.scaleY !== 'none') {
        if (ctx.v43) body.scaleY = c.scaleY
        else ctx.drop(c.name+' 物理 scaleY 需要 Spine 4.3')
      }
      if (c.massInverse != null && body.mass == null) {
        body.mass = c.massInverse === 0 ? Number.MAX_VALUE : 1 / c.massInverse
        if (c.massInverse === 0) ctx.convert(c.name + ' 无穷质量使用最大有限值近似')
      }
      return body
    })
    else {
      for (const c of doc.physics) {
        ctx.ref={group:'physics',name:c.name,bone:c.bone}
        ctx.drop('physics 物理约束需要 Spine 4.2')
      }
      // 删除物理约束后，旧运行时依次查找 0..N-1，必须消除执行顺序中的空洞。
      const constraints = ['ik','transform','path'].flatMap(kind => out[kind] || [])
      constraints.sort((a,b) => (a.order ?? 0) - (b.order ?? 0)).forEach((c,i) => { c.order = i })
    }
  }
  for (const s of doc.skins || []) {
      ctx.ref={skin:s.name}
    const skin = { ...pick(s, ['name','bones','ik','transform','path']), attachments: {} }
    if (skin.transform) skin.transform = skin.transform.filter(n=>ctx.transforms.has(n))
    if (s.slider && ctx.v43) skin.slider = s.slider.filter(n=>ctx.sliders.has(n))
    if (ctx.physics) Object.assign(skin, pick(s, ['physics','color']))
    else if (s.physics?.length || s.color) ctx.drop(s.name + ' 皮肤颜色或物理绑定需要 Spine 4.2')
    for (const [slot, items] of entries(s.attachments)) for (const [name, at] of entries(items)) {
      ctx.ref={skin:s.name,slot,attachment:name}
      const value = attachment(at, name, ctx, s.name + '/' + slot + '/' + name)
      if (value) put(child(skin.attachments, slot), name, value)
    }
    out.skins.push(skin)
  }
  const slots = new Map(out.slots.map(s => [s.name, s]))
  for (const [name, event] of entries(doc.events)) put(out.events, name, pick(event, [...eventFields,'audio']))
  for (const [name, anim] of entries(doc.animations)) put(out.animations, name, animation(anim, ctx, name, slots))
  // Pin the editor's event defaults. 4.2 TS uses 1/0 for omitted audio keys;
  // 4.3.13 TS reads omitted balance from the definition's volume.
  if (ctx.physics) {
    for (const def of Object.values(out.events)) if (def.audio) {
      def.volume ??= 1
      def.balance ??= 0
    }
    for (const clip of Object.values(out.animations)) for (const key of clip.events || []) {
      const def = out.events[key.name]
      if (!def?.audio) continue
      key.volume ??= def.volume
      key.balance ??= def.balance
    }
  }
  if (ctx.v43) writeSpine43(out, ctx)
  else if (ctx.excluded.size || doc.slider?.length) {
    const sorted=['ik','path','transform','physics'].flatMap(k=>out[k] || [])
    sorted.sort((a,b)=>(a.order||0)-(b.order||0)).forEach((c,i)=>c.order=i)
  }
  return { out, report: ctx.report() }
}

// 4.3 物理默认值变化。明确写出旧默认值，避免切换版本后运动改变。
function writeSpine43(out, ctx) {
  const constraints = []
  for (const type of ['ik', 'path', 'physics','transform','slider']) {
    for (const item of out[type] || []) {
      const constraint = { type, ...item }
      if (type === 'path') {
        constraint.slot = constraint.target
        delete constraint.target
      } else if (type === 'ik') {
        if (constraint.uniform) constraint.scaleY = 'uniform'
        delete constraint.uniform
      } else if (type === 'transform') {
        constraint.source = constraint.target
        delete constraint.target
        if (!constraint.properties) {
          constraint.properties = Object.fromEntries(['rotate','x','y','scaleX','scaleY','shearY'].map(k=>[k,{to:{[k]:{}}}]))
          constraint.localSource = constraint.localTarget = !!constraint.local
          constraint.additive = !!constraint.relative
        }
        delete constraint.local
        delete constraint.relative
      } else if (type === 'physics') {
        constraint.inertia ??= 1
        constraint.damping ??= 1
      }
      constraints.push(constraint)
    }
    delete out[type]
  }
  constraints.sort((a,b) => (a.order || 0) - (b.order || 0))
  for (const constraint of constraints) delete constraint.order
  if (constraints.length) out.constraints = constraints
  for (const skin of out.skins) {
    for (const table of Object.values(skin.attachments)) for (const item of Object.values(table)) {
      if (item.type !== 'linkedmesh') continue
      item.source = item.parent
      delete item.parent
    }
  }
}

export function spineExportReport(doc, version = '4.2.0', trace) {
  return encode(doc, version, trace).report
}

export function serializeDoc(doc, opts = {}) {
  const { out, report } = encode(doc, opts.version || '4.2.0')
  if (opts.strict && !report.lossless) throw new Error(report.warnings.join('\n'))
  return out
}
