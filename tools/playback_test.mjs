#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createEmptyDoc } from '../src/core/spine.js'
import { State } from '../src/editor/state.js'

function makeState() {
  const doc = createEmptyDoc()
  doc.skeleton.fps = 24
  doc.animations.travel = {
    bones: { root: { translate: [{ time: 0, x: 0, y: 0 }, { time: 2, x: 100, y: 0 }] } },
  }
  doc.animations.still = {
    bones: { root: { translate: [{ time: 0, x: 12, y: 0 }] } },
  }
  const state = new State()
  state.loadDoc(doc)
  return state
}

function near(value, expected, label) {
  assert.ok(Math.abs(value - expected) < 1e-9, label + ': expected ' + expected + ', received ' + value)
}

function assertTravelTime(state, expected) {
  near(state.time, expected, '播放头')
  near(state.skel.boneByName.get('root').pose.x, expected * 50, '动画采样位置')
}

function test(label, run) {
  run()
  console.log('  ✓ ' + label)
}

test('0.5×、1×、2× 按预期推进，帧率、时长和工程数据保持一致', () => {
  const state = makeState()
  const initialDoc = JSON.stringify(state.doc)
  const revision = state.revision
  assert.equal(state.playbackRate, 1)
  for (const rate of [0.5, 1, 2]) {
    state.setTime(0)
    assert.equal(state.setPlaybackRate(rate), true)
    assert.equal(state.playbackRate, rate)
    state.setPlaying(true)
    assert.equal(state.advancePlayback(0.25), true)
    assertTravelTime(state, rate * 0.25)
    assert.equal(state.fps(), 24)
    assert.equal(state.duration(), 2)
    assert.equal(state.dirty, false)
  }
  assert.equal(JSON.stringify(state.doc), initialDoc)
  assert.equal(state.revision, revision)
  assert.equal(state.undoStack.length, 0)

  // Manual seeking still uses project seconds, including a single project frame.
  state.setTime(1 / state.fps())
  assertTravelTime(state, 1 / 24)
})

test('播放中立即切速，播放头连续，暂停期间不推进', () => {
  const state = makeState()
  state.setPlaybackRate(0.5)
  state.setPlaying(true)
  assert.equal(state.advancePlayback(0.5), true)
  assertTravelTime(state, 0.25)
  assert.equal(state.setPlaybackRate(2), true)
  assert.equal(state.playing, true)
  assertTravelTime(state, 0.25)
  assert.equal(state.advancePlayback(0.5), true)
  assertTravelTime(state, 1.25)
  state.setPlaying(false)
  assert.equal(state.advancePlayback(0.5), false)
  assertTravelTime(state, 1.25)
  state.setPlaying(true)
  assert.equal(state.advancePlayback(0.125), true)
  assertTravelTime(state, 1.5)
})

test('循环一次跨过多个周期，整圈边界回到开头', () => {
  const state = makeState()
  state.loop = true
  state.setPlaybackRate(2)
  state.setPlaying(true)
  state.setTime(0.25)
  assert.equal(state.advancePlayback(5.5), true)
  assertTravelTime(state, 1.25)
  assert.equal(state.playing, true)
  assert.equal(state.advancePlayback(0.375), true)
  assertTravelTime(state, 0)
  assert.equal(state.playing, true)
})

test('非循环播放到末尾停止，超出时长也保持在最终帧', () => {
  for (const step of [0.625, 10]) {
    const state = makeState()
    state.loop = false
    state.setPlaybackRate(2)
    state.setTime(0.75)
    state.setPlaying(true)
    assert.equal(state.advancePlayback(step), true)
    assertTravelTime(state, 2)
    assert.equal(state.playing, false)
    assert.equal(state.advancePlayback(0.25), false)
    assertTravelTime(state, 2)
  }
})

test('倍率边界有效，非法倍率和无效时间增量保持当前播放状态', () => {
  const state = makeState()
  assert.equal(state.setPlaybackRate(0.25), true)
  assert.equal(state.setPlaybackRate(4), true)
  state.setTime(0.5)
  state.setPlaying(true)
  for (const invalid of [0, -1, 0.249, 4.001, NaN, Infinity, -Infinity, '0.5', null, undefined, false]) {
    assert.equal(state.setPlaybackRate(invalid), false)
    assert.equal(state.playbackRate, 4)
  }
  for (const invalid of [0, -0.1, NaN, Infinity, -Infinity, '0.25', null, undefined, false]) {
    assert.equal(state.advancePlayback(invalid), false)
    assertTravelTime(state, 0.5)
  }
  // A finite delta can overflow when scaled. It must not put the playhead at NaN.
  assert.equal(state.advancePlayback(Number.MAX_VALUE), false)
  assertTravelTime(state, 0.5)
  assert.equal(state.playing, true)
  assert.equal(state.dirty, false)
})

test('无活动动画或动画时长为零时不推进', () => {
  const empty = new State()
  empty.setPlaying(true)
  assert.equal(empty.duration(), 0)
  assert.equal(empty.advancePlayback(0.5), false)
  assert.equal(empty.time, 0)

  const still = makeState()
  still.setAnim('still')
  still.setPlaying(true)
  assert.equal(still.duration(), 0)
  assert.equal(still.advancePlayback(0.5), false)
  assert.equal(still.time, 0)
  assert.equal(still.skel.boneByName.get('root').pose.x, 12)
})

console.log('6 / 6 播放倍率回归通过')
