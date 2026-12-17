import { entries, inherits, mixFields, ordinal, requireSkel as check } from './skel-output.js'

const kinds = ['ik','transform','path','physics']
const jointKinds = ['ik','path','transform','physics','slider']
const properties = ['rotate','x','y','scaleX','scaleY','shearY']
const attachmentKinds = ['region','boundingbox','mesh','linkedmesh','path','point','clipping']
const has = (value, bit) => value ? bit : 0

function buildIndex(group, names) {
  const map = new Map()
  for (const name of names) {
    check(name && !map.has(name), group + ' 名称为空或重复 ' + name)
    map.set(name, map.size)
  }
  return map
}

export function setupContext(data) {
  const modern = /^4\.3(?:\.|$)/.test(data.skeleton.spine)
  const tables = {}
  const [base, ...others] = [data.skins.find(s=>s.name==='default'), ...data.skins.filter(s=>s.name!=='default')]
  check(data.skins.filter(s=>s.name==='default').length <= 1, 'default 皮肤重复')
  const skins = base && entries(base.attachments).length ? [base,...others] : others
  tables.skins = buildIndex('skins', skins.map(s=>s.name))
  tables.events = buildIndex('events', Object.keys(data.events))
  tables.animations = buildIndex('animations', Object.keys(data.animations))
  for (const type of ['bones','slots',...kinds]) tables[type] = buildIndex(type,(data[type] || []).map(v=>v.name))
  if (modern) {
    tables.slider=new Map()
    for (const [i,c] of (data.constraints || []).entries()) {
      check(c.name && !tables[c.type].has(c.name), c.type+' 约束名称为空或重复 '+c.name)
      tables[c.type].set(c.name,i)
    }
  }
  const index = (type, name) => {
    const i = tables[type].get(name)
    check(i != null, '找不到 ' + type + ' 引用 ' + name)
    return i
  }
  return { data, index, base, others, skins, modern }
}

function mapping(w,c) {
  const fields=entries(c.properties)
  check(fields.length && fields.length<=6,c.name+' 变换属性数量无效')
  w.byte(has(c.skin,1) | has(c.localSource,2) | has(c.localTarget,4) | has(c.additive,8) | has(c.clamp,16) | fields.length<<5)
  for (const [key,rule] of fields) {
    w.byte(ordinal(properties,key))
    w.float(rule.offset ?? 0)
    const targets=entries(rule.to)
    check(targets.length,c.name+' 变换属性缺少目标')
    w.byte(targets.length)
    for (const [dest,out] of targets) {
      w.byte(ordinal(properties,dest))
      w.floats([out.offset ?? 0,out.max ?? 1,out.scale ?? 1])
    }
  }
  w.byte(63)
  w.fields(c,['rotation','x','y','scaleX','scaleY','shearY'])
  w.byte(63)
  w.fields(c,mixFields,1)
}

function writeConstraint(w, kind, c, {index,modern}) {
  w.string(c.name)
  if (modern) w.byte(ordinal(jointKinds,kind))
  else w.int(c.order ?? 0)
  if (kind==='slider') {
    w.byte(56 | has(c.skin,1) | has(c.loop,2) | has(c.additive,4) | has(c.bone,64) | has(c.local,128))
    w.float((c.bone ? c.max : c.time) ?? 0)
    w.float(c.mix ?? 1)
    if (c.bone) {
      w.int(index('bones',c.bone))
      w.float(c.from ?? 0)
      w.byte(ordinal(properties,c.property))
      w.floats([c.to ?? 0,c.scale ?? 1])
    }
    return
  }
  if (kind === 'physics') {
    w.int(index('bones', c.bone))
    w.byte(has(c.skin,1) | 254)
    w.fields(c,['x','y','rotate'])
    const scaleX=c.scaleX ?? 0
    if (modern) check(scaleX>=0,c.name+' 物理缩放不能为负数')
    if (modern && c.scaleY && c.scaleY!=='none') {
      check(scaleX>0 && scaleX<=1, c.name+' 的物理 scaleY 要求 0 < scaleX ≤ 1')
      w.float(-scaleX-ordinal(['none','uniform','volume'],c.scaleY))
    } else w.float(scaleX)
    w.float(c.shearX ?? 0)
    w.float(c.limit ?? 5000)
    check((c.fps ?? 60) > 0 && (c.mass ?? 1) > 0, c.name+' 的物理频率或质量无效')
    w.byte(c.fps ?? 60)
    w.floats([c.inertia ?? 1,c.strength ?? 100,c.damping ?? 1,1/(c.mass ?? 1),c.wind ?? 0,c.gravity ?? 0])
    const fields = ['inertia','strength','damping','mass','wind','gravity','mix']
    w.byte(fields.reduce((mask,field,i)=>mask | has(c[field+'Global'],1<<i),128))
    w.float(c.mix ?? 1)
    return
  }
  if (kind === 'path' && !modern) w.bool(c.skin)
  check(c.bones?.length && (kind!=='ik' || c.bones.length<=2), c.name+' 约束骨骼数量无效')
  w.int(c.bones.length)
  for (const name of c.bones) w.int(index('bones',name))
  w.int(index(kind==='path' ? 'slots' : 'bones',c.target ?? c.slot ?? c.source))
  if (kind === 'ik') {
    if (modern) {
      const scale=ordinal(['none','uniform','volume'],c.scaleY || 'none')
      w.byte(224 | has(c.skin,1) | has(scale,2) | has(c.bendPositive===false,4) | has(c.compress,8) | has(c.stretch,16))
      if (scale) w.byte(scale)
    } else w.byte(224 | has(c.skin,1) | has(c.bendPositive!==false,2) | has(c.compress,4) | has(c.stretch,8) | has(c.uniform,16))
    w.float(c.mix ?? 1)
    w.float(c.softness ?? 0)
  } else if (kind === 'transform') {
    if (modern) return mapping(w,c)
    w.byte(248 | has(c.skin,1) | has(c.local,2) | has(c.relative,4))
    w.fields(c,['rotation','x','y','scaleX','scaleY'])
    w.byte(127)
    w.float(c.shearY ?? 0)
    w.fields(c,mixFields,1)
  } else {
    const position = ordinal(['fixed','percent'], c.positionMode ?? 'percent')
    const spacing = ordinal(['length','fixed','percent','proportional'], c.spacingMode ?? 'length')
    const rotation = ordinal(['tangent','chain','chainScale'], c.rotateMode ?? 'tangent')
    const flags=position | spacing << 1 | rotation << 3
    w.byte(128 | (modern ? (flags<<1) | has(c.skin,1) : flags))
    w.fields(c,['rotation','position','spacing'])
    w.fields(c,mixFields.slice(0,3),1)
  }
}

function writeVertices(w, a, count, weighted, {data,modern}) {
  w.int(count)
  if (!weighted) {
    check(a.vertices.length === count*2, '顶点数量不一致')
    w.floats(a.vertices)
    return
  }
  const boneCount=data.bones.length
  if (modern) w.int(a.bones.length)
  let r=0, v=0
  for (let p=0;p<count;p++) {
    const n=a.bones[r++]
    check(n>0 && n<=boneCount, '加权顶点的影响骨骼数无效')
    w.int(n)
    let sum=0
    for (let i=0;i<n;i++) {
      const bone=a.bones[r++]
      check(bone < boneCount, '加权顶点的骨骼索引越界')
      w.int(bone)
      w.float(a.vertices[v++])
      w.float(a.vertices[v++])
      const weight=a.vertices[v++]
      check(weight>=0 && weight<=1, '顶点权重超出范围')
      sum+=weight
      w.float(weight)
    }
    check(Math.abs(sum-1)<=.001, '顶点权重总和不为 1')
  }
  check(r===a.bones.length && v===a.vertices.length, '加权顶点数据长度与顶点数不一致')
}

function writeAttachment(w, ctx, slot, key, a) {
  const { data, index } = ctx
  const type = a.type || 'region'
  const name = a.name || key
  const path = a.path || name
  const weighted = !!a.bones
  const textured = ['region','mesh','linkedmesh'].includes(type)
  check(textured || !a.sequence,slot+'/'+key+' 不支持序列纹理')
  check(!a.dstRegion && !a.dstFrame && !a.dstFrameBox && !a.dstExportRect,slot+'/'+key+' 含饥荒原生映射，无法写入 SKEL')
  let flags = ordinal(attachmentKinds,type) | has(name!==key,8)
  if (textured) {
    flags |= has(path!==name,16) | has(a.color,32) | has(a.sequence,64)
    if (type==='mesh') flags |= has(weighted,128)
    if (type==='linkedmesh') flags |= has((a.timelines ?? a.deform)!==false,128)
    if (type==='region') flags |= 128
  } else if (type==='path') {
    flags |= has(a.closed,16) | has(a.constantSpeed!==false,32) | has(weighted,64)
  } else flags |= has(weighted,16)
  if (ctx.modern && type==='clipping') flags |= has(a.convex,32) | has(a.inverse,64)
  check(key, '空附件名')
  w.ref(key)
  w.byte(flags)
  if (flags & 8) w.ref(name)
  if (textured) {
    if (flags & 16) w.ref(path)
    if (flags & 32) w.color(a.color)
    if (flags & 64) {
      const seq=a.sequence
      w.int(seq.count)
      w.int(seq.start ?? 1)
      w.int(seq.digits ?? 0)
      w.int(seq.setup ?? 0)
    }
  }
  if (type==='region') {
    w.fields(a,['rotation','x','y'])
    w.fields(a,['scaleX','scaleY'],1)
    w.fields(a,['width','height'])
    return
  }
  if (type==='linkedmesh') {
    if (ctx.modern) w.int(index('slots',a.slot || slot))
    w.int(index('skins',a.skin || 'default'))
    w.ref(a.parent)
    w.fields(a,['width','height'])
    return
  }
  if (type==='mesh') {
    const count = a.uvs.length/2
    // The file contains no triangle count. Consumers infer it from Euler's formula.
    const hull = a.hull || (count*2 - 2 - a.triangles.length/3)
    check(hull>=3 && hull<=count && a.triangles.length===(count*2-hull-2)*3, slot+'/'+key+' 的轮廓数与三角形数量不匹配')
    w.int(hull)
    writeVertices(w,a,count,weighted,ctx)
    w.floats(a.uvs)
    for (const i of a.triangles) {
      check(i<count, slot+'/'+key+' 三角形索引越界')
      w.int(i)
    }
    if (ctx.modern) {
      const slots=ctx.shared.get(a)
      w.int(slots?.size ?? 0)
      for (const i of slots || []) w.int(i)
    }
    w.int(a.edges?.length ?? 0)
    for (const i of a.edges || []) w.int(i)
    w.fields(a,['width','height'])
    return
  }
  if (type==='point') w.fields(a,['rotation','x','y'])
  else {
    if (type==='clipping') {
      check(a.end,slot+'/'+key+' 需要明确的裁剪结束插槽')
      w.int(index('slots',a.end))
    }
    const count=a.vertexCount ?? a.vertices.length/2
    check(count>=3, slot+'/'+key+' 顶点数不足')
    writeVertices(w,a,count,weighted,ctx)
    if (type==='path') {
      check(count%3===0 && a.lengths?.length===count/3, slot+'/'+key+' 的路径长度数量无效')
      w.floats(a.lengths)
    }
  }
  w.color(a.color ?? 'ffffffff')
}

export function writeSetup(w, ctx, doc) {
  const { data, index, base, others, modern } = ctx
  w.int(data.bones.length)
  for (const [i,b] of data.bones.entries()) {
    w.string(b.name)
    if (i===0) check(!b.parent, '首个骨骼必须是根骨骼')
    else {
      const parent=index('bones',b.parent)
      check(parent<i, b.name+' 的父骨骼必须先于子骨骼')
      w.int(parent)
    }
    w.fields(b,['rotation','x','y'])
    w.fields(b,['scaleX','scaleY'],1)
    w.fields(b,['shearX','shearY'])
    if (!modern) w.float(b.length ?? 0)
    w.byte(ordinal(inherits,b.inherit ?? 'normal'))
    if (modern) w.float(b.length ?? 0)
    w.bool(b.skin)
    w.color(b.color ?? '9b9b9bff')
    w.string(b.icon)
    if (modern) w.floats([b.iconSize ?? 1,b.iconRotation ?? 0])
    w.bool(b.visible!==false)
  }
  w.int(data.slots.length)
  for (const s of data.slots) {
    w.string(s.name)
    w.int(index('bones',s.bone))
    w.color(s.color ?? 'ffffffff')
    if (s.dark!=null) { w.byte(0); w.color(s.dark,3) }
    else w.int32(-1)
    w.ref(s.attachment)
    w.int(ordinal(['normal','additive','multiply','screen'],s.blend ?? 'normal'))
    w.bool(s.visible!==false)
  }
  const orders = new Set()
  if (modern) {
    w.int(data.constraints?.length ?? 0)
    for (const c of data.constraints || []) writeConstraint(w,c.type,c,ctx)
  } else for (const kind of kinds) {
    const items = data[kind] || []
    w.int(items.length)
    for (const c of items) {
      orders.add(c.order ?? 0)
      writeConstraint(w,kind,c,ctx)
    }
  }
  const count = kinds.reduce((n,k)=>n+(data[k]?.length ?? 0),0)
  for (let i=0;i<count;i++) check(orders.has(i),'约束 order 必须从 0 连续编号，缺少 '+i)
  // Keep the original decoded influence arrays, display names and mesh references.
  const sources = new Map((doc.skins || []).map(s=>[s.name,s]))
  if (modern) {
    // A 4.3 source mesh names the other slots that inherit its deform timeline.
    ctx.shared=new Map()
    for (const s of sources.values()) for (const [slot,items] of entries(s.attachments)) {
      for (const [,a] of entries(items)) {
        if (a.type!=='linkedmesh' || !a.slot || a.slot===slot || (a.timelines ?? a.deform)===false) continue
        const source=sources.get(a.skin || 'default')?.attachments?.[a.slot]?.[a.parent]
        check(source?.type==='mesh',slot+' 跨槽链接需要直接指向源网格')
        if (!ctx.shared.has(source)) ctx.shared.set(source,new Set())
        ctx.shared.get(source).add(index('slots',slot))
      }
    }
  }
  function skin(s, isDefault) {
    const groups = ['bones',...(modern ? jointKinds : kinds)]
    if (!isDefault) {
      w.string(s.name)
      w.color(s.color ?? 'ffffffff')
      for (const group of modern ? ['bones'] : groups) {
        w.int(s[group]?.length ?? 0)
        for (const name of s[group] || []) w.int(index(group,name))
      }
      if (modern) {
        const refs=jointKinds.flatMap(g=>(s[g]||[]).map(name=>index(g,name)))
        w.int(refs.length)
        for (const i of refs) w.int(i)
      }
    } else check(!groups.some(g=>s?.[g]?.length) && !s?.color,'默认皮肤的约束、骨骼绑定或颜色无法写入 SKEL')
    const slots=entries(s && sources.get(s.name).attachments)
    w.int(slots.length)
    for (const [slot,items] of slots) {
      w.int(index('slots',slot))
      const list=entries(items)
      w.int(list.length)
      for (const [key,a] of list) writeAttachment(w,ctx,slot,key,a)
    }
  }
  skin(base,true)
  w.int(others.length)
  for (const other of others) skin(other,false)
  const events = entries(data.events)
  w.int(events.length)
  for (const [name,e] of events) {
    w.string(name)
    w.signed(e.int ?? 0)
    w.float(e.float ?? 0)
    w.string(e.string ?? '')
    w.string(e.audio || null)
    if (e.audio) w.floats([e.volume ?? 1,e.balance ?? 0])
  }
}
