// Numeric bindings and ordered transitions shared by the editor and the JS runtime.
import { clamp } from './math.js'
import { inputValues } from './motion.js'
import { sampleMulti } from './skeleton.js'

import { matchesGuard } from './studio-rules.js'

export class MotionController {
  constructor(skeleton, initial) {
    this.skel = skeleton
    this.inputs = Object.create(null)
    this.reset(initial)
  }
  reset(name) {
    this.name = Object.hasOwn(this.skel.animations,name) ? name : Object.keys(this.skel.animations)[0] || null
    this.elapsed = 0
    this.previous = null
    this.held = new Map()
    this.skel.inputOverrides = this.inputs
    this.pose()
  }
  set(name,value) {
    const p = this.skel.doc.studio?.inputs?.find(i=>i.name===name)
    if (!p || !Number.isFinite(value)) return false
    this.inputs[name] = clamp(value,p.min,p.max)
    return true
  }
  bind(values) {
    for (const [name,value] of Object.entries(values)) this.set(name,value)
    return this
  }
  // Map pointer coordinates, normalized to [0,1], to user-defined input ranges.
  listen(element) {
    const update = e => {
      const rect = element.getBoundingClientRect()
      const axes = {pointerX:(e.clientX-rect.left)/rect.width, pointerY:1-(e.clientY-rect.top)/rect.height, pressed:e.buttons ? 1 : 0}
      for (const p of this.skel.doc.studio?.inputs || []) {
        if (Object.hasOwn(axes,p.listener)) this.set(p.name,p.min+(p.max-p.min)*axes[p.listener])
      }
      if (e.type === 'pointerdown') element.setPointerCapture?.(e.pointerId)
    }
    const events = ['pointermove','pointerdown','pointerup','pointercancel']
    for (const evt of events) element.addEventListener(evt,update)
    return () => { for (const evt of events) element.removeEventListener(evt,update) }
  }
  localTime(name, elapsed) {
    const duration = this.skel.animDuration(name)
    return duration > 0 ? elapsed % duration : 0
  }
  pose() {
    const time = this.localTime(this.name,this.elapsed)
    if (this.previous) {
      const {name,elapsed,fade} = this.previous
      this.skel.applyAnimationLayers([{name,time:this.localTime(name,elapsed+this.elapsed)}, {name:this.name,time,alpha:this.elapsed/fade}])
    } else this.skel.applyAnimationAtTime(this.name,time)
  }
  update(dt) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid controller step')
    this.elapsed += dt
    const skel = this.skel
    const values = inputValues(skel,skel.animations[this.name],this.localTime(this.name,this.elapsed),sampleMulti)
    if (this.previous && this.elapsed >= this.previous.fade) this.previous = null
    if (!this.previous) {
      const transitions=skel.doc.studio?.transitions || []
      if (!transitions.length) this.held.clear()
      for (const edge of transitions) {
        if (!edge || edge.from !== this.name || edge.to===this.name || !Object.hasOwn(skel.animations,edge.to)) continue
        if (!matchesGuard(edge,values)) { this.held.delete(edge); continue }
        // Holding a condition and waiting for the minimum exit time run concurrently.
        if (edge.hold>0) {
          const held=Math.min(edge.hold,(this.held.get(edge)||0)+dt)
          this.held.set(edge,held)
          if (held+1e-9<edge.hold) continue
        }
        if (this.elapsed < (edge.exit || 0)) continue
        this.held.clear()
        if (edge.fade > 0) this.previous = {name:this.name,elapsed:this.elapsed,fade:edge.fade}
        this.name = edge.to
        this.elapsed = 0
        break
      }
    }
    this.pose()
    return this.name
  }
}

export function retargetStudio(doc,kind,oldName,newName) {
  const data = doc.studio
  const replace = (items,keys) => items.filter(i => {
    for (const k of keys) if (i[k] === oldName) {
      if (!newName) return false
      i[k]=newName
    }
    return true
  })
  if (kind==='bone') {
    if (data?.particles) data.particles=replace(data.particles,['bone'])
    if(data?.poses) data.poses=data.poses.filter(pose=>{
      pose.bones=replace(pose.bones,['name'])
      return pose.bones.length
    })
    for (const slider of doc.slider||[]) if(slider.bone===oldName) {
      if(newName)slider.bone=newName
      else delete slider.bone
    }
    for(const shot of data?.shots||[]) for(const n of shot.nodes||[]) {
      if(n.kind==='cloth' && n.bone===oldName && !shot.nodes.find(a=>a.name===n.follow)?.source) {
        n.bone=newName||''
        if(!newName) n.follow=''
      }
    }
    if (data?.drivers) data.drivers = replace(data.drivers,['source','target'])
    if (doc.physics) {
      for (const b of doc.physics) if (!newName && b.bone === oldName) {
        for (const anim of Object.values(doc.animations)) if (anim.physics) delete anim.physics[b.name]
        for (const skin of doc.skins) if (skin.physics) skin.physics=skin.physics.filter(n=>n!==b.name)
      }
      doc.physics = replace(doc.physics,['bone'])
    }
  }
  if(kind==='slot') for(const p of data?.particles||[]) if(p.slot===oldName) {
    p.slot=newName||''
    if(!newName)p.layer='front'
  }
  if (kind==='anim' || kind==='animation') {
    if(data?.particles)data.particles=replace(data.particles,['clip'])
    if (doc.slider) {
      for (const slider of doc.slider) if(!newName && slider.animation===oldName) {
        for(const anim of Object.values(doc.animations)) if(anim.slider) delete anim.slider[slider.name]
        for(const skin of doc.skins) if(skin.slider) skin.slider=skin.slider.filter(n=>n!==slider.name)
      }
      doc.slider=replace(doc.slider,['animation'])
    }
    if (data?.drivers) data.drivers=replace(data.drivers,['clip'])
    if (data?.transitions) data.transitions=replace(data.transitions,['from','to'])
    for (const shot of data?.shots || []) {
      for (const n of shot.nodes) if (!n.source) {
        if(n.clip===oldName)n.clip=newName || ''
        if(n.segments)n.segments=replace(n.segments,['clip'])
      }
    }
  }
  if (kind==='slot') {
    if (Array.isArray(data?.warps)) data.warps=replace(data.warps,['slot'])
    for (const a of Object.values(doc.animations)) {
      const target=a.__editor?.warpBaked
      if (target?.slot===oldName) {
        if (newName) target.slot=newName
        else delete a.__editor.warpBaked
      }
    }
  }
  if (kind==='input') {
    if (Array.isArray(data?.warps)) data.warps=replace(data.warps,['xInput','yInput'])
    if (data?.drivers) data.drivers=replace(data.drivers,['input'])
    if (data?.transitions) data.transitions=replace(data.transitions,['input']).filter(edge=>{
      if (!Array.isArray(edge.conditions))return true
      // Removing one input must never silently weaken an AND/OR guard.
      return replace(edge.conditions,['input']).length===edge.conditions.length
    })
    for (const p of data?.particles || []) if (Array.isArray(p.rules)) {
      p.rules=replace(p.rules,['input'])
      if (!p.rules.length) delete p.rules
    }
    for (const a of Object.values(doc.animations)) if (Object.hasOwn(a.studioInputs || {},oldName)) {
      if (newName) a.studioInputs[newName] = a.studioInputs[oldName]
      delete a.studioInputs[oldName]
    }
  }
}

export function setValueKey(tracks, name, time, value) {
  if (!Object.hasOwn(tracks,name)) Object.defineProperty(tracks,name,{value:[],writable:true,enumerable:true,configurable:true})
  const keys = tracks[name]
  const old = keys.find(k=>Math.abs((k.time||0)-time)<1e-5)
  if (old) old.value = value
  else keys.push({time,value})
  keys.sort((a,b)=>(a.time||0)-(b.time||0))
}
