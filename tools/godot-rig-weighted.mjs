// Focused regression fixture. Uses two influences per vertex, an out-of-order
// parent, animated deformation, an additive tint and regular/inverted masks.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Assets } from '../src/core/assets.js'
import { normalizeDoc } from '../src/core/spine.js'
import { exportGodotRig } from '../src/core/godot-rig.js'
import { unzip } from '../src/core/zip.js'

const [, , folder, engine] = process.argv
if (!folder || !engine) throw new Error('Expected output directory and Godot executable')
const output = resolve(folder)
const project = join(output,'project')
await mkdir(project,{recursive:true})
const file = suffix => new URL('../samples/paper-robot/paper-robot.'+suffix,import.meta.url)
const image = new Uint8Array(await readFile(file('png')))
const assets = new Assets()
assets.addAtlas(await readFile(file('atlas'),'utf8'),{'paper-robot.png':{image,width:512,height:276}})
const mask = inverse=>({clip:{type:'clipping',inverse,end:'art',vertexCount:4,vertices:[-24,-24,24,-24,24,24,-24,24]}})
const mesh = {
  type:'mesh',path:'torso',uvs:[0,0,1,0,1,1,0,1],triangles:[0,1,2,2,3,0],
  vertices:[[-50,50],[50,50],[50,-50],[-50,-50]].flatMap(([x,y])=>[2,0,x-30,y,.5,1,x,y,.5]),
}
const doc = normalizeDoc({
  bones:[{name:'leaf',parent:'parent',x:30},{name:'parent'}],
  slots:[{name:'mask',bone:'parent',attachment:'clip'},{name:'art',bone:'parent',attachment:'quad',dark:'101010'}],
  skins:[{name:'default',attachments:{mask:mask(false),art:{quad:mesh}}},{name:'inverse',attachments:{mask:mask(true)}}],
  events:{start:{int:5},k:{float:.75,string:'middle'},last:{int:20}},
  animations:{motion:{
    bones:{leaf:{translate:[{time:0,x:0},{time:1,x:20}]}},
    deform:{default:{art:{quad:[{time:0,vertices:[]},{time:1,vertices:[0,6,0,6]}]}}},
    events:[{time:0,name:'start'},{time:.5,name:'k'},{time:1,name:'last'}],
  },step:{bones:{parent:{translate:[{time:0,x:0,curve:'stepped'},{time:.413,x:12},{time:1,x:12}]}}}},
  studio:{inputs:[{name:'jump',value:0,min:0,max:1}],drivers:[
    {input:'jump',target:'leaf',field:'y',from:0,to:1,low:0,high:30},
  ],transitions:[
    {from:'motion',to:'step',input:'jump',op:'>=',threshold:.5,fade:.2},
  ]},
})
const state = {doc,assets,skel:{skinLayers:['inverse','default']},projectName:'RigQA',animName:'motion'}
const {blob} = await exportGodotRig(state,{encode:x=>x})
const files = await unzip(await blob.arrayBuffer())
const data = JSON.parse(new TextDecoder().decode(files['Rig/skeleton.json']))
assert.equal(data.initial_skin,'inverse + default')
assert.equal(data.skins.length,3)
assert.equal(data.textures.length,1)
assert.deepEqual(data.order,[1,0])
assert.equal(data.attachments.find(a=>a.kind==='mesh').bones.length,12)
for (const [name,bytes] of Object.entries(files)) {
  const dest = join(project,name)
  await mkdir(dirname(dest),{recursive:true})
  await writeFile(dest,bytes)
}
const focused = `extends SceneTree

const Player = preload("res://Rig/player.gd")
var actor := Player.new()
var screen := SubViewport.new()
var result := {"errors":[]}
var events := []

func _initialize() -> void:
    call_deferred("_run")

func check(ok: bool, name: String) -> void:
    if not ok: result.errors.append(name)

func snapshot() -> int:
    await RenderingServer.frame_post_draw
    var image := screen.get_texture().get_image()
    var count := 0
    for y in 128:
        for x in 128:
            if image.get_pixel(x,y).a > 0.1:
                count += 1
    return count

func _run() -> void:
    screen.size = Vector2i(128,128)
    screen.transparent_bg = true
    screen.render_target_update_mode = SubViewport.UPDATE_ALWAYS
    root.add_child(screen)
    actor.paused = true
    actor.position = Vector2(64,64)
    screen.add_child(actor)
    actor.select_skin("default")
    actor.play("motion")
    actor.seek(0.337)
    var p := actor.slot_vertices(1)[0]
    check(absf(p.x - (-50.0+10*0.337)) < 0.0002 and absf(p.y+50.0+6*0.337) < 0.0002,"Weighted FFD between keys")
    result.point = [p.x,p.y]
    var child := actor.get_bone_node("leaf")
    check(child.get_parent()==actor.get_bone_node("parent"),"Parent resolution")
    check(actor.set_bone_offset("leaf",Transform2D(0,Vector2(10,0))),"Override")
    check(absf(actor.slot_vertices(1)[0].x - p.x - 5.0) < 0.0001,"Weighted response")
    actor.clear_offsets()
    result.inner = await snapshot()
    actor.select_skin("inverse")
    result.outer = await snapshot()
    actor.set_slot_hidden("mask",true)
    result.full = await snapshot()
    actor.set_slot_hidden("art",true)
    result.empty = await snapshot()
    check(result.inner > 100 and result.outer > 100 and result.empty == 0,"Mask coverage")
    check(absi(result.inner + result.outer - result.full) < 10,"Inverse complement")
    actor.play("step")
    actor.seek(0.4129)
    check(absf(actor.world[1].origin.x) < 0.0001,"Left stepped limit")
    actor.seek(0.413)
    check(absf(actor.world[1].origin.x-12.0) < 0.0001,"Stepped key")
    actor.play("motion")
    actor.set_input("jump",1)
    check(absf(actor.world[0].origin.y+30) < 0.0001,"Input-driven bone")
    actor.clear_inputs()
    check(absf(actor.world[0].origin.y) < 0.0001,"Reset input")
    actor.set_input("jump",1)
    actor.auto_transitions = true
    actor.advance(0.01)
    check(actor.current.name=="step","Input transition")
    actor.advance(0.1)
    check(absf(actor.world[0].origin.x - 31.1) < 0.0001,"Mix midpoint")
    actor.auto_transitions = false
    actor.fired.connect(func(mark):
        events.append(mark.name)
        if mark.name=="k": actor.play("step"))
    actor.play("motion")
    actor.advance(2.1)
    check(events==["start","k"] and actor.current.name=="step","Reentrant events")
    result.ok = result.errors.is_empty()
    var out := FileAccess.open(OS.get_cmdline_user_args()[0],FileAccess.WRITE)
    out.store_string(JSON.stringify(result,"  "))
    out.close()
    print("GODOT_RIG_WEIGHTED ",result)
    quit(0 if result.ok else 1)
`
await writeFile(join(project,'QA','weighted.gd'),focused)
function launch(...args) {
  const run = spawnSync(engine,['--path',project,...args],{timeout:90000,encoding:'utf8',windowsHide:true})
  if (run.error) throw run.error
  if (run.stderr) console.error(run.stderr.slice(0,3000))
  if (args.includes('--script')) console.log(run.stdout)
  assert.equal(run.status,0)
  assert.doesNotMatch(run.stderr,/ERROR:/)
}
launch('--headless','--import')
launch('--headless','--script','res://QA/verify.gd','--','--result='+join(output,'weighted-logic.json'))
launch('--script','res://QA/weighted.gd','--',join(output,'weighted.json'))
