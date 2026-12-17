// Big-endian primitives paired with the bounds and field types in skel4.js.
const utf8 = new TextEncoder()
export function requireSkel(condition, detail) {
  if (!condition) throw new Error('SKEL · ' + detail)
}
export function ordinal(table, name) {
  const i = table.indexOf(name)
  requireSkel(i >= 0, '未知类型 ' + name)
  return i
}
export const inherits = ['normal','onlyTranslation','noRotationOrReflection','noScale','noScaleOrReflection']
export const mixFields = ['mixRotate','mixX','mixY','mixScaleX','mixScaleY','mixShearY']
export const entries = map => Object.entries(map || {})

export class SkelOutput {
  constructor() {
    this.bytes = new Uint8Array(4096)
    this.view = new DataView(this.bytes.buffer)
    this.length = 0
    this.strings = new Map()
  }
  reserve(n) {
    const offset = this.length
    this.length += n
    if (this.length > this.bytes.length) {
      const next = new Uint8Array(Math.max(this.bytes.length * 2, this.length))
      next.set(this.bytes)
      this.bytes = next
      this.view = new DataView(next.buffer)
    }
    return offset
  }
  byte(value) {
    requireSkel(Number.isInteger(value) && value >= 0 && value <= 255, '无效字节 ' + value)
    const pos = this.reserve(1)
    this.bytes[pos] = value
  }
  bool(value) { this.byte(value ? 1 : 0) }
  int(value) {
    requireSkel(Number.isInteger(value) && value >= 0 && value <= 0xffffffff, '无效无符号整数 ' + value)
    while (value >= 128) {
      this.byte((value & 127) | 128)
      value >>>= 7
    }
    this.byte(value)
  }
  signed(value) {
    requireSkel((value | 0) === value, '事件整数超出 32 位范围')
    this.int(((value << 1) ^ (value >> 31)) >>> 0)
  }
  int32(value) {
    const pos = this.reserve(4)
    this.view.setInt32(pos, value)
  }
  float(value) {
    const valid = Number.isFinite(value) && Number.isFinite(Math.fround(value)) && (!value || Math.fround(value)!==0)
    if (!valid) requireSkel(false,'无效浮点数 '+value)
    const pos = this.reserve(4)
    this.view.setFloat32(pos, value)
  }
  floats(values) { for (const value of values) this.float(value) }
  fields(obj, names, fallback = 0) { for (const name of names) this.float(obj[name] ?? fallback) }
  color(hex, count = 4) {
    requireSkel(typeof hex === 'string' && hex.length === count * 2 && /^[0-9a-f]+$/i.test(hex), '无效颜色 ' + hex)
    for (let i = 0; i < hex.length; i += 2) this.byte(parseInt(hex.slice(i,i+2),16))
  }
  string(value) {
    if (value == null) return this.int(0)
    // The 4.2.121 TS reference reader interprets four-byte UTF-8 code points
    // as four different characters. Never silently rename a bone or atlas key.
    requireSkel(typeof value === 'string' && !/[\ud800-\udfff]/.test(value), '二进制跨运行时无法安全表达此字符串，请改用 JSON 或 BMP 字符 '+value)
    const bytes = utf8.encode(value)
    requireSkel(bytes.length <= 1_000_000, '字符串过长')
    this.int(bytes.length + 1)
    const pos = this.reserve(bytes.length)
    this.bytes.set(bytes, pos)
  }
  ref(value) {
    if (value == null) return this.int(0)
    if (!this.strings.has(value)) this.strings.set(value, this.strings.size + 1)
    this.int(this.strings.get(value))
  }
  // Build the header last, so references are interned as they are encountered.
  finish(meta) {
    const head = new SkelOutput()
    // A previous export's opaque change hash is stale after editing.
    head.int32(0)
    head.int32(0)
    head.string(meta.spine)
    head.fields(meta, ['x','y','width','height'])
    head.float(meta.referenceScale ?? 100)
    head.bool(true)
    head.float(meta.fps ?? 30)
    head.string(meta.images)
    head.string(meta.audio)
    head.int(this.strings.size)
    for (const value of this.strings.keys()) head.string(value)
    const out = new Uint8Array(head.length + this.length)
    out.set(head.bytes.subarray(0, head.length))
    out.set(this.bytes.subarray(0, this.length), head.length)
    return out
  }
}
