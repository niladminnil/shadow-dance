import assert from 'node:assert/strict'
import { Timeline } from '../src/editor/timeline.js'

const timeline = Object.assign(Object.create(Timeline.prototype), {
  state: {
    animName: 'idle',
    fps: () => 24,
    duration: () => 1.05,
    doc: { animations: { idle: {}, fast: { dst: { fps: 36 } } } },
  },
  unit: 'time',
  pxPerSec: 240,
  w: 980,
  scrollT: 0,
})

assert.equal(timeline.frameAt(.5), 12)
assert.equal(timeline.lastFrame(timeline.state.duration()), 25)
assert.equal(timeline.formatPosition(.5), '0.50 秒')
assert.ok(timeline.rulerTicks().every(({ label }) => /^\d+\.\d{2}$/.test(label)))

timeline.unit = 'frames'
assert.equal(timeline.formatPosition(.5), '12 帧')
let ticks = timeline.rulerTicks()
assert.deepEqual(ticks.slice(0, 3).map(({ label }) => label), ['0', '5', '10'])
assert.equal(ticks[1].x - ticks[0].x, 50)
assert.equal(timeline.snapTime(.49), .5)

timeline.scrollT = .6
ticks = timeline.rulerTicks()
assert.equal(ticks[0].label, '15')
assert.ok(ticks.every(({ x }) => x >= timeline.t2x(timeline.scrollT)))
timeline.state.animName = 'fast'
assert.equal(timeline.frameRate, 36)
assert.equal(timeline.frameAt(.5), 18)
assert.equal(timeline.snapTime(.49), .5)
timeline.state.duration = () => .006
assert.equal(timeline.lastFrame(timeline.state.duration()), 1)

console.log('时间轴单位、整数帧刻度、滚动换算和原生动画帧率测试通过')
