// 萤火 — 格式适配层（阶段 6）：统一中间表示 = 应用文档模型
// Adapter 契约：capabilities / import / export / validate / lossReport

export class Adapter {
  constructor(id, capabilities = {}) {
    this.id = id
    this.capabilities = {
      bones: false, slots: false, regions: false, meshes: false, weighted: false,
      skins: false, deform: false, ik: false, transform: false, path: false,
      events: false, drawOrder: false, animations: false, curves: false,
      ...capabilities,
    }
  }
  async import(_input, _opts = {}) { throw new Error('Adapter.import not implemented') }
  async export(_doc, _opts = {}) { throw new Error('Adapter.export not implemented') }
  validate(_doc) { return { ok: true, errors: [] } }
  lossReport(_doc) {
    const unsupported = Object.entries(this.capabilities).filter(([, v]) => !v).map(([k]) => k)
    return { adapter: this.id, unsupported, lossless: unsupported.length === 0 }
  }
}

export class AdapterRegistry {
  constructor() { this.adapters = new Map() }
  register(a) { this.adapters.set(a.id, a); return this }
  get(id) { return this.adapters.get(id) || null }
  list() { return [...this.adapters.keys()] }
  capabilitiesMatrix() {
    const out = {}
    for (const [id, a] of this.adapters) out[id] = { ...a.capabilities }
    return out
  }
  /** 跨格式导出：给出有损报告 */
  planExport(fromId, toId, doc) {
    const from = this.get(fromId)
    const to = this.get(toId)
    if (!from || !to) throw new Error('ADAPTER_NOT_FOUND')
    const lost = Object.entries(to.capabilities).filter(([, v]) => !v).map(([k]) => k)
    return { from: fromId, to: toId, dropped: lost, report: { adapter: toId, dropped: lost, lossless: lost.length === 0 } }
  }
}

export const registry = new AdapterRegistry()
