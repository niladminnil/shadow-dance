import assert from 'node:assert/strict'
import { parseSkel } from '../src/core/skel.js'
import { Skeleton } from '../src/core/skeleton.js'
import { animationDuration, normalizeDoc, serializeDoc, spineExportReport } from '../src/core/spine.js'
import { SpineJsonAdapter } from '../src/formats/spine-json.js'

const wire = {
  skeleton: { spine: '4.2.22', x: -17, y: 42, referenceScale: 125 },
  bones: [{ name: 'root' }, { name: 'leaf', parent: 'root', inherit: 'noScale' }],
  slots: [{ name: 'slot', bone: 'root', attachment: 'a', dark: '000000' }],
  skins: [{ name: 'default', physics: ['wind'], color: 'ff00ffff', attachments: { slot: {
    a: { width: 15, height: 15, sequence: { count: 5, digits: 2, start: 3, setup: 1 } },
    box: { type: 'boundingbox', vertexCount: 3, vertices: [1,0,0,0,1,1,0,5,0,1,1,1,4,4,1] },
  } } }],
  physics: [{ name: 'wind', bone: 'leaf', damping: .3, windGlobal: true }],
  events: { bell: { int: 3, string: 'default', float: 2 } },
  animations: { walk: {
    bones: { root: {
      translatex: [{ value: 0 }, { time: 1, value: 100 }],
      translatey: [{ value: 4, curve: [.15,30,.7,32] }, { time: 1, value: 4 }],
      rotate: [{ value: -3, curve: [.25,0,.75,6] }, { time: 1, value: 8 }],
      scale: [{ x: 1, y: 2, curve: [.1,1,.7,3,.5,2,.9,4] }, { time: 1, x: 3, y: 4 }],
      shearx: [{ value: 2 }], sheary: [{ value: -3 }],
    }, leaf: { inherit: [{ inherit: 'onlyTranslation' }] } },
    slots: { slot: {
      rgb2: [{ light: 'ff6600', dark: 'bb0000', curve: Array(6).fill([.25,.6,.75,.4]).flat() },
        { time: 1, light: '66ff00', dark: '000011' }],
      alpha: [{ value: 1 }, { time: 1, value: .25 }],
      attachment: [{ name: 'a' }, { time: 1, name: null }],
    } },
    physics: { wind: { damping: [{ value: .1 }, { time: .7, value: .5 }], reset: [{ time: .7 }] },
      '': { wind: [{ value: 10 }] } },
    attachments: { default: { slot: {
      a: { sequence: [{ delay: .2, mode: 'loop', index: 0 }] },
      box: { deform: [{ time: 2, curve: [2.25,.3,3.75,.7] }, { time: 4, offset: 1, vertices: [2,4] }] },
    } } },
    events: [{ name: 'bell', time: .5, int: 0, string: '', float: 0 }],
  } },
}
const doc = normalizeDoc(structuredClone(wire))
const sound = normalizeDoc({ bones:[{name:'root'}], events:{voice:{audio:'voice.wav',volume:.3,balance:-.2}},
  animations:{talk:{events:[{name:'voice'},{name:'voice',time:.5,volume:0,balance:0}]}} })
for(const version of ['4.2.0','4.3.13']) {
  const keys = serializeDoc(sound,{version,strict:true}).animations.talk.events
  assert.deepEqual(keys.map(k=>[k.volume,k.balance]),[[.3,-.2],[0,0]])
}
assert.equal(serializeDoc(sound,{version:'4.1.0'}).animations.talk.events[0].balance,undefined)
assert.equal(sound.animations.talk.events[0].balance,undefined)
assert.equal(animationDuration({ duration: 3, studioInputs: { speed: [{ time: 4 }] } }), 4)
assert.equal(animationDuration({ duration: 3 }), 3)
assert.deepEqual(doc.animations.walk.deform.default.slot.box[0].curve, [.125,.3,.875,.7])
const before = JSON.stringify(doc)
const out = serializeDoc(doc, { strict: true }), a = out.animations.walk
assert.equal(JSON.stringify(doc), before)
assert.equal(out.skeleton.referenceScale, 125)
assert.equal(out.skeleton.x, -17)
assert.equal(out.bones[1].inherit, 'noScale')
assert.deepEqual(out.physics, wire.physics)
assert.deepEqual(out.skins[0].attachments.slot.box, wire.skins[0].attachments.slot.box)
assert.deepEqual(out.skins[0].physics, ['wind'])
assert.deepEqual(a.attachments.default.slot.box, wire.animations.walk.attachments.default.slot.box)
assert.equal(a.attachments.default.slot.a.sequence[0].mode, 'loop')
assert.deepEqual(a.events, wire.animations.walk.events)
assert.equal(a.physics[''].wind[0].value, 10)
assert.deepEqual(a.bones.root.rotate[0], { time: 0, value: -3, curve: [.25,0,.75,6] })
assert.equal(a.slots.slot.rgb2[0].curve.length, 24)
assert.equal(a.bones.root.scale[0].curve.length, 8)
assert.equal(a.slots.slot.attachment[1].name, null)

for (const version of ['4.3.0', '4.2.0', '4.1.24', '4.0.64', '3.8.75']) {
  const result = await new SpineJsonAdapter().export(doc, { version })
  const raw = JSON.parse(result.text)
  assert.equal(raw.skeleton.spine, version)
  assert.equal(result.loss.lossless, version >= '4.2.0')
  const restored = normalizeDoc(structuredClone(raw))
  const first = new Skeleton(doc), second = new Skeleton(restored)
  for (const time of [0,.1,.25,.5,.75,1]) {
    for (const s of [first, second]) s.applyAnimationAtTime('walk', time)
    const p = first.bones[0].pose, q = second.bones[0].pose
    for (const field of ['x','y','scaleX','scaleY','rotation','shearX','shearY']) {
      assert.ok(Math.abs(p[field] - q[field]) < 1e-5, version + ' ' + field + ' @' + time)
    }
    if (time === .5) assert.equal(q.x, 50)
    for (const c of ['r','g','b','a']) assert.ok(Math.abs(first.slots[0].color[c] - second.slots[0].color[c]) <= 1/255)
  }
  if (version === '3.8.75') {
    assert.equal(raw.skins[0].attachments.slot.a.path, 'a04')
    assert.equal(typeof raw.animations.walk.bones.root.rotate[0].curve, 'number')
    assert.equal(raw.animations.walk.bones.root.rotate[0].angle, -3)
    assert.ok(raw.animations.walk.deform)
    assert.ok(!raw.animations.walk.physics)
    assert.throws(() => serializeDoc(doc, { version, strict: true }), /physics/)
  }
}
const extra = normalizeDoc({ skeleton: { spine: '3.8.75' }, bones: [{ name: 'root' }], animations: { test: {
  bones: { root: { translate: [{ time: 1, x: 10, y: 0, curve: .2, c2: .1, c3: .8, c4: .9 }, { time: 3, x: 30, y: 50 }] } },
  slots: { paint: { color: [{ color: 'ffffffff' }], twoColor: [{ light: 'ffffffff', dark: '000000' }] } },
  paths: { line: { spacing: [{ spacing: 3 }], mix: [{ translateMix: .4 }] } },
  transform: { follow: [{ scaleMix: .3, rotateMix: .6 }] },
} } })
const converted = serializeDoc(extra).animations.test
assert.deepEqual(converted.bones.root.translate[0].curve, [1.4,12,2.6,28,1.4,5,2.6,45])
assert.equal(converted.path.line.spacing[0].value, 3)
assert.equal(converted.path.line.mix[0].mixY, .4)
assert.equal(converted.transform.follow[0].mixScaleY, .3)
assert.ok(converted.slots.paint.rgba && converted.slots.paint.rgba2)
assert.equal(spineExportReport({ ...extra, studio: { parameters: [] } }).lossless, true)
assert.match(spineExportReport({ ...extra, studio: { parameters: [{ name: 'speed' }] } }).warnings.join(), /studio/)
const v43 = normalizeDoc({
  skeleton:{spine:'4.3.3'}, bones:[{name:'root',iconSize:2}], slots:[],
  constraints:[{name:'spring',type:'physics',bone:'root'},
    {name:'aim',type:'ik',target:'root',bones:['root'],scaleY:'uniform'},
    {name:'rail',type:'path',slot:'line',bones:['root']}],
  skins:[{name:'default',attachments:{line:{linked:{type:'linkedmesh',source:'parent'}}}}],
})
assert.equal(v43.physics[0].inertia,.5)
assert.equal(v43.physics[0].damping,.85)
assert.equal(v43.ik[0].uniform,true)
assert.equal(v43.path[0].target,'line')
assert.equal(v43.skins[0].attachments.line.linked.parent,'parent')
const out43 = serializeDoc(v43,{version:'4.3.0',strict:true})
assert.deepEqual(out43.constraints.map(c=>c.type),['physics','ik','path'])
assert.equal(out43.constraints[2].slot,'line')
assert.equal(out43.constraints[1].scaleY,'uniform')
assert.equal(out43.skins[0].attachments.line.linked.source,'parent')
assert.throws(()=>normalizeDoc({skeleton:{spine:'4.3.0'},constraints:[{type:'slider',name:'speed'}]}), /slider/)
assert.throws(()=>serializeDoc(extra,{version:'4.3.0',strict:true}),/transform/)
const version = new TextEncoder().encode('4.3.0')
assert.throws(()=>parseSkel(Uint8Array.of(...new Uint8Array(8),version.length+1,...version)),{code:'INVALID_SPINE_BINARY'})
const future = new TextEncoder().encode('4.4.0')
assert.throws(()=>parseSkel(Uint8Array.of(...new Uint8Array(8),future.length+1,...future)),{code:'UNSUPPORTED_SPINE_VERSION'})
console.log('PASS Spine 3.8 / 4.0 / 4.1 / 4.2 and 4.3 subset export, curves, split axes, constraints, sequence, FFD, loss report')
