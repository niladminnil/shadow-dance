import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {exportGodotRig} from '../src/core/godot-rig.js'
import {exportUnityRig} from '../src/core/unity-rig.js'
import {normalizeDoc} from '../src/core/spine.js'
import {unzip} from '../src/core/zip.js'
import {particlePreset,sampleParticles} from '../src/core/particles.js'
import {Skeleton} from '../src/core/skeleton.js'

const particles=[
  particlePreset('stars',{bone:'root',seed:149,noise:0,noiseFrequency:1.5,collision:false,floorY:0,restitution:.55,
    trailImage:'',uvRepeat:1,uvSpeed:0,area:'ellipse',angle:20,wind:24,gravity:-13,drag:.12,
    curves:{rate:[{time:0,value:12},{time:.5,value:36},{time:1,value:0}],
      size:[{time:0,value:28},{time:1,value:16}],opacity:[{time:0,value:.9},{time:1,value:.6}]}}),
  particlePreset('sword',{bone:'root',y:30,speed:66,trailDuration:.47,trailWidth:38,
    curves:{speed:[{time:0,value:70},{time:1,value:25}],trailWidth:[{time:0,value:18},{time:1,value:55}]}}),
  particlePreset('sparks',{bone:'root',event:'hit',burst:26,color:'#009977',endColor:'#7700ff'}),
]
if('noise' in particlePreset('lights')){
  Object.assign(particles[0],{noise:84,noiseFrequency:1.33,
    lifeCurves:{size:[{time:.1,value:.35},{time:.7,value:3}],speed:[{time:0,value:.8},{time:.2,value:1.5},{time:.8,value:0}],
      spin:[{time:.1,value:-.8},{time:.7,value:1.6}],opacity:[{time:.1,value:.9},{time:.75,value:.3}]}})
  for(const p of particles.slice(0,2)) Object.assign(p,{
    gradient:[{time:.1,color:'#22aaee'},{time:.44,color:'#ff4444'},{time:.86,color:'#fff089'}],
    colorKeys:[{time:.03,color:'#0055ff'},{time:.67,color:'#77aaff'},{time:.86,color:'#ff8899'}]})
  console.log('Expanded channels: gradient, color keys, four life curves and noise')
}
// One asymmetric source shared by a tinted sprite, a detached original-color
// sprite and a scrolling strip. Neither engine may change the other samplers.
const textured=process.argv.includes('--textures')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4b6Txn+FEyjMAE1AEazd1nj8AAAAASUVORK5CYII=','base64')
const image=Object.assign(new Blob([png],{type:'image/png'}),{width:2,height:1})
if(textured){
  Object.assign(particles[0],{image:'art'})
  Object.assign(particles[1],{image:'art',originalColor:true,trailImage:'art',uvRepeat:3.25,uvSpeed:-2.5})
}
const doc=normalizeDoc({skeleton:{spine:'4.2.0'},bones:[{name:'root'}],slots:[],
  skins:[{name:'default',attachments:{}}],events:{hit:{}},animations:{run:{events:[{time:.25,name:'hit'}],
    bones:{root:{translate:[{time:0,x:-220,y:0},{time:.6,x:40,y:65},{time:1,x:210,y:-40}]}}}},studio:{particles}})
const rig=new Skeleton(doc)
const before=JSON.stringify(doc)
const temp=await mkdtemp(join(tmpdir(),'sd-nativefx-'))
const moments=[...Array.from({length:61},(_,i)=>i/60),.613,.431,.99,.25,.6]
const frames=moments.map(t=>{
  rig.applyAnimationAtTime('run',t)
  const groups=sampleParticles(rig)
  return particles.flatMap(p=>{
    const g=groups.find(g=>g.emitter.name===p.name)
    if(p.image){
      const sprites=(g?.particles||[]).flatMap(v=>{
        const c=Math.cos(v.angle)*v.size,s=Math.sin(v.angle)*v.size
        const color=p.originalColor?[1,1,1,v.a]:[v.r,v.g,v.b,v.a]
        return [[v.x,v.y,...color,.5,.5],[v.x-c*.5-s*.25,v.y-s*.5+c*.25,...color,0,0]]
      })
      if(!p.trailImage)return [sprites]
      const strip=(g?.ribbon||[]).flatMap(v=>{
        const u=v.u*p.uvRepeat+(t*p.uvSpeed)%1
        return [[v.x-v.dx,v.y-v.dy,v.r,v.g,v.b,v.a,u,1],[v.x+v.dx,v.y+v.dy,v.r,v.g,v.b,v.a,u,0]]
      })
      return [strip,sprites]
    }
    const out=(g?.particles||[]).flatMap(v=>[[v.x,v.y,v.r,v.g,v.b,v.a],
      [v.x+Math.cos(v.angle)*v.size*.5,v.y+Math.sin(v.angle)*v.size*.5,v.r,v.g,v.b,v.a]])
    for(const v of g?.ribbon||[])out.push([v.x-v.dx,v.y-v.dy,v.r,v.g,v.b,v.a],[v.x+v.dx,v.y+v.dy,v.r,v.g,v.b,v.a])
    return [out]
  })
})
function verify(rows) {
  assert.equal(rows.length,frames.length)
  let max=0,n=0
  for(const [i,groups] of frames.entries())for(const [j,ref] of groups.entries()){
    const values=rows[i][j]
    assert.equal(values.length,ref.length,'count '+i+' layer '+j)
    for(const [k,v] of ref.entries())for(let c=0;c<v.length;c++){
      const err=Math.abs(values[k][c]-v[c])
      assert.ok(err<.002,[i,j,k,c,err,values[k][c],v[c]].join(' '))
      max=Math.max(max,err)
      n++
    }
  }
  console.log('PASS',n,'motion, tint, alpha and live strip components, max delta',max)
}
const state={doc,animName:'run',projectName:'RuntimeFX',assets:{images:new Map([['art',{image}]])}}
for(const [engine,fn,path] of [['unity',exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],['godot',exportGodotRig,'Rig/skeleton.json']]) {
  const times=[]
  let files
  for(let i=0;i<6;i++) {
    const start=performance.now()
    const {blob}=await fn(state,{encode:async img=>new Uint8Array(await img.arrayBuffer())})
    times.push(performance.now()-start)
    files=await unzip(new Uint8Array(await blob.arrayBuffer()))
  }
  assert.ok(files['ShadowDance-LICENSE.txt']?.length>30000)
  const payload=await fn(state,{dataOnly:true,encode:async img=>new Uint8Array(await img.arrayBuffer())})
  const assets=await unzip(new Uint8Array(await payload.blob.arrayBuffer()))
  assert.ok(assets[path] && assets['shadow-dance.runtime.json'])
  assert.deepEqual(Object.keys(assets).sort(),Object.keys(files).filter(n=>n===path||n==='shadow-dance.runtime.json'||/texture_\d+\.png$|tex\d+\.bytes$/.test(n)).sort())
  for(const [name,data] of Object.entries(assets))assert.deepEqual(data,files[name])
  const alternate=structuredClone(doc)
  alternate.studio.particles=[particlePreset('stars',{collision:true,trailImage:'custom',uvSpeed:.5,blend:'screen',layer:'slot'}),
    particlePreset('snow',{name:'Missing',bone:'no-such-bone'})]
  const fallback=await fn({...state,doc:alternate})
  const warningsFile=(await unzip(new Uint8Array(await fallback.blob.arrayBuffer())))['shadow-dance.runtime.json']
  const downgrade=JSON.parse(new TextDecoder().decode(warningsFile)).warnings.join(' ')
  for(const phrase of ['地面碰撞','trailImage','uvSpeed','高级混合','找不到绑定骨骼'])assert.ok(downgrade.includes(phrase),phrase)
  delete alternate.studio.particles
  const clean=await fn({...state,doc:alternate})
  const legacy=(await unzip(new Uint8Array(await clean.blob.arrayBuffer())))[path]
  assert.equal(JSON.parse(new TextDecoder().decode(legacy)).fx,undefined)
  assert.equal(JSON.stringify(doc),before)
  const read=name=>new TextDecoder().decode(files[name])
  const data=JSON.parse(read(path))
  const warnings=JSON.parse(read('shadow-dance.runtime.json')).warnings
  console.log(engine,'export median ms',times.slice(1).sort((a,b)=>a-b)[2],files[path].length,'bytes',warnings)
  rig.applyAnimationAtTime('run',.6)
  const groups=sampleParticles(rig)
  console.log('reference .6s',groups.map(g=>[g.particles.length,g.ribbon?.length]))
  assert.match(warnings.join(' '),/近似/)
  assert.doesNotMatch(warnings.join(' '),/未支持字段/)
  assert.equal(data.fx.length,textured?4:3)
  if(textured){
    const file=engine==='unity'?'Assets/Resources/ShadowDanceRig/tex0.bytes':data.textures[0]
    assert.equal(data.textureCount??data.textures.length,1)
    assert.deepEqual([...files[file]],[...png])
    assert.equal(data.fx[1].repeatU,true)
    assert.equal(data.fx[2].historyId,2)
    assert.equal(data.fx[2].history.length,0)
    assert.doesNotMatch(warnings.join(' '),/uvRepeat|trailImage/)
  }
  assert.equal(data.fx.at(-1).burst.length,26*12)
  assert.ok(data.fx[1].ribbon && data.fx[1].history[0].values.length===61*6)
  for(const [name,bytes] of Object.entries(files)){
    await mkdir(dirname(join(temp,name)),{recursive:true})
    await writeFile(join(temp,name),bytes)
  }
}
const csc=join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
if(existsSync(csc)){
  const check=join(temp,'check.cs'),exe=join(temp,'check.exe')
  await writeFile(check,`using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;
class TestFX {
  static void Main() {
    var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
    var rig=json.Deserialize<Rig>(File.ReadAllText("Assets/Resources/ShadowDanceRig/rig.json"));
    var actor=new Motion(rig);
    var batch=new FxBatch();
    var rows=new List<object>();
    foreach (double t in new double[] {${moments.join(',')}}) {
      actor.Seek(t);
      int budget=4096;
      var row=new List<object>();
      foreach (var f in rig.fx) {
        var samples=new List<double[]>();
        budget-=batch.Sample(actor,f,budget);
        int stride=f.outline.Length/2+1;
        foreach (int index in batch.indices) if (index<0 || index>=batch.vertices.Count) throw new Exception("Bad index");
        for(int i=0;i<batch.count+2*batch.segments;i++) {
          var p=batch.vertices[i<batch.count?i*stride:batch.count*stride+i-batch.count];
          samples.Add(new double[]{p.x,p.y,p.r,p.g,p.b,p.a,p.u,1-p.v});
          if (i<batch.count){
            p=batch.vertices[i*stride+1];
            samples.Add(new double[]{p.x,p.y,p.r,p.g,p.b,p.a,p.u,1-p.v});
          }
        }
        row.Add(samples);
      }
      rows.Add(row);
    }
    File.WriteAllText("csharp.json",json.Serialize(rows));
  }
}`)
  execFileSync(csc,['/nologo','/r:System.Web.Extensions.dll','/out:'+exe,join(temp,'Assets/ShadowDanceMotion.cs'),check],{windowsHide:true,stdio:'inherit'})
  execFileSync(exe,[],{cwd:temp,windowsHide:true,stdio:'inherit'})
  verify(JSON.parse(await readFile(join(temp,'csharp.json'),'utf8')))
}else console.log('C# numerical test requires .NET Framework compiler')
if(process.argv[2]&&!process.argv[2].startsWith('--')){
  const run=args=>execFileSync(process.argv[2],['--path',temp,...args],{encoding:'utf8',timeout:30000,windowsHide:true})
  await writeFile(join(temp,'probe.gd'),`extends SceneTree
const Player=preload("res://Rig/player.gd")
func _initialize():
    call_deferred("probe")

func probe():
    var actor=Player.new()
    actor.paused=true
    actor.position=Vector2(440,310)
    root.add_child(actor)
    var rows=[]
    for t in ${JSON.stringify(moments)}:
        actor.seek(t)
        var row=[]
        for e in actor.effects:
            var samples=[]
            var stride=e.source.outline.size()/2+1
            for i in e.count+2*e.segments:
                var k=i*stride if i<e.count else e.count*stride+i-e.count
                var p=e.vertices[k]
                var c=e.colors[k]
                var uv=e.uvs[k] if e.texture else Vector2.ZERO
                samples.append([p.x,-p.y,c.r,c.g,c.b,c.a,uv.x,uv.y])
                if i<e.count:
                    p=e.vertices[k+1]
                    c=e.colors[k+1]
                    uv=e.uvs[k+1] if e.texture else Vector2.ZERO
                    samples.append([p.x,-p.y,c.r,c.g,c.b,c.a,uv.x,uv.y])
            row.append(samples)
        rows.append(row)
    FileAccess.open("res://rows.json",FileAccess.WRITE).store_string(JSON.stringify(rows,"",true,true))
    if "--capture" in OS.get_cmdline_user_args():
        await RenderingServer.frame_post_draw
        var img=root.get_texture().get_image()
        img.save_png("res://fx.png")
        actor.particles_enabled=false
        actor.seek(.6)
        await RenderingServer.frame_post_draw
        var empty=root.get_texture().get_image()
        var diff=0
        for y in img.get_height():
            for x in img.get_width():
                if img.get_pixel(x,y)!=empty.get_pixel(x,y): diff+=1
        print("PIXELS ",diff)
    quit()
`)
  run(['--headless','--import'])
  const capture=process.argv.includes('--capture')
  const stdout=run([...(capture?[]:['--headless']),'--script','res://probe.gd','--',...(capture?['--capture']:[])])
  console.log(stdout,temp)
  if(capture)assert.ok(Number(stdout.match(/PIXELS (\d+)/)?.[1])>500)
  verify(JSON.parse(await readFile(join(temp,'rows.json'),'utf8')))
}
