// 拖入格式嗅探：先看文件头魔数，再退回扩展名。
// 目的：改名的文件（.bin / 无扩展名 / zip 里解出来的裸文件）也能被正确路由，而不是静默丢弃。

import { readSkel4Version } from './skel4.js'

const IMAGE = { png: true, jpeg: true, webp: true, gif: true }

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '')
  return m ? m[1].toLowerCase() : ''
}

function ascii(bytes, start, len) {
  let s = ''
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[start + i] || 0)
  return s
}

/** Spine 二进制头：varint 长度 + hash 串 + varint 长度 + 版本号（成功返回版本号） */
export function spineBinaryVersion(bytes) {
  if (!bytes || bytes.length < 12) return null
  const modern = readSkel4Version(bytes)
  if (modern) return modern
  let i = 0
  const readInt = () => {
    let b = bytes[i++]
    if (b == null) return -1
    let r = b & 0x7f
    if (b & 0x80) {
      b = bytes[i++]; r |= (b & 0x7f) << 7
      if (b & 0x80) {
        b = bytes[i++]; r |= (b & 0x7f) << 14
        if (b & 0x80) {
          b = bytes[i++]; r |= (b & 0x7f) << 21
          if (b & 0x80) { b = bytes[i++]; r |= (b & 0x7f) << 28 }
        }
      }
    }
    return r
  }
  const readStr = () => {
    const n = readInt()
    if (n <= 0 || i + n - 1 > bytes.length) return null
    let s = ''
    for (let k = 0; k < n - 1; k++) s += String.fromCharCode(bytes[i + k])
    i += n - 1
    return s
  }
  const hash = readStr()
  if (!hash || hash.length < 8 || hash.length > 64) return null
  const version = readStr()
  if (!version || !/^\d+\.\d+(\.\d+)?$/.test(version)) return null
  return version
}

/** 文件头魔数识别；不认识返回 null */
export function magicFormat(bytes) {
  if (!bytes || bytes.length < 4) return null
  const b = bytes
  if (b[0] === 0x38 && b[1] === 0x42 && b[2] === 0x50 && b[3] === 0x53) return 'psd' // 8BPS
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf' // %PDF
  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5 || b[2] === 7)) return 'zip' // PK..
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif' // GIF8
  if (ascii(b, 0, 4) === 'RIFF') {
    const tag = ascii(b, 8, 4)
    if (tag === 'WEBP') return 'webp'
    if (tag.slice(0, 3) === 'CDR') return 'cdr' // CDR9 / CDRX ...
    return 'riff'
  }
  const swf = ascii(b, 0, 3)
  if (swf === 'FWS' || swf === 'CWS' || swf === 'ZWS') return 'swf'
  if (ascii(b, 0, 4) === 'FGUI') return 'fgui' // FairyGUI 包（扩展名常为 .skel）
  // Spine 二进制 .skel：变长长度的 hash 串 + 版本号串，无固定魔数
  if (spineBinaryVersion(b)) return 'spine-binary'
  // 文本类：只看前 256 字节，避免把二进制误判
  let text = ''
  for (let i = 0; i < Math.min(256, b.length); i++) {
    const c = b[i]
    if (c === 0) return null
    text += String.fromCharCode(c)
  }
  text = text.replace(/^\uFEFF/, '').trimStart()
  if (text.startsWith('{')) {
    if (/"armature"\s*:/.test(text)) return 'dragonbones'
    return 'json'
  }
  if (text.startsWith('<')) {
    if (/<svg[\s>]/i.test(text)) return 'svg'
    if (/<spriter_data|<\w*scml/i.test(text)) return 'scml'
    return 'xml'
  }
  return null
}

/**
 * @param {Uint8Array|ArrayBuffer} bytes 文件头（前 256 字节足够）
 * @param {string} name 文件名（可为空）
 * @returns {{format:string, by:'magic'|'name'|'text', supported:boolean, hint:string}}
 */
export function sniffBytes(bytes, name = '') {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const ext = extOf(name)
  let format = magicFormat(buf)
  let by = format ? 'magic' : 'name'

  // 扩展名比“json 文本”更具体：.atlas / .scml / .json
  if (format === 'json' || format === 'xml' || !format) {
    if (ext === 'atlas') { format = 'atlas'; by = 'name' }
    else if (ext === 'scml') { format = 'scml'; by = 'name' }
    else if (ext === 'svg') { format = 'svg'; by = 'name' }
    else if (ext === 'json') { format = 'json'; by = 'name' }
    else if (ext === 'ai') { format = 'ai'; by = 'name' }
    else if (ext === 'fla' && format === 'zip') { format = 'fla'; by = 'name' }
    else if (ext === 'cdr' && (format === 'cdr' || format === 'zip')) { format = 'cdr'; by = 'name' }
    else if (ext === 'skel') { format = 'spine-binary'; by = 'name' }
  }
  // .fla 实际是 zip（XFL 包）；.cdr X4+ 也是 zip，靠扩展名区分
  if (format === 'zip' && ext === 'fla') { format = 'fla'; by = 'name' }
  if (format === 'zip' && ext === 'cdr') { format = 'cdr'; by = 'name' }

  return { format: format || 'unknown', by, ...describe(format || 'unknown') }
}

const KNOWN = {
  png: ['PNG 图片', true, ''],
  jpeg: ['JPEG 图片', true, ''],
  webp: ['WebP 图片', true, ''],
  gif: ['GIF（会拆成序列帧）', true, ''],
  svg: ['SVG 矢量', true, ''],
  pdf: ['PDF 矢量', true, ''],
  ai: ['Illustrator（按 PDF 兼容解析）', true, ''],
  psd: ['Photoshop 分层', true, ''],
  zip: ['zip 工程包（自动解包再识别）', true, ''],
  fla: ['Animate FLA / XFL', true, ''],
  cdr: ['CorelDRAW（整图预览，不解析矢量）', true, ''],
  json: ['JSON（自动判断 Spine / DragonBones 工程）', true, ''],
  dragonbones: ['DragonBones 骨架 JSON（需配套图集 JSON + 贴图）', true, ''],
  atlas: ['Spine 图集描述', true, ''],
  scml: ['Spriter 工程', true, ''],
  swf: ['SWF 编译后动画', false, '请从 Animate 导出 GIF / PNG 序列再拖入'],
  fgui: ['FairyGUI 包（.skel 实为 FGUI 资源包）', false, '需在 FairyGUI 编辑器导出图片/序列帧后拖入'],
  'spine-binary': ['Spine 二进制 .skel（3.8 / 4.x）', true, ''],
  xml: ['XML（可能是 SVG/SCML）', false, '请确认导出格式，或改名为 .svg / .scml'],
  riff: ['RIFF 容器', false, '暂不支持该 RIFF 子类型'],
  unknown: ['未知格式', false, '支持：Spine json+atlas、SCML、SVG、FLA/XFL、PSD、AI/CDR/PDF、GIF、PNG/JPG/WEBP、zip'],
}

function describe(format) {
  const k = KNOWN[format] || KNOWN.unknown
  return { label: k[0], supported: k[1], hint: k[2] }
}

/** 按扩展名快速分类，给拖放分流用（不需要读文件字节） */
export function isImageName(name) {
  return ['png', 'jpeg', 'jpg', 'webp', 'gif'].includes(extOf(name))
}

export const SUPPORT_LIST = 'Spine json+atlas、SCML、SVG、FLA/XFL、PSD、AI/CDR/PDF、GIF、PNG/JPG/WEBP、zip'
export { IMAGE }
