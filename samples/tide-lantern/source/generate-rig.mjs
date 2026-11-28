// Regenerate the atlas layout and rig with: node source/generate-rig.mjs
// Export source/tide-lantern.svg at its native 500 × 383 with a transparent background
// to replace the atlas PNG after editing the original vector shapes.
import { readFile, writeFile } from 'node:fs/promises'

const folder = new URL('../', import.meta.url)
const svg = await readFile(new URL('./tide-lantern.svg', import.meta.url), 'utf8')
const size = svg.match(/<svg xmlns="[^"]+" width="(\d+)" height="(\d+)"/)
const regions = new Map([...svg.matchAll(/<svg id="([^"]+)" x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)]
  .map(([, name, x, y, w, h]) => [name, { x: Number(x), y: Number(y), w: Number(w), h: Number(h) }]))
const pivots = {
  shell: [123, 117], glass: [93, 19], heart: [43, 43], aura: [64, 61], beacon: [45, 45],
  'foil-left': [61, 17], 'foil-right': [13, 17],
  'arm-upper': [20, 13], 'arm-lower': [19, 10], probe: [21, 7],
  'thread-upper': [17, 10], 'thread-lower': [16, 8], 'thread-tip': [14, 7],
  'signal-ring': [49.5, 50],
}
const atlas = [
  'tide-lantern.png', 'size: ' + size[1] + ',' + size[2], 'format: RGBA8888',
  'filter: Linear,Linear', 'repeat: none',
  ...[...regions].flatMap(([name, { x, y, w, h }]) => [
    name, '  rotate: false', '  xy: ' + x + ', ' + y, '  size: ' + w + ', ' + h,
    '  orig: ' + w + ', ' + h, '  offset: 0, 0', '  index: -1',
  ]),
].join('\n') + '\n'

const doc = {
  skeleton: { name: 'Tide Lantern', spine: '3.8.75', x: -210, y: -210, width: 420, height: 420, fps: 30 },
  bones: [], slots: [], skins: [{ name: 'default', attachments: {} }], animations: {},
}
const attachments = doc.skins[0].attachments
const bone = (name, parent, values = {}) => doc.bones.push({ name, ...(parent && { parent }), ...values })
function slot(name, control, region, { turn = false, color, blend } = {}) {
  const { w, h } = regions.get(region)
  const [px, py] = pivots[region]
  const dx = w / 2 - px, dy = py - h / 2
  doc.slots.push({ name, bone: control, attachment: name, ...(color && { color }), ...(blend && { blend }) })
  attachments[name] = { [name]: {
    type: 'region', path: region, width: w, height: h,
    ...(turn ? { x: -dy, y: dx, rotation: 90 } : { x: dx, y: dy }),
  } }
}

bone('root')
bone('drift', 'root', { y: 39 })
bone('bell', 'drift', { length: 28 })
bone('beacon', 'bell', { x: 4, y: 95, length: 20 })
bone('glass', 'bell', { y: 2 })
bone('heart', 'glass', { y: -46 })
bone('aura', 'heart')
bone('signal-ring', 'heart')
bone('foil-left', 'bell', { x: -94, y: 11, rotation: 6, length: 24 })
bone('foil-right', 'bell', { x: 94, y: 11, rotation: -6, length: 24 })

const appendages = [
  { name: 'rear-left', x: -15, y: -30, upper: -5, lower: 17, end: -14, scale: 0.67, phase: 0.64, style: 'strand', color: 'a5c3cfdf' },
  { name: 'rear-right', x: 15, y: -29, upper: 3, lower: -14, end: 12, scale: 0.66, phase: 0.04, style: 'strand', color: 'a5c3cfdf' },
  { name: 'inner-left', x: -39, y: -21, upper: -7, lower: 13, end: -7, scale: 0.89, phase: 1.32, style: 'strand', color: 'dae9e9f3' },
  { name: 'inner-right', x: 41, y: -24, upper: 8, lower: -10, end: 8, scale: 0.93, phase: 0.74, style: 'strand', color: 'dae9e9f3' },
  { name: 'outer-left', x: -70, y: -10, upper: -21, lower: 17, end: 19, scale: 1, phase: 0.53, style: 'arm' },
  { name: 'outer-right', x: 69, y: -9, upper: 22, lower: -22, end: -10, scale: 0.96, phase: -0.2, style: 'arm' },
]
for (const limb of appendages) {
  const strand = limb.style === 'strand'
  const [upperLength, lowerLength, tipLength] = strand ? [71, 61, 30] : [59, 48, 33]
  const upper = limb.name + '-upper'
  const lower = limb.name + '-lower'
  const tip = limb.name + '-tip'
  bone(upper, 'bell', {
    x: limb.x, y: limb.y, rotation: -90 + limb.upper,
    length: upperLength, scaleX: limb.scale, scaleY: limb.scale,
  })
  bone(lower, upper, { x: upperLength, rotation: limb.lower, length: lowerLength })
  bone(tip, lower, { x: lowerLength, rotation: limb.end, length: tipLength })
  slot(tip, tip, strand ? 'thread-tip' : 'probe', { turn: true, color: limb.color })
  slot(lower, lower, strand ? 'thread-lower' : 'arm-lower', { turn: true, color: limb.color })
  slot(upper, upper, strand ? 'thread-upper' : 'arm-upper', { turn: true, color: limb.color })
}
slot('beacon', 'beacon', 'beacon')
slot('aura', 'aura', 'aura', { color: 'ffffff94', blend: 'additive' })
slot('glass', 'glass', 'glass')
slot('heart', 'heart', 'heart')
slot('shell', 'bell', 'shell')
slot('foil-left', 'foil-left', 'foil-left')
slot('foil-right', 'foil-right', 'foil-right')
slot('signal-ring', 'signal-ring', 'signal-ring', { color: 'ffffff00', blend: 'additive' })

const smooth = [0.34, 0, 0.66, 1]
const soft = [0.37, 0.16, 0.63, 0.84]
const round = (value) => Number(value.toFixed(4))
const newClip = (name) => (doc.animations[name] = { bones: {}, slots: {} })
function keys(frames, values, fields, curve) {
  return frames.map((frame, i) => ({
    time: round(frame / doc.skeleton.fps),
    ...Object.fromEntries(fields.map((field, j) => [field, round(values[i][j])])),
    ...(i + 1 < frames.length && curve ? { curve } : {}),
  }))
}
function mv(clip, name, frames, values, curve = smooth) {
  const tracks = clip.bones[name] ??= {}
  tracks.translate = keys(frames, values, ['x', 'y'], curve)
}
function rot(clip, name, frames, angles, curve = smooth) {
  const tracks = clip.bones[name] ??= {}
  tracks.rotate = keys(frames, angles.map((angle) => [angle]), ['angle'], curve)
}
function scale(clip, name, frames, values, curve = smooth) {
  const tracks = clip.bones[name] ??= {}
  tracks.scale = keys(frames, values, ['x', 'y'], curve)
}
function alpha(clip, name, frames, values) {
  clip.slots[name] = { color: frames.map((frame, i) => ({
    time: round(frame / doc.skeleton.fps),
    color: 'ffffff' + values[i].toString(16).padStart(2, '0'),
    ...(i + 1 < frames.length && { curve: smooth }),
  })) }
}

{
  const clip = newClip('hover')
  const frames = [0, 12, 24, 36, 48, 60, 72, 84, 96]
  const wave = (frame, phase = 0) => Math.sin(frame * Math.PI / 48 + phase)
  mv(clip, 'drift', frames, frames.map((f) => [6 * wave(f), 10 * wave(f, -0.76)]), soft)
  rot(clip, 'drift', frames, frames.map((f) => -4 * wave(f, 0.44)), soft)
  scale(clip, 'bell', frames, frames.map((f) => [1 + 0.022 * wave(f, 0.6), 1 - 0.027 * wave(f, 0.6)]), soft)
  rot(clip, 'heart', frames, frames.map((f) => 9 * wave(f, -0.55)), soft)
  rot(clip, 'beacon', frames, frames.map((f) => 4 * wave(f, 1.2)), soft)
  rot(clip, 'foil-left', frames, frames.map((f) => 10 * wave(f, 0.34)), soft)
  rot(clip, 'foil-right', frames, frames.map((f) => -9 * wave(f, 0.16)), soft)
  alpha(clip, 'aura', frames, [166, 172, 148, 120, 102, 95, 103, 133, 166])
  for (const limb of appendages) {
    rot(clip, limb.name + '-upper', frames, frames.map((f) => 7 * wave(f, limb.phase)), soft)
    rot(clip, limb.name + '-lower', frames, frames.map((f) => 11 * wave(f, limb.phase - 0.73)), soft)
    rot(clip, limb.name + '-tip', frames, frames.map((f) => 16 * wave(f, limb.phase - 1.57)), soft)
  }
}

{
  const clip = newClip('swim')
  const frames = [0, 6, 11, 17, 26, 37, 48]
  mv(clip, 'drift', frames, [[-16, -2], [-25, -8], [-31, -21], [-10, 18], [37, 39], [20, 19], [-16, -2]])
  rot(clip, 'drift', frames, [-1, 6, 12, -22, -14, -4, -1])
  scale(clip, 'bell', frames, [[1, 1], [1.08, .88], [1.19, .77], [.85, 1.14], [.97, 1.03], [1.02, .99], [1, 1]])
  rot(clip, 'beacon', frames, [0, 6, 10, 19, -9, -3, 0])
  rot(clip, 'heart', frames, [0, -8, -16, 20, 26, 12, 0])
  rot(clip, 'foil-left', frames, [0, 13, 38, -34, -12, 5, 0])
  rot(clip, 'foil-right', frames, [0, -17, -43, 30, 13, -5, 0])
  alpha(clip, 'aura', frames, [110, 108, 142, 247, 190, 126, 110])
  for (const limb of appendages) {
    const side = Math.sign(limb.x)
    const strength = limb.style === 'arm' ? 1 : .67
    const delay = limb.style === 'arm' ? 0 : 2
    const lowerFrames = frames.map((frame, i) => i === 0 || i === frames.length - 1 ? frame : frame + 2 + delay)
    const tipFrames = frames.map((frame, i) => i === 0 || i === frames.length - 1 ? frame : frame + 4 + delay)
    rot(clip, limb.name + '-upper', frames, [0, -11 * side, -29 * side, -31, -25, 11 * side, 0].map((a) => a * strength))
    rot(clip, limb.name + '-lower', lowerFrames, [0, 27 * side, 52 * side, -43, -35, 18, 0].map((a) => a * strength))
    rot(clip, limb.name + '-tip', tipFrames, [0, 22 * side, 39 * side, -34, -26, 19, 0].map((a) => a * strength))
  }
}

{
  const clip = newClip('signal')
  const frames = [0, 9, 18, 27, 34, 43, 58, 72]
  mv(clip, 'drift', frames, [[0, 0], [0, -7], [0, -3], [0, 19], [0, 23], [0, 11], [0, 4], [0, 0]])
  rot(clip, 'drift', frames, [0, -3, -1, 2, 2, -1, 2, 0])
  scale(clip, 'bell', frames, [[1, 1], [.97, 1.02], [.92, .92], [1.105, .96], [1.045, 1.04], [1, 1], [1.015, .99], [1, 1]])
  rot(clip, 'beacon', frames, [0, -9, 8, -12, 7, -4, 3, 0])
  rot(clip, 'heart', frames, [0, -12, -26, 24, 36, 12, 6, 0])
  scale(clip, 'heart', frames, [[1, 1], [.91, .91], [.8, .8], [1.1, 1.1], [1.12, 1.12], [.99, .99], [1.03, 1.03], [1, 1]])
  scale(clip, 'aura', frames, [[1, 1], [.81, .81], [.7, .7], [1.52, 1.52], [1.48, 1.48], [1.25, 1.25], [1.04, 1.04], [1, 1]])
  rot(clip, 'signal-ring', frames, [0, 0, -12, -32, -42, -58, -72, -90])
  scale(clip, 'signal-ring', frames, [[.68, .68], [.68, .68], [.78, .78], [1.05, 1.05], [1.31, 1.31], [1.53, 1.53], [1.7, 1.7], [.68, .68]])
  alpha(clip, 'aura', frames, [148, 96, 90, 255, 236, 138, 166, 148])
  alpha(clip, 'signal-ring', frames, [0, 0, 45, 212, 217, 134, 0, 0])
  rot(clip, 'foil-left', frames, [0, 9, 24, -37, -31, -15, -5, 0])
  rot(clip, 'foil-right', frames, [0, -9, -23, 40, 30, 15, 8, 0])
  for (const limb of appendages) {
    const side = Math.sign(limb.x)
    const strength = limb.style === 'arm' ? 1 : .72
    rot(clip, limb.name + '-upper', frames, [0, -5, -14, 18, 22, 11, 4, 0].map((a) => a * side * strength))
    rot(clip, limb.name + '-lower', frames, [0, -4, -8, 12, 25, 19, 4, 0].map((a) => a * side * strength))
    rot(clip, limb.name + '-tip', frames, [0, -8, -13, -10, 14, 22, 10, 0].map((a) => a * side * strength))
  }
}

// Keep each timeline key on one line so neighboring poses are easy to compare.
const json = JSON.stringify(doc, null, 2).replace(/\{\n\s+"time": [^}]+\n\s+\}/g, (keyframe) =>
  keyframe.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']'))
await writeFile(new URL('tide-lantern.atlas', folder), atlas)
await writeFile(new URL('tide-lantern.json', folder), json + '\n')
