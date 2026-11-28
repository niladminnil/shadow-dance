import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { assembleDstBundle } from '../src/core/dst-bundle.js'
import { dstHash, encodeKtex, writeAnimBin, writeBuildBin } from '../src/core/dst.js'
import { unzip } from '../src/core/zip.js'

const bank = 'hound'
const atlas = 'atlas-0.tex'
const bytes = Uint8Array.of(0, 1, 2, 3)
const red = encodeKtex(Uint8Array.of(255, 0, 0, 255), 1, 1, { format: 'rgba8888' })
const blue = encodeKtex(Uint8Array.of(0, 0, 255, 255), 1, 1, { format: 'rgba8888' })
const quad = (framenum, duration = 1, page = 0) => ({
  framenum, duration, x: 0, y: 0, w: 1, h: 1, alphacount: 6,
  xy: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0],
  uv: [0, 0, page, 1, 0, page, 1, 1, page, 0, 0, page, 1, 1, page, 0, 1, page],
})
const symbol = (name, frames) => ({ name, hash: dstHash(name), frames })
const element = (name, buildFrame) => ({
  name, hash: dstHash(name), buildFrame, layer: name, layerHash: dstHash(name), m: [1, 0, 0, 1, 0, 0], z: 0,
})
const clip = (name, facing, elements, bankName = bank) => ({
  name, facing, bank: bankName, bankHash: dstHash(bankName), frameRate: 24,
  frames: [{ bbox: { x: 0, y: 0, w: 1, h: 1 }, events: [dstHash('step')], elements }],
})
const animation = (name, ...clips) => ({
  name, entries: { 'nested/anim.bin': writeAnimBin(clips, bank, { [dstHash('step')]: 'step' }) },
})
const asset = (key, name, symbols, tex, prefix = 'skin/') => ({
  key, name: 'skin.zip', entries: {
    [prefix + 'build.bin']: writeBuildBin(name, symbols, [atlas]),
    ...(tex && { [prefix + 'ATLAS-0.TEX']: tex }),
  },
})
const raw = (filename, content) => ({ name: filename, entries: { [filename]: content } })

{
  const plan = assembleDstBundle([{ name: 'generic.zip', entries: { 'image.png': bytes, 'wood.tex': bytes } }])
  assert.equal(plan.report.recognized, false)
  assert.equal(plan.report.loadable, false)
  assert.equal(plan.report.parts[0].files[0].valid, false)
  assert.equal(assembleDstBundle([raw(atlas, red)]).report.recognized, true)
  assert.equal(assembleDstBundle([raw(atlas, red)]).report.loadable, false)
  const truncated = assembleDstBundle([raw(atlas, red.subarray(0, red.length - 1))])
  assert.equal(truncated.report.recognized, false)
  assert.equal(truncated.report.damaged[0].kind, 'texture')
  assert.deepEqual(truncated.report.missingFiles, ['anim.bin', 'build.bin'])
}

const idle = clip('idle', 5, [element('hound_head', 3)])
const run = clip('run', 2, [element('hound_tail', 0), element('hound_tail', 0)])
const directions = clip('idle', 8, [element('hound_head', 2)])
const otherBank = clip('idle', 5, [element('hound_head', 2)], 'hound2')
const basic = animation('hound_basic.zip', idle)
const action = animation('hound_action.zip', idle, run, directions, otherBank)
const full = asset('red-path', 'hound_red', [symbol('hound_head', [quad(2, 2)]), symbol('hound_tail', [quad(0)])], red)
const lesser = asset('ice-path', 'hound_ice', [symbol('hound_head', [quad(2)])], blue)

{
  const plan = assembleDstBundle([basic, action, lesser, full])
  assert.equal(plan.report.ready, true)
  assert.equal(plan.anim.numevents, 4)
  assert.equal(plan.anim.numframes, 4)
  assert.deepEqual(plan.anim.anims.map(({ bank, name, facing }) => [bank, name, facing]), [
    ['hound', 'idle', 5], ['hound', 'run', 2], ['hound', 'idle', 8], ['hound2', 'idle', 5],
  ])
  assert.deepEqual(plan.report.counts, {
    animFiles: 2, buildFiles: 2, textureFiles: 2, damagedFiles: 0, animations: 4, duplicateAnimations: 1,
    totalElements: 5, coveredElements: 5, missingElements: 0, matchedTextures: 1, totalTextures: 1,
  })
  assert.equal(plan.textures[0], red)
  assert.deepEqual(plan.report.builds.map((build) => [build.name, build.coveredElements]), [['hound_red', 5], ['hound_ice', 2]])
  assert.notEqual(plan.report.parts[2].id, plan.report.parts[3].id)
  const ice = assembleDstBundle([full, action, lesser, basic], { buildId: plan.report.builds[1].id })
  assert.equal(ice.build.name, 'hound_ice')
  assert.equal(ice.textures[0], blue)
  assert.deepEqual(ice.report.missingReferences.map(({ symbol, frame, count, reason }) => [symbol, frame, count, reason]), [
    ['hound_tail', 0, 2, 'symbol'], ['hound_head', 3, 1, 'frame'],
  ])
  assert.deepEqual(ice.report.missingReferences[0].animations, ['run'])
  assert.equal(ice.report.missingReferenceTotal, 2)
}

{
  const noTexture = asset('no-texture', 'hound_red', [symbol('hound_head', [quad(2, 2)])], null)
  const plan = assembleDstBundle([basic, lesser, noTexture])
  assert.equal(plan.report.builds[0].name, 'hound_red')
  const ice = plan.report.builds.find((build) => build.name === 'hound_ice')
  const redSkin = assembleDstBundle([basic, lesser, noTexture], { buildId: plan.report.selectedBuildId })
  assert.deepEqual(redSkin.textures, [null])
  assert.deepEqual(redSkin.report.missingTextures, [atlas])
  assert.equal(redSkin.report.missingReferences[0].reason, 'texture')
  assert.equal(redSkin.report.loadable, true)
  assert.equal(redSkin.report.ready, false)
  assert.equal(ice.coveredElements, 0)
  assert.equal(assembleDstBundle([basic]).report.loadable, true)
  assert.deepEqual(assembleDstBundle([full]).report.missingFiles, ['anim.bin'])
  assert.equal(assembleDstBundle([full]).report.loadable, true)
  assert.equal(assembleDstBundle([noTexture]).report.loadable, false)

  const standalone = assembleDstBundle([basic, noTexture, raw(atlas, red)])
  assert.equal(standalone.textures[0], red)
  assert.equal(standalone.report.ready, true)

  const competing = asset('empty-blue', 'hound_blue', [symbol('hound_head', [quad(2, 2)])], null, 'blue/')
  const ambiguous = assembleDstBundle([basic, noTexture, competing, raw(atlas, red)])
  assert.equal(ambiguous.report.counts.matchedTextures, 0)
  const qualified = assembleDstBundle([basic, noTexture, competing, raw('blue/' + atlas, blue), raw(atlas, red)])
  assert.equal(qualified.report.ready, true)
  assert.equal(qualified.build.name, 'hound_red')
  assert.equal(qualified.textures[0], red)
  const selectedBlue = qualified.report.builds.find(({ name }) => name === 'hound_blue')
  assert.deepEqual(selectedBlue.missingTextures, [])

  const oneArchive = assembleDstBundle([basic, { name: 'skins.zip', entries: {
    ...full.entries, ...asset('nested-ice', 'hound_ice', [symbol('hound_head', [quad(3)])], blue, 'blue/').entries,
  } }])
  assert.equal(oneArchive.report.ready, true)
  assert.equal(oneArchive.textures[0], red)
  const selectedNested = assembleDstBundle([basic, { name: 'skins.zip', entries: {
    ...full.entries, ...asset('nested-ice', 'hound_ice', [symbol('hound_head', [quad(3)])], blue, 'blue/').entries,
  } }], { buildId: oneArchive.report.builds[1].id })
  assert.equal(selectedNested.textures[0], blue)

  const sharedPath = assembleDstBundle([basic, { name: 'ambiguous-skins.zip', entries: {
    'build-red.bin': full.entries['skin/build.bin'],
    'build-ice.bin': lesser.entries['skin/build.bin'],
    [atlas]: red,
  } }])
  assert.deepEqual(sharedPath.report.builds.map(({ missingTextures }) => missingTextures), [[atlas], [atlas]])
  assert.deepEqual(sharedPath.textures, [null])
}

{
  const onlyBuild = writeBuildBin('empty', [symbol('part', [quad(0, 1, 4)])], [atlas])
  assert.equal(assembleDstBundle([raw('build.bin', onlyBuild), raw(atlas, red)]).report.loadable, false)

  const broken = { name: 'broken.zip', entries: { 'build.bin': bytes, [atlas]: blue, 'anim.bin': bytes } }
  const noTex = asset('raw-build', 'hound_red', [symbol('hound_head', [quad(2, 2)])])
  const plan = assembleDstBundle([basic, broken, noTex])
  assert.equal(plan.textures[0], null)
  assert.equal(plan.report.counts.damagedFiles, 2)
  assert.deepEqual(plan.report.parts[1].files.map(({ kind, valid }) => [kind, valid]), [
    ['build', false], ['texture', true], ['anim', false],
  ])
  assert.equal(plan.report.damaged[0].source, 'broken.zip')
}

{
  const names = Array.from({ length: 105 }, (_, i) => element('symbol_' + i, 0))
  const plan = assembleDstBundle([animation('many.zip', clip('many', 5, names))])
  assert.equal(plan.report.missingReferenceTotal, 105)
  assert.equal(plan.report.missingReferences.length, 100)
  assert.equal(plan.report.counts.missingElements, 105)
}

console.log('DST bundle synthetic tests passed')

const realDirectory = process.argv[2]
if (realDirectory) {
  const readArchive = async (path) => ({ name: basename(path), entries: await unzip(await readFile(path)) })
  const [realBasic, realIce, realRed, realAction] = await Promise.all([
    'hound_basic.zip', 'hound_ice.zip', 'hound_red.zip', 'hound_hedge_action.zip',
  ].map((name) => readArchive(join(realDirectory, name))))
  const sources = [realBasic, realIce, realRed]
  const result = assembleDstBundle(sources)
  assert.equal(result.report.loadable, true)
  assert.equal(result.build.name, 'hound_red')
  assert.equal(result.report.counts.animations, 58)
  assert.equal(result.report.counts.totalElements, 9064)
  assert.equal(result.report.counts.coveredElements, 8943)
  assert.equal(result.report.counts.matchedTextures, 1)
  assert.equal(result.textures[0], realRed.entries[atlas])
  assert.ok(result.report.missingReferences.some(({ symbol, reason }) => symbol === 'swap_frozen' && reason === 'symbol'))
  const ice = assembleDstBundle(sources, { buildId: result.report.builds[1].id })
  assert.equal(ice.build.name, 'hound_ice')
  assert.equal(ice.textures[0], realIce.entries[atlas])
  assert.equal(ice.report.counts.coveredElements, 8770)
  const moreActions = assembleDstBundle([...sources, realAction])
  assert.equal(moreActions.report.counts.animations, 60)
  assert.ok(moreActions.anim.anims.some(({ name }) => name === 'death_shatter'))
  console.log('DST game fixtures passed (hound_basic / hound_red / hound_ice / hound_hedge_action)')
}
