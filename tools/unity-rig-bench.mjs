// The C# measurements exclude the Unity player, GPU and all serialization.
import { readFileSync as read, writeFileSync, mkdtempSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { exportUnityRig } from '../src/core/unity-rig.js'
import { normalizeDoc, cloneDoc } from '../src/core/spine.js'
import { prepareStudioSample } from '../src/core/studio-sample.js'
import { Assets } from '../src/core/assets.js'
import { unzip } from '../src/core/zip.js'

const root = fileURLToPath(new URL('../',import.meta.url))
const base = join(root,'samples/paper-robot/paper-robot.')
const sample = prepareStudioSample(normalizeDoc(JSON.parse(read(base+'json','utf8'))))
const assets = new Assets()
assets.addAtlas(read(base+'atlas','utf8'),{'paper-robot.png':{image:new Blob([read(base+'png')],{type:'image/png'})}})
const csc = join(process.env.WINDIR||'','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const dir = mkdtempSync(join(tmpdir(),'RigBench-'))
const run = (bin,args)=>execFileSync(bin,args,{windowsHide:true,stdio:'inherit'})
const live = cloneDoc(sample)
live.ik = [{ name:'look', bones:['head'], target:'near-hand' }]
live.physics = []
delete live.studio
const dynamics = cloneDoc(live)
dynamics.physics = cloneDoc(sample.physics)
const mixed = cloneDoc(dynamics)
mixed.transform = [{name:'follow',target:'head',bones:['ribbon'],order:1,rotateMix:.46,translateMix:.08,scaleMix:.2,shearMix:.1}]
mixed.animations.walk.transform = {follow:[{time:0,rotateMix:.1,translateMix:.12},{time:.7,rotateMix:.5,translateMix:.06}]}
const masks = cloneDoc(live)
masks.slots.unshift({ name:'mask',bone:'root',attachment:'window' })
masks.skins[0].attachments.mask = {window:{type:'clipping',end:'face',vertexCount:6,
  vertices:[-80,0,80,0,80,130,0,130,0,190,-80,190]}}
masks.slots.find(s=>s.name==='head').dark = '335577'

for (const [label,doc] of [['sample',sample],['ik',live],['ik+clip+dark',masks],['ik+physics',dynamics],['ik+transform+physics',mixed]]) {
  let result
  const ms=[]
  for (let i=0;i<12;i++) {
    const start=performance.now()
    result=await exportUnityRig({doc,assets})
    if (i) ms.push(performance.now()-start)
  }
  const archive=await unzip(new Uint8Array(await result.blob.arrayBuffer()))
  const json=archive['Assets/Resources/ShadowDanceRig/rig.json']
  const rig=JSON.parse(new TextDecoder().decode(json))
  console.log(label,{zip:result.blob.size,json:json.length,medianExportMs:+ms.sort((a,b)=>a-b)[5].toFixed(3),
    corrections:rig.clips.reduce((n,c)=>n+c.corrections.length,0),warnings:result.warnings})
  if (!existsSync(csc)) { console.log('SKIP Motion benchmark requires .NET Framework csc'); continue }
  const src=join(dir,'ShadowDanceMotion.cs'),exe=join(dir,'bench.exe'),data=join(dir,'rig.json')
  if (!existsSync(exe)) {
    writeFileSync(src,archive['Assets/ShadowDanceMotion.cs'])
    run(csc,['/nologo','/optimize+','/r:System.Web.Extensions.dll','/out:'+exe,src,join(root,'tools/unity-rig-bench.cs')])
  }
  writeFileSync(data,json)
  run(exe,[data])
}
