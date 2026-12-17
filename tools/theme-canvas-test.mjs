import assert from 'node:assert/strict'
import { parseColor } from '../src/core/math.js'
import { canvasBackgroundAppearance, THEME_CANVAS_BACKGROUND } from '../src/editor/canvas-background.js'
import { curveChannels } from '../src/editor/curves.js'
import { editorPalette } from '../src/editor/theme-palette.js'
import { Viewport } from '../src/editor/viewport.js'

function luminance(hex) {
  const {r,g,b} = parseColor(hex)
  const linear = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b)
}

function contrast(fg, bg, min = 4.5) {
  const a = luminance(fg), b = luminance(bg)
  const ratio = (Math.max(a,b) + .05) / (Math.min(a,b) + .05)
  assert.ok(ratio >= min, `${fg} on ${bg} has contrast ${ratio.toFixed(2)} < ${min}`)
}

const stage = {style:{}, dataset:{}}
const state = {view: {canvasBackground:null}}
const view = Object.assign(Object.create(Viewport.prototype), {state, overlay:{parentElement:stage}})
const rows = [{kind:'bone', name:'arm', track:'translate', label:'XY', keys:[{time:0,x:4,y:8}]}]
const classic = editorPalette()
assert.equal(view.canvasBackground().color, THEME_CANVAS_BACKGROUND)
assert.equal(curveChannels(rows)[0].color, '#8bd5ff')

const root = {dataset:{}}
const stages = {classic:THEME_CANVAS_BACKGROUND, atelier:'#e6e5e1', aurora:'#e4ecf2'}
let reads = 0
globalThis.document = {documentElement:root}
globalThis.getComputedStyle = el => {
  assert.equal(el, stage)
  reads++
  return {getPropertyValue:name=> name === '--stage' ? stages[root.dataset.theme] : ''}
}
try {
  const playheads = new Set()
  for (const name of ['atelier','aurora','classic']) {
    root.dataset.theme = name
    const bg = view.canvasBackground()
    assert.equal(bg.color, stages[name])
    assert.equal(stage.dataset.canvasLight, String(name !== 'classic'))
    assert.equal(view.canvasBackground(), bg, 'reuse cached stage between animation frames')
    const palette = editorPalette(), tl = palette.timeline
    playheads.add(tl.playhead)
    assert.deepEqual(curveChannels(rows).map(c=>c.color), tl.channels.slice(0,2))
    contrast(tl.text, tl.group)
    contrast(tl.muted, tl.sidebar)
    contrast(tl.activeText, tl.active)
    contrast(tl.playheadText, tl.playhead)
    contrast(tl.selected, tl.surface, 3)
    for (const c of tl.channels) contrast(c, tl.surface, 3)
    for (const label of [palette.label,palette.selectedLabel]) contrast(label.text,label.fill)
  }
  assert.equal(playheads.size, 3)
  assert.equal(reads, 3)
  assert.equal(state.view.canvasBackground, null)
  for (const bg of ['dark-checker','gray-checker','light-checker','#efe4d6','#121421']) {
    state.view.canvasBackground = bg
    const appearance = canvasBackgroundAppearance(bg)
    for (const name of Object.keys(stages)) {
      root.dataset.theme = name
      const actual = view.canvasBackground()
      for (const key of Object.keys(appearance)) assert.deepEqual(actual[key], appearance[key])
      assert.equal(state.view.canvasBackground, bg)
    }
  }
  assert.equal(reads, 3, 'custom backgrounds do not trigger style reads')
  root.dataset.theme = '__proto__'
  assert.equal(editorPalette(), classic)
} finally {
  delete globalThis.getComputedStyle
  delete globalThis.document
}
console.log('画布主题、标尺与曲线对比度、缓存更新、15 组项目底色及无 DOM 回退通过')
