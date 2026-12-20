// node tools/rig-live-physics-test.mjs [Godot 4 console] [--skins] [--legacy]
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {Skeleton} from '../src/core/skeleton.js'
import {unzip} from '../src/core/zip.js'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {exportGodotRig} from '../src/core/godot-rig.js'
import {stack} from './godot-mixed-bench.mjs'

const scoped=process.argv.includes('--skins')
const version=process.argv.includes('--legacy')?'4.2.0':'4.3.13'
const doc=stack(version)
const bodyNames=[]
for(let i=0;i<12;i++){
  const name='cloth'+i
  bodyNames.push(name)
  doc.bones.push({name,parent:i%3?'watch':'pendant',x:i*3+11,y:4,length:16,rotation:i*7})
  doc.physics.push({name,bone:name,skin:scoped,x:.4,y:.5,inertia:.3,strength:61+i,
    rotate:.6,shearX:.12,scaleX:.2,scaleY:i%2?'volume':'uniform',gravity:.5,windGlobal:true,
    damping:.91,fps:60,mix:.7,order:4+i})
}
doc.animations.move.physics.cloth4={reset:[{time:.4}],strength:[{time:0,value:42},{time:.84,value:92}]}
doc.animations.move.physics[''].reset=[{time:.19}]
if(scoped)doc.skins.push({name:'coat',physics:bodyNames,attachments:{}})
const moments=[0,1/60,.2,.35,.5,.75,1,.25,.5]
const modes=scoped?['default','coat','forced','restored']:['default']
const inputs=modes.map(mode=>{
  const source=structuredClone(doc)
  if(mode==='forced'){
    const body=source.physics.find(b=>b.name==='cloth4')
    Object.assign(body,{windGlobal:false,wind:-3,gravity:4})
  }
  const rig=new Skeleton(source)
  rig.setSkinLayers([mode==='default'?'default':'coat'])
  return moments.map(t=>{
    rig.applyAnimationAtTime('move',t,true)
    return rig.bones.flatMap(({world:m})=>[m.a,m.b,m.c,m.d,m.x,m.y])
  })
})
if(scoped){
  assert.notDeepEqual(inputs[0][4],inputs[1][4])
  assert.notDeepEqual(inputs[1][4],inputs[2][4])
  assert.deepEqual(inputs[1][4],inputs[3][4])
}
const failures=[]
function verify(rows){
  let worst=0,count=0
  assert.equal(rows.length,inputs.length)
  for(const [k,set] of rows.entries()){
    assert.equal(set.length,moments.length)
    for(const [i,row] of set.entries()){
      const ref=inputs[k][i]
      assert.equal(row.length,ref.length)
      for(const [j,x] of row.entries()){
        const delta=Math.abs(x-ref[j])
        if(!Number.isFinite(x)||delta>=.002)failures.push([k,i,j,x,ref[j],delta])
        worst=Math.max(worst,delta)
        count++
      }
    }
  }
  console.log(worst<.002?'PASS':'FAIL',version,count,'matrix components, max delta',worst)
}
const temp=await mkdtemp(join(tmpdir(),'sd-springs-'))
for(const [engine,fn,path] of [['Unity',exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],
  ['Godot',exportGodotRig,'Rig/skeleton.json']]){
  const out=await fn({doc,animName:'move',projectName:'Spring stress'})
  const files=await unzip(new Uint8Array(await out.blob.arrayBuffer()))
  const meta=JSON.parse(new TextDecoder().decode(files['shadow-dance.runtime.json']))
  assert.ok(meta.constraints.every(c=>c.mode==='live'),JSON.stringify(meta.warnings))
  console.log(engine,files[path].length,'bytes')
  for(const [name,bytes] of Object.entries(files)){
    await mkdir(dirname(join(temp,name)),{recursive:true})
    await writeFile(join(temp,name),bytes)
  }
}
const csc=join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const run=(cmd,args)=>execFileSync(cmd,args,{windowsHide:true,cwd:temp,timeout:60000,encoding:'utf8'})
if(existsSync(csc)){
  await writeFile(join(temp,'check.cs'),`using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;
class Probe {
  static void Main(){
    var json=new JavaScriptSerializer();
    var rig=json.Deserialize<Rig>(File.ReadAllText("Assets/Resources/ShadowDanceRig/rig.json"));
    var actor=new Motion(rig);
    actor.Play("move",false,0);
    var sets=new List<object>();
    for(int mode=0;mode<${modes.length};mode++){
      ${scoped?`if(mode==1) actor.SelectSkin("coat");
      if(mode==2 && (!actor.SetWind("cloth4",-3)|| !actor.SetGravity("cloth4",4) ||
          actor.SetWind("absent",0)||actor.SetGravity("cloth4",double.NaN)))throw new Exception("override API");
      if(mode==3){actor.ClearWind();actor.ClearGravity();}`:''}
      var rows=new List<object>();
      foreach(double t in new double[]{${moments.join(',')}}){
        actor.Seek(t);
        var row=new List<double>();
        foreach(var m in actor.world) row.AddRange(new double[]{m.a,m.b,m.c,m.d,m.x,m.y});
        rows.Add(row);
      }
      sets.Add(rows);
    }
    var watch=new Stopwatch();
    var times=new double[21];
    for(int i=0;i<times.Length;i++){
      actor.Seek(.01);
      watch.Restart(); actor.Seek(.91); watch.Stop();
      times[i]=watch.Elapsed.TotalMilliseconds;
    }
    Array.Sort(times);
    Console.WriteLine("C# replay median ms "+times[10]);
    File.WriteAllText("cs.json",json.Serialize(sets));
  }
}`)
  run(csc,['/nologo','/r:System.Web.Extensions.dll','/out:check.exe',join(temp,'Assets','ShadowDanceMotion.cs'),'check.cs'])
  console.log(run(join(temp,'check.exe'),[]).trim())
  verify(JSON.parse(await readFile(join(temp,'cs.json'),'utf8')))
}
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
    var sets=[]
    for mode in ${modes.length}:
        ${scoped?`if mode==1: assert(actor.select_skin("coat"))
        if mode==2:
            assert(actor.set_wind("cloth4",-3))
            assert(actor.set_gravity("cloth4",4))
            assert(not actor.set_wind("absent",0))
            assert(not actor.set_gravity("cloth4",INF))
        if mode==3:
            actor.clear_wind()
            actor.clear_gravity()`:''}
        var rows=[]
        for t in ${JSON.stringify(moments)}:
            actor.seek(t)
            var row=[]
            for m in actor.world:
                row.append_array([m.x.x,-m.y.x,-m.x.y,m.y.y,m.origin.x,-m.origin.y])
            rows.append(row)
        sets.append(rows)
    var times=[]
    for i in 11:
        actor.seek(.01)
        var start=Time.get_ticks_usec()
        actor.seek(.91)
        times.append((Time.get_ticks_usec()-start)*.001)
    times.sort()
    print("Godot replay median ms ",times[5])
    FileAccess.open("res://gd.json",FileAccess.WRITE).store_string(JSON.stringify(sets,"",true,true))
    quit()
`)
  run(process.argv[2],['--headless','--import'])
  console.log(run(process.argv[2],['--headless','--script','res://probe.gd','--quit-after','10']).trim())
  verify(JSON.parse(await readFile(join(temp,'gd.json'),'utf8')))
}
if(failures.length){
  console.error(failures.length,'mismatches, first',failures.slice(0,18))
  throw Error('Spring differential failed')
}
