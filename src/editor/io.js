// 骨匠 OSSA — 导入 / 导出 / 工程文件
import { attachPaint, mapPaint, paintForSave } from '../core/paint-layers.js'
import { normalizeDoc, serializeDoc, cloneDoc, animationDuration, createEmptyDoc, spineExportReport } from '../core/spine.js'
import { Assets, imageFromBlob, imageFromUrl, normName, originalPng } from '../core/assets.js'
import { buildAtlas, parseAtlas } from '../core/atlas.js'
import { packLoosePages, applyMeshUvRemap } from '../core/pack.js'
import { unzip, zip } from '../core/zip.js'
import { isImageName, sniffBytes } from '../core/sniff.js'
import { exportSkel } from '../core/skel-write.js'
import { parseSkel } from '../core/skel.js'
import { recommendSkinLayers } from '../core/appearance.js'
import { importDragonBones, atlasToRegions } from '../core/dragonbones.js'
import { importScml } from '../core/scml.js'
import { importParameters } from '../core/parameter-exchange.js'
import { importSvg, importSvgAsImage, importSvgAsGroups } from '../core/svg.js'
import { importFla } from '../core/fla.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { localizeFormat, localizedFormatError, localizedSupportList } from '../i18n/formats.js'

const t = createTranslator(editorMessages)

const round4 = (v) => Math.round((v || 0) * 1e4) / 1e4

const spineBinaryFile = /\.skel(?:\.bytes)?$/i
const spineAtlasFile = /\.atlas(?:\.txt)?$/i

function loadSpineDoc(state, data, assets, name) {
  const doc = normalizeDoc(data)
  const skinLayers = recommendSkinLayers(doc)
  const initialAnimation = skinLayers.some((skin) => skin !== 'default')
    ? ['idle/idle_0', 'idle'].find((animation) => Object.hasOwn(doc.animations, animation))
    : undefined
  state.loadDoc(doc, assets, { name, skinLayers, initialAnimation })
  return doc
}

function spineAtlasStem(name) { return name.replace(/(?:-spine\d+|__-?\d+)$/i, '') }

function spinePath(name) { return String(name).replace(/\\/g, '/').replace(/^\.\//, '') }

async function loadSpineAtlas(assets, text, loadPage) {
  const pageImages = Object.create(null)
  for (const { name } of parseAtlas(text).pages) {
    try {
      const image = await loadPage(name)
      if (image) pageImages[name] = image
    } catch (error) {
      console.warn(t("图集页解码失败"), name, error)
    }
  }
  assets.addAtlas(text, pageImages)
}

async function selectedSpineAssets(files, projectFile) {
  const assets = new Assets()
  const filePath = (file) => spinePath(file.file?.webkitRelativePath || file.name)
  const skeletonPath = filePath(projectFile)
  const folder = skeletonPath.slice(0, skeletonPath.lastIndexOf('/') + 1)
  const stem = baseName(skeletonPath).replace(/\.(?:skel(?:\.bytes)?|json)$/i, '').toLowerCase()
  const atlases = files.filter((file) => spineAtlasFile.test(file.name))
  const sameStem = (file) => {
    const candidate = baseName(file.name).replace(spineAtlasFile, '').toLowerCase()
    return candidate === stem || candidate === spineAtlasStem(stem)
  }
  const atlas = atlases.find((file) => sameStem(file) && filePath(file).toLowerCase().startsWith(folder.toLowerCase()))
    || atlases.find(sameStem) || (atlases.length === 1 ? atlases[0] : null)
  const used = new Set()
  if (atlas) {
    const atlasPath = filePath(atlas)
    const atlasFolder = atlasPath.slice(0, atlasPath.lastIndexOf('/') + 1)
    const atlasText = atlas.bytes ? new TextDecoder().decode(atlas.bytes) : await fileText(atlas.file)
    await loadSpineAtlas(assets, atlasText, async (page) => {
      const name = spinePath(page).toLowerCase()
      const near = (atlasFolder + name).toLowerCase()
      const exact = files.find((file) => filePath(file).toLowerCase() === near)
        || files.find((file) => filePath(file).toLowerCase() === name)
      const matching = exact ? [exact] : files.filter((file) => baseName(file.name).toLowerCase() === baseName(name))
      if (matching.length !== 1) return null
      const file = matching[0]
      const image = await imageFromBlob(file.file)
      used.add(file)
      return image
    })
  }
  for (const file of files) {
    if (used.has(file) || !isImageName(file.name)) continue
    try {
      const name = spinePath(file.name)
      if (!assets.images.has(name)) assets.addImage(name, await imageFromBlob(file.file))
    } catch { /* Keep the remaining textures available. */ }
  }
  return assets
}


// ---------------------------------------------------------------- 文件工具
export function downloadBlob(name, blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000)
}

export function downloadText(name, text, type = 'application/json') {
  downloadBlob(name, new Blob([text], { type }))
}

function mimeOf(name = '') {
  if (/\.png$/i.test(name)) return 'image/png'
  if (/\.atlas$/i.test(name)) return 'text/plain; charset=utf-8'
  if (/\.scml$/i.test(name)) return 'application/xml; charset=utf-8'
  if (/\.json$/i.test(name)) return 'application/json'
  return 'application/octet-stream'
}

/** 选择导出目录；返回 handle，取消返回 false，不支持目录写入返回 null（调用方降级为逐文件下载） */
export async function pickExportDirectory() {
  if (!window.showDirectoryPicker) return null
  try {
    return await window.showDirectoryPicker({ mode: 'readwrite', id: 'ossa-export', startIn: 'downloads' })
  } catch (e) {
    if (e && e.name === 'AbortError') return false
    console.warn(t("目录选择不可用，改为逐文件下载"), e)
    return null
  }
}

/** 把多文件产物直接写进用户选择的目录，保持 scml/atlas 里的相对路径 */
export async function writeFilesToDirectory(dir, files) {
  for (const f of files) {
    const segs = String(f.name).split(/[\\/]+/).filter(Boolean)
    let parent = dir
    for (let i = 0; i < segs.length - 1; i++) parent = await parent.getDirectoryHandle(segs[i], { create: true })
    const fh = await parent.getFileHandle(segs[segs.length - 1], { create: true })
    const w = await fh.createWritable()
    const data = typeof f.data === 'string' || f.data instanceof Uint8Array ? f.data : await f.data.arrayBuffer()
    await w.write(data)
    await w.close()
  }
  return { mode: 'folder', dirName: dir.name, files: files.map((f) => f.name) }
}

/** 非 zip 的多文件交付：优先写目录，退化为逐文件下载 */
export async function saveFiles(files, { dir = null } = {}) {
  if (dir) return writeFilesToDirectory(dir, files)
  for (const f of files) {
    const name = String(f.name).replace(/[\\/]+/g, '_')
    const data = typeof f.data === 'string' || f.data instanceof Uint8Array ? f.data : await f.data.arrayBuffer()
    downloadBlob(name, new Blob([data], { type: mimeOf(name) }))
    await new Promise((r) => setTimeout(r, 120))
  }
  return { mode: 'downloads', files: files.map((f) => String(f.name).replace(/[\\/]+/g, '_')) }
}

export async function pickFiles({ accept = '', multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.onchange = () => resolve(Array.from(input.files || []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

export async function pickDirectory() {
  if (window.showDirectoryPicker) {
    const dir = await window.showDirectoryPicker({ mode: 'read' })
    const out = []
    const walk = async (handle, prefix) => {
      for await (const [name, h] of handle.entries()) {
        if (h.kind === 'file') {
          const file = await h.getFile()
          out.push({ name: prefix ? prefix + '/' + name : name, file })
        } else {
          await walk(h, prefix ? prefix + '/' + name : name)
        }
      }
    }
    await walk(dir, '')
    return out
  }
  const files = await pickFiles({ multiple: true })
  return files.map((f) => ({ name: f.webkitRelativePath || f.name, file: f }))
}

export async function filesFromDataTransfer(dt) {
  const out = []
  const items = dt.items ? Array.from(dt.items) : []
  for (const item of items) {
    if (item.kind !== 'file') continue
    const entry = item.webkitGetAsEntry && item.webkitGetAsEntry()
    if (entry && entry.isDirectory) {
      const read = async (dirEntry, prefix) => {
        const reader = dirEntry.createReader()
        // readEntries 每次最多返回 100 条，必须循环读到空
        for (;;) {
          const entries = await new Promise((res) => reader.readEntries(res))
          if (!entries.length) break
          for (const e of entries) {
            if (e.isFile) {
              const file = await new Promise((res, rej) => e.file(res, rej))
              out.push({ name: prefix ? prefix + '/' + e.name : e.name, file })
            } else if (e.isDirectory) await read(e, prefix ? prefix + '/' + e.name : e.name)
          }
        }
      }
      await read(entry, '')
    } else {
      const file = item.getAsFile()
      if (file) out.push({ name: file.name, file })
    }
  }
  if (!out.length && dt.files) for (const f of Array.from(dt.files)) out.push({ name: f.name, file: f })
  return out
}

async function fileBytes(file) { return new Uint8Array(await file.arrayBuffer()) }
async function fileText(file) { return await file.text() }

/** 调用本地服务的外部转换器（LibreOffice / Inkscape）把 AI/CDR/PDF 转成 SVG */
export async function convertVectorToSvg(file, ext) {
  const res = await fetch('/api/convert?ext=' + encodeURIComponent(ext || 'ai'), {
    method: 'POST',
    body: await file.arrayBuffer(),
  })
  if (!res.ok) {
    let j = null
    try { j = await res.json() } catch { /* 非 JSON */ }
    throw new Error((j && (j.error + (j.hint ? '：' + j.hint : ''))) || t("转换失败（{status}）", { status: res.status }))
  }
  return await res.text()
}

// ---------------------------------------------------------------- 导入
let dstSourceId = 0

function isDstMember(name, bytes) {
  if (/^(?:anim|build)\.bin$/i.test(baseName(name)) || /\.tex$/i.test(name)) return true
  if (!/\.bin$/i.test(name) || !bytes || bytes.length < 4) return false
  const magic = String.fromCharCode(...bytes.subarray(0, 4))
  return magic === 'ANIM' || magic === 'BILD'
}

function dstGroup(name, members = []) {
  return { name, key: `dst-source-${++dstSourceId}`, entries: Object.fromEntries(members) }
}

function dstArchiveGroup(name, entries) {
  const members = Object.entries(entries).filter(([path, data]) => isDstMember(path, data))
  return members.length ? dstGroup(name, members) : null
}

function importPermission(opts) {
  let allowed
  return () => (allowed ??= opts.beforeImport?.() !== false)
}

/** 解码成功后再替换当前工程。返回 false 表示调用方取消了提交。 */
export async function loadDstBundle(state, plan, renderer, { beforeCommit, name } = {}) {
  const { importDstParts } = await import('../core/dst.js')
  const title = name || plan.name || plan.build?.name || 'dst'
  const { doc, assets, stats } = await importDstParts(plan, title)
  if (beforeCommit?.() === false) return false
  state.loadDoc(doc, assets, { name: title })
  renderer?.dropTextures()
  state.emit('toast', {
    text: t("已导入饥荒动画：{build} / {animations} 个动画 / {symbols} 个符号 / {atlases} 张图集", { ...stats, build: stats.build || title }),
    type: 'ok',
  })
  return true
}

/**
 * 统一导入入口。files = [{name, file}]
 * 返回 true 表示已载入新工程。
 * onDstBundle 返回 null 时继续普通导入，返回 false 时保留当前工程。
 */
export async function importFiles(state, files, renderer, opts = {}) {
  if (!files || !files.length) return false
  const lower = (s) => s.toLowerCase()
  const beforeImport = importPermission(opts)
  // 展开 zip
  const expanded = []
  const dstGroups = []
  const looseDst = new Map()
  let archiveError
  for (const f of files) {
    if (/\.(zip|dyn|fla|psd)$/i.test(f.name)) {
      const bytes = await fileBytes(f.file)
      if (/\.fla$/i.test(f.name)) {
        expanded.push({ name: f.name, file: f.file, bytes, isFla: true })
        continue
      }
      if (/\.psd$/i.test(f.name)) {
        expanded.push({ name: f.name, file: f.file, bytes })
        continue
      }
      if (/\.dyn$/i.test(f.name) && (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b)) {
        const message = t("该 .dyn 是 Klei 加密的动态动画，当前无法解包")
        if (opts.dstOnly) archiveError ??= new Error(message)
        else state.emit('toast', { text: message, type: 'err' })
        continue
      }
      try {
        const entries = await unzip(bytes)
        if (opts.onDstBundle) {
          const group = dstArchiveGroup(f.name, entries)
          if (group) dstGroups.push(group)
        }
        for (const [name, data] of Object.entries(entries)) {
          if (name.endsWith('/')) continue
          expanded.push({ name, file: new File([data], name.split('/').pop()), bytes: data })
        }
      } catch (e) {
        const message = t("zip 解压失败：{error}", { error: localizedFormatError(e) })
        if (opts.dstOnly) archiveError ??= new Error(message)
        else state.emit('toast', { text: message, type: 'err' })
      }
    } else {
      expanded.push(f)
      if (opts.onDstBundle && /\.(bin|tex)$/i.test(f.name)) {
        const path = f.file?.webkitRelativePath || f.name
        if (!isDstMember(path) && !isDstMember(path, f.bytes || await fileBytes(f.file.slice(0, 4)))) continue
        const bytes = f.bytes || await fileBytes(f.file)
        const folder = dirName(path)
        let group = looseDst.get(folder)
        if (!group || Object.hasOwn(group.entries, path)) {
          group = dstGroup(folder === '.' ? baseName(path) : folder)
          looseDst.set(folder, group)
          dstGroups.push(group)
        }
        group.entries[path] = bytes
      }
    }
  }
  const byName = new Map(expanded.map((f) => [f.name.split('/').pop().toLowerCase(), f]))
  const list = expanded
  if (!opts.dstOnly && list.length===1 && /\.(motion3|exp3)\.json$/i.test(list[0].name)) {
    const f=list[0]
    const json=JSON.parse(f.bytes ? new TextDecoder().decode(f.bytes) : await fileText(f.file))
    const info=importParameters(state,json,f.name)
    opts.onNative?.()
    state.emit('toast',{text:'Cubism · '+info.name+' · '+info.parameters+' 参数 '+info.warnings.slice(0,2).join(' / '),type:'ok'})
    return true
  }
  const projectFile = list.find((f) => /\.ossa(?:\.json)?$/i.test(f.name))
  if (projectFile && !opts.dstOnly) {
    if (!beforeImport()) return false
    await openProjectFile(state, projectFile.file, renderer)
    opts.onNative?.()
    return true
  }
  if (opts.dstOnly && !dstGroups.length && archiveError) throw archiveError
  if (opts.onDstBundle && (dstGroups.length || opts.dstOnly)) {
    const loaded = await opts.onDstBundle(dstGroups)
    if (loaded !== null) return loaded === true
  }
  if (opts.dstOnly) return false

  // 饥荒动画包：anim.bin + build.bin + atlas-*.tex
  if ((byName.has('anim.bin') || byName.has('build.bin')) && !(byName.has('anim.bin') && byName.has('build.bin'))) {
    state.emit('toast', { text: t("动画包不完整：只找到 {value}。饥荒原生包常拆成 basic/action（只有 anim）与 build（只有 build），请把两半一起拖入", { value: byName.has('anim.bin') ? 'anim.bin' : 'build.bin' }), type: 'err' })
    return false
  }
  if (byName.has('anim.bin') && byName.has('build.bin')) {
    if (!beforeImport()) return false
    try {
      const entries = {}
      for (const f of list) {
        if (!f.bytes) f.bytes = await fileBytes(f.file)
        entries[f.name.split('/').pop()] = f.bytes
      }
      const { importDstZip } = await import('../core/dst.js')
      const res = await importDstZip(entries)
      const title = (files[0]?.name || 'dst').replace(/\.zip$/i, '')
      state.loadDoc(res.doc, res.assets, { name: title || 'dst' })
      if (renderer) renderer.dropTextures()
      state.emit('toast', {
        text: t("已导入饥荒动画：{build} / {animations} 个动画 / {symbols} 个符号 / {atlases} 张图集", { build: res.stats.build, animations: res.stats.animations, symbols: res.stats.symbols, atlases: res.stats.atlases }),
        type: 'ok',
      })
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("饥荒动画导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
    }
  }

  // Spine 二进制 .skel（先按文件头确认，FairyGUI 包也是 .skel 扩展名）
  const skelFile = list.find((f) => spineBinaryFile.test(f.name))
  if (skelFile) {
    const bytes = skelFile.bytes || await fileBytes(skelFile.file)
    if (sniffBytes(bytes.slice(0, 256), skelFile.name).format === 'spine-binary') {
      if (!beforeImport()) return false
      try {
        const r = parseSkel(bytes)
        const base = baseName(skelFile.name).replace(spineBinaryFile, '')
        const assets = await selectedSpineAssets(list, skelFile)
        loadSpineDoc(state, r.doc, assets, base)
        if (renderer) renderer.dropTextures()
        const warn = r.warnings.length ? t("（{count} 条提示）", { count: r.warnings.length }) : ''
        state.emit('toast', {
          text: t("已导入 Spine {version} 二进制工程：{count} 骨 / {count2} 槽 / {count3} 动画{value}", { version: r.version, count: r.doc.bones.length, count2: r.doc.slots.length, count3: Object.keys(r.doc.animations).length, value: warn }),
          type: 'ok',
        })
        return true
      } catch (e) {
        console.error(e)
        state.emit('toast', { text: t("Spine 二进制解析失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
        return false
      }
    }
  }

  // DragonBones（骨架 JSON + 纹理图集 JSON + 贴图）：先按内容识别，避免和 Spine JSON 抢
  const dragonBones = await tryImportDragonBones(state, list, renderer, beforeImport, opts)
  if (dragonBones !== null) return dragonBones

  // PSD
  const psd = list.find((f) => /\.psd$/i.test(f.name))
  if (psd) {
    if (!beforeImport()) return false
    // 先判断是不是「当前帧 PSD + 换皮参数」包：参数 json 带 app=ossa-frame-psd 标记
    const metaFile = list.find((f) => /\.json$/i.test(f.name))
    if (metaFile) {
      try {
        const metaText = metaFile.bytes ? new TextDecoder().decode(metaFile.bytes) : await fileText(metaFile.file)
        const meta = JSON.parse(metaText)
        if (meta && meta.app === 'ossa-frame-psd') {
          const psdBytes = psd.bytes || await fileBytes(psd.file)
          const res = await importFramePsdPack(state, psdBytes, metaText, renderer)
          if (res && res.replaced) return true
          state.emit('toast', { text: t("换皮包没有匹配到任何切片，按普通 PSD 分层继续导入"), type: 'err' })
        }
      } catch (e) { console.warn(t("帧 PSD 包识别失败"), e) }
    }
    state.emit('toast', { text: t("正在解析 PSD…") })
    try {
      const bytes = psd.bytes || await fileBytes(psd.file)
      const built = await importPsd(state, bytes, psd.name.replace(/\.[^.]+$/, ''), renderer)
      return built.layers > 0
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("PSD 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
      return false
    }
  }

  // FLA
  const fla = list.find((f) => f.isFla || /\.fla$/i.test(f.name))
  if (fla) {
    if (!beforeImport()) return false
    state.emit('toast', { text: t("正在解析 FLA…") })
    try {
      const res = await importFla(fla.bytes || await fileBytes(fla.file))
      state.loadDoc(res.doc, res.assets, { name: fla.name.replace(/\.[^.]+$/, '') })
      if (renderer) renderer.dropTextures()
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("FLA 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
      return false
    }
  }

  // SCML
  const scmlFiles = list.filter((f) => lower(f.name).endsWith('.scml'))
  if (scmlFiles.length) {
    if (!beforeImport()) return false
    const scml = scmlFiles[0]
    const text = scml.bytes ? new TextDecoder().decode(scml.bytes) : await fileText(scml.file)
    const baseDir = scml.name.includes('/') ? scml.name.slice(0, scml.name.lastIndexOf('/') + 1) : ''
    const images = new Map()
    for (const f of list) {
      if (!/\.(png|jpe?g|webp)$/i.test(f.name)) continue
      const img = await imageFromBlob(f.file || new Blob([f.bytes]))
      const rel = f.name.startsWith(baseDir) ? f.name.slice(baseDir.length) : f.name.split('/').pop()
      images.set(rel, img)
      images.set(f.name.split('/').pop(), img)
    }
    try {
      const entities = [...new DOMParser().parseFromString(text, 'application/xml').querySelectorAll('spriter_data > entity')]
      const labelOf=e=>e.getAttribute('name') || e.getAttribute('id')
      const choices=entities.map(labelOf)
      const entity = opts.entity ?? (choices.length > 1 && opts.chooseEntity ? await opts.chooseEntity('Spriter', choices) : choices[0])
      if (entity === null) return false
      const selected=entities.find(e=>labelOf(e)===entity || e.getAttribute('id')===String(entity))
      const maps=Array.from(selected?.querySelectorAll(':scope > character_map') || [],labelOf)
      const characterMap=opts.characterMap ?? (maps.length && opts.chooseEntity ? await opts.chooseEntity('Spriter · Character Map',['',...maps]) : '')
      if (characterMap===null) return false
      const res = await importScml(text, images, scml.name.replace(/\.scml$/i, ''), {entity,characterMap})
      state.loadDoc(res.doc, res.assets, { name: scml.name.replace(/\.scml$/i, '') })
      if (renderer) renderer.dropTextures()
      const info=res.warnings.length ? ' · '+res.warnings.slice(0,3).join(' / ') : ''
      state.emit('toast', { text: t("已导入 Spriter 工程（{count} 个动画）", { count: Object.keys(res.doc.animations).length })+info, type: 'ok' })
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("SCML 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
      return false
    }
  }

  // AI / PDF / CDR / SWF：先试原生解析，再退回外部转换器
  const vecFile = list.find((f) => /\.(ai|cdr|pdf|swf)$/i.test(f.name))
  if (vecFile) {
    if (!beforeImport()) return false
    const ext = vecFile.name.split('.').pop().toLowerCase()
    const bytes = vecFile.bytes || await fileBytes(vecFile.file)
    const base = vecFile.name.replace(/\.[^.]+$/, '')
    if (ext === 'pdf' || ext === 'ai') {
      state.emit('toast', { text: t("正在原生解析 {format} 矢量…", { format: ext.toUpperCase() }) })
      try {
        const { pdfToSvg } = await import('../core/pdf.js')
        const r = await pdfToSvg(bytes)
        const assets = new Assets()
        const doc = await importSvgAsImage(r.svg, base, assets, {})
        state.loadDoc(doc, assets, { name: base })
        if (renderer) renderer.dropTextures()
        state.emit('toast', { text: t("已原生解析 {format}：{value} 条矢量路径 / {width}×{height}", { format: ext.toUpperCase(), value: r.paths, width: r.width, height: r.height }), type: 'ok' })
        return true
      } catch (e) {
        console.warn(t("原生 PDF 解析失败，尝试外部转换器："), e)
      }
    }
    if (ext === 'cdr' || ext === 'swf') {
      if (ext === 'cdr' && bytes[0] === 0x50 && bytes[1] === 0x4b) {
        try {
          const { parseCdrVector } = await import('../core/cdr.js')
          const v = await parseCdrVector({ arrayBuffer: async () => bytes })
          const { chooseCdrImportMode } = await import('../ui/cdr-import-dialog.js')
          const mode = await chooseCdrImportMode({ paths: v.paths })
          if (mode === 'cancel') return false
          const assets = new Assets()
          const doc = mode === 'split'
            ? await importSvgAsGroups(v.groupedSvg, base, assets)
            : await importSvgAsImage(v.svg, base, assets, {})
          state.loadDoc(doc, assets, { name: base })
          if (renderer) renderer.dropTextures()
          state.emit('toast', {
            text: mode === 'split'
              ? t("CDR 已按对象分拆：{count} 个独立图层", { count: doc.slots.length })
              : t("已原生解析 CDR：{value} 条矢量路径 / {value2} 个点", { value: v.paths, value2: v.points }),
            type: 'ok',
          })
          return true
        } catch (e) { console.warn(t("CDR 矢量解析失败，退回预览图"), e) }
      }
      // 新版 CDR（X4+）实际是 zip：content/riffData.cdr + metadata/thumbnails/*.bmp
      if (ext === 'cdr' && bytes[0] === 0x50 && bytes[1] === 0x4b) {
        try {
          const entries = await unzip(bytes)
          const names = Object.keys(entries)
          const previewName = names.find((n) => /metadata\/thumbnails\/thumbnail\.bmp$/i.test(n)) ||
            names.find((n) => /metadata\/thumbnails\/page\d+\.bmp$/i.test(n))
          if (previewName) {
            const blob = new Blob([entries[previewName]], { type: 'image/bmp' })
            const blobFile = new File([blob], base + '-cdr-preview.png', { type: 'image/bmp' })
            let importFile = blobFile
            try {
              const { removeWhiteBackground } = await import('../core/layersplit.js')
              const canvas = await removeWhiteBackground(blob)
              const png = await new Promise((res) => canvas.toBlob(res, 'image/png'))
              importFile = new File([png], base + '-cdr.png', { type: 'image/png' })
            } catch (e) { console.warn(t("CDR 去白底失败"), e) }
            await importImagesAsProject(state, [{ name: importFile.name, file: importFile }], renderer)
            state.emit('toast', { text: t("CDR：整图导入（已去白底）"), type: 'ok' })
            return true
          }
        } catch (e) { console.warn(t("CDR zip 解析失败"), e) }
      }
      const { findEmbeddedRaster } = await import('../core/rasterfind.js')
      const img = findEmbeddedRaster(bytes)
      if (img) {
        const file = new File([img.data], base + '-embedded.png', { type: img.mime })
        await importImagesAsProject(state, [{ name: file.name, file }], renderer)
        state.emit('toast', {
          text: t("{format} 里找到内嵌预览图（矢量/动画未解析），已按图片导入", { format: ext.toUpperCase() }), type: 'ok',
        })
        return true
      }
    }
    state.emit('toast', { text: t("尝试用转换器处理 {format}…", { format: ext.toUpperCase() }) })
    try {
      const svgText = await convertVectorToSvg(vecFile.file, ext)
      const assets = new Assets()
      const doc = await importSvgAsImage(svgText, base, assets, {})
      state.loadDoc(doc, assets, { name: base })
      if (renderer) renderer.dropTextures()
      state.emit('toast', { text: t("已从 {format} 转换并导入矢量图", { format: ext.toUpperCase() }), type: 'ok' })
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("{format} 导入失败：{error}", { format: ext.toUpperCase(), error: localizedFormatError(e) }), type: 'err' })
      state.emit('vector-help', { ext, error: localizedFormatError(e) })
      return false
    }
  }

  // SWF：暂不支持，给出可行路线
  const swfFile = list.find((f) => /\.swf$/i.test(f.name))
  if (swfFile) {
    state.emit('toast', {
      text: t("SWF 暂不支持：请在 Animate 里导出 GIF / PNG 序列（或“导出影片”），再把 GIF 拖进来转成帧动画"),
      type: 'err',
    })
    state.emit('vector-help', { ext: 'swf', error: t("SWF 是编译后的二进制动画") })
    return false
  }

  // Spine 工程：json + atlas + 图片
  const jsonFiles = list.filter((f) => lower(f.name).endsWith('.json'))
  let spineJson = null
  for (const jf of jsonFiles) {
    try {
      const text = jf.bytes ? new TextDecoder().decode(jf.bytes) : await fileText(jf.file)
      const data = JSON.parse(text)
      if (data?.app === 'ossa') {
        spineJson = { native: true, data }
        break
      }
      if (data && (data.bones || data.skeleton) && (data.bones || data.slots)) {
        const score = (data.bones ? 1 : 0) + (data.animations ? 2 : 0) + (data.skins ? 2 : 0)
        if (!spineJson || score > spineJson.score) spineJson = { file: jf, data, text, score }
      }
    } catch { /* 忽略非 JSON 文本 */ }
  }
  if (spineJson?.native) {
    if (!beforeImport()) return false
    await restoreProject(state, spineJson.data, renderer)
    opts.onNative?.()
    return true
  }
  if (spineJson) {
    if (!beforeImport()) return false
    const assets = await selectedSpineAssets(list, spineJson.file)
    const doc = loadSpineDoc(state, spineJson.data, assets, spineJson.file.name.replace(/\.json$/i, ''))
    if (renderer) renderer.dropTextures()
    const st = { bones: (doc.bones || []).length, slots: (doc.slots || []).length, anims: Object.keys(doc.animations || {}).length }
    state.emit('toast', { text: t("已导入 Spine 工程：{bones} 骨骼 / {slots} 插槽 / {anims} 动画", { bones: st.bones, slots: st.slots, anims: st.anims }), type: 'ok' })
    return true
  }

  // SVG：默认整张导入；opts.svgGroups 时按组拆分（CorelDRAW 导出的 SVG 用）
  const svgFiles = list.filter((f) => lower(f.name).endsWith('.svg'))
  if (svgFiles.length) {
    if (!beforeImport()) return false
    try {
      const assets = new Assets()
      const sf = svgFiles[0]
      const text = sf.bytes ? new TextDecoder().decode(sf.bytes) : await fileText(sf.file)
      const doc = opts.svgGroups
        ? await importSvgAsGroups(text, sf.name.replace(/\.svg$/i, ''), assets)
        : await importSvgAsImage(text, sf.name.replace(/\.svg$/i, ''), assets, {})
      state.loadDoc(doc, assets, { name: sf.name.replace(/\.svg$/i, '') })
      if (renderer) renderer.dropTextures()
      state.emit('toast', {
        text: opts.svgGroups ? t("SVG 已按组导入：{count} 层", { count: doc.slots.length }) : t("SVG 已作为整图导入（含透明通道）"),
        type: 'ok',
      })
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("SVG 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
      return false
    }
  }

  // 单个 GIF：拆成逐帧动画
  const gifFile = list.find((f) => /\.gif$/i.test(f.name))
  if (gifFile && list.length === 1) {
    if (!beforeImport()) return false
    state.emit('toast', { text: t("正在拆分 GIF 帧…") })
    try {
      await importGifAsFrames(state, gifFile.file, renderer)
      return true
    } catch (e) {
      console.error(e)
      state.emit('toast', { text: t("GIF 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
    }
  }

  // 只有图片：当前工程是空白工程（或一次拖入多张）时按分层建工程，否则作为资源加入当前工程
  const imgFiles = list.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name))
  if (imgFiles.length) {
    const emptyProject = (state.doc.slots || []).length === 0 && (state.doc.bones || []).length <= 1
    if (imgFiles.length > 1 && emptyProject) {
      if (!beforeImport()) return false
      try {
        await importImagesAsProject(state, imgFiles, renderer)
        return true
      } catch (e) { console.warn(t("分层图片导入失败，退回资源模式"), e) }
    }
    for (const f of imgFiles) {
      try {
        const img = await imageFromBlob(f.file)
        state.assets.addImage(f.name.split('/').pop(), img)
        state.dirty = true
      } catch (e) { console.warn(e) }
    }
    state.emit('toast', { text: t("已添加 {count} 张图片到资源库", { count: imgFiles.length }), type: 'ok' })
    state.emit('assets')
    return false
  }

  // 一个都没认出来：按文件头给出具体原因，而不是只丢一句“支持列表”
  let why = ''
  try {
    const first = list.find((f) => !/\.(png|jpe?g|webp|gif)$/i.test(f.name)) || list[0]
    const bytes = first.bytes ? first.bytes.slice(0, 256) : new Uint8Array(await (await first.file.slice(0, 256).arrayBuffer()))
    const s = localizeFormat(sniffBytes(bytes, first.name))
    why = t('{name}：{label}{hint}', { name: first.name, label: s.label, hint: s.hint ? t('，{hint}', { hint: s.hint }) : '' })
  } catch { /* 忽略 */ }
  const SUPPORT_LIST = localizedSupportList()
  state.emit('toast', { text: why ? t("无法识别 {why}。支持：{SUPPORT_LIST}", { why, SUPPORT_LIST }) : t("没有识别到可导入的文件（支持 {SUPPORT_LIST}）", { SUPPORT_LIST }), type: 'err' })
  return false
}


/** DragonBones：骨架 JSON 里带 armature，纹理表 JSON 里带 frames+meta */
async function tryImportDragonBones(state, list, renderer, beforeImport, opts = {}) {
  const jsons = []
  for (const f of list.filter((x) => /\.json$/i.test(x.name))) {
    try {
      const text = f.bytes ? new TextDecoder().decode(f.bytes) : await fileText(f.file)
      jsons.push({ f, text, data: JSON.parse(text) })
    } catch { /* 非 JSON，跳过 */ }
  }
  const skel = jsons.find((j) => j.data && Array.isArray(j.data.armature) && j.data.armature.length)
  if (!skel) return null
  if (!beforeImport()) return false
  const names = skel.data.armature.map(a => a.name)
  const armature = opts.armature ?? (names.length > 1 && opts.chooseEntity ? await opts.chooseEntity('DragonBones', names) : names[0])
  if (armature === null) return false
  const atlases = jsons.filter(j => j !== skel && j.data && ((j.data.frames && j.data.meta) || Array.isArray(j.data.SubTexture)))
  const used = new Set()
  const base = skel.f.name.split('/').pop().replace(/\.json$/i, '')
  const assets = new Assets()
  const imgFiles = list.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name))

  const regions = [], warnings = []
  for (const atlasJ of atlases) {
    const pageName = atlasJ.data.meta?.image || atlasJ.data.imagePath || ''
    const pageBase = pageName.split('/').pop().toLowerCase()
    let pageFile = imgFiles.find((f) => f.name.split('/').pop().toLowerCase() === pageBase)
    if (!pageFile && imgFiles.length === 1) pageFile = imgFiles[0]
    if (pageFile) {
      try {
        const img = await imageFromBlob(pageFile.file || new Blob([pageFile.bytes]))
        used.add(pageFile)
        const size = atlasJ.data.meta?.size || {w:atlasJ.data.width,h:atlasJ.data.height}
        if (Array.isArray(atlasJ.data.SubTexture)) {
          atlasJ.data.width ||= img.width
          atlasJ.data.height ||= img.height
        } else atlasJ.data.meta.size={w:size.w || img.width,h:size.h || img.height}
        const pageRegions = atlasToRegions(atlasJ.data, warnings)
        regions.push(...pageRegions)
        assets.addRegions(pageRegions, [{
          name: pageName || pageFile.name, width: size.w || img.width, height: size.h || img.height, image: img.image,
        }])
        for (const r of pageRegions) {
          const page = assets.pages.get(pageName) || assets.pages.get(pageFile.name)
          if (page && page.image) { r.page = page.name }
        }
      } catch (e) { warnings.push(t("贴图解码失败：") + localizedFormatError(e)) }
    } else warnings.push(t("图集 JSON 指向的贴图没一起拖进来：") + (pageName || t("(未命名)")))
  }
  // 其余贴图也放进资源库，皮肤里引用独立图片时不至于空白
  for (const f of imgFiles) {
    if (used.has(f)) continue
    try {
      const img = await imageFromBlob(f.file || new Blob([f.bytes]))
      assets.addImage(f.name.split('/').pop(), img)
    } catch { /* 解码失败忽略 */ }
  }

  try {
    const r = importDragonBones(skel.data, atlases.map(a => a.data), {armature})
    r.warnings = [...new Set([...r.warnings,...warnings])]
    r.regions = regions
    state.loadDoc(r.doc, assets, { name: base })
    if (renderer) renderer.dropTextures()
    const warn = r.warnings.length ? t("（{count} 条提示）", { count: r.warnings.length })+' '+r.warnings.slice(0,3).join(' / ') : ''
    state.emit('toast', {
      text: t("已导入 DragonBones：{value} / {bones} 骨 / {slots} 槽 / {anims} 动画{value2}", { value: r.armature, bones: r.stats.bones, slots: r.stats.slots, anims: r.stats.anims, value2: warn }),
      type: 'ok',
    })
    state.emit('assets')
    return true
  } catch (e) {
    state.emit('toast', { text: t("DragonBones 导入失败：{error}", { error: localizedFormatError(e) }), type: 'err' })
    return false
  }
}

/** 从 URL 载入（示例工程 / 本地服务器） */
export async function loadFromUrl(state, url, renderer) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(t("加载失败 {url}", { url }))
  const location = url.split(/[?#]/, 1)[0]
  const base = location.slice(0, location.lastIndexOf('/') + 1)
  const filename = location.slice(base.length)
  const isBinary = spineBinaryFile.test(filename)
  const data = isBinary ? parseSkel(await res.arrayBuffer()).doc : await res.json()
  const baseName = filename.replace(/\.(?:json|skel(?:\.bytes)?)$/i, '')
  const assets = new Assets()
  // 同目录同名 atlas
  for (const atlasName of [baseName + '.atlas', 'skeleton.atlas']) {
    try {
      const ar = await fetch(base + atlasName)
      if (!ar.ok) continue
      const atlasText = await ar.text()
      await loadSpineAtlas(assets, atlasText, (page) => imageFromUrl(base + spinePath(page)))
      break
    } catch { /* 继续 */ }
  }
  const studioSample = location.endsWith('paper-robot/paper-robot.json') && /\?studio=[123]$/.test(url)
  if (studioSample) (await import('../core/studio-sample.js')).prepareStudioSample(normalizeDoc(data))
  const particles=studioSample && url.endsWith('?studio=3')
  const evening=studioSample && (particles || url.endsWith('?studio=2'))
  if(evening) (await import('../core/evening-sample.js')).eveningSample(data)
  if(particles) (await import('../core/evening-sample.js')).starlightSample(data)
  const doc = loadSpineDoc(state, data, assets, particles?'Starlight Courier':evening?'Night Courier':studioSample ? 'paper-robot-studio' : baseName)
  if (studioSample) { state.skel.setSkinLayers(['default','costume']); state.applyPose() }
  if (renderer) renderer.dropTextures()
  return doc
}

// ---------------------------------------------------------------- PSD 导入
/** 把解析后的 PSD 图层转成骨骼工程：组 → 骨骼，图层 → 插槽 + 区域附件 */
export function buildDocFromPsd(parsed, name, assets) {
  const doc = createEmptyDoc(parsed.width, parsed.height)
  doc.skeleton.name = name || 'psd'
  const W = parsed.width
  const H = parsed.height
  const visible = parsed.layers.filter((l) => l.visible && l.width > 0 && l.height > 0)
  const skipped = parsed.layers.length - visible.length

  // 组 → 骨骼：先算每组的包围盒
  const groupBox = new Map()
  const groupParent = new Map()
  for (const l of visible) {
    const path = l.groups || []
    path.forEach((g, i) => {
      const key = path.slice(0, i + 1).join('\u0001')
      const b = groupBox.get(key) || { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }
      b.x0 = Math.min(b.x0, l.x)
      b.y0 = Math.min(b.y0, l.y)
      b.x1 = Math.max(b.x1, l.x + l.width)
      b.y1 = Math.max(b.y1, l.y + l.height)
      groupBox.set(key, b)
      groupParent.set(key, i > 0 ? path.slice(0, i).join('\u0001') : '')
    })
  }
  const groupBone = new Map()
  const boneByName = new Map()
  const addBone = (boneName, parentName, x, y) => {
    if (boneByName.has(boneName)) return boneByName.get(boneName)
    const b = { name: boneName, parent: parentName, x, y, rotation: 0, scaleX: 1, scaleY: 1, length: 0 }
    doc.bones.push(b)
    boneByName.set(boneName, b)
    return b
  }
  // 根骨骼用 createEmptyDoc 里已有的那根（画布中心 0,0）
  const rootBone = doc.bones.find((b) => !b.parent) || doc.bones[0]
  boneByName.set(rootBone.name, rootBone)
  // 按层级从浅到深创建组骨骼
  const groupKeys = [...groupBox.keys()].sort((a, b) => a.split('\u0001').length - b.split('\u0001').length)
  for (const key of groupKeys) {
    const box = groupBox.get(key)
    const parts = key.split('\u0001')
    const gname = parts[parts.length - 1]
    const parentKey = groupParent.get(key) || ''
    const parentBone = parentKey ? groupBone.get(parentKey) : boneByName.get('root')
    const parentBox = parentKey ? groupBox.get(parentKey) : { x0: 0, y0: 0, x1: W, y1: H }
    const cx = (box.x0 + box.x1) / 2 - (parentBox.x0 + parentBox.x1) / 2
    const cy = (box.y0 + box.y1) / 2 - (parentBox.y0 + parentBox.y1) / 2
    // Layers in two different groups may have the same local group name.
    let unique = gname || 'group'
    for (let n=2; boneByName.has(unique); n++) unique=(gname || 'group')+'_'+n
    const bn = addBone(unique, parentBone.name, cx, -cy)
    groupBone.set(key, bn)
  }

  doc.slots = []
  doc.skins = [{ name: 'default', attachments: {} }]
  doc.drawOrder = []
  const usedNames = new Set()
  for (const l of visible) {
    let sn = l.name || 'layer'
    let k = 1
    while (usedNames.has(sn)) sn = (l.name || 'layer') + '_' + (++k)
    usedNames.add(sn)
    const path = l.groups || []
    const parentKey = path.join('\u0001')
    const parentBone = parentKey ? groupBone.get(parentKey) : boneByName.get('root')
    const parentBox = parentKey ? groupBox.get(parentKey) : { x0: 0, y0: 0, x1: W, y1: H }
    const cx = (l.x + l.width / 2) - (parentBox.x0 + parentBox.x1) / 2
    const cy = (l.y + l.height / 2) - (parentBox.y0 + parentBox.y1) / 2
    doc.slots.push({ name: sn, bone: parentBone.name, attachment: sn })
    doc.drawOrder.push(sn)
    const att = {
      type: 'region', path: sn, x: round4(cx), y: round4(-cy), rotation: 0,
      width: l.width, height: l.height, scaleX: 1, scaleY: 1,
    }
    if (l.blend && l.blend !== 'normal' && ['add', 'multiply', 'screen'].includes(l.blend)) {
      doc.slots[doc.slots.length - 1].blend = l.blend
    }
    doc.skins[0].attachments[sn] = { [sn]: att }
    // 图片资源
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, l.width)
    canvas.height = Math.max(1, l.height)
    const ctx = canvas.getContext('2d')
    const imgData = ctx.createImageData(canvas.width, canvas.height)
    imgData.data.set(l.rgba)
    ctx.putImageData(imgData, 0, 0)
    assets.addImage(sn, { image: canvas, width: canvas.width, height: canvas.height })
  }
  return { doc, skipped, groups: groupKeys.length, layers: visible.length }
}

export async function importPsd(state, buf, name, renderer) {
  const { parsePsd } = await import('../core/psd.js')
  const parsed = parsePsd(buf)
  const assets = new Assets()
  const built = buildDocFromPsd(parsed, name, assets)
  if (!built.layers) throw new Error(t("PSD 里没有可用图层"))
  state.loadDoc(normalizeDoc(built.doc), assets, { name })
  if (renderer) renderer.dropTextures()
  state.emit('toast', {
    text: t("PSD 导入：{value} 个图层 / {value2} 个组{value3}", { value: built.layers, value2: built.groups, value3: built.skipped ? t("（跳过 {value} 个隐藏或空图层）", { value: built.skipped }) : '' }),
    type: 'ok',
  })
  return built
}

// ---------------------------------------------------------------- 分层图片导入
/** 把多张 PNG 作为分层工程导入：一张图 = 一个插槽（同一画布尺寸） */
export async function importImagesAsProject(state, files, renderer, opts = {}) {
  const imgs = []
  for (const f of files) {
    if (!/\.(png|jpe?g|webp)$/i.test(f.name)) continue
    const img = await imageFromBlob(f.file)
    imgs.push({ name: f.name.split('/').pop().replace(/\.[^.]+$/, ''), image: img.image, width: img.width, height: img.height })
  }
  if (!imgs.length) throw new Error(t("没有可用的图片"))
  // 自然排序，保证“图层 1/2/10”顺序正确
  imgs.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }))
  const W = Math.max(...imgs.map((i) => i.width))
  const H = Math.max(...imgs.map((i) => i.height))
  const doc = createEmptyDoc(W, H)
  doc.skeleton.name = opts.name || 'layered'
  const assets = new Assets()
  doc.slots = []
  doc.drawOrder = []
  doc.skins = [{ name: 'default', attachments: {} }]
  const used = new Set()
  for (const im of imgs) {
    let name = im.name || 'layer'
    let k = 1
    while (used.has(name)) name = (im.name || 'layer') + '_' + (++k)
    used.add(name)
    assets.addImage(name, { image: im.image, width: im.width, height: im.height })
    doc.slots.push({ name, bone: 'root', attachment: name })
    doc.drawOrder.push(name)
    doc.skins[0].attachments[name] = {
      [name]: { type: 'region', path: name, x: 0, y: 0, rotation: 0, width: im.width, height: im.height, scaleX: 1, scaleY: 1 },
    }
  }
  state.loadDoc(normalizeDoc(doc), assets, { name: opts.name || 'layered' })
  if (renderer) renderer.dropTextures()
  state.emit('toast', { text: t("已按分层导入 {count} 张图片", { count: imgs.length }), type: 'ok' })
  return { layers: imgs.length, width: W, height: H }
}

// ---------------------------------------------------------------- GIF 逐帧导入
export async function importGifAsFrames(state, file, renderer, opts = {}) {
  const { decodeGifFrames } = await import('../core/gifin.js')
  const frames = decodeGifFrames(await file.arrayBuffer(), opts.maxFrames || 300)
  if (!frames.length) throw new Error(t("GIF 里没有可解码的帧"))
  const W = Math.max(...frames.map((f) => f.width))
  const H = Math.max(...frames.map((f) => f.height))
  const doc = createEmptyDoc(W, H)
  doc.skeleton.name = (file.name || 'gif').replace(/\.[^.]+$/, '')
  const assets = new Assets()
  doc.slots = [{ name: 'frame', bone: 'root', attachment: 'f0' }]
  doc.drawOrder = ['frame']
  doc.skins = [{ name: 'default', attachments: { frame: {} } }]
  let elapsed = 0
  const keys = []
  frames.forEach((f, i) => {
    const name = 'f' + i
    assets.addImage(name, { image: f.canvas, width: f.width, height: f.height })
    doc.skins[0].attachments.frame[name] = {
      type: 'region', path: name, x: 0, y: 0, rotation: 0, width: f.width, height: f.height, scaleX: 1, scaleY: 1,
    }
    keys.push({ time: Math.round(elapsed * 1e4) / 1e4, name })
    elapsed += f.duration
  })
  doc.animations = { gif: { duration: Math.round(elapsed * 1e4) / 1e4, slots: { frame: { attachment: keys } } } }
  state.loadDoc(normalizeDoc(doc), assets, { name: doc.skeleton.name })
  state.hiddenSlots = new Set()
  if (renderer) renderer.dropTextures()
  state.setAnim('gif', { time: 0 })
  state.emit('toast', { text: t("GIF 已转成逐帧动画：{count} 帧 / {value}s", { count: frames.length, value: elapsed.toFixed(2) }), type: 'ok' })
  return { frames: frames.length, duration: elapsed, width: W, height: H }
}

// ---------------------------------------------------------------- 当前帧 PSD（换皮）
export async function exportFramePsdPack(state, opts = {}) {
  const { exportFramePsd } = await import('../core/framePsd.js')
  const res = exportFramePsd(state)
  const files = [
    { name: res.name + '.psd', data: res.psd },
    { name: res.name + '.json', data: JSON.stringify(res.meta, null, 1) },
  ]
  // 附带一张当前帧预览，方便在 PS 里对齐
  if (opts.renderer) {
    try {
      const r = opts.renderer
      const b = res.meta.canvas
      r.begin({ x: b.worldX + b.width / 2, y: b.worldY + b.height / 2, zoom: 1 }, { w: b.width, h: b.height }, [0, 0, 0, 0])
      r.drawSkeleton(state.skel, state.assets, { showImages: true, meshFlipV: state.meshFlipV })
      const blob = await new Promise((ok) => r.canvas.toBlob(ok, 'image/png'))
      r.resize()
      if (blob) files.push({ name: res.name + '-preview.png', data: new Uint8Array(await blob.arrayBuffer()) })
    } catch (e) { console.warn(t("预览图生成失败"), e) }
  }
  const bytes = zip(files)
  if (opts.download !== false) {
    downloadBlob(res.name + '-psd.zip', new Blob([bytes], { type: 'application/zip' }))
    state.emit('toast', { text: t("已导出当前帧 PSD：{value} 层 / {width}×{height}", { value: res.layers, width: res.width, height: res.height }), type: 'ok' })
  }
  return { ...res, zipBytes: bytes, files }
}

export async function importFramePsdPack(state, psdBytes, metaText, renderer) {
  const meta = JSON.parse(metaText)
  const { applyFramePsd } = await import('../core/framePsd.js')
  const res = await applyFramePsd(state, psdBytes, meta)
  if (renderer) renderer.dropTextures()
  state.emit('toast', {
    text: t("换皮完成：替换 {value} 个切片", { value: res.replaced }) + (res.missing.length ? t("，{count} 个未匹配", { count: res.missing.length }) : ''),
    type: res.replaced ? 'ok' : 'err',
  })
  return res
}

// ---------------------------------------------------------------- 导出
export async function imageToBytes(img) {
  const source = originalPng(img)
  if (source) return new Uint8Array(await source.blob.arrayBuffer())
  const c = document.createElement('canvas')
  c.width = img.width || img.naturalWidth
  c.height = img.height || img.naturalHeight
  c.getContext('2d').drawImage(img, 0, 0)
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'))
  c.width = c.height = 0
  if (!blob) throw new Error(t("无法编码贴图"))
  return new Uint8Array(await blob.arrayBuffer())
}

export function atlasPagesFromAssets(assets, doc) {
  const pages = []
  for (const [name, page] of assets.pages) {
    pages.push({
      name, width: page.width, height: page.height, image: page.image,
      filter: page.filter, repeat: page.repeat, pma: page.pma,
      regions: assets.regionList.filter((r) => r.page === name),
    })
  }
  // 独立图片（SVG / FLA / 手动导入 / 画笔生成的切片）：每张图一页、一个满幅区域
  if (assets.images.size) {
    for (const im of assets.images.values()) {
      const pageName = /\.(png|jpe?g|webp)$/i.test(im.name) ? im.name : im.name + '.png'
      const regions = [{
        name: im.name, page: pageName, rotate: false, degrees: 0, index: -1,
        x: 0, y: 0, width: im.width, height: im.height,
        originalWidth: im.width, originalHeight: im.height,
        offsetX: 0, offsetY: 0, u: 0, v: 0, u2: 1, v2: 1,
      }]
      pages.push({
        name: pageName, width: im.width, height: im.height, image: im.image,
        filter: 'Linear', repeat: 'none', regions,
      })
    }
  }
  void doc
  return pages
}

// ---------------------------------------------------------------- 本地工作区（走本地服务 API）
export async function localList(dir) {
  const res = await fetch(`/api/ls?path=${encodeURIComponent(dir || '')}`)
  if (!res.ok) throw new Error(t("目录读取失败（{status}）", { status: res.status }))
  return await res.json()
}

export async function localReadBytes(file) {
  const res = await fetch(`/api/read?path=${encodeURIComponent(file)}`)
  if (!res.ok) throw new Error(t("读取失败（{status}）", { status: res.status }))
  return new Uint8Array(await res.arrayBuffer())
}

export async function localRead(file) {
  const res = await fetch(`/api/read?path=${encodeURIComponent(file)}`)
  if (!res.ok) throw new Error(t("读取失败（{status}）", { status: res.status }))
  return await res.text()
}

export async function localWrite(file, text) {
  const res = await fetch(`/api/write?path=${encodeURIComponent(file)}`, { method: 'POST', body: text })
  const result = await res.json()
  if (!res.ok) {
    throw Object.assign(new Error(result.error || t("写入失败")), { code: res.status === 403 ? 'DENIED' : 'SAVE_FAILED' })
  }
  return result
}

function dirName(p) {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  if (i === 0 || (i === 2 && p[1] === ':')) return p.slice(0, i + 1)
  return i >= 0 ? p.slice(0, i) : '.'
}
function baseName(p) {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i >= 0 ? p.slice(i + 1) : p
}

/** 把拆好的图层（去白底 + 连通域）直接组装成工程 */
function buildDocFromLayers(state, layers, name, renderer) {
  const W = layers[0].pageW, H = layers[0].pageH
  const assets = new Assets()
  const doc = {
    skeleton: { spine: '3.8.75', width: W, height: H, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
    drawOrder: [],
    __source: 'cdr',
  }
  layers.forEach((L, i) => {
    const key = `cdr_${i}`
    assets.addImage(key, { image: L.canvas, width: L.w, height: L.h })
    const bname = `layer_${i + 1}`
    doc.bones.push({ name: bname, parent: 'root', x: L.x + L.w / 2 - W / 2, y: H / 2 - (L.y + L.h / 2) })
    const sname = `slot_${i + 1}`
    doc.slots.push({ name: sname, bone: bname, attachment: key })
    doc.skins[0].attachments[sname] = {
      [key]: { type: 'region', path: key, x: 0, y: 0, width: L.w, height: L.h },
    }
    doc.drawOrder.push(sname)
  })
  doc.animations.imported = { duration: 1, bones: {}, slots: {} }
  state.loadDoc(doc, assets, { name })
  if (renderer) renderer.dropTextures()
  state.emit('rebuild')
}


const dstStem = (name) => name.replace(/\.(zip|dyn)$/i, '')
  .replace(/_(build|basic|action|item|fx|swap|shadow|colour|color|swaps|icon|portrait|player|body|hand|head|legs|feet|torso|arm|tail|hair)$/i, '')
  .toLowerCase()

async function completeDstParts(entries, file, dir) {
  const missing = entries['anim.bin'] ? 'build.bin' : 'anim.bin'
  const stem = dstStem(baseName(file))
  const { files } = await localList(dir)
  const score = (name) => missing === 'build.bin' ? Number(/_build\./i.test(name))
    : /_basic\./i.test(name) ? 2 : Number(/_action\./i.test(name))
  const candidates = files
    .filter(({ name }) => /\.(zip|dyn)$/i.test(name) && name.toLowerCase() !== baseName(file).toLowerCase() && dstStem(name) === stem)
    .sort((a, b) => score(b.name) - score(a.name) || a.name.localeCompare(b.name))
  for (const candidate of candidates) {
    let parts
    try { parts = await unzip(await localReadBytes(candidate.path)) } catch { continue }
    if (!parts[missing]) continue
    if (missing === 'anim.bin') return { ...entries, 'anim.bin': parts['anim.bin'] }
    const textures = Object.fromEntries(Object.entries(parts).filter(([name]) => /\.tex$/i.test(name)))
    return { ...entries, ...textures, 'build.bin': parts['build.bin'] }
  }
  throw Object.assign(new Error(t("动画包不完整，找不到同目录同前缀的 ") + missing), { code: 'DST_PARTS_MISSING' })
}

export async function loadLocalBundle(state, jsonPath, renderer, opts = {}) {
  const dir = dirName(jsonPath)
  const name = baseName(jsonPath)
  const base = name.replace(/\.(json|skel(?:\.bytes)?|ai|pdf|svg|cdr|zip)$/i, '')
  const assets = new Assets()
  const beforeImport = importPermission(opts)
  const handleDst = async (group) => {
    const loaded = await opts.onDstBundle([group])
    if (loaded === null) return null
    if (loaded === true) return { doc: state.doc, base: state.projectName, dir }
    return { pending: true }
  }
  if (opts.onDstBundle && /\.(bin|tex)$/i.test(name)) {
    const bytes = await localReadBytes(jsonPath)
    if (isDstMember(name, bytes)) {
      const handled = await handleDst(dstGroup(name, [[name, bytes]]))
      if (handled) return handled
    }
    throw new Error(t("不是可识别的工程 JSON"))
  }
  // 饥荒动画包：.zip，以及未加密的 .dyn（本质是 zip）
  if (/\.(zip|dyn)$/i.test(jsonPath)) {
    const bytes = await localReadBytes(jsonPath)
    const magic = bytes.length >= 4 ? String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) : ''
    if (magic !== 'PK\u0003\u0004') {
      throw Object.assign(new Error(t("该 .dyn 是 Klei 加密的动态动画，当前无法直接解包；请改用未加密的 zip")), { code: 'DST_DYN_ENCRYPTED' })
    }
    let entries = await unzip(bytes)
    if (opts.onDstBundle) {
      const group = dstArchiveGroup(name, entries)
      if (group) {
        const handled = await handleDst(group)
        if (handled) return handled
      }
    }
    if (entries['anim.bin'] || entries['build.bin']) {
      if (!entries['anim.bin'] || !entries['build.bin']) entries = await completeDstParts(entries, jsonPath, dir)
      if (!beforeImport()) return { cancelled: true }
      const { importDstZip } = await import('../core/dst.js')
      const res = await importDstZip(entries, base)
      state.loadDoc(res.doc, res.assets, { name: base })
      if (renderer) renderer.dropTextures()
      state.emit('toast', {
        text: t("已打开饥荒动画：{build} / {animations} 个动画 / {symbols} 个符号", { build: res.stats.build, animations: res.stats.animations, symbols: res.stats.symbols }),
        type: 'ok',
      })
      return { doc: state.doc, base, dir }
    }
    if (/\.dyn$/i.test(jsonPath)) {
      throw Object.assign(new Error(t("动态动画包缺少 anim.bin / build.bin")), { code: 'DST_PARTS_MISSING' })
    }
    let native = false
    let cancelled = false
    const loaded = await importFiles(state, [{ name, file: new File([bytes], name) }], renderer, {
      beforeImport: () => {
        cancelled = !beforeImport()
        return !cancelled
      },
      onNative: () => { native = true },
    })
    if (cancelled) return { cancelled: true }
    if (!loaded) throw new Error(t("压缩包没有可打开的工程"))
    return { doc: state.doc, base: state.projectName, dir, native }
  }
  // SVG：按路径直接打开（整图导入，保持矢量栅格化后的样子）
  if (/\.svg$/i.test(jsonPath)) {
    const doc = await importSvgAsImage(await localRead(jsonPath), base, assets, {})
    if (!beforeImport()) return { cancelled: true }
    state.loadDoc(doc, assets, { name: base })
    if (renderer) renderer.dropTextures()
    state.emit('toast', { text: t("已打开 SVG：{base}", { base }), type: 'ok' })
    return { doc: state.doc, base, dir }
  }
  // AI / PDF：按路径直接打开（拖入走 importFiles，这里补齐无头与「打开最近工程」）
  if (/\.(ai|pdf)$/i.test(jsonPath)) {
    const { pdfToSvg } = await import('../core/pdf.js')
    const r = await pdfToSvg(await localReadBytes(jsonPath))
    const doc = await importSvgAsImage(r.svg, base, assets, {})
    if (!beforeImport()) return { cancelled: true }
    state.loadDoc(doc, assets, { name: base })
    if (renderer) renderer.dropTextures()
    state.emit('toast', {
      text: t("已原生解析 {value}：{value2} 条矢量路径 / {width}×{height}", { value: r.source === 'ai-postscript' ? t("AI（PostScript 私有数据）") : 'PDF', value2: r.paths, width: r.width, height: r.height }),
      type: 'ok',
    })
    return { doc: state.doc, base, dir }
  }
  // CDR：优先原生矢量（X4+ 的 zip/RIFF/loda 0x9c40），失败再退回整图预览
  if (/\.cdr$/i.test(jsonPath)) {
    try {
      const { parseCdrVector } = await import('../core/cdr.js')
      const bytes = await localReadBytes(jsonPath)
      const v = await parseCdrVector({ arrayBuffer: async () => bytes })
      const split = opts.cdrMode === 'split'
      const doc = split
        ? await importSvgAsGroups(v.groupedSvg, base, assets)
        : await importSvgAsImage(v.svg, base, assets, {})
      if (!beforeImport()) return { cancelled: true }
      state.loadDoc(doc, assets, { name: base })
      if (renderer) renderer.dropTextures()
      state.emit('toast', {
        text: split
          ? t("CDR 已按对象分拆：{count} 个独立图层", { count: doc.slots.length })
          : t("已原生解析 CDR：{value} 条矢量路径 / {value2} 个点 / {width}×{height}", { value: v.paths, value2: v.points, width: v.width, height: v.height }),
        type: 'ok',
      })
      return { doc: state.doc, base, dir }
    } catch (e) {
      console.warn(t("CDR 矢量解析失败，尝试整图预览："), e)
    }
  }
  const isBinary = spineBinaryFile.test(jsonPath)
  const data = isBinary ? null : JSON.parse(await localRead(jsonPath))
  if (data?.app === 'ossa-directory') {
    if (!beforeImport()) return { cancelled:true }
    const { readSnapshot } = await import('./directory.js')
    const revision=state.revision
    const restored=await readSnapshot(dir,data)
    if (revision!==state.revision) throw new Error('读取期间工程已变化，请重新打开')
    await restoreProject(state,restored,renderer,revision)
    state.snapshotDir=dir
    return {doc:state.doc,base:state.projectName,dir,native:true}
  }
  if (data?.app === 'ossa' || /\.ossa(?:\.json)?$/i.test(jsonPath)) {
    if (!beforeImport()) return { cancelled: true }
    await restoreProject(state, data, renderer)
    return { doc: state.doc, base: state.projectName, dir, native: true }
  }
  if (!isBinary && !Array.isArray(data?.bones) && !Array.isArray(data?.slots)) {
    throw new Error(t("不是可识别的工程 JSON"))
  }

  let atlasText = null
  const atlasNames = [base, spineAtlasStem(base), 'skeleton', 'atlas']
  for (const name of new Set(atlasNames.flatMap((name) => [name + '.atlas', name + '.atlas.txt']))) {
    try {
      const t = await localRead(dir + '\\' + name)
      if (t && t.includes('\n')) { atlasText = t; break }
    } catch { /* 试下一个 */ }
  }
  if (atlasText) {
    await loadSpineAtlas(assets, atlasText, (name) => imageFromUrl(`/file?path=${encodeURIComponent(dir + '\\' + spinePath(name))}`))
  }
  // Spine 二进制 .skel 的图集已就绪
  if (isBinary) {
    const r = parseSkel(await localReadBytes(jsonPath))
    if (!beforeImport()) return { cancelled: true }
    loadSpineDoc(state, r.doc, assets, base)
    if (renderer) renderer.dropTextures()
    state.emit('toast', {
      text: t("已打开 {version} 二进制工程 {base}（{count} 骨 / {count2} 区域）{value}", { version: r.version, base, count: r.doc.bones.length, count2: assets.regionList.length, value: r.warnings.length ? '，' + r.warnings.length + t(" 条提示") : '' }),
      type: 'ok',
    })
    return { doc: state.doc, base, dir }
  }
  if (!beforeImport()) return { cancelled: true }
  loadSpineDoc(state, data, assets, base)
  if (renderer) renderer.dropTextures()
  state.emit('toast', { text: t("已打开 {base}（{count} 区域）", { base, count: assets.regionList.length }), type: 'ok' })
  return { doc: state.doc, base, dir }
}

/** 导出 Spine 兼容文件（json + atlas + png；默认直接写目录或逐文件，不打包 zip） */
export async function exportSpine(state, version = '3.8.75', opts = {}) {
  const report = spineExportReport(state.doc, version)
  const binary = opts.format === 'skel'
  if (binary) report.adapter='spine-skel'
  const doc = binary ? cloneDoc(state.doc) : serializeDoc(state.doc, { version, strict: opts.strict })
  const pages = atlasPagesFromAssets(state.assets)
  let outPages = pages
  let remap = []
  const packMode = opts.pack === undefined ? 'auto' : opts.pack
  if (packMode !== false) {
    const packed = packLoosePages(pages, {
      maxSize: opts.maxSize || 2048,
      padding: opts.padding == null ? 1 : opts.padding,
      rotate: opts.rotate === true,
      pot: opts.pot === true,
      name: state.projectName || 'atlas',
      filter: opts.filter || 'Linear',
    })
    // 自动模式只在真的减少了页面数时启用，避免「一图一页」被无意义改名
    if (packed.packed && (packMode === true || packed.pages.length < pages.length)) {
      outPages = packed.pages
      remap = packed.remap
    }
  }
  if (remap.length) applyMeshUvRemap(doc, remap)
  const skeleton = binary ? exportSkel(doc, {version, omitStudio:opts.omitStudio}) : JSON.stringify(doc, null, 1)
  const files = []
  const base = state.projectName || 'skeleton'
  const atlasName = base + '.atlas'
  const skeletonName = base + (binary ? '.skel' : '.json')
  if (outPages.length) {
    files.push({ name: atlasName, data: buildAtlas(outPages) })
    for (const p of outPages) {
      if (!p.image) continue
      files.push({ name: p.name, data: await imageToBytes(p.image) })
    }
  }
  files.push({ name: skeletonName, data: skeleton })
  const name = `${state.projectName || 'skeleton'}-spine${version.split('.').slice(0,2).join('')}${binary ? '-skel' : ''}.zip`
  const bytes = zip(files)
  let delivery = null
  if (opts.download !== false) {
    if (opts.asZip === true) {
      downloadBlob(name, new Blob([bytes], { type: 'application/zip' }))
      state.emit('toast', { text: t("已导出 {name}（{version} 格式，{count} 个文件）", { name, version, count: files.length }), type: 'ok' })
    } else {
      const out = await saveFiles(files, { dir: opts.dir || null })
      delivery = out
      state.emit('toast', {
        text: out.mode === 'folder'
          ? t("已导出 Spine {version} 到 {value}（{count} 个文件，未打包 zip）", { version, value: out.dirName, count: files.length })
          : t("已分别导出 Spine {version}：{count} 个文件（未打包 zip）", { version, count: files.length }),
        type: 'ok',
      })
    }
  }
  return { name, bytes: bytes.length, fileNames: files.map((f) => f.name), data: bytes, files, version, packed: remap.length, pages: outPages.length, delivery, report }
}

/** 导出《饥荒：联机版》可用 zip（anim.bin + build.bin + atlas-*.tex） */
export async function exportDst(state, opts = {}) {
  const { exportDstZip } = await import('../core/dst.js')
  const packName = String(opts.name || state.projectName || 'build').replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '_') || 'build'
  const res = await exportDstZip(state.doc, state.assets, {
    fps: opts.fps,
    maxSize: opts.maxSize || 2048,
    padding: opts.padding == null ? 1 : opts.padding,
    name: packName,
  })
  const outName = `${packName}.zip`
  if (opts.download !== false) downloadBlob(outName, new Blob([res.data], { type: 'application/zip' }))
  if (opts.download !== false) state.emit('toast', { text: t("已导出饥荒动画 {outName}（{animations} 个动画 / {symbols} 个符号 / {value} 张图集）", { outName, animations: res.animations, symbols: res.symbols, value: res.pages }), type: 'ok' })
  return { name: outName, bytes: res.data.length, data: res.data, ...res }
}

/** 导出工程（自包含 .ossa.json，图片以 base64 内嵌） */
export function projectHeader(state, doc = state.doc) {
  return {
    app: 'ossa', version: 1, savedAt: new Date().toISOString(),
    name: state.projectName,
    doc: cloneDoc(doc),
    view: { cam: { ...state.cam }, animName: state.animName, time: state.time, meshFlipV: state.meshFlipV, canvasBackground: state.view.canvasBackground },
    editor: {
      hiddenSlots: [...state.hiddenSlots],
      skin: state.skel.activeSkin,
      skinLayers: [...state.skel.skinLayers],
    },
    assets: {
      atlasText: state.assets.hasRegions() ? buildAssetsAtlasText(state.assets) : null,
      pages: [],
      images: [],
    },
  }
}
export async function saveProject(state, opts = {}) {
  const revision = state.revision
  const payload = projectHeader(state)
  // imageToBytes 在第一次 await 前把像素复制到临时画布。
  const encodePixels = async image => blobToDataUrl(originalPng(image)?.blob ?? await imageToBytes(image))
  const encode = async ({ image, paint, ...metadata }) => {
    const archive=paintForSave(paint)
    return {
      ...metadata,
      image: image ? await encodePixels(image) : null,
      ...(archive ? { paint: await mapPaint(archive, encodePixels) } : {}),
    }
  }
  const [pages, images] = await Promise.all([
    Promise.all([...state.assets.pages.values()].map(encode)),
    Promise.all([...state.assets.images.values()].map(encode)),
  ])
  payload.assets.pages = pages
  payload.assets.images = images
  const text = JSON.stringify(payload)
  const name = (payload.name || 'project') + '.ossa.json'
  if (opts.download !== false) {
    downloadText(name, text)
    markProjectSaved(state, revision)
    state.emit('toast', { text: t("工程已保存（.ossa.json，图片已内嵌）"), type: 'ok' })
  }
  return { text, payload, name, revision }
}

export function markProjectSaved(state, revision) {
  if (state.revision !== revision || state.pendingEdit) return false
  state.dirty = false
  return true
}

export function buildAssetsAtlasText(assets) {
  const pages = []
  for (const [name, page] of assets.pages) {
    pages.push({
      name, width: page.width, height: page.height, filter: page.filter, repeat: page.repeat, pma: page.pma,
      regions: assets.regionList.filter((r) => r.page === name),
    })
  }
  return buildAtlas(pages)
}

export async function openProjectFile(state, file, renderer) {
  await restoreProject(state, JSON.parse(await file.text()), renderer)
}

async function restoreProject(state, data, renderer, revision) {
  if (data?.app==='ossa-directory') throw new Error('目录工程请通过「文件 → 浏览本地工程」打开，需同时读取同目录资源')
  if (data?.app !== 'ossa' || !Array.isArray(data.doc?.bones) || !Array.isArray(data.doc?.slots)) {
    throw new Error(t("不是有效的 OSSA 工程文件"))
  }
  if (data.version != null && data.version !== 1) throw new Error(t("当前版本无法打开此 OSSA 工程"))
  const assets = new Assets()
  const pageImages = Object.create(null)
  const pages = []
  for (const page of data.assets?.pages || []) {
    const image = page.image ? await imageFromDataUrl(page.image) : null
    if (image) pageImages[page.name] = image
    pages.push({ ...page, image: image?.image ?? null })
  }
  // 旧版文件会在 pages 中重复保存独立图片，图集文本是图集页的来源。
  if (data.assets?.atlasText) assets.addAtlas(data.assets.atlasText, pageImages)
  else {
    const loosePageNames = new Set((data.assets?.images || []).map((im) => /\.(png|jpe?g|webp)$/i.test(im.name) ? im.name : im.name + '.png'))
    assets.addRegions([], pages.filter((page) => !loosePageNames.has(page.name)))
  }
  for (const page of pages) if(page.paint)await attachPaint(assets.pages.get(page.name),page.paint,imageFromDataUrl)
  for (const im of data.assets?.images || []) {
    const image = await imageFromDataUrl(im.image)
    const record=assets.addImage(im.name, image)
    if(typeof im.artName==='string')record.artName=im.artName.slice(0,90)
    if(im.paint)await attachPaint(record,im.paint,imageFromDataUrl)
  }
  if (revision!=null && state.revision!==revision) throw new Error('工程已变化，取消载入')
  state.loadDoc(data.doc, assets, {
    name: data.name || 'project',
    hiddenSlots: data.editor?.hiddenSlots,
    skin: data.editor?.skin,
    skinLayers: data.editor?.skinLayers,
    canvasBackground: data.view?.canvasBackground,
  })
  state.meshFlipV = !!data.view?.meshFlipV
  if (data.view?.cam) state.cam = { ...state.cam, ...data.view.cam }
  if (data.view && (data.view.animName == null || state.doc.animations[data.view.animName])) {
    state.setAnim(data.view.animName, { time: data.view.time || 0 })
  }
  if (renderer) renderer.dropTextures()
  state.emit('toast', { text: t("工程已打开"), type: 'ok' })
}

async function blobToDataUrl(bytes) {
  return await new Promise((res, reject) => {
    const fr = new FileReader()
    fr.onload = () => res(fr.result)
    fr.onerror = () => reject(fr.error)
    fr.readAsDataURL(bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'image/png' }))
  })
}

async function imageFromDataUrl(url) {
  if (url instanceof Blob) return imageFromBlob(url)
  if (typeof url !== 'string' || !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(url)) {
    throw new Error(t("工程内嵌图片格式无效"))
  }
  const res = await fetch(url)
  return imageFromBlob(await res.blob())
}

/** 导出 GIF（自写 GIF89a 编码器，透明背景） */
export async function exportGif(state, renderer, opts = {}) {
  const animName = opts.anim || state.animName
  const anim = state.doc.animations[animName]
  if (!anim) throw new Error(t("没有可导出的动画"))
  const fps = Math.max(1, Math.min(50, opts.fps || state.fps()))
  const dur = animationDuration(anim)
  const count = Math.max(1, Math.round(dur * fps) + 1)
  const scale = Math.max(0.1, Math.min(4, opts.scale || 1))
  const oldAnim = state.animName, oldTime = state.time

  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let i = 0; i < count; i++) {
    state.skel.applyAnimationAtTime(animName, i / fps)
    const b = state.skel.computeBounds()
    minx = Math.min(minx, b.x); miny = Math.min(miny, b.y)
    maxx = Math.max(maxx, b.x + b.w); maxy = Math.max(maxy, b.y + b.h)
  }
  if (!Number.isFinite(minx)) { minx = 0; miny = 0; maxx = 100; maxy = 100 }
  const bw = maxx - minx, bh = maxy - miny
  const w = Math.max(1, Math.round(bw * scale)), h = Math.max(1, Math.round(bh * scale))
  const cam = { x: minx + bw / 2, y: miny + bh / 2, zoom: Math.min(w / bw, h / bh) }
  const readCanvas = document.createElement('canvas')
  readCanvas.width = w; readCanvas.height = h
  const ctx = readCanvas.getContext('2d', { willReadFrequently: true })
  const frames = []
  for (let i = 0; i < count; i++) {
    state.skel.applyAnimationAtTime(animName, i / fps)
    renderer.begin(cam, { w, h }, [0, 0, 0, 0])
    renderer.drawSkeleton(state.skel, state.assets, { showImages: true, meshFlipV: state.meshFlipV })
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(renderer.canvas, 0, 0, renderer.canvas.width, renderer.canvas.height, 0, 0, w, h)
    frames.push({ rgba: ctx.getImageData(0, 0, w, h).data, width: w, height: h })
  }
  renderer.resize()
  const { encodeGif } = await import('../core/gif.js')
  const bytes = encodeGif(frames, { fps, loop: opts.loop == null ? 0 : opts.loop })
  const name = `${state.projectName || 'anim'}-${animName}.gif`
  if (opts.download !== false) {
    downloadBlob(name, new Blob([bytes], { type: 'image/gif' }))
    state.emit('toast', { text: t("已导出 GIF：{count} 帧 / {width}×{height} / {value} KB", { count, width: w, height: h, value: (bytes.length / 1024).toFixed(0) }), type: 'ok' })
  }
  if (oldAnim) state.setAnim(oldAnim, { time: oldTime })
  return { name, bytes: bytes.length, frames: count, width: w, height: h, data: bytes }
}

/** 导出精灵表：把所有帧拼进一张大图 + JSON 元数据 */
export async function exportSpriteSheet(state, renderer, opts = {}) {
  const animName = opts.anim || state.animName
  const anim = state.doc.animations[animName]
  if (!anim) throw new Error(t("没有可导出的动画"))
  const fps = Math.max(1, Math.min(120, opts.fps || state.fps()))
  const dur = animationDuration(anim)
  const count = Math.max(1, Math.round(dur * fps) + 1)
  const scale = Math.max(0.1, Math.min(4, opts.scale || 1))
  const oldAnim = state.animName
  const oldTime = state.time

  // 整段动画的包围盒
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let i = 0; i < count; i++) {
    state.skel.applyAnimationAtTime(animName, i / fps)
    const b = state.skel.computeBounds()
    minx = Math.min(minx, b.x); miny = Math.min(miny, b.y)
    maxx = Math.max(maxx, b.x + b.w); maxy = Math.max(maxy, b.y + b.h)
  }
  if (!Number.isFinite(minx)) { minx = 0; miny = 0; maxx = 100; maxy = 100 }
  const bw = maxx - minx, bh = maxy - miny
  const fw = Math.max(1, Math.round(bw * scale)), fh = Math.max(1, Math.round(bh * scale))
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
  const rows = Math.ceil(count / cols)
  const sheet = document.createElement('canvas')
  sheet.width = cols * fw
  sheet.height = rows * fh
  const sctx = sheet.getContext('2d')
  sctx.clearRect(0, 0, sheet.width, sheet.height)
  const cam = { x: minx + bw / 2, y: miny + bh / 2, zoom: Math.min(fw / bw, fh / bh) }
  const frames = []
  for (let i = 0; i < count; i++) {
    state.skel.applyAnimationAtTime(animName, i / fps)
    renderer.begin(cam, { w: fw, h: fh }, [0, 0, 0, 0])
    renderer.drawSkeleton(state.skel, state.assets, { showImages: true, meshFlipV: state.meshFlipV })
    const fx = (i % cols) * fw
    const fy = Math.floor(i / cols) * fh
    sctx.drawImage(renderer.canvas, 0, 0, renderer.canvas.width, renderer.canvas.height, fx, fy, fw, fh)
    frames.push({ name: `${animName}_${String(i).padStart(4, '0')}`, x: fx, y: fy, w: fw, h: fh, time: Math.round((i / fps) * 1000) / 1000 })
  }
  renderer.resize()
  const blob = await new Promise((r) => sheet.toBlob(r, 'image/png'))
  const meta = {
    app: 'ossa', animation: animName, fps, duration: dur, frameCount: count,
    sheet: { width: sheet.width, height: sheet.height, columns: cols, rows },
    frames,
  }
  const base = `${state.projectName || 'anim'}-${animName}`
  if (opts.download !== false) {
    downloadBlob(`${base}-sheet.png`, blob)
    downloadText(`${base}-sheet.json`, JSON.stringify(meta, null, 1))
  }
  if (oldAnim) state.setAnim(oldAnim, { time: oldTime })
  return { name: base, blob, meta, width: sheet.width, height: sheet.height, frames: count, bytes: blob.size }
}

/** 保留视口颜色与编辑叠加层的截图。 */
export async function snapshotPng(renderer, overlay, name = 'viewport.png', opts = {}) {
  const gl = renderer.canvas
  const c = document.createElement('canvas')
  c.width = gl.width
  c.height = gl.height
  const ctx = c.getContext('2d')
  ctx.drawImage(gl, 0, 0)
  if (overlay) ctx.drawImage(overlay, 0, 0, c.width, c.height)
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(t("无法编码当前视口 PNG"))
  if (opts.download !== false) downloadBlob(name, blob)
  return blob
}

/** 按当前取景合成透明帧，不包含网格和骨骼等编辑辅助。 */
export function exportCurrentFramePng(viewport, name = 'frame.png', opts = {}) {
  try {
    viewport.drawScene([0, 0, 0, 0], { showImages: true })
    return snapshotPng(viewport.renderer, null, name, opts)
  } finally {
    viewport.draw()
  }
}

/** 导出当前动画的序列帧（zip，包含全部 PNG + 一个 info.json） */
export async function exportFrames(state, renderer, opts = {}) {
  const animName = opts.anim || state.animName
  const anim = state.doc.animations[animName]
  if (!anim) throw new Error(t("没有可导出的动画"))
  const fps = Math.max(1, Math.min(120, opts.fps || state.fps()))
  const dur = animationDuration(anim)
  const frameCount = Math.max(1, Math.round(dur * fps) + 1)
  const scale = Math.max(0.1, Math.min(4, opts.scale || 1))
  const files = []
  const oldTime = state.time
  const oldAnim = state.animName
  const bounds = (() => {
    // 用整段动画的包围盒，避免逐帧缩放跳动
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
    for (let i = 0; i < frameCount; i++) {
      state.skel.applyAnimationAtTime(animName, (i / fps))
      const b = state.skel.computeBounds()
      minx = Math.min(minx, b.x); miny = Math.min(miny, b.y)
      maxx = Math.max(maxx, b.x + b.w); maxy = Math.max(maxy, b.y + b.h)
    }
    if (!Number.isFinite(minx)) return { x: 0, y: 0, w: 100, h: 100 }
    return { x: minx, y: miny, w: Math.max(1, maxx - minx), h: Math.max(1, maxy - miny) }
  })()
  const pad = 8 * scale
  const w = Math.max(1, Math.round(bounds.w * scale + pad * 2))
  const h = Math.max(1, Math.round(bounds.h * scale + pad * 2))
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const cam = {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
    zoom: Math.min((w - pad * 2) / bounds.w, (h - pad * 2) / bounds.h),
  }
  for (let i = 0; i < frameCount; i++) {
    const t = i / fps
    state.skel.applyAnimationAtTime(animName, t)
    renderer.begin(cam, { w, h }, [0, 0, 0, 0])
    renderer.drawSkeleton(state.skel, state.assets, { showImages: true, meshFlipV: state.meshFlipV })
    const blob = await new Promise((r) => renderer.canvas.toBlob(r, 'image/png'))
    files.push({ name: `frames/${animName}_${String(i).padStart(4, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) })
  }
  renderer.resize()
  files.push({
    name: 'info.json',
    data: JSON.stringify({ animation: animName, fps, frames: frameCount, width: w, height: h, duration: dur }, null, 1),
  })
  const name = `${state.projectName || 'anim'}-${animName}-${fps}fps.zip`
  const blob = new Blob([zip(files)], { type: 'application/zip' })
  if (opts.download !== false) downloadBlob(name, blob)
  // 复位
  if (oldAnim) state.setAnim(oldAnim, { time: oldTime })
  return { name, bytes: blob.size, frames: frameCount, width: w, height: h, blob }
}
