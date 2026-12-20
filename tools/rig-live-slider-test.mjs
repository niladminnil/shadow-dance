// node tools/rig-live-slider-test.mjs [Godot 4 console]
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {normalizeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {unzip} from '../src/core/zip.js'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {exportGodotRig} from '../src/core/godot-rig.js'

const doc=normalizeDoc({skeleton:{spine:'4.3.13'},
  bones:[{name:'root'},{name:'handle',parent:'root',x:10},{name:'target',parent:'root',x:4,y:7},
    {name:'pointer',parent:'root',length:10},{name:'flag',parent:'pointer',x:15,rotation:5}],
  slots:[],skins:[{name:'default',attachments:{}}],
  slider:[{name:'drag',bone:'handle',property:'x',local:true,from:10,scale:.025,to:.125,
    animation:'shape',mix:.75,loop:true,order:0},
    {name:'timed',animation:'wave',order:2,additive:true}],
  ik:[{name:'aim',bones:['pointer'],target:'target',order:1}],
  animations:{
    move:{bones:{handle:{translatex:[{value:0},{time:1,value:32}]},flag:{rotate:[{angle:10},{time:1,angle:25}]}},
      slider:{timed:{time:[{value:0},{time:1,value:1}]},drag:{mix:[{value:.3},{time:1,value:.9}]}}},
    shape:{bones:{target:{translatex:[{value:0},{time:1,value:60}],translatey:[{time:.25,value:3},{time:1,value:16}]}}},
    wave:{bones:{flag:{scale:[{x:1,y:1},{time:1,x:2,y:.6}],rotate:[{angle:0},{time:1,angle:75}]}}}
  }})
const paths=process.argv.includes('--paths')
if(paths){
  doc.bones.push({name:'tail',parent:'flag',x:20,length:16},{name:'end',parent:'tail',x:14,length:18},
    {name:'leaf',parent:'end',x:7},{name:'tangent',parent:'root',length:18},{name:'guide',parent:'root',length:18})
  doc.slots.push({name:'rail',bone:'handle',attachment:'lead'},{name:'loop',bone:'root',attachment:'ring'})
  doc.skins[0].attachments={
    rail:{lead:{type:'path',vertexCount:9,closed:false,lengths:[99,215,215],
      vertices:[0,0,0,0,20,10,70,90,100,70,140,50,110,-90,180,-70,200,-70]}},
    loop:{ring:{type:'path',vertexCount:6,closed:true,constantSpeed:false,lengths:[132,246],
      bones:Array.from({length:6},()=>[2,0,1]).flat(),
      vertices:[[-20,-30],[0,0],[20,50],[100,90],[140,60],[105,-40]].flatMap(([x,y])=>[x,y,.4,x+3,y-6,.6])}}}
  doc.path=[
    {name:'bend',order:3,bones:['tail','end'],target:'rail',rotateMode:'chainScale',spacingMode:'length',spacing:2},
    {name:'orbit',order:4,bones:['tangent'],target:'loop',rotateMode:'tangent',positionMode:'percent',rotation:17},
    {name:'chain',order:5,bones:['guide'],target:'rail',rotateMode:'chain',positionMode:'fixed',spacingMode:'percent',spacing:.15}
  ]
  doc.animations.move.paths={
    bend:{position:[{value:-.075},{time:1,value:1.1}],spacing:[{value:0},{time:1,value:9}],
      mix:[{mixRotate:.8,mixX:.1,mixY:.9},{time:1,mixRotate:.7,mixX:.95,mixY:.5}]},
    orbit:{position:[{value:-.15},{time:1,value:1.27}]},
    chain:{position:[{value:8},{time:1,value:235}]}
  }
}
const rig=new Skeleton(doc)
const sample=[...Array.from({length:61},(_,i)=>[i/60,0]),[.371,-31],[.371,23],[.371,0],[.118,13],[.371,-31]]
const reference=sample.map(([t,x])=>{
  rig.applyAnimationAtTime('move',t,false)
  rig.bones[1].pose.x+=x
  rig.updateWorldTransform()
  return rig.bones.flatMap(({world:m})=>[m.a,m.b,m.c,m.d,m.x,m.y])
})
assert.notDeepEqual(reference.at(-1).slice(12),reference.at(-3).slice(12))
function verify(rows){
  assert.equal(rows.length,sample.length)
  let worst=0
  rows.forEach((row,i)=>{
    assert.equal(row.length,reference[i].length)
    for(const [j,x] of row.entries()){
      const delta=Math.abs(x-reference[i][j])
      assert.ok(delta<.002,[i,j,x,reference[i][j]].join(' '))
      worst=Math.max(worst,delta)
    }
  })
  console.log('PASS',rows.length,'poses, max delta',worst)
}
const temp=await mkdtemp(join(tmpdir(),'sd-slider-'))
for(const [engine,exporter,path] of [['Unity',exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],
  ['Godot',exportGodotRig,'Rig/skeleton.json']]){
  const state={doc,animName:'move',projectName:'Live slider'}
  const start=performance.now()
  const out=await exporter(state)
  const files=await unzip(new Uint8Array(await out.blob.arrayBuffer()))
  const read=(files,path)=>JSON.parse(new TextDecoder().decode(files[path]))
  const data=read(files,path)
  assert.ok(read(files,'shadow-dance.runtime.json').constraints.every(c=>c.mode==='live'))
  assert.deepEqual((data.constraints||data).stack,paths?[1,0,2,3,4,5]:[1,0,2])
  console.log(engine,files[path].length,'bytes',performance.now()-start,'ms')
  for(const [name,bytes] of Object.entries(files)){
    await mkdir(dirname(join(temp,name)),{recursive:true})
    await writeFile(join(temp,name),bytes)
  }
  const alt=structuredClone(doc)
  if(paths)alt.animations.move.slots={rail:{attachment:[{time:.4,name:null}]}}
  else alt.animations.shape.drawOrder=[{time:.3,offsets:[]}]
  const fallback=await exporter({...state,doc:alt})
  const other=await unzip(new Uint8Array(await fallback.blob.arrayBuffer()))
  const manifest=read(other,'shadow-dance.runtime.json')
  assert.ok(manifest.constraints.every(c=>c.mode==='sampled'))
  assert.match(manifest.warnings.join(' '),paths?/路径附件切换/:/绘制顺序/)
}
const csc=join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const run=(cmd,args)=>execFileSync(cmd,args,{windowsHide:true,cwd:temp,timeout:30000,encoding:'utf8'})
if(existsSync(csc)){
  await writeFile(join(temp,'check.cs'),`using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;
class SliderProbe {
  static void Main(){
    var json=new JavaScriptSerializer();
    var rig=json.Deserialize<Rig>(File.ReadAllText("Assets/Resources/ShadowDanceRig/rig.json"));
    var actor=new Motion(rig);
    actor.Play("move",false,0);
    var rows=new List<object>();
    foreach (double[] pair in json.Deserialize<double[][]>("${JSON.stringify(sample)}")) {
      actor.Seek(pair[0]);
      actor.SetBone("handle",pair[1],0,0);
      var row=new List<double>();
      foreach (var m in actor.world) row.AddRange(new double[]{m.a,m.b,m.c,m.d,m.x,m.y});
      rows.Add(row);
    }
    Console.WriteLine(json.Serialize(rows));
  }
}`)
  run(csc,['/nologo','/r:System.Web.Extensions.dll','/out:check.exe',join(temp,'Assets','ShadowDanceMotion.cs'),'check.cs'])
  verify(JSON.parse(run(join(temp,'check.exe'),[])))
}else console.log('C# numerical test requires .NET Framework compiler')
if(process.argv[2]&&!process.argv[2].startsWith('--')){
  await writeFile(join(temp,'probe.gd'),`extends SceneTree
const Actor=preload("res://Rig/player.gd")
func _initialize():
    call_deferred("probe")

func probe():
    var actor=Actor.new()
    actor.paused=true
    root.add_child(actor)
    actor.play("move",false)
    var rows=[]
    for pair in ${JSON.stringify(sample)}:
        actor.seek(pair[0])
        actor.set_bone_offset("handle",Transform2D(0,Vector2(pair[1],0)))
        var row=[]
        for m in actor.world:
            row.append_array([m.x.x,-m.y.x,-m.x.y,m.y.y,m.origin.x,-m.origin.y])
        rows.append(row)
    FileAccess.open("res://rows.json",FileAccess.WRITE).store_string(JSON.stringify(rows,"",true,true))
    quit()
`)
  run(process.argv[2],['--headless','--import'])
  run(process.argv[2],['--headless','--script','res://probe.gd','--quit-after','10'])
  verify(JSON.parse(await readFile(join(temp,'rows.json'),'utf8')))
}
