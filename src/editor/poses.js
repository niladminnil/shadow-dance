import { Skeleton } from '../core/skeleton.js'
import { normalizeAngle } from '../core/math.js'

const fields=['x','y','rotation','scaleX','scaleY','shearX','shearY']
const factor=k=>k==='scaleX'||k==='scaleY'
export function poseScope(rig,name,scope) {
  if(scope==='all')return new Set(rig.boneByName.keys())
  const b=rig.boneByName.get(name)
  const bones=new Set()
  const todo=b?[b]:[]
  while(todo.length){
    const bone=todo.pop()
    if(bones.has(bone.name))continue
    bones.add(bone.name)
    if(scope==='branch')for(const index of bone.children)todo.push(rig.bones[index])
  }
  return bones
}
export function capturePose(state,name,scope='all',time=state.time){
  const rig=new Skeleton(state.doc),bones=[]
  const filter=poseScope(rig,state.sel.bone,scope)
  const capture=()=>{
    for(const b of rig.bones) if(filter.has(b.name)){
      const row={name:b.name}
      for(const k of fields)row[k]=state.keyValueFor(b,k)
      bones.push(row)
    }
  }
  // Record authored channels before IK and drivers so replay evaluates the rig once.
  if(state.animName)rig.applyAnimationAtTime(state.animName,time,false,capture)
  else capture()
  return parsePose({name,bones})
}

export function parsePose(input){
  const name=typeof input?.name==='string'?input.name.trim():''
  if(!name||name.length>150||!Array.isArray(input.bones)||!input.bones.length||input.bones.length>30000)throw Error('无效姿势')
  const names=new Set()
  const bones=input.bones.map(row=>{
    if(typeof row?.name!=='string'||!row.name||names.has(row.name))throw Error('无效骨骼名')
    names.add(row.name)
    const b={name:row.name}
    for(const k of fields){
      if(!Number.isFinite(row[k])||Math.abs(row[k])>1e7)throw Error('无效姿势数据 · '+row.name)
      b[k]=row[k]
    }
    return b
  })
  return {name,bones}
}
function mirrorName(name) {
  const pair={l:'r',r:'l',left:'right',right:'left','左':'右','右':'左'}
  return name.replace(/(^|[._ -])(left|right|l|r)(?=$|[._ -])|左|右/i,(match,prefix,side)=>{
    const n=side||match,m=pair[n.toLowerCase()]
    return (prefix||'')+(n===n.toUpperCase()?m.toUpperCase():n[0]===n[0].toUpperCase()?m[0].toUpperCase()+m.slice(1):m)
  })
}
export function blendPose(rig,pose,{amount=1,mirror=false,scope='all',name,rotationOnly=false}={},write){
  const allowed=poseScope(rig,name,scope)
  let matched=0
  for(const item of pose.bones){
    const target=mirror?mirrorName(item.name):item.name
    const b=rig.boneByName.get(target)
    if(!b||!allowed.has(target))continue
    matched++
    for(const k of rotationOnly?['rotation']:fields){
      const sign=mirror&&['x','rotation','shearX','shearY'].includes(k)?-1:1
      const goal=factor(k)?item[k]*b.setup[k]:b.setup[k]+item[k]*sign
      const delta=goal-b.pose[k]
      const next=b.pose[k]+amount*(k==='rotation'&&amount<1?normalizeAngle(delta):delta)
      if(Math.abs(next-b.pose[k])<1e-7)continue
      b.pose[k]=next
      write?.(b,k)
    }
  }
  return matched
}
export function writePose(state,pose,options,time){
  if(!state.animName||state.mixEnabled)throw Error('请先选择单个动作')
  const rig=new Skeleton(state.doc)
  let changes=0
  rig.applyAnimationAtTime(state.animName,time,false,()=>{
    blendPose(rig,parsePose(pose),options,(bone,key)=>{
      state.keyBoneField(bone.name,key,time,false,bone)
      changes++
    })
  })
  if(!changes)throw Error('当前帧没有需要修改的通道')
  state.time=time
  state.emit('keys')
  return changes
}
