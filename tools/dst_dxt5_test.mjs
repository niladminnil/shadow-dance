import assert from 'node:assert/strict'
import { encodeKtex, parseKtex } from '../src/core/dst.js'

const W = 17, H = 13
const src = new Uint8Array(W * H * 4)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4
    src[o] = Math.round((x / (W - 1)) * 255)
    src[o + 1] = Math.round((y / (H - 1)) * 255)
    src[o + 2] = Math.round(((x + y) / (W + H - 2)) * 255)
    src[o + 3] = Math.round(((x * 2 + y) / (W * 2 + H - 3)) * 255)
  }
}

// encodeKtex 默认 DXT5/BC3，按 KTEX 存储方向写入，所以解码结果相对输入纵向翻转
const tex = encodeKtex(src, W, H)
const parsed = parseKtex(tex)
assert.equal(parsed.compression, 2, '默认应为 DXT5 compression=2')
assert.equal(parsed.width, W)
assert.equal(parsed.height, H)
assert.equal(parsed.mipmaps.length, 1)
const blocks = Math.ceil(W / 4) * Math.ceil(H / 4)
assert.equal(tex.length, 8 + 10 + blocks * 16, 'DXT5 数据长度应为每 4×4 块 16 字节')

let se = 0, ae = 0, n = W * H
for (let y = 0; y < H; y++) {
  const sy = H - 1 - y
  for (let x = 0; x < W; x++) {
    const a = (y * W + x) * 4
    const b = (sy * W + x) * 4
    for (let c = 0; c < 3; c++) {
      const d = src[a + c] - parsed.rgba[b + c]
      se += d * d
    }
    ae += Math.abs(src[a + 3] - parsed.rgba[b + 3])
  }
}
const rmse = Math.sqrt(se / n / 3)
const alphaMae = ae / n
assert.ok(rmse < 16, `DXT5 RGB 误差过大：${rmse.toFixed(2)}`)
assert.ok(alphaMae < 12, `DXT5 alpha 误差过大：${alphaMae.toFixed(2)}`)

console.log(`DXT5 roundtrip ok · ${W}x${H} · ${tex.length} bytes · RMSE ${rmse.toFixed(2)} · alphaMAE ${alphaMae.toFixed(2)}`)
