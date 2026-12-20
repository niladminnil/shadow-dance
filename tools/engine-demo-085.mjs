// Export one original CC0 rig through all three production paths for native QA.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdir,readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
import {unzip} from '../src/core/zip.js'

if(!process.argv[2])throw Error('node tools/engine-demo-085.mjs <new-directory>')
const dir=resolve(process.argv[2])
await mkdir(dir)
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const server=spawn(process.execPath,['serve.mjs','.','0','--headless'],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(Error('Server '+code)))
    server.stdout.on('data',b=>{const url=/http:\/\/127\.0\.0\.1:\d+\//.exec(String(b));if(url)ok(url[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--no-proxy-server','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url)
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json')))
  await page.evaluate(async()=>{
    const {exportUnityRig}=await import('/src/core/unity-rig.js')
    const {exportGodotRig}=await import('/src/core/godot-rig.js')
    const {exportGamePack}=await import('/src/core/game-export.js')
    const {Renderer}=await import('/src/render/renderer.js')
    const {particlePreset}=await import('/src/core/particles.js')
    const s=OSSA.state
    s.setAnim('walk')
    const img=document.createElement('canvas')
    img.width=32;img.height=32
    const c=img.getContext('2d')
    c.fillStyle='#32ccff'
    c.beginPath();c.moveTo(16,1);c.lineTo(29,16);c.lineTo(16,31);c.lineTo(3,16);c.fill()
    c.fillStyle='#ffffe1';c.fillRect(11,11,10,10)
    s.assets.images.set('spark',{name:'spark',kind:'image',image:img})
    s.doc.studio={
      inputs:[{name:'wave',value:0,min:0,max:1}],
      transitions:[{from:'walk',to:'wave',input:'wave',op:'>=',threshold:.5,hold:.15,fade:.12}],
      particles:[particlePreset('stars',{name:'spark',image:'spark',originalColor:true,bone:'near-hand',rate:9,size:12,trailWidth:3,trailOpacity:.65})]
    }
    const renderer=new Renderer(document.createElement('canvas'))
    window.exportPack=async name=>{
      const result=await (name==='UnityRig'?exportUnityRig(s):name==='GodotRig'?exportGodotRig(s):exportGamePack(s,renderer))
      const a=document.createElement('a')
      a.href=URL.createObjectURL(result.blob);a.download=name+'.zip';a.click()
      return result.manifest?.clips.map(c=>[c.name,c.count])
    }
  })
  for(const name of ['UnityRig','GodotRig','Baked']){
    const file=join(dir,name+'.zip')
    const [dl,counts]=await Promise.all([page.waitForEvent('download',{timeout:120000}),page.evaluate(n=>window.exportPack(n),name)])
    await dl.saveAs(file)
    const files=await unzip(await readFile(file))
    assert.ok(files['ShadowDance-LICENSE.txt']?.length>30000)
    if(name==='Baked'){
      assert.ok(files['Verify-Unity.ps1']&&files['Godot/verify.gd'])
      console.log(JSON.stringify(counts))
    }else{
      const contract=JSON.parse(new TextDecoder().decode(files['shadow-dance.runtime.json']))
      assert.equal(contract.clips.length,3)
      const data=JSON.parse(new TextDecoder().decode(files[name==='UnityRig'?'Assets/Resources/ShadowDanceRig/rig.json':'Rig/skeleton.json']))
      assert.ok(data.fx&&data.transitions.length===1)
      assert.ok(files[name==='UnityRig'?'Verify-UnityRig.ps1':'QA/verify.gd'])
    }
    console.log(name,Object.keys(files).length,'entries')
  }
  assert.deepEqual(errors,[])
}finally{await browser?.close();server.kill()}
