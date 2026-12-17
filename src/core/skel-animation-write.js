import { entries, inherits, mixFields, ordinal, requireSkel as check } from './skel-output.js'

const slotTypes=['attachment','rgba','rgb','rgba2','rgb2','alpha']
const boneTypes=['rotate','translate','translatex','translatey','scale','scalex','scaley','shear','shearx','sheary','inherit']
const physicsTypes=['inertia','strength','damping',null,'mass','wind','gravity','mix','reset']
const modes=['hold','once','loop','pingpong','onceReverse','loopReverse','pingpongReverse']

function curveType(key) {
  return Array.isArray(key?.curve) ? 2 : key?.curve==='stepped' ? 1 : 0
}

function beginFrames(w, keys, channels=0, events=false) {
  check(keys.length>0,'动画轨道为空')
  w.int(keys.length)
  let count=0, previous=-1
  for (const key of keys) {
    const time=Math.fround(key.time)
    check(time>=0 && (events ? time>=previous : time>previous),'关键帧时间无效或在单精度下发生重叠 '+key.time)
    previous=time
    if (curveType(key)===2) {
      check(key.curve.length===channels*4,'贝塞尔通道数不匹配')
      count+=channels
    }
  }
  if (channels) w.int(count)
}

// In SKEL a segment's Bezier coordinates follow the next key's payload.
// For IK the next key's flag byte also carries the preceding segment type.
function curved(w, keys, channels, payload, ik=false) {
  beginFrames(w,keys,channels)
  let prev
  for (const k of keys) {
    const kind=curveType(prev)
    if (ik) w.byte(7 | (k.bendPositive!==false?8:0) | (k.compress?16:0) | (k.stretch?32:0) | kind<<6)
    w.float(k.time)
    payload(k)
    if (prev && !ik) w.byte(kind)
    if (kind===2) w.floats(prev.curve)
    prev=k
  }
}

function writeSlot(w, type, keys) {
  if (type==='attachment') {
    beginFrames(w,keys)
    for (const k of keys) { w.float(k.time); w.ref(k.name) }
    return
  }
  const channels=type.startsWith('rgba') ? 4 : 3
  const two=type.endsWith('2')
  const alpha=type==='alpha'
  curved(w,keys,alpha ? 1 : channels+(two?3:0),k=>{
    if (alpha) {
      check(k.value>=0 && k.value<=1,'透明度超出范围')
      w.byte(Math.round(k.value*255))
    } else {
      w.color(two?k.light:k.color,channels)
      if (two) w.color(k.dark,3)
    }
  })
}

function writeAttachmentTrack(w, type, keys) {
  w.byte(ordinal(['deform','sequence'],type))
  if (type==='sequence') {
    beginFrames(w,keys)
    for (const k of keys) {
      const index=k.index ?? 0
      check(Number.isInteger(index) && index>=0 && index<0x8000000,'无效序列帧索引')
      w.float(k.time)
      w.int32((index<<4) | ordinal(modes,k.mode ?? 'hold'))
      w.float(k.delay ?? 0)
    }
  } else {
    // Deform is the exception: its curve follows only the next key's time.
    beginFrames(w,keys,1)
    w.float(keys[0].time)
    for (const [i,k] of keys.entries()) {
      const size=k.vertices?.length || 0
      w.int(size)
      if (size) {
        w.int(k.offset ?? 0)
        w.floats(k.vertices)
      }
      if (i+1===keys.length) break
      w.float(keys[i+1].time)
      const kind=curveType(k)
      w.byte(kind)
      if (kind===2) w.floats(k.curve)
    }
  }
}

function timelineCount(a) {
  let count=entries(a.ik).length+entries(a.transform).length
  for (const group of [a.slots,a.bones,a.path,a.physics,a.slider]) {
    for (const [,tracks] of entries(group)) count+=entries(tracks).length
  }
  for (const [,slots] of entries(a.attachments)) for (const [,items] of entries(slots)) {
    for (const [,tracks] of entries(items)) count+=entries(tracks).length
  }
  return count + (a.drawOrder?.length?1:0) + (a.events?.length?1:0) + (a.drawOrderFolder?.length || 0)
}

function writeAnimation(w,ctx,a) {
  const {index,data}=ctx
  function groups(type, map, run) {
    const list=entries(map)
    w.int(list.length)
    for (const [name,row] of list) {
      w.int(type==='physics' ? (name ? index(type,name)+1 : 0) : index(type,name))
      run(row,name)
    }
  }
  function tracks(map, names, run) {
    const list=entries(map)
    w.int(list.length)
    for (const [type,keys] of list) {
      w.byte(ordinal(names,type))
      run(type,keys)
    }
  }
  function numeric(keys, fields=['value']) {
    curved(w,keys,fields.length,k=>w.fields(k,fields))
  }
  w.int(timelineCount(a))
  groups('slots',a.slots,(row,name)=>tracks(row,slotTypes,(type,keys)=>{
    check(!type.endsWith('2') || data.slots[index('slots',name)].dark!=null,name+' 双色轨道缺少插槽暗色')
    writeSlot(w,type,keys)
  }))
  groups('bones',a.bones,row=>tracks(row,boneTypes,(type,keys)=>{
    if (type==='inherit') {
      beginFrames(w,keys)
      for (const k of keys) {
        w.float(k.time)
        w.byte(ordinal(inherits,k.inherit))
      }
    } else numeric(keys, ['translate','scale','shear'].includes(type) ? ['x','y'] : ['value'])
  }))
  groups('ik',a.ik,keys=>curved(w,keys,2,k=>w.fields(k,['mix','softness']),true))
  groups('transform',a.transform,keys=>numeric(keys,mixFields))
  groups('path',a.path,row=>tracks(row,['position','spacing','mix'],(type,keys)=>{
    numeric(keys,type==='mix'?mixFields.slice(0,3):['value'])
  }))
  groups('physics',a.physics,row=>tracks(row,physicsTypes,(type,keys)=>{
    if (type==='reset') {
      beginFrames(w,keys)
      for (const k of keys) w.float(k.time)
    } else numeric(keys)
  }))
  if (ctx.modern) groups('slider',a.slider,row=>tracks(row,['time','mix'],(_type,keys)=>numeric(keys)))
  groups('skins',a.attachments,(slots,skin)=>groups('slots',slots,(items,slot)=>{
    const rows=entries(items).flatMap(([name,channels])=>entries(channels).map(([type,keys])=>({name,type,keys})))
    w.int(rows.length)
    for (const {name,type,keys} of rows) {
      const at=ctx.skins[index('skins',skin)].attachments[slot]?.[name]
      check(type!=='sequence' || at?.sequence,'序列轨道缺少附件序列 '+name)
      check(type!=='deform' || ['mesh','linkedmesh','clipping','boundingbox','path'].includes(at?.type),'变形轨道缺少顶点附件 '+name)
      w.ref(name)
      writeAttachmentTrack(w,type,keys)
    }
  }))
  function drawOrder(keys, members) {
    if (!keys?.length) return w.int(0)
    beginFrames(w,keys)
    for (const k of keys) {
      w.float(k.time)
      w.int(k.offsets?.length ?? 0)
      for (const change of k.offsets || []) {
        w.int(members ? ordinal(members,change.slot) : index('slots',change.slot))
        check((change.offset|0)===change.offset,'层序偏移无效')
        w.int(change.offset>>>0)
      }
    }
  }
  drawOrder(a.drawOrder)
  if (ctx.modern) {
    w.int(a.drawOrderFolder?.length ?? 0)
    for (const {slots,keys} of a.drawOrderFolder || []) {
      check(slots.length && new Set(slots).size===slots.length && keys?.length,'分组层序的插槽或帧数无效')
      w.int(slots.length)
      for (const name of slots) w.int(index('slots',name))
      drawOrder(keys,slots)
    }
  }
  if (a.events?.length) {
    beginFrames(w,a.events,0,true)
    for (const k of a.events) {
      w.float(k.time)
      w.int(index('events',k.name))
      const def=data.events[k.name]
      w.signed(k.int ?? def.int ?? 0)
      w.float(k.float ?? def.float ?? 0)
      w.string(k.string)
      if (def.audio) w.floats([k.volume,k.balance])
    }
  } else w.int(0)
}

export function writeAnimations(w,ctx) {
  const animations=entries(ctx.data.animations)
  w.int(animations.length)
  for (const [name,a] of animations) {
    check(name,'动画名称为空')
    w.string(name)
    try { writeAnimation(w,ctx,a) }
    catch (error) { throw new Error(name+' · '+error.message,{cause:error}) }
    if (ctx.modern) w.color(a.color ?? 'ffffffff')
  }
  for (const c of ctx.data.constraints || []) if (c.type==='slider') w.int(ctx.index('animations',c.animation))
}
