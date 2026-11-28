#!/usr/bin/env node
// .aco 色板解析回归：v1、v2 逐条名称、v1+v2、CMYK 和灰度。
import assert from 'node:assert/strict'
import { parseAco, rgbToHex } from '../src/core/palette.js'

function viewOf(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) }

function buildAco(version, colors, names = []) {
  const chunks = []
  const head = new Uint8Array(4)
  const hv = viewOf(head)
  hv.setUint16(0, version, false); hv.setUint16(2, colors.length, false)
  chunks.push(head)
  for (const [i, c] of colors.entries()) {
    const rec = new Uint8Array(10)
    const rv = viewOf(rec)
    rv.setUint16(0, c.space, false)
    c.vals.forEach((v, i) => rv.setUint16(2 + i * 2, v, false))
    chunks.push(rec)
    if (version === 2) {
      const n = `${names[i] || ''}\0`
      const nb = new Uint8Array(4 + n.length * 2)
      const nv = viewOf(nb)
      nv.setUint32(0, n.length, false)
      for (let i = 0; i < n.length; i++) nv.setUint16(4 + i * 2, n.charCodeAt(i), false)
      chunks.push(nb)
    }
  }
  const size = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Uint8Array(size)
  let off = 0
  for (const c of chunks) { out.set(c, off); off += c.length }
  return out
}

const rgb = (r, g, b) => ({ space: 0, vals: [r * 257, g * 257, b * 257, 0] })

const v1 = parseAco(buildAco(1, [rgb(255, 0, 0), rgb(0, 128, 255)]))
assert.equal(v1.version, 1)
assert.deepEqual(v1.colors.map(rgbToHex), ['#ff0000', '#0080ff'])

const v2 = parseAco(buildAco(2, [rgb(10, 20, 30), rgb(200, 100, 50)], ['深蓝', '赭石']))
assert.equal(v2.version, 2)
assert.equal(v2.colors[0].name, '深蓝')
assert.equal(v2.colors[1].name, '赭石')
assert.deepEqual(v2.colors.map(rgbToHex), ['#0a141e', '#c86432'])

const unnamed = buildAco(1, [rgb(10, 20, 30), rgb(200, 100, 50)])
const named = buildAco(2, [rgb(10, 20, 30), rgb(200, 100, 50)], ['深蓝', '赭石'])
const combined = new Uint8Array(unnamed.length + named.length)
combined.set(unnamed)
combined.set(named, unnamed.length)
assert.deepEqual(parseAco(combined), v2)
assert.throws(() => parseAco(combined.subarray(0, combined.length - 1)), /数据不完整/)

// CMYK 100% 青 + 0% 黑 ≈ #00ffff
const cmyk = parseAco(buildAco(1, [{ space: 2, vals: [0, 65535, 65535, 65535] }]))
assert.equal(rgbToHex(cmyk.colors[0]), '#00ffff')
const gray = parseAco(buildAco(1, [{ space: 8, vals: [10000, 0, 0, 0] }, { space: 8, vals: [5000, 0, 0, 0] }]))
assert.deepEqual(gray.colors.map(rgbToHex), ['#ffffff', '#808080'])

console.log('ACO 色板解析通过')
