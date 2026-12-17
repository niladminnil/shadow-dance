// 萤火 — 页面内命令注册表（阶段 2）：写命令 / dry-run / diff / txn
// 每个命令：{ write, schema, run(state, args) }
import { normalizeDoc, cloneDoc, serializeDoc, docStats, spineExportReport } from '../core/spine.js'
import { directMotion } from '../core/direction.js'
import { rolePlan, applyRolePlan } from '../editor/role-rig.js'
import { rigLayers } from '../editor/layer-rig.js'
import { validateDoc } from '../core/validate.js'
import { decodeMesh, encodeMesh, limitInfluences, splitVertices, setVertexLock } from '../core/mesh.js'
import { beginStroke, endStroke, stampPath, usedBounds, sessionSummary } from '../core/sliceedit.js'
import { localWrite, markProjectSaved, saveProject } from '../editor/io.js'

export function snapshotDoc(state) {
  // 过滤运行时注解（__name 等）：它们由渲染缓存写入，若混进快照会让 contentHash 随“有没有渲染过”变化
  return JSON.parse(JSON.stringify(state.doc, (k, v) => (k && k.startsWith('__') ? undefined : v)))
}

export function diffDoc(before, after) {
  const counts = { added: 0, removed: 0, changed: 0 }
  const out = { added: [], removed: [], changed: [], counts, truncated: false }
  const path = []
  const record = (kind, a, b, key) => {
    if (++counts[kind] > 50) { out.truncated = true; return }
    const item = { path: path.join('.'), segments: [...path] }
    if (kind === 'changed') Object.assign(item, { before: a, after: b })
    if (path[0] === 'animations' && path.length > 1) {
      item.animation = path[1]
      if (path[2] === 'bones' || path[2] === 'slots') {
        item[path[2] === 'bones' ? 'bone' : 'slot'] = path[3]
        item.track = path[4]
      }
      if (key && typeof key === 'object') item.keyTime = key.time ?? 0
    }
    out[kind].push(item)
  }
  // Walk through timeline arrays and individual key values. Only the preview is bounded.
  const walk = (a, b, key) => {
    if (a === b) return
    if (a === undefined) return record('added', a, b, key)
    if (b === undefined) return record('removed', a, b, key)
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) {
      return record('changed', a, b, key)
    }
    if (Array.isArray(a)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] === b[i]) continue
        path.push(i)
        walk(a[i], b[i], key ?? b[i] ?? a[i])
        path.pop()
      }
    } else {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        path.push(k)
        walk(Object.hasOwn(a, k) ? a[k] : undefined, Object.hasOwn(b, k) ? b[k] : undefined, key)
        path.pop()
      }
    }
  }
  walk(before, after)
  return out
}

export function makeCommands(state, context = {}) {
  const runEdit = (label, fn) => {
    state.beginEdit(label)
    try { return fn() } finally { state.endEdit() }
  }
  const cmds = {
    'slice.open': {
      write: false,
      editsSession: true,
      schema: { slot: 'string?', att: 'string?', region: 'string?' },
      run: (a) => {
        const session = a.region ? state.openSliceForRegion(a.region) : state.openSliceSession(a.slot, a.att)
        if (!session || session.error) throw Object.assign(new Error(session?.error || 'open failed'), { code: 'NOT_FOUND' })
        context.sliceSession = session
        return sessionSummary(session)
      },
    },
    'slice.stroke': {
      write: false,
      editsSession: true,
      schema: {
        points: 'array', size: 'number?', hardness: 'number?', opacity: 'number?',
        flow: 'number?', spacing: 'number?', color: 'string?', eraser: 'boolean?',
      },
      run: (a) => {
        const sliceSession = context.sliceSession
        if (!sliceSession) throw Object.assign(new Error('call slice.open first'), { code: 'NO_SESSION' })
        if (!Array.isArray(a.points) || !a.points.length) throw Object.assign(new Error('points required'), { code: 'USAGE' })
        const pts = a.points.map((p) => Array.isArray(p)
          ? { x: +p[0], y: +p[1], p: p.length > 2 ? +p[2] : 1 }
          : { x: +p?.x, y: +p?.y, p: p?.p == null ? 1 : +p.p })
        if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.p))) {
          throw Object.assign(new Error('invalid point'), { code: 'USAGE' })
        }
        const brush = {
          size: a.size || 32, hardness: a.hardness == null ? 0.65 : a.hardness,
          opacity: a.opacity == null ? 0.95 : a.opacity, flow: a.flow == null ? 0.9 : a.flow,
          spacing: a.spacing == null ? 0.12 : a.spacing, color: a.color || '#ff6b6b', eraser: !!a.eraser,
        }
        beginStroke(sliceSession)
        stampPath(sliceSession, pts, brush)
        endStroke(sliceSession)
        return { ...sessionSummary(sliceSession), used: usedBounds(sliceSession) }
      },
    },
    'slice.apply': {
      write: true,
      schema: {},
      run: () => {
        if (!context.sliceSession) throw Object.assign(new Error('call slice.open first'), { code: 'NO_SESSION' })
        const r = state.applySliceSession(context.sliceSession)
        if (!r || r.ok === false) throw Object.assign(new Error((r && r.error) || 'apply failed'), { code: 'APPLY_FAILED' })
        context.sliceSession = null
        return { ...r, canvas: undefined }
      },
    },
    'slice.info': {
      write: false,
      schema: {},
      run: () => {
        const sliceSession = context.sliceSession
        if (!sliceSession) return null
        return { ...sessionSummary(sliceSession), used: usedBounds(sliceSession) }
      },
    },
    'audio.mouth': {
      write:true,
      schema:{track:'number',slot:'string',anim:'string?',closed:'string',open:'string',half:'string?',teeth:'string?',rounded:'string?',fps:'number?',replace:'boolean?',cues:'object?',mapping:'object?'},
      run:async args=>{
        const {planMouth}=await import('../core/lip-sync.js')
        const plan=await planMouth(state,args)
        state.commit('自动口型',()=>{plan.apply();state.rebuild()})
        return plan.report
      },
    },
    'motion.retarget': {
      write:true,schema:{source:'object',name:'string',options:'object'},
      run:async ({source,name,options})=>{
        const {retargetAnimation}=await import('../core/retarget.js')
        const doc=normalizeDoc(cloneDoc(source?.app==='ossa' ? source.doc : source))
        return installMotion(state,name,retargetAnimation(doc,state.doc,options))
      },
    },
    'motion.simplify': {
      write:true,schema:{source:'string',name:'string',options:'object?'},
      run:async ({source,name,options})=>{
        const {simplifyMotion}=await import('../core/key-reduction.js')
        if (!Object.hasOwn(state.doc.animations,source)) throw Error('Unknown clip '+source)
        return installMotion(state,name,simplifyMotion(state.doc.animations[source],options))
      },
    },
    'motion.direct': {
      write:true, schema:{name:'string',text:'string?',beats:'object[]?',mapping:'object?',intensity:'number?',tempo:'number?'},
      run:args=>installMotion(state,args.name,directMotion(state.doc,args)),
    },
    'motion.cycle': {
      write:true,schema:{name:'string',duration:'number?',pose:'string?',channels:'object[]'},
      run:async args=>{
        const {cycleMotion}=await import('../core/cycle-motion.js')
        return installMotion(state,args.name,cycleMotion(state.doc,args))
      },
    },
    'motion.capture': {
      write:true, schema:{name:'string',capture:'object',options:'object?'},
      run:async ({name,capture,options})=>{
        const {retargetMotion}=await import('../core/mocap.js')
        return installMotion(state,name,retargetMotion(state.doc,capture,options))
      },
    },
    'rig.contour': {
      write:true, schema:{slots:'array?',detail:'number?',link:'boolean?'},
      run:({slots,detail=24,link=true})=>{
        if(!Number.isInteger(detail)||detail<6||detail>48||typeof link!=='boolean') throw Error('Expected detail 6–48 and link boolean')
        const plan=rolePlan(state,{detail})
        if(slots!==undefined){
          if(!Array.isArray(slots)||!slots.length||slots.some(name=>!plan.layers.some(x=>x.slot===name)))
            throw Error('Unknown or ineligible layer')
          const keep=new Set(slots)
          for(const entry of plan.layers)entry.enabled=keep.has(entry.slot)
        }
        plan.link=link
        return {...applyRolePlan(state,plan),skipped:plan.skipped}
      },
    },
    'rig.layers': {
      write:true, schema:{slots:'array?',mode:'string?'},
      run:args=>rigLayers(state,args),
    },
    'bone.create': {
      write: true,
      schema: { name: 'string?', parent: 'string?', x: 'number?', y: 'number?' },
      run: (a) => {
        if (a.name && state.skel.boneByName.has(a.name)) throw Object.assign(Error('Duplicate bone '+a.name),{code:'CONFLICT'})
        const parent=a.parent || a.parentName || null
        if (parent && !state.skel.boneByName.has(parent)) throw Object.assign(Error('Missing parent '+parent),{code:'NOT_FOUND'})
        const generated = state.addBone(parent, { x: a.x || 0, y: a.y || 0 })
        let name = generated
        if (a.name && a.name !== generated) {
          const clash = state.doc.bones.find((b) => b.name === a.name)
          if (!clash) { state.renameBone(generated, a.name); name = a.name }
          else name = clash.name
        }
        return { name, parent: a.parent || null }
      },
    },
    'bone.update': {
      write: true,
      schema: { name: 'string', x: 'number?', y: 'number?', rotation: 'number?', scaleX: 'number?', scaleY: 'number?' },
      run: (a) => {
        const b = state.doc.bones.find((x) => x.name === a.name)
        if (!b) throw Object.assign(new Error('bone not found: ' + a.name), { code: 'NOT_FOUND' })
        runEdit('修改骨骼', () => {
          for (const k of ['x', 'y', 'rotation', 'scaleX', 'scaleY']) if (a[k] != null) b[k] = a[k]
        })
        state.rebuild()
        return { name: a.name }
      },
    },
    'bone.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => {
        const r = state.deleteBone(a.name)
        // 不能「返回成功但其实什么都没删」：代理会据此以为改完了
        if (!r || r.ok === false) throw Object.assign(new Error(r ? r.message : '删除失败'), { code: r ? r.code : 'DELETE_FAILED' })
        return r
      },
    },
    'slot.create': {
      write: true,
      schema: { name: 'string?', bone: 'string', attachment: 'string?' },
      run: (a) => ({ name: state.addSlot(a.bone, a.attachment || null, { slotName: a.name }) }),
    },
    'slot.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => { state.deleteSlot(a.name); return { name: a.name } },
    },
    'slot.rename': {
      write: true,
      schema: { from: 'string', to: 'string' },
      run: (a) => {
        const r = state.renameSlot(a.from, a.to)
        if (r && r.ok === false) throw Object.assign(new Error(r.message), { code: r.code })
        return { from: a.from, to: a.to }
      },
    },
    'anim.create': {
      write: true,
      schema: { name: 'string' },
      run: (a) => {
        if (!a.name || a.name in state.doc.animations) throw Object.assign(Error('Missing or duplicate animation name'),{code:'CONFLICT'})
        return { name: runEdit('新建动画', () => state.addAnimation(a.name)) }
      },
    },
    'anim.rename': {
      write: true,
      schema: { from: 'string', to: 'string' },
      run: (a) => { state.renameAnimation(a.from, a.to); return { from: a.from, to: a.to } },
    },
    'anim.delete': {
      write: true,
      schema: { name: 'string' },
      run: (a) => { state.deleteAnimation(a.name); return { name: a.name } },
    },
    'keyframe.insert': {
      write: true,
      schema: { anim: 'string?', bone: 'string', track: 'string', time: 'number', value: 'number?' },
      run: (a) => {
        const name = a.anim || state.animName
        if (!name || !Object.hasOwn(state.doc.animations, name)) throw Object.assign(new Error('没有该动画: ' + name), { code: 'NOT_FOUND' })
        if (!state.skel.boneByName.has(a.bone)) throw Object.assign(new Error('没有该骨骼: ' + a.bone), { code: 'NOT_FOUND' })
        const aliases = { translate: 'y', transpose: 'y', translatex: 'x', translatey: 'y', rotate: 'rotation', scale: 'scaleXY', scaling: 'scaleXY', scalex: 'scaleX', scaley: 'scaleY', shear: 'shearY', shearx: 'shearX', sheary: 'shearY' }
        const track = aliases[String(a.track).toLowerCase()] || a.track
        const fields = { rotation: 'rotate', x: 'translate', y: 'translate', scaleX: 'scale', scaleY: 'scale', scaleXY: 'scale', shearX: 'shear', shearY: 'shear' }
        if (!Object.hasOwn(fields, track) || !Number.isFinite(a.time) || a.time < 0 || (a.value != null && !Number.isFinite(a.value))) {
          throw Object.assign(new Error('关键帧轨道、时间或数值无效'), { code: 'INVALID_ARGUMENT' })
        }
        if (a.anim && a.anim !== state.animName) state.setAnim(a.anim)
        runEdit('打关键帧', () => {
          for (const field of track === 'scaleXY' ? ['scaleX', 'scaleY'] : [track]) {
            if (a.value != null) state.setBonePose(a.bone, field, a.value, { time: a.time, key: true })
            else state.keyBoneField(a.bone, field, a.time)
          }
        })
        const tracks = state.doc.animations[name].bones[a.bone]
        const base = fields[track]
        const axis = track === 'scaleXY' ? 'x' : track.slice(-1).toLowerCase()
        const trackName = Object.keys(tracks).find(k => k.toLowerCase() === base + axis) || base
        return { anim: name, bone: a.bone, track: trackName, keys: tracks[trackName].length }
      },
    },
    'doc.validate': {
      write: false,
      schema: { version: 'string?' },
      run: (a = {}) => validateDoc(state.doc, { assets: state.assets, version: a.version }),
    },
    'scene.query': {
      write: false,
      schema: { select: 'string?', depth: 'number?' },
      run: (a) => {
        const depth = a.depth == null ? 2 : Math.max(0, Math.min(20, a.depth))
        const sel = a.select || 'all'
        const list = []
        const walk = (name, d) => {
          const b = state.doc.bones.find((x) => x.name === name)
          if (!b) return
          list.push({ type: 'bone', name: b.name, parent: b.parent || null, x: b.x || 0, y: b.y || 0, depth: d })
          if (d < depth) for (const c of state.doc.bones) if ((c.parent || null) === name) walk(c.name, d + 1)
        }
        for (const b of state.doc.bones) if (!b.parent) walk(b.name, 0)
        const out = { bones: list.length ? list : state.doc.bones.map((b) => ({ type: 'bone', name: b.name, parent: b.parent || null })) }
        if (sel === 'all' || sel === 'slots') out.slots = state.doc.slots.map((s) => ({ name: s.name, bone: s.bone, attachment: s.attachment || null }))
        if (sel === 'all' || sel === 'anims') out.animations = Object.keys(state.doc.animations || {})
        if (sel === 'all') out.current = { anim: state.animName, time: state.time, project: state.projectName }
        return out
      },
    },
    'project.crop': {
      write: false,
      schema: { name: 'string', x: 'number', y: 'number', w: 'number', h: 'number' },
      run: (a) => {
        const r = state.assets.findRegion(a.name)
        const page = r && state.assets.pages.get(r.page)
        if (!page || !page.image) throw new Error('找不到区域/页面')
        const c = document.createElement('canvas')
        c.width = Math.max(1, Math.round(a.w || r.width)); c.height = Math.max(1, Math.round(a.h || r.height))
        const ctx = c.getContext('2d')
        ctx.drawImage(page.image, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height)
        return { dataUrl: c.toDataURL('image/png'), region: r }
      },
    },
    'project.assets': {
      write: false,
      schema: {},
      run: () => ({
        pages: [...state.assets.pages.values()].map((p) => ({ name: p.name, width: p.width, height: p.height, hasImage: !!p.image })),
        regions: state.assets.regionList.slice(0, 20).map((r) => ({ name: r.name, page: r.page, x: r.x, y: r.y, width: r.width, height: r.height, originalWidth: r.originalWidth, originalHeight: r.originalHeight, u: r.u, v: r.v })),
      }),
    },
    'project.save': {
      write: true,
      external: true,
      schema: { path: 'string' },
      run: async (a, { dryRun }) => {
        if (typeof a.path !== 'string' || !a.path.trim()) throw Object.assign(new Error('path required'), { code: 'USAGE' })
        const saved = await saveProject(state, { download: false })
        if (dryRun) return { name: saved.name, path: a.path, bytes: new TextEncoder().encode(saved.text).length }
        const result = await localWrite(a.path, saved.text)
        markProjectSaved(state, saved.revision)
        return { ...result, name: saved.name }
      },
    },
    'project.info': {
      write: false,
      schema: {},
      run: () => ({ project: state.projectName, bones: state.doc.bones.length, slots: state.doc.slots.length, anims: Object.keys(state.doc.animations || {}), stats: docStats(state.doc) }),
    },
    'doc.stats': { write: false, schema: {}, run: () => docStats(state.doc) },
    'undo': { write: true, schema: {}, run: () => { state.undo(); return { undone: true } } },
    'redo': { write: true, schema: {}, run: () => { state.redo(); return { redone: true } } },
    'export.spine': {
      write: false,
      schema: { version: 'string?' },
      run: ({ version = '3.8.75' } = {}) => {
        const text = JSON.stringify(serializeDoc(state.doc, { version }), null, 1)
        return { text, bytes: new TextEncoder().encode(text).length, report: spineExportReport(state.doc, version) }
      },
    },
    'export.skel': {
      write:false,
      schema:{version:'string?', omitStudio:'boolean?', out:'string?'},
      run:async ({version='4.2.0',omitStudio=false}={}) => {
        const {exportSkel}=await import('../core/skel-write.js')
        const bytes=exportSkel(state.doc,{version,omitStudio})
        return {version,bytes:bytes.length,report:{...spineExportReport(state.doc,version),adapter:'spine-skel'},skelBase64:bytesToBase64(bytes)}
      },
    },
    'project.exportPackage': {
      write: false,
      schema: { version: 'string?', format:'string?', omitStudio:'boolean?', pack: 'boolean?', maxSize: 'number?', rotate: 'boolean?', padding: 'number?', filter: 'string?' },
      run: async (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('export needs browser'), { code: 'NO_DOM' })
        const { exportSpine } = await import('../editor/io.js')
        if (a.format!=null && !['json','skel'].includes(a.format)) throw Error('Expected json or skel')
        const res = await exportSpine(state, a.version || (a.format==='skel'?'4.2.0':'3.8.75'), {
          download: false, format:a.format, omitStudio:a.omitStudio, pack: a.pack, maxSize: a.maxSize, rotate: a.rotate, padding: a.padding, filter: a.filter,
        })
        return { name: res.name, bytes: res.bytes, fileNames: res.fileNames, pages: res.pages, packed: res.packed, report: res.report, zipBase64: bytesToBase64(res.data) }
      },
    },
    'project.exportDst': {
      write: false,
      schema: { fps: 'number?', maxSize: 'number?', padding: 'number?', name: 'string?' },
      run: async (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('export needs browser'), { code: 'NO_DOM' })
        const { exportDst } = await import('../editor/io.js')
        const res = await exportDst(state, { download: false, fps: a.fps, maxSize: a.maxSize, padding: a.padding, name: a.name })
        return { name: res.name, bytes: res.bytes, pages: res.pages, symbols: res.symbols, frames: res.frames, animations: res.animations, fps: res.fps, frameRates: res.frameRates, debug: res.debug, preview0: res.preview0, zipBase64: bytesToBase64(res.data) }
      },
    },
    'mesh.limitInfluences': {
      write: true,
      schema: { slot: 'string', attachment: 'string?', max: 'number?' },
      run: (a) => {
        const target = meshTarget(state, a)
        const mesh = decodeMesh(target.att)
        if (!mesh.weighted) throw Object.assign(new Error('附件不是加权网格'), { code: 'NOT_WEIGHTED' })
        const max = a.max ?? 4
        if (!Number.isSafeInteger(max) || max < 1) throw Object.assign(new Error('影响数必须是正整数'), { code: 'INVALID_ARGUMENT' })
        const indices = new Map(mesh.verts.flatMap(v => v.infl).map((f, i) => [f, i]))
        const result = limitInfluences(mesh, max)
        return runEdit('限制顶点影响数', () => {
          const remap = mesh.verts.flatMap(v => retainedInfluences(v, f => indices.get(f)))
          remapDeform(state, target, remap)
          encodeMesh(target.att, mesh)
          state.rebuild()
          return { ...target.info, ...result }
        })
      },
    },
    'mesh.splitVertices': {
      write: true,
      schema: { slot: 'string', attachment: 'string?' },
      run: (a) => {
        const target = meshTarget(state, a)
        const { att } = target
        const mesh = decodeMesh(att)
        const source = [...(att.triangles || [])]
        if (!source.length || source.length % 3 || source.some(i => !Number.isInteger(i) || !mesh.verts[i])) {
          throw Object.assign(new Error('三角形索引无效'), { code: 'INVALID_ARGUMENT' })
        }
        return runEdit('拆分共享顶点', () => {
          const seen = new Set(source)
          mesh.verts.forEach((_, i) => { if (!seen.has(i)) source.push(i) })
          const result = splitVertices(att, mesh)
          // Keep the original vertices first so hull and edge indices remain valid.
          const order = new Array(mesh.verts.length)
          source.forEach((v, i) => { if (order[v] == null) order[v] = i; else order.push(i) })
          const inverse = []
          order.forEach((old, i) => { inverse[old] = i })
          att.triangles = att.triangles.map(i => inverse[i])
          att.uvs = order.flatMap(i => att.uvs.slice(2 * i, 2 * i + 2))
          result.mesh.verts = order.map(i => result.mesh.verts[i])
          const locks = new Set(att.locks)
          if (locks.size) att.locks = order.flatMap((old, i) => locks.has(source[old]) ? [i] : [])
          let index = 0
          const offsets = mesh.verts.map(v => v.infl ? retainedInfluences(v, () => index++) : [index++])
          remapDeform(state, target, order.flatMap(old => offsets[source[old]]))
          encodeMesh(att, result.mesh)
          state.rebuild()
          return { ...target.info, vertices: result.vertices, split: result.split }
        })
      },
    },
    'mesh.lock': {
      write: true,
      schema: { slot: 'string', attachment: 'string?', indexes: 'number[]', locked: 'boolean?' },
      run: (a) => {
        const { att, info } = meshTarget(state, a)
        if (!Array.isArray(a.indexes) || a.indexes.some(i => !Number.isInteger(i) || i < 0 || i >= att.uvs.length / 2)) {
          throw Object.assign(new Error('顶点索引越界'), { code: 'INVALID_ARGUMENT' })
        }
        return runEdit('锁定顶点', () => ({ ...info, locks: setVertexLock(att, a.indexes, a.locked !== false) }))
      },
    },
    'anim.select': {
      write: true,
      schema: { name: 'string', time: 'number?' },
      run: (a) => {
        if (!Object.hasOwn(state.doc.animations, a.name)) throw Object.assign(new Error('没有该动画: ' + a.name), { code: 'NOT_FOUND' })
        state.setAnim(a.name)
        if (a.time != null) state.setTime(a.time)
        return { anim: a.name, time: state.time }
      },
    },
    'image.slime': {
      write: true,
      schema: { name: 'string?', bone: 'string?', width: 'number?', height: 'number?', color: 'string?', slotName: 'string?' },
      run: (a) => {
        if (typeof document === 'undefined') throw Object.assign(new Error('image tools need browser'), { code: 'NO_DOM' })
        const name = a.name || 'slime'
        const w = a.width || 256
        const h = a.height || 256
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        drawSlime(c, a.color)
        const imgName = name + '.png'
        const bone = a.bone || 'body'
        const slotName = a.slotName || name
        const skin = (state.doc.skins || []).find((s) => s.name === 'default') || (state.doc.skins || [])[0]
        if (!skin) throw Object.assign(new Error('no skin'), { code: 'NO_SKIN' })
        state.beginEdit('生成图片', { assets: true })
        const assets = state.assets.clone()
        assets.removeImage(imgName)
        assets.addImage(imgName, { image: c, width: w, height: h })
        state.assets = assets
        skin.attachments = skin.attachments || {}
        skin.attachments[slotName] = skin.attachments[slotName] || {}
        skin.attachments[slotName][imgName] = { type: 'region', width: w, height: h, x: 0, y: 0, path: imgName }
        const exist = (state.doc.slots || []).find((s) => s.name === slotName)
        if (exist) exist.attachment = imgName
        else state.doc.slots.push({ name: slotName, bone, attachment: imgName, color: 'ffffffff' })
        state.endEdit()
        state.rebuild()
        return { image: imgName, slot: slotName, bone, width: w, height: h }
      },
    },
  }
  return cmds
}

function installMotion(state,name,{animation,report}) {
  if(typeof name!=='string' || !name.trim() || name in state.doc.animations)
    throw Error('A new, unique animation name is required')
  state.commit('导入动作',()=>{
    state.doc.animations[name]=animation
    state.rebuild()
    state.setAnim(name)
  })
  return {name,...report}
}

function meshTarget(state, { slot, attachment }) {
  if (!state.skel.slotByName.has(slot)) throw Object.assign(new Error('没有该插槽: ' + slot), { code: 'NO_SLOT' })
  const target = state.attachmentTarget(slot, attachment, { geometry: true })
  if (target?.att.type !== 'mesh') throw Object.assign(new Error('插槽没有网格附件: ' + slot), { code: 'NO_MESH' })
  return { ...target, info: { slot, attachment: target.name, skin: target.skinName } }
}

// Match encodeMesh's removal of tiny influences and its single fallback weight.
function retainedInfluences(vertex, key) {
  const kept = vertex.infl.map(f => ({ index: key(f), w: f.w })).filter(f => f.w > 1e-5)
  return kept.length ? kept.map(f => f.index) : [-1]
}

function remapDeform(state, { att, info: { slot } }, indices) {
  const visited = new Set()
  for (const skin of state.doc.skins) {
    for (const [name, candidate] of Object.entries(skin.attachments?.[slot] || {})) {
      let parent = candidate
      const chain = new Set()
      while (parent?.type === 'linkedmesh' && !chain.has(parent)) {
        chain.add(parent)
        parent = state.doc.skins.find(s => s.name === (parent.skin || 'default'))?.attachments?.[slot]?.[parent.parent]
      }
      if (parent !== att) continue
      for (const anim of Object.values(state.doc.animations)) {
        const tracks = [anim.deform?.[skin.name]?.[slot]?.[name], anim.attachments?.[skin.name]?.[slot]?.[name]?.deform]
        for (const keys of tracks) for (const k of keys || []) {
          if (!k.vertices || visited.has(k)) continue
          visited.add(k)
          const src = k.vertices, offset = k.offset || 0
          const values = indices.flatMap(i => i < 0 ? [0, 0] : [src[i * 2 - offset] ?? 0, src[i * 2 + 1 - offset] ?? 0])
          const start = values.findIndex(v => v !== 0)
          let end = values.length
          while (end && !values[end - 1]) end--
          if (start > 0) k.offset = start
          else delete k.offset
          k.vertices = values.slice(Math.max(0, start), end)
        }
      }
    }
  }
}

function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  const CH = 0x8000
  for (let i = 0; i < u8.length; i += CH) bin += String.fromCharCode.apply(null, u8.subarray(i, i + CH))
  return btoa(bin)
}

function drawSlime(canvas, color) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const cx = w / 2
  const base = h * 0.78
  const top = h * 0.24
  const half = w * 0.36
  const g = ctx.createLinearGradient(0, top, 0, base)
  const c1 = color || '#7ee787'
  g.addColorStop(0, c1)
  g.addColorStop(0.55, '#3fb950')
  g.addColorStop(1, '#1f6f34')
  ctx.beginPath()
  ctx.moveTo(cx - half, base - h * 0.10)
  ctx.bezierCurveTo(cx - half * 1.15, top + h * 0.34, cx - half * 0.55, top, cx, top)
  ctx.bezierCurveTo(cx + half * 0.55, top, cx + half * 1.15, top + h * 0.34, cx + half, base - h * 0.10)
  ctx.bezierCurveTo(cx + half * 0.9, base + h * 0.06, cx - half * 0.9, base + h * 0.06, cx - half, base - h * 0.10)
  ctx.closePath()
  ctx.fillStyle = g
  ctx.fill()
  // 高光
  ctx.beginPath()
  ctx.ellipse(cx - half * 0.42, top + h * 0.22, w * 0.10, h * 0.05, -0.5, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.fill()
  // 眼睛
  const eyeY = top + h * 0.30
  for (const dx of [-w * 0.09, w * 0.09]) {
    ctx.beginPath()
    ctx.ellipse(cx + dx, eyeY, w * 0.052, h * 0.058, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(cx + dx + w * 0.012, eyeY + h * 0.006, w * 0.024, h * 0.030, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#12341f'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx + dx + w * 0.026, eyeY - h * 0.006, w * 0.008, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255,255,255,0.95)'
    ctx.fill()
  }
  // 嘴
  ctx.beginPath()
  ctx.arc(cx, eyeY + h * 0.10, w * 0.035, 0.15 * Math.PI, 0.85 * Math.PI)
  ctx.strokeStyle = '#12341f'
  ctx.lineWidth = Math.max(2, w * 0.012)
  ctx.stroke()
}
