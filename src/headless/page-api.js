// 萤火 — 页面内无头 API（在 ?headless=1 的页面里安装 window.__headless）
import {expandRecipe} from './recipe.js'
import {runWorkflow,workflowTool} from './workflow.js'
import { Renderer } from '../render/renderer.js'
import { RenderService } from './render-service.js'
import { loadLocalBundle } from '../editor/io.js'
import { snapshotDoc, diffDoc } from './commands.js'
import { createWorkspace, forkWorkspace } from './workspace.js'

function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']'
  const keys = Object.keys(v).filter((k) => !k.startsWith('__')).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}'
}

async function sha256(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes))
  const d = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function bytesToBase64(u8) {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH))
  return btoa(s)
}

export class WebGLRenderService extends RenderService {
  constructor(renderer) { super(); this.renderer = renderer }
  async renderFrame(spec) {
    const { state } = spec
    const W = Math.max(1, spec.width | 0)
    const H = Math.max(1, spec.height | 0)
    if (spec.anim) state.setAnim(spec.anim)
    if (typeof spec.time === 'number') state.setTime(spec.time)
    const b = state.skel.computeBounds()
    const pad = spec.padding == null ? 0.06 : spec.padding
    const zoom = Math.min(W / Math.max(1, b.w * (1 + pad * 2)), H / Math.max(1, b.h * (1 + pad * 2)))
    const cam = spec.camera || { x: b.x + b.w / 2, y: b.y + b.h / 2, zoom }
    const bg = spec.background === 'transparent' || !spec.background ? [0, 0, 0, 0] : spec.background
    this.renderer.begin(cam, { w: W, h: H }, bg)
    this.renderer.drawSkeleton(state.skel, state.assets, { showImages: true, hidden: state.hiddenSlots, meshFlipV: spec.meshFlipV ?? state.meshFlipV })
    this.renderer.flush()
    let opaquePixels,pixels
    if (spec.countPixels) {
      const gl=this.renderer.gl
      pixels=new Uint8Array(W*H*4)
      gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      opaquePixels=0
      for(let i=3;i<pixels.length;i+=4) if(pixels[i]) opaquePixels++
    }
    const blob = await new Promise((res) => this.renderer.canvas.toBlob(res, 'image/png'))
    this.renderer.resize()
    const png = new Uint8Array(await blob.arrayBuffer())
    return { png, opaquePixels, width: W, height: H, bbox: b, zoom, canvas: this.renderer.canvas, pixels, cam }
  }

  async verify(state,spec,comparison,display) {
    const original=comparison?await this.renderFrame({...spec,state:comparison.baseline,countPixels:true}):null
    const image=await this.renderFrame({...spec,state,countPixels:true,camera:original?.cam})
    const frame={...spec,opaquePixels:image.opaquePixels,pixelHash:await sha256(image.png)}
    if(original){
      // Same camera, integer pixel region from the top left. GL stores rows bottom-up.
      const [x,y,w,h]=comparison.region??[0,0,spec.width,spec.height]
      let changed=0
      for(let row=y;row<y+h;row++){
        let i=((spec.height-1-row)*spec.width+x)*4
        for(let col=0;col<w;col++,i+=4){
          for(let k=i;k<i+4;k++)if(Math.abs(original.pixels[k]-image.pixels[k])>comparison.tolerance){
            changed++;break
          }
        }
      }
      frame.changedPixels=changed
      frame.comparisonHash=frame.pixelHash
      // Keep SDK render(plan) and CLI render frame comparable after camera movement.
      const canonical=await this.renderFrame({...spec,state})
      frame.pixelHash=await sha256(canonical.png)
    }
    display?.(frame,image.png,original?.png)
    return frame
  }
}

export function installHeadlessApi() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const renderer = new Renderer(canvas)
  const service = new WebGLRenderService(renderer)
  let workspace = createWorkspace()
  let transaction = null
  const conflict = (message) => Object.assign(new Error(message), { code: 'CONFLICT' })
  const activeWorkspace = (txn) => {
    if (transaction) {
      if (txn !== transaction.token) throw conflict('transaction token required')
      return transaction.workspace
    }
    if (txn) throw conflict('no matching transaction')
    return workspace
  }
  const api = {
    async ping() { return { ok: true, renderer: 'webgl' } },
    async exec({ name, args = {}, dryRun = false, txn }) {
      const active = activeWorkspace(txn)
      if (name===workflowTool.name) {
        if (args.extension) args=expandRecipe(args)
        const before=snapshotDoc(active.state)
        const contentHash=await sha256(stableStringify(before))
        if (args.expectedHash!=null && args.expectedHash!==contentHash) throw conflict('stale workflow input')
        try {
          const {candidate,report}=await runWorkflow(active,args,(...a)=>service.verify(...a))
          const after=snapshotDoc(candidate.state)
          const response={name,dryRun,write:true,result:report,diff:diffDoc(before,after),
            contentHash,contentHashAfter:await sha256(stableStringify(after))}
          if (!dryRun) {
            if (txn) transaction.workspace=candidate
            else workspace=candidate
          }
          return response
        } finally {renderer.dropTextures()}
      }
      const command = Object.hasOwn(active.commands, name) ? active.commands[name] : null
      if (!command) throw Object.assign(new Error('unknown command: ' + name), { code: 'UNKNOWN_COMMAND' })
      if (txn && command.external && !dryRun) throw conflict('disk writes require a committed project')
      const isolated = dryRun && (command.write || command.editsSession)
      const work = isolated ? forkWorkspace(active) : active
      const before = snapshotDoc(work.state)
      const assets = work.state.assets
      const result = await work.commands[name].run(args, { dryRun: !!dryRun })
      if (!isolated && work.state.assets !== assets) renderer.dropTextures()
      const after = snapshotDoc(work.state)
      return {
        name, dryRun: !!dryRun, write: !!command.write, result, diff: diffDoc(before, after),
        contentHash: await sha256(stableStringify(before)),
        contentHashAfter: await sha256(stableStringify(after)),
      }
    },
    async txnBegin() {
      if (transaction) throw conflict('transaction already open')
      const before = snapshotDoc(workspace.state)
      const token = crypto.randomUUID()
      transaction = { token, before, workspace: forkWorkspace(workspace) }
      return { token, contentHash: await sha256(stableStringify(before)) }
    },
    async txnCommit({ token } = {}) {
      if (!transaction || transaction.token !== token) throw conflict('no matching transaction')
      const { before, workspace: committed } = transaction
      const after = snapshotDoc(committed.state)
      workspace = committed
      transaction = null
      renderer.dropTextures()
      return { token, contentHash: await sha256(stableStringify(after)), diff: diffDoc(before, after) }
    },
    async txnRollback({ token } = {}) {
      if (!transaction || transaction.token !== token) throw conflict('no matching transaction')
      transaction = null
      renderer.dropTextures()
      return { token, rolledBack: true }
    },
    async openProject({ path, cdrMode }) {
      if (transaction) throw conflict('finish the transaction before opening a project')
      const { state, context } = workspace
      let target = String(path)
      const isAbs = /^[A-Za-z]:[\\/]/.test(target)
      if (!isAbs && !target.startsWith('http')) {
        const base = (typeof window !== 'undefined' && window.__APP_ROOT) || ''
        if (base) target = base.replace(/[\\/]+$/, '') + '\\' + target.replace(/^[\\/]+/, '')
        else if (!target.startsWith('/')) target = '/' + target
      }
      await loadLocalBundle(state, target, renderer, { cdrMode })
      context.sliceSession = null
      return { ok: true, project: state.projectName, bones: state.doc.bones.length, slots: state.doc.slots.length, anims: Object.keys(state.doc.animations || {}) }
    },
    async projectInfo({ txn } = {}) {
      const { state } = activeWorkspace(txn)
      return {
        project: state.projectName,
        skeleton: state.doc.skeleton,
        bones: state.doc.bones.length,
        slots: state.doc.slots.length,
        skins: state.doc.skins.length,
        animations: Object.keys(state.doc.animations || {}),
        anim: state.animName,
        time: state.time,
        contentHash: await sha256(stableStringify(snapshotDoc(state))),
      }
    },
    async sceneQuery({ depth = 2, select = null, txn } = {}) {
      const { state } = activeWorkspace(txn)
      // 用文档骨骼（setup 数据 + 名字），不要用运行时 Bone：运行时对象没有 name/parent 字段
      const bones = []
      const byParent = new Map()
      for (const b of state.doc.bones) {
        const p = b.parent || ''
        if (!byParent.has(p)) byParent.set(p, [])
        byParent.get(p).push(b)
      }
      const walk = (b, d) => {
        bones.push({ name: b.name, parent: b.parent || null, x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0, depth: d })
        if (d < depth) for (const c of byParent.get(b.name) || []) walk(c, d + 1)
      }
      for (const b of state.doc.bones) if (!b.parent) walk(b, 0)
      const slots = state.doc.slots.map((s) => ({ name: s.name, bone: s.bone, attachment: s.attachment || null }))
      if (select === 'slots') return { slots }
      if (select === 'bones') return { bones }
      return { bones, slots, anim: state.animName, time: state.time }
    },
    async renderFrame(spec) {
      const { state } = activeWorkspace(spec.txn)
      const out = await service.renderFrame({ ...spec, state })
      const pixelHash = await sha256(out.png)
      const contentHash = await sha256(stableStringify(state.doc))
      const ordered = state.skel.drawOrder.map(i => state.skel.slots[i])
      const visible = ordered.filter(s => !state.hiddenSlots.has(s.name) && state.skel.currentAttachment(s)).map(s => s.name)
      return {
        pngBase64: bytesToBase64(out.png),
        width: out.width,
        height: out.height,
        bbox: out.bbox,
        zoom: out.zoom,
        contentHash,
        pixelHash,
        visible,
        drawOrder: ordered.map(s => s.name),
      }
    },
    async validate({ txn, version } = {}) {
      return activeWorkspace(txn).commands['doc.validate'].run({ version })
    },
    async tools() {
      return [workflowTool,...Object.entries(workspace.commands).map(([name, c]) => ({ name, write: !!c.write, editsSession: !!c.editsSession, schema: c.schema }))]
    },
  }
  window.__headless = api
  return api
}
