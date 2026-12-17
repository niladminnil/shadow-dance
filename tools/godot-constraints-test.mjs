// Optional engine invocation: node tools/godot-constraints-test.mjs <Godot 4 console>
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdir,writeFile,mkdtemp} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {stack} from './godot-mixed-bench.mjs'
import {State} from '../src/editor/state.js'
import {createEmptyDoc} from '../src/core/spine.js'
import {exportGodotRig} from '../src/core/godot-rig.js'
import {unzip} from '../src/core/zip.js'
import {godotConstraints} from '../src/core/godot-rig-constraints.js'
const engine=process.argv[2]
const s=new State()
const doc=createEmptyDoc()
doc.bones.push({name:'arm',parent:'root',length:50},{name:'hand',parent:'arm',x:50,length:40},
  {name:'goal',parent:'root',x:60,y:20},{name:'look',parent:'root',y:-30,length:20})
doc.animations.move={bones:{goal:{translate:[{time:0,x:0,y:0},{time:1,x:4,y:8}]}}}
doc.animations.move.ik={}
doc.animations.move.physics={}
doc.animations.move.bones.arm={scale:[]}
doc.ik=[{name:'reach',target:'goal',bones:['arm','hand']},{name:'aim',target:'goal',bones:['look']}]
async function project(doc,probe,dense=false) {
  s.loadDoc(doc)
  const pack=await exportGodotRig(s)
  const files=await unzip(new Uint8Array(await pack.blob.arrayBuffer()))
  const data=JSON.parse(new TextDecoder().decode(files['Rig/skeleton.json']))
  assert.equal(data.constraints.mode,'live',JSON.stringify(data.constraints))
  assert.equal(data.tracks[data.skins[0].animations[0].bones[1]].length,1,'static local pose should stay constant')
  assert.equal(JSON.parse(new TextDecoder().decode(files['shadow-dance.runtime.json'])).constraints.every(c=>c.mode==='live'),true)
  if (dense) {
    const refs=[]
    for (let i=0;i<=60;i++) {
      s.skel.applyAnimationAtTime('move',i/60)
      refs.push({clip:'move',t:i/60,world:s.skel.bones.map(({world:w})=>[w.a,-w.c,-w.b,w.d,w.x,-w.y])})
    }
    files['QA/references.json']=new TextEncoder().encode(JSON.stringify(refs))
  }
  if (!engine) return
  const dir=await mkdtemp(join(tmpdir(),'sd-live-'))
  for (const [name,bytes] of Object.entries(files)) {
    await mkdir(dirname(join(dir,name)),{recursive:true})
    await writeFile(join(dir,name),bytes)
  }
  await writeFile(join(dir,'probe.gd'),`extends SceneTree
const Player = preload("res://Rig/player.gd")
const Refs = preload("res://QA/references.json")
func _initialize() -> void:
    call_deferred("test")
func test() -> void:
    var actor := Player.new()
    actor.paused = true
    root.add_child(actor)
    var worst := 0.0
    var worst_name := ""
    for ref in Refs.data:
        actor.play(ref.clip,false)
        actor.seek(ref.t)
        for i in ref.world.size():
            var m := actor.world[i]
            var got := [m.x.x,m.x.y,m.y.x,m.y.y,m.origin.x,m.origin.y]
            for j in 6:
                assert(is_finite(got[j]))
                var e := absf(got[j]-ref.world[i][j])
                if e>worst:
                    worst=e
                    worst_name=str(ref.t," ",actor.data.bones[i].name," ",j," got ",got[j]," expected ",ref.world[i][j])
    print("editor max error ",worst," / ",Refs.data.size()," poses / ",worst_name)
    assert(worst<0.002)
    ${probe}
    print("live probe passed")
    quit(0)
`)
  for (const args of [['--import'],['--script','res://probe.gd']]) {
    const p=spawnSync(engine,['--headless','--path',dir,'--quit-after','10',...args],{timeout:30000,encoding:'utf8',windowsHide:true})
    assert.equal(p.status,0,p.stdout+p.stderr)
    assert.doesNotMatch(p.stderr,/ERROR:/,p.stdout+p.stderr)
    if (args[0]==='--script') {
      console.log(p.stdout.trim())
      assert.match(p.stdout,/live probe passed/)
    }
  }
}
await project(doc,`var target := Vector2(25,-46)
    assert(actor.set_ik_target("reach",target))
    assert(actor.set_ik_target("aim",target))
    assert((actor.world[2]*Vector2(40,0)).distance_to(target)<0.002)
    assert(actor.world[4].x.dot((target-actor.world[4].origin).normalized())>0.99999)
    assert(not actor.set_ik_target("missing",target))
    assert(not actor.set_ik_target("aim",Vector2(NAN,1)))
    assert(actor.set_bone_offset("hand",Transform2D(0.0,Vector2.ZERO).scaled(Vector2(2,1))))
    assert((actor.world[2]*Vector2(40,0)).distance_to(target)<0.002)
    actor.clear_offsets()
    actor.clear_ik_targets()
    assert(actor.set_bone_offset("goal",Transform2D(0.0,Vector2(2,3))))
    assert((actor.world[2]*Vector2(40,0)).distance_to(actor.world[3].origin)<0.002)`)
doc.ik[0].stretch=true
s.loadDoc(doc)
assert.equal(godotConstraints(s.skel).mode,'sampled')
delete doc.ik
doc.physics=[{name:'bob',bone:'arm',x:1,y:1,wind:0.3,gravity:0.5,damping:0.9}]
doc.animations.move.bones.root={translate:[{time:0,x:0,y:0},{time:1,x:40,y:-10}]}
doc.animations.a={bones:{root:{translate:[{time:0,x:0},{time:1,x:0}]}}}
doc.animations.b={bones:{root:{translate:[{time:0,x:100},{time:1,x:100}]}}}
await project(doc,`actor.play("move",false)
    actor.seek(0.5)
    var before := actor.world[1].origin
    actor.seek(0.0)
    for i in 30: actor.advance(1.0/60)
    assert(before.distance_to(actor.world[1].origin)<0.002)
    assert(actor.set_wind("bob",-5))
    actor.seek(0.5)
    assert(actor.world[1].origin.x<before.x-1)
    assert(not actor.set_wind("bob",INF))
    actor.set_wind("bob",0)
    actor.play("a",false)
    actor.play("b",false,1)
    actor.advance(0.1)
    assert(absf(actor.world[0].origin.x-10)<0.002)
    assert(actor.world[1].origin.x<9.5)`)
doc.physics[0].rotate=1
s.loadDoc(doc)
assert.equal(godotConstraints(s.skel).mode,'live')
doc.physics[0].skin=true
s.loadDoc(doc)
assert.equal(godotConstraints(s.skel).mode,'sampled')
for (const version of ['4.2.0','4.3.13']) {
  const graph=stack(version)
  if (version.startsWith('4.3')) {
    graph.transform.push({name:'world',order:4,target:'goal',bones:['pendant'],x:4,rotation:13,clamp:true,
      properties:{rotate:{to:{rotate:{offset:17,max:64,scale:.4}}},x:{to:{x:{scale:.95,max:110}}},y:{to:{y:{offset:6,scale:.8,max:46}}}}})
    graph.animations.move.ik.reach[1].stretch=true
  }
  console.log(version)
  await project(graph,`actor.seek(0.5)
    var before := actor.world[6]
    actor.seek(0)
    for i in 30: actor.advance(1.0/60)
    assert(actor.world[6].origin.distance_to(before.origin)<0.002)
    assert(actor.set_wind("swing",18))
    actor.seek(0.5)
    assert(actor.world[6].origin.distance_to(before.origin)>0.1)
    actor.clear_wind()
    actor.seek(0.5)
    assert(actor.world[6].origin.distance_to(before.origin)<0.002)
    var original := actor.world[2]
    assert(actor.set_ik_target("reach",Vector2(22,-34)))
    assert(actor.world[2].origin.distance_to(original.origin)>1)
    actor.clear_ik_targets()
    assert(actor.world[2].origin.distance_to(original.origin)<0.002)
    var tip := actor.world[4]
    assert(actor.set_bone_offset("goal",Transform2D(0.2,Vector2(12,1))))
    assert(actor.world[4].origin.distance_to(tip.origin)>1)`,true)
}
console.log('PASS Godot live IK, transforms, multi-spring physics and fallback exports'+(engine?' and engine probes':' (export data only)'))
