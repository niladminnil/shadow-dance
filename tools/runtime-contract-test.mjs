import assert from 'node:assert/strict'
import {exportGodotRig} from '../src/core/godot-rig.js'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {createRuntime} from '../runtime/ossa-runtime.js'
import {unzip} from '../src/core/zip.js'
const doc={bones:[{name:'root'},{name:'joint',parent:'root'},{name:'target',parent:'root',x:3}],
  ik:[{name:'aim',target:'target',bones:['joint']}],
  events:{bell:{int:3,float:2.5,string:'ding',audio:'a.wav',balance:-.6,volume:.4}},
  animations:{wave:{events:[{name:'bell',time:.25,int:0,balance:0,volume:0,string:''},{name:'bell',time:.75}]}}}
for (const stretch of [false,true]) {
  doc.ik[0].stretch=stretch
  const web=createRuntime(structuredClone(doc))
  const source=web.contract(),events=[]
  web.state.on('event',({animation,...key})=>events.push(key))
  web.state.setAnimation('wave',{loop:false})
  web.state.update(.8)
  assert.deepEqual(events,source.clips[0].events)
  assert.equal(events[0].volume,0)
  assert.equal(events[1].balance,-.6)
  for(const [engine,build,path] of [['unity',exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],
    ['godot',exportGodotRig,'Rig/skeleton.json']]) {
    const pack=await build(web)
    const files=await unzip(new Uint8Array(await pack.blob.arrayBuffer()))
    const read=file=>JSON.parse(new TextDecoder().decode(files[file]))
    const contract=read('shadow-dance.runtime.json'), native=read(path)
    assert.equal(contract.engine,engine)
    for(const field of ['bones','slots','skins','clips']) assert.deepEqual(contract[field],source[field])
    assert.equal(contract.constraints[0].mode,engine==='godot'&&stretch?'sampled':'live')
    assert.deepEqual(native.clips[0].events,events)
    assert.equal(native.clips[0].duration,source.clips[0].duration)
  }
}
const setup={bones:[{name:'root'}]}
for (const build of [exportGodotRig,exportUnityRig]) {
  const pack=await build({doc:setup})
  const files=await unzip(new Uint8Array(await pack.blob.arrayBuffer()))
  const contract=JSON.parse(new TextDecoder().decode(files['shadow-dance.runtime.json']))
  assert.equal(contract.clips[0].name,'setup')
}
assert.equal(setup.animations,undefined)
const edge=createRuntime({...setup,animations:{final:{events:[{name:'end',time:1/3}]},empty:{duration:2/3}}})
const fired=[]
edge.state.on('event',e=>fired.push(e.name))
edge.state.setAnimation('final',{loop:false})
edge.state.update(1)
assert.deepEqual(fired,['end'])
assert.deepEqual(edge.contract().clips.map(c=>c.duration),[1/3,2/3])
console.log('PASS Web / Godot / Unity rig names, duration, zero values, audio payloads and live vs sampled contract')
