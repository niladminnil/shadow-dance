// Compare local data size and engine update time. No GPU drawing in this probe.
import {createEmptyDoc} from '../src/core/spine.js'
import {exportGodotRig} from '../src/core/godot-rig.js'
import {unzip} from '../src/core/zip.js'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

export function stack(version) {
  const modern=version.startsWith('4.3'), doc=createEmptyDoc()
  doc.skeleton.spine=version
  doc.bones.push({name:'arm',parent:'root',length:50,scaleX:modern?1.14:1,scaleY:modern?.93:1},
    {name:'hand',parent:'arm',x:50,length:40},{name:'goal',parent:'root',x:61,y:26},
    {name:'wrist',parent:'hand',x:39,y:2,length:9},{name:'watch',parent:'root',x:12,y:34,length:17},
    {name:'pendant',parent:'watch',x:10,y:1,length:8})
  doc.ik=[{name:'reach',target:'goal',bones:['arm','hand'],order:0},{name:'aim',target:'wrist',bones:['watch'],order:2}]
  doc.transform=[{name:'follow',target:'goal',bones:['wrist'],order:1,rotation:3,x:4,y:-3,scaleX:.1,scaleY:.2,shearY:-8}]
  if (modern) doc.transform.push({name:'map',order:3,target:'wrist',bones:['pendant'],localTarget:true,
    properties:{rotate:{to:{rotate:{scale:.24}}},x:{to:{y:{scale:.1,offset:1}}},shearY:{to:{scaleX:{scale:.005,offset:1}}}}})
  doc.physics=[
    {name:'strap',bone:'watch',x:.25,y:.3,inertia:.4,strength:80,rotate:.12,damping:.88,fps:30,mix:.6,wind:.25},
    {name:'swing',bone:'pendant',x:.3,y:.24,inertia:.3,strength:43,gravity:.23,rotate:.1,shearX:.2,scaleX:.2,scaleY:'volume',windGlobal:true,damping:.95,fps:47}
  ]
  doc.animations.move={bones:{
    goal:{translate:[{time:0,x:0,y:0},{time:.61,x:-7,y:16,curve:[.2,0,.3,1]},{time:1,x:12,y:6}],
      rotate:[{time:0,angle:25},{time:1,angle:42}]},
    root:{translate:[{time:0,x:0,y:0},{time:1,x:40,y:-10}]}
  },ik:{reach:[{time:0,mix:.74,bendPositive:false},{time:.36,mix:1,bendPositive:true,softness:modern?3:0}],
        aim:[{time:0,mix:.21},{time:.99,mix:.4}]},
    transform:{follow:[{time:.1,mixX:.1,mixY:.23,mixRotate:.3,mixShearY:.1},{time:.8,mixX:.2,mixY:.42,mixRotate:.1,mixShearY:.23}]},
    physics:{'':{wind:[{time:0,value:1},{time:.64,value:-2}]},swing:{reset:[{time:.78}],mix:[{time:.24,value:1},{time:.98,value:.56}]}}}
  return doc
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const engine=process.argv[2]
  for(const version of ['4.2.0','4.3.13']) {
    const doc=stack(version),ms=[]
    let pack
    for(let i=0;i<12;i++) {
      const t=performance.now()
      pack=await exportGodotRig({doc})
      if(i) ms.push(performance.now()-t)
    }
    const files=await unzip(new Uint8Array(await pack.blob.arrayBuffer()))
    const bytes=files['Rig/skeleton.json'],data=JSON.parse(new TextDecoder().decode(bytes))
    console.log(JSON.stringify({version,mode:data.constraints.mode,bytes:bytes.length,exportMedianMs:ms.sort((a,b)=>a-b)[5]}))
    if (!engine) continue
    const dir=mkdtempSync(join(tmpdir(),'sd-mixed-'))
    for (const [name,content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir,name)),{recursive:true})
      writeFileSync(join(dir,name),content)
    }
    writeFileSync(join(dir,'bench.gd'),`extends SceneTree
const Player = preload("res://Rig/player.gd")
func _initialize() -> void:
    call_deferred("test")
func test() -> void:
    var a := Player.new()
    a.paused = true
    root.add_child(a)
    var times := []
    for i in 660:
        var t := Time.get_ticks_usec()
        a.advance(1.0/60)
        if i >= 60: times.append(Time.get_ticks_usec()-t)
    times.sort()
    print("Advance n=600 us p50=",times[300]," p95=",times[570])
    quit(0)
`)
    for (const args of [['--import'],['--script','res://bench.gd']]) {
      const p=spawnSync(engine,['--headless','--path',dir,'--quit-after','10',...args],{timeout:30000,encoding:'utf8',windowsHide:true})
      assert.equal(p.status,0,p.stdout+p.stderr)
      assert.doesNotMatch(p.stderr,/ERROR:/,p.stdout+p.stderr)
      if (args[0]==='--script') console.log(p.stdout.trim())
    }
  }
}
