import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inflateSync } from 'node:zlib'
import { dstHash, encodeKtex, exportDstZip, importDstZip, parseAnimBin, parseBuildBin, parseKtex, writeAnimBin, writeBuildBin } from '../src/core/dst.js'
import { Skeleton } from '../src/core/skeleton.js'
import { animationDuration, normalizeDoc } from '../src/core/spine.js'
import { unzip } from '../src/core/zip.js'

// The core builds unfiltered RGBA PNGs. Decode them to exercise pixels in the in-memory test canvas.
globalThis.createImageBitmap = async (blob) => {
  const png = Buffer.from(await blob.arrayBuffer())
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
  const chunks = []
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset)
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length))
    offset += length + 12
  }
  const scanlines = inflateSync(Buffer.concat(chunks))
  const data = new Uint8Array(width * height * 4)
  const stride = width * 4 + 1
  for (let y = 0; y < height; y++) {
    assert.equal(scanlines[y * stride], 0)
    data.set(scanlines.subarray(y * stride + 1, (y + 1) * stride), y * width * 4)
  }
  return { data, width, height }
}

function createCanvas(width, height) {
  const data = new Uint8Array(width * height * 4)
  return {
    getContext: () => ({
      clearRect() { data.fill(0) },
      drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh) {
        assert.deepEqual([dw, dh], [sw, sh])
        for (let i = 0; i < dh; i++) {
          const source = ((sy + i) * image.width + sx) * 4
          const target = ((dy + i) * width + dx) * 4
          data.set(image.data.subarray(source, source + sw * 4), target)
        }
      },
      getImageData() { return { data, width, height } },
    }),
  }
}

const bbox = { x: 0, y: 0, w: 8, h: 8 }
const nativeBank = 'dst_fixture'
const body = 'body'
const eye = 'eye'
const matrix = [2, 0.3, 1.4, -3, 10, 4]
const equalPoint = (actual, expected) => {
  assert.equal(actual.length, expected.length)
  for (const [index, value] of expected.entries()) assert.ok(Math.abs(actual[index] - value) < 0.0001, String([actual[index], value]))
}

const meshFrame = (framenum = 0, duration = 1, alphaidx = 0) => ({
  framenum, duration, alphaidx, alphacount: 6,
  x: 3, y: -2, w: 4, h: 4,
  xy: [1, -4, 0, 5, -4, 0, 1, 0, 0, 5, -4, 0, 5, 0, 0, 1, 0, 0],
  uv: [0.25, 0.25, 0, 0.75, 0.25, 0, 0.25, 0.75, 0, 0.75, 0.25, 0, 0.75, 0.75, 0, 0.25, 0.75, 0],
})
const symbol = (name, frames) => ({ name, hash: dstHash(name), frames })
const element = (name, buildFrame, m, z) => ({
  name, hash: dstHash(name), buildFrame, m, z,
  layer: name + '_layer', layerHash: dstHash(name + '_layer'),
})
const sourceFrame = (elements, events = []) => ({ bbox, elements, events })
const sourceClip = (name, frames, frameRate, facing) => ({
  name, frames, frameRate, facing, bankHash: dstHash(nativeBank),
})
const buildSymbols = [symbol(body, [meshFrame(3, 4), meshFrame(7, 1, 6)]), symbol(eye, [meshFrame(0, 1, 12)])]
const eventName = 'turn_sound'
const eventHash = dstHash(eventName)
const rgba = new Uint8Array(8 * 8 * 4)
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
  const inside = x >= 2 && x < 6 && y >= 2 && y < 6
  rgba.set(inside ? (y < 4 ? [255, 0, 0, 255] : [255, 255, 0, 255]) : [0, 255, 0, 255], (y * 8 + x) * 4)
}
const content = (symbols, clips) => ({
  'build.bin': writeBuildBin(nativeBank, symbols, ['atlas-0.tex']),
  'anim.bin': writeAnimBin(clips, nativeBank, { [eventHash]: eventName }),
  'atlas-0.tex': encodeKtex(rgba, 8, 8, { format: 'rgba8888' }),
})

const input = content(buildSymbols, [
  sourceClip('idle', [
    sourceFrame([element(body, 5, matrix, -2), element(eye, 0, matrix, -1)]),
    sourceFrame([element(eye, 0, matrix, -2), element(body, 7, matrix, -1)], [eventHash]),
    sourceFrame([element(body, 5, matrix, -2)]),
  ], 12, 4),
  sourceClip('walk', [
    sourceFrame([element(body, 5, [1, 0, 0, 1, 60, 5], -2)]),
    sourceFrame([element(body, 5, [1, 0, 0, 1, 65, 5], -2)]),
  ], 24, 8),
])
const imported = await importDstZip(input)
const saved = normalizeDoc(JSON.parse(JSON.stringify(imported.doc)))
const skeleton = new Skeleton(saved)
const [idle, walk] = Object.keys(saved.animations)
const bodyIndex = skeleton.slotByName.get(body).index
const eyeIndex = skeleton.slotByName.get(eye).index

skeleton.applyAnimationAtTime(idle, 0)
assert.deepEqual(skeleton.drawOrder, [eyeIndex, bodyIndex])
equalPoint(skeleton.computeWorldVertices(skeleton.slots[bodyIndex], skeleton.currentAttachment(skeleton.slots[bodyIndex])).slice(0, 2), [
  matrix[0] * 1 + matrix[2] * -4 + matrix[4],
  -(matrix[1] * 1 + matrix[3] * -4 + matrix[5]),
])
skeleton.applyAnimationAtTime(idle, 1 / 12)
assert.deepEqual(skeleton.drawOrder, [bodyIndex, eyeIndex])
assert.equal(skeleton.slots[bodyIndex].attachmentName, body + '#7')
skeleton.applyAnimationAtTime(idle, 2 / 12)
assert.equal(skeleton.slots[eyeIndex].attachmentName, null)
skeleton.applyAnimationAtTime(walk, 0)
equalPoint(skeleton.computeWorldVertices(skeleton.slots[bodyIndex], skeleton.currentAttachment(skeleton.slots[bodyIndex])).slice(0, 2), [61, -1])
assert.equal(animationDuration(saved.animations[idle]), 0.25)
assert.equal(animationDuration(saved.animations[walk]), 0.0833)
assert.equal(imported.stats.unresolved, 0)

const single = await importDstZip(content([symbol(body, [meshFrame()])], [
  sourceClip('single', [sourceFrame([element(body, 0, [2, 0, 0, 3, 10, 0], -1)])], 30, 255),
]))
const singleSkeleton = new Skeleton(single.doc)
singleSkeleton.applyAnimationAtTime('single', 0)
const singleSlot = singleSkeleton.slotByName.get(body)
equalPoint(singleSkeleton.computeWorldVertices(singleSlot, singleSkeleton.currentAttachment(singleSlot)).slice(0, 2), [12, 12])

const packed = await exportDstZip(saved, imported.assets, { createCanvas, name: 'exported_fixture' })
assert.equal(packed.fps, null)
assert.deepEqual(packed.frameRates, [12, 24])
const rebuilt = await unzip(packed.data)
const newBuild = parseBuildBin(rebuilt['build.bin'])
const newAnim = parseAnimBin(rebuilt['anim.bin'])
assert.equal(newBuild.name, 'exported_fixture')
assert.deepEqual(newAnim.anims.map(({ name, facing, bank, frameRate, frames }) => [name, facing, bank, frameRate, frames.length]), [
  ['idle', 4, nativeBank, 12, 3], ['walk', 8, nativeBank, 24, 2],
])
assert.deepEqual(newAnim.anims[0].frames[1].events, [eventHash])
assert.equal(newAnim.names.get(eventHash), eventName)
assert.deepEqual(newAnim.anims[0].frames.map((frame) => frame.elements.map((e) => e.name)), [
  [body, eye], [eye, body], [body],
])
assert.deepEqual(newAnim.anims[0].frames.map((frame) => frame.elements.find((e) => e.name === body).buildFrame), [5, 7, 5])
equalPoint(newAnim.anims[0].frames[0].elements[0].m, matrix)
const frameSets = Object.fromEntries(newBuild.symbols.map((symbol) => [symbol.name, symbol.frames]))
assert.deepEqual(frameSets.body.map((frame) => [frame.framenum, frame.duration, frame.alphaidx]), [[3, 4, 0], [7, 1, 6]])
assert.equal(frameSets.eye[0].alphaidx, 12)
assert.deepEqual(frameSets.body[0].xy, meshFrame().xy)
assert.deepEqual(packed.debug.items.map((item) => [item.sx, item.sy, item.sw, item.sh]), [[2, 2, 4, 4], [2, 2, 4, 4], [2, 2, 4, 4]])
const sourceTexture = parseKtex(input['atlas-0.tex'])
const outputTexture = parseKtex(rebuilt['atlas-0.tex'])
const samplePixel = (texture, u, v) => {
  const x = Math.floor(texture.width * u), y = Math.floor(texture.height * v)
  const offset = (y * texture.width + x) * 4
  return [...texture.rgba.subarray(offset, offset + 4)]
}
const frame = frameSets.body[0]
for (const [t, expected] of [[0.25, [255, 255, 0, 255]], [0.75, [255, 0, 0, 255]]]) {
  const u = (frame.uv[0] + frame.uv[3]) / 2
  const v = frame.uv[1] * (1 - t) + frame.uv[7] * t
  assert.deepEqual(samplePixel(sourceTexture, 0.5, 0.25 + t / 2), expected)
  assert.deepEqual(samplePixel(outputTexture, u, v), expected)
}

const resampled = await unzip((await exportDstZip(saved, imported.assets, { createCanvas, fps: 24 })).data)
const sampled = parseAnimBin(resampled['anim.bin']).anims
assert.deepEqual(sampled.map((clip) => [clip.frameRate, clip.frames.length]), [[24, 6], [24, 2]])
assert.deepEqual(sampled[0].frames.flatMap((frame) => frame.events), [eventHash])

// Resume a native project created by the older importer, which baked the pose into page-UV meshes.
const oldGeometry = normalizeDoc({
  bones: [{ name: 'root' }], slots: [{ name: 'slice', bone: 'root', attachment: 'mesh' }],
  skins: [{ name: 'default', attachments: { slice: { mesh: {
    type: 'mesh', path: '__page0', width: 4, height: 4,
    vertices: [1, 4, 5, 4, 1, 0, 5, 4, 5, 0, 1, 0],
    uvs: [0.25, 0.25, 0.75, 0.25, 0.25, 0.75, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75],
    triangles: [0, 1, 2, 3, 4, 5],
  } } } }],
  animations: { idle: { bones: {}, slots: {} } },
  __editor: { source: 'dst', baked: true },
})
const legacy = await exportDstZip(oldGeometry, imported.assets, { createCanvas })
assert.deepEqual(legacy.debug.items.map((item) => [item.sx, item.sy, item.sw, item.sh]), [[2, 2, 4, 4]])
const legacyBuild = parseBuildBin((await unzip(legacy.data))['build.bin'])
assert.deepEqual(legacyBuild.symbols[0].frames[0].xy, meshFrame().xy)

for (const filename of process.argv.slice(2)) {
  // Optional normal game fixtures. A comma-separated path can provide split build and anim files.
  const native = Object.assign({}, ...await Promise.all(filename.split(',').map(async (p) => unzip(fs.readFileSync(p)))))
  const { doc, assets, stats } = await importDstZip(native)
  const sourceBuild = parseBuildBin(native['build.bin'])
  const sourceClips = parseAnimBin(native['anim.bin']).anims
  assert.equal(stats.symbols, sourceBuild.numsymbols)
  assert.equal(stats.animations, sourceClips.length)
  assert.ok(doc.slots.length)
  const exported = await unzip((await exportDstZip(doc, assets, { createCanvas })).data)
  const resultBuild = parseBuildBin(exported['build.bin'])
  const resultClips = parseAnimBin(exported['anim.bin']).anims
  assert.equal(resultBuild.numframes, sourceBuild.numframes)
  const buildGeometry = (build) => build.symbols.map((symbol) => [symbol.hash, symbol.frames.map((frame) => [frame.framenum, frame.duration, frame.x, frame.y, frame.w, frame.h, frame.xy])])
  assert.deepEqual(buildGeometry(resultBuild), buildGeometry(sourceBuild))
  assert.deepEqual(resultClips.map((clip) => [clip.name, clip.bankHash, clip.frameRate, clip.facing, clip.frames.length]),
    sourceClips.map((clip) => [clip.name, clip.bankHash, clip.frameRate, clip.facing, clip.frames.length]))
  for (const [i, clip] of sourceClips.entries()) for (const [k, frame] of clip.frames.entries()) {
    const out = resultClips[i].frames[k]
    assert.deepEqual(out.events, frame.events)
    assert.deepEqual(out.bbox, frame.bbox)
    const key = (element) => [element.hash, element.layerHash, element.buildFrame, element.z]
    assert.deepEqual(out.elements.map(key), frame.elements.map(key))
    for (const [n, element] of frame.elements.entries()) equalPoint(out.elements[n].m, element.m)
  }
  console.log('DST real fixture roundtrip: ' + stats.build + ' · ' + stats.animations + ' clips · ' + stats.unresolved + ' external refs retained')
}
console.log('DST roundtrip: timing, facing, bank, events, ordered frames, affine geometry, draw order, global offsets and crop pixels verified')
