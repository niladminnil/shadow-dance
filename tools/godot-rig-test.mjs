// node tools/godot-rig-test.mjs <output folder> [Godot executable] [--capture]
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Assets } from '../src/core/assets.js'
import { normalizeDoc } from '../src/core/spine.js'
import { prepareStudioSample } from '../src/core/studio-sample.js'
import { exportGodotRig } from '../src/core/godot-rig.js'
import { unzip } from '../src/core/zip.js'

const [, , folder, engine] = process.argv
if (!folder) throw new Error('Expected output directory, optional Godot path and --capture')
const output = resolve(folder)
const project = join(output,'project')
await mkdir(project,{recursive:true})
const file = suffix => new URL('../samples/paper-robot/paper-robot.'+suffix,import.meta.url)
const doc = prepareStudioSample(normalizeDoc(JSON.parse(await readFile(file('json'),'utf8'))))
const image = new Uint8Array(await readFile(file('png')))
const assets = new Assets()
assets.addAtlas(await readFile(file('atlas'),'utf8'),{'paper-robot.png':{image,width:512,height:276}})
const state = {doc,assets,skel:{skinLayers:['costume']},projectName:'纸盒信使',animName:'walk'}
const before = JSON.stringify(doc)
const {blob,name} = await exportGodotRig(state,{encode:x=>x})
assert.equal(JSON.stringify(doc),before)
const archive = new Uint8Array(await blob.arrayBuffer())
const files = await unzip(archive)
assert.deepEqual(files['Rig/texture_0.png'],image)
assert.equal(Object.keys(files).filter(x=>x.endsWith('.png')).length,1)
const data = JSON.parse(new TextDecoder().decode(files['Rig/skeleton.json']))
assert.equal(data.initial_skin,'costume')
assert.equal(data.skins.length,3)
assert.equal(data.clips.length,3)
assert(data.attachments.some(a=>a.kind==='mesh'))
assert(data.clips.find(c=>c.name==='walk').events.some(e=>e.stringValue==='left'))
await writeFile(join(output,name),archive)
for (const [path,bytes] of Object.entries(files)) {
  const dest = join(project,path)
  await mkdir(dirname(dest),{recursive:true})
  await writeFile(dest,bytes)
}
console.log('Godot rig export',name,blob.size,'bytes',data.bones.length,'bones',data.tracks.length,'shared tracks')
if (engine) {
  const launch = (...args) => {
    const run = spawnSync(engine,['--path',project,...args],{timeout:120000,encoding:'utf8',windowsHide:true})
    if (run.error) throw run.error
    console.log(run.stdout)
    if (run.stderr) console.error(run.stderr.slice(0,3500))
    assert.equal(run.status,0)
    assert.doesNotMatch(run.stderr,/ERROR:/)
  }
  const test = async render => {
    const path = join(output,render?'render.json':'logic.json')
    launch(...(render?[]:['--headless']),'--script','res://QA/verify.gd','--','--result='+path,...(render?['--capture']:[]))
    const report = JSON.parse(await readFile(path,'utf8'))
    assert(report.ok)
    assert.equal(report.poses,27)
    assert(report.mesh_probes>=18 && report.events>=12 && report.max_delta<0.002)
    if (render) {
      assert.equal(report.captures.length,27)
      assert(report.captures.every(c=>c.alpha_samples>500))
      const middle = report.captures.filter(c=>c.clip==='walk' && c.time>0 && c.time<1.2)
      assert.equal(new Set(middle.map(c=>c.rgba_sha256)).size,3)
    }
  }
  launch('--headless','--import')
  launch('--headless','--quit-after','4')
  await test(false)
  if (process.argv.includes('--capture')) await test(true)
}
