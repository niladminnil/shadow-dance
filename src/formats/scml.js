// SCML 适配器（阶段 6 样板）：显式映射层，只映射 bones/slots/三条变换轨道
// 不直接透传 Spine 模型；不支持的语义写入 lossReport。
import { Adapter } from './adapter.js'
import { normalizeDoc, createEmptyDoc } from '../core/spine.js'

const TRACKS = { x: 'x', y: 'y', rotation: 'angle', scaleX: 'scale_x', scaleY: 'scale_y' }

export class ScmlAdapter extends Adapter {
  constructor() {
    super('scml', {
      bones: true, slots: true,
      regions: false, meshes: false, weighted: false, skins: false, deform: false,
      ik: false, transform: false, path: false, events: false, drawOrder: true,
      animations: true, curves: false,
    })
  }

  async export(doc) {
    const anims = Object.entries(doc.animations || {}).map(([name, anim]) => {
      const timeline = {}
      for (const [boneName, tracks] of Object.entries(anim.bones || {})) {
        const entry = {}
        for (const [track, keys] of Object.entries(tracks)) {
          const scmlKey = TRACKS[track]
          if (!scmlKey) continue
          entry[scmlKey] = (keys || []).map((k) => ({ time: Math.round((k.time || 0) * 1000), value: k.value }))
        }
        if (Object.keys(entry).length) timeline[boneName] = entry
      }
      return { name, length: Math.round((anim.length || 0) * 1000), interval: 1000 / (anim.fps || 30), timeline }
    })
    const scml = {
      scml: { version: 1 },
      entity: {
        name: doc.skeleton && doc.skeleton.name || 'entity',
        bones: (doc.bones || []).map((b) => ({ name: b.name, parent: b.parent || null, x: b.x || 0, y: b.y || 0 })),
        slots: (doc.slots || []).map((s) => ({ name: s.name, bone: s.bone, attachment: s.attachment || null })),
        animations: anims,
      },
    }
    return { text: JSON.stringify(scml, null, 1), loss: this.lossReport(doc) }
  }

  async import(text) {
    const raw = typeof text === 'string' ? JSON.parse(text) : text
    const e = raw.entity || raw
    const doc = createEmptyDoc()
    doc.bones = [{ name: 'root' }]
    const warnings = []
    for (const b of e.bones || []) {
      if (b.name === 'root') continue
      doc.bones.push({ name: b.name, parent: b.parent || 'root', x: b.x || 0, y: b.y || 0, rotation: 0, scaleX: 1, scaleY: 1 })
    }
    doc.slots = (e.slots || []).map((s) => ({ name: s.name, bone: s.bone, attachment: s.attachment || null }))
    doc.drawOrder = doc.slots.map((s) => s.name)
    doc.animations = {}
    for (const a of e.animations || []) {
      const anim = { bones: {} }
      let maxTime = 0
      for (const [boneName, tracks] of Object.entries(a.timeline || {})) {
        anim.bones[boneName] = {}
        for (const [scmlKey, keys] of Object.entries(tracks)) {
          const track = Object.entries(TRACKS).find(([, v]) => v === scmlKey)
          if (!track) continue
          anim.bones[boneName][track[0]] = (keys || []).map((k) => {
            const time = (k.time || 0) / 1000
            maxTime = Math.max(maxTime, time)
            return { time, value: k.value, curve: 'linear' }
          })
        }
      }
      anim.length = maxTime
      doc.animations[a.name] = anim
    }
    if (!Object.keys(doc.animations).length) warnings.push('NO_ANIMATIONS')
    return { doc: normalizeDoc(doc), warnings }
  }

  validate(doc) {
    const bones = new Set((doc.bones || []).map((b) => b.name))
    const errors = []
    for (const s of doc.slots || []) if (!bones.has(s.bone)) errors.push({ code: 'SLOT_BONE_MISSING', slot: s.name })
    return { ok: errors.length === 0, errors }
  }

  lossReport(doc) {
    const dropped = Object.entries(this.capabilities).filter(([, v]) => !v).map(([k]) => k)
    if ((doc.animations ? Object.values(doc.animations) : []).some((a) => a && (a.deform || a.slots || a.ik || a.path || a.events))) dropped.push('non-bone-timelines')
    return { adapter: 'scml', dropped: [...new Set(dropped)], lossless: false }
  }
}
