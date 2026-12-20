// node tools/rig-transition-test.mjs [Godot 4 console]
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {createEmptyDoc} from '../src/core/spine.js'
import {unzip} from '../src/core/zip.js'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {exportGodotRig} from '../src/core/godot-rig.js'
const doc=createEmptyDoc()
const clip=()=>({bones:{root:{translatex:[{value:0},{time:1,value:10}]}}})
doc.animations={idle:clip(),run:clip(),done:clip(),bad:clip()}
doc.animations.run.studioInputs={x:[{value:0},{time:1,value:1}]}
const condition=(input,op,threshold)=>({input,op,threshold})
doc.studio={
  inputs:['x','y'].map(name=>({name,value:0,min:0,max:1})),
  transitions:[
    {from:'idle',to:'bad',conditions:[condition('q','>',0)]},
    {from:'idle',to:'bad',conditions:[condition('x','~',0)]},
    {from:'idle',to:'run',...condition('x','>=',1),conditions:[condition('y','=',1)],hold:.25,exit:.35,fade:.1},
    {from:'run',to:'done',match:'any',conditions:[condition('y','<',0),condition('x','>=',.5)],hold:.1},
  ]
}
const temp=await mkdtemp(join(tmpdir(),'sd-guards-'))
for(const [fn,path] of [[exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],[exportGodotRig,'Rig/skeleton.json']]){
  const out=await fn({doc,animName:'idle',projectName:'Transition probes'})
  const files=await unzip(new Uint8Array(await out.blob.arrayBuffer()))
  const data=JSON.parse(new TextDecoder().decode(files[path]))
  assert.equal(data.transitions.length,2)
  assert.match(JSON.parse(new TextDecoder().decode(files['shadow-dance.runtime.json'])).warnings.join(' '),/已禁用/)
  for(const [name,bytes] of Object.entries(files)){
    await mkdir(dirname(join(temp,name)),{recursive:true})
    await writeFile(join(temp,name),bytes)
  }
}
const run=(cmd,args)=>execFileSync(cmd,args,{windowsHide:true,cwd:temp,timeout:30000,encoding:'utf8'})
const csc=join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
if(existsSync(csc)){
  await writeFile(join(temp,'check.cs'),`using System;
using System.IO;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;
class Probe {
  static Motion actor;
  static void Step(double dt,string name){
    actor.Advance(dt);
    if(actor.Current.name!=name)throw new Exception(name+" expected, got "+actor.Current.name);
  }
  static void Main(){
    var rig=new JavaScriptSerializer().Deserialize<Rig>(File.ReadAllText("Assets/Resources/ShadowDanceRig/rig.json"));
    actor=new Motion(rig);
    actor.SetInput("x",2); actor.SetInput("y",1); Step(.5,"idle");
    actor.AutoTransitions=true;
    actor.Play("idle"); Step(.15,"idle");
    actor.SetInput("y",0); Step(.1,"idle");
    actor.SetInput("y",1); Step(.15,"idle"); Step(.1,"run");
    actor.ClearInputs(); Step(.15,"run"); Step(.34,"run"); Step(.12,"done");
    actor.Play("idle");actor.SetInput("x",1);actor.SetInput("y",1);
    Step(.24,"idle"); actor.Seek(.4); Step(.02,"idle"); Step(.23,"run");
    actor.Play("idle"); Step(.25,"idle"); Step(.1,"run");
    Console.WriteLine("PASS C# guards");
  }
}`)
  run(csc,['/nologo','/r:System.Web.Extensions.dll','/out:check.exe',join(temp,'Assets','ShadowDanceMotion.cs'),'check.cs'])
  console.log(run(join(temp,'check.exe'),[]).trim())
}
if(process.argv[2]){
  await writeFile(join(temp,'probe.gd'),`extends SceneTree
const Actor=preload("res://Rig/player.gd")
var actor
func _initialize():
    call_deferred("probe")
func step(dt,name):
    actor.advance(dt)
    assert(actor.current.name==name)
func probe():
    actor=Actor.new()
    actor.paused=true
    root.add_child(actor)
    actor.set_input("x",2)
    actor.set_input("y",1)
    step(.5,"idle")
    actor.auto_transitions=true
    actor.play("idle")
    step(.15,"idle")
    actor.set_input("y",0)
    step(.1,"idle")
    actor.set_input("y",1)
    step(.15,"idle")
    step(.1,"run")
    actor.clear_inputs()
    step(.15,"run")
    step(.34,"run")
    step(.12,"done")
    actor.play("idle")
    actor.set_input("x",1)
    actor.set_input("y",1)
    step(.24,"idle")
    actor.seek(.4)
    step(.02,"idle")
    step(.23,"run")
    actor.play("idle")
    step(.25,"idle")
    step(.1,"run")
    print("PASS Godot guards")
    quit()
`)
  run(process.argv[2],['--headless','--import'])
  const {status,stdout:output,stderr}=spawnSync(process.argv[2],['--headless','--script','res://probe.gd','--quit-after','10'],
    {windowsHide:true,cwd:temp,timeout:30000,encoding:'utf8'})
  assert.equal(status,0,stderr)
  assert.doesNotMatch(stderr,/ERROR:/)
  assert.match(output,/PASS Godot guards/)
  console.log(output.trim())
}
