// Spine JSON 适配器（阶段 6）：走统一中间表示（normalizeDoc），不直接透传
import { Adapter } from './adapter.js'
import { normalizeDoc, serializeDoc } from '../core/spine.js'

export class SpineJsonAdapter extends Adapter {
  constructor() {
    super('spine-json', {
      bones: true, slots: true, regions: true, meshes: true, weighted: true,
      skins: true, deform: true, ik: true, transform: true, path: true,
      events: true, drawOrder: true, animations: true, curves: true,
    })
  }
  async import(text) {
    const raw = typeof text === 'string' ? JSON.parse(text) : text
    const doc = normalizeDoc(raw)
    return { doc, warnings: [] }
  }
  async export(doc) {
    return { text: JSON.stringify(serializeDoc(doc), null, 1), loss: this.lossReport(doc) }
  }
  validate(doc) {
    const errors = []
    const bones = new Set((doc.bones || []).map((b) => b.name))
    for (const s of doc.slots || []) if (!bones.has(s.bone)) errors.push({ code: 'SLOT_BONE_MISSING', slot: s.name })
    return { ok: errors.length === 0, errors }
  }
  lossReport(_doc) { return { adapter: 'spine-json', dropped: [], lossless: true } }
}
