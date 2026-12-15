import assert from 'node:assert/strict'
import { parseAtlas, buildAtlas } from '../src/core/atlas.js'
import { Assets } from '../src/core/assets.js'

const atlas = [
  '\uFEFF', 'packed/page one.png', ' size: 512,256', 'filter:Linear,Linear', 'pma:true',
  'trimmed', 'bounds:10,20,31,45', 'offsets:3,5,40,53', 'rotate:90',
  'legacy', '  rotate: false', '  xy: 70,80', '  size: 19,23', '  orig: 20,24', '  offset: 1,1',
  '', 'texture-with-no-extension', 'turned', 'bounds:8,4,10,20', 'rotate:270',
].join('\r\n')
const pageImages = { 'texture-with-no-extension': { image: {}, width: 128, height: 64 } }
const { pages, regions } = parseAtlas(atlas, pageImages)
assert.equal(pages.length, 2)
assert.equal(pages[0].name, 'packed/page one.png')
assert.equal(pages[0].pma, true)
assert.deepEqual(regions.map(({ name, x, y, width, height, degrees, offsetX }) =>
  [name, x, y, width, height, degrees, offsetX]), [
  ['trimmed', 10, 20, 31, 45, 90, 3],
  ['legacy', 70, 80, 19, 23, 0, 1],
  ['turned', 8, 4, 10, 20, 270, 0],
])
assert.equal(regions[0].u2, 55 / 512)
assert.equal(regions[2].u2, 28 / 128)
assert.equal(regions[2].v2, 14 / 64)
assert.deepEqual(parseAtlas(buildAtlas(pages)).regions, regions)
const assets = new Assets()
assets.addAtlas(atlas, pageImages)
assert.equal(assets.pages.get('texture-with-no-extension').width, 128)
assert.equal(assets.resolve('turned').region.u, 8 / 128)
console.log('PASS legacy and compact atlas syntax, multipage, PMA metadata, rotations and trim')
