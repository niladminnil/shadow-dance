// Browser checks use generated geometry and a local Core-shaped test double.
// Set both OSSA_CUBISM_CORE and OSSA_CUBISM_MODEL for an additional real run.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'

const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root=process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'shadow-cubism-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
const core=String.raw`
let isolated=false
try {parent.document.body.dataset.cubism='unsafe'} catch {isolated=true}
if(!isolated) throw new Error('isolation failed')
function rect(x) {return new Float32Array([-1,-1,x,-1,x,1,-1,1])}
function fixture(){
  const parts={ids:['Arm'],opacities:new Float32Array([1])}
  const parameters={count:1,ids:['Angle'],values:[0],minimumValues:[-1],maximumValues:[1],defaultValues:[0]}
  const drawables={count:3,vertexPositions:[rect(0),rect(1),rect(1)],indices:[0,1,2].map(()=>new Uint16Array([0,1,2,0,2,3])),
    vertexUvs:[0,1,2].map(()=>new Float32Array([0,0,1,0,1,1,0,1])),renderOrders:[0,1,2],dynamicFlags:[0,1,1],
    masks:[new Int32Array(),new Int32Array([0]),new Int32Array([0])],opacities:[0,1,1],constantFlags:[0,0,1],textureIndices:[0,0,1]}
  return {parts,parameters,drawables,update(){
    drawables.vertexPositions[0]=rect(parameters.values[0])
    drawables.opacities[1]=parts.opacities[0]
  }}
}
class Moc{ static fromArrayBuffer(b){if(b.byteLength===4)return {}} hasMocConsistency(b){return b.byteLength===4} }
window.Live2DCubismCore={Moc,Model:{fromMoc:fixture},Utils:{hasIsVisibleBit:v=>!!v,hasIsInvertedMaskBit:v=>!!v}}
`
function file(name,data,mimeType='application/json') {
  return {name,buffer:Buffer.isBuffer(data)?data:Buffer.from(typeof data==='string'?data:JSON.stringify(data)),mimeType}
}
let browser
try {
  const url=await new Promise((ok,fail)=>{
    server.once('error',fail)
    server.on('exit',code=>fail(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString());if(site)ok(site[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1400,height:920}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,200))})
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined})
  page.setDefaultTimeout(15000)
  await page.goto(url+'?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(()=>window.OSSA?.state?.doc.bones.length===21)
  const pngs=await page.evaluate(()=>['red','lime'].map(color=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=8
    const g=canvas.getContext('2d')
    g.fillStyle=color;g.fillRect(0,0,8,8)
    return canvas.toDataURL().split(',')[1]
  }))
  const selected=[
    file('rig.model3.json',{Version:3,FileReferences:{Moc:'rig.moc3',Textures:['red.png','green.png'],Motions:{Idle:[{File:'turn.motion3.json'}]},Expressions:[{Name:'smile',File:'smile.exp3.json'}],DisplayInfo:'rig.cdi3.json'}}),
    file('rig.moc3',Buffer.from('mock'),'application/octet-stream'),
    file('green.png',Buffer.from(pngs[1],'base64'),'image/png'),file('red.png',Buffer.from(pngs[0],'base64'),'image/png'),
    file('rig.cdi3.json',{Parameters:[{Id:'Angle',Name:'角度'}]}),
    file('turn.motion3.json',{Version:3,Meta:{Duration:1,Fps:24},Curves:[{Id:'Angle',Target:'Parameter',Segments:[0,0,0,1,.5]}]}),
    file('smile.exp3.json',{Type:'Live2D Expression',Parameters:[{Id:'Angle',Value:.25,Blend:'Add'}]}),
    file('live2dcubismcore.min.js','window.mustNotRun=true','application/javascript'),
  ]
  const panel=page.locator('.sd-cubism')
  const button=name=>panel.getByRole('button',{name,exact:true})
  const open=async()=>{
    await page.locator('[data-menu=studio]').click()
    await page.locator('#ctxmenu').getByText('Live2D',{exact:false}).click()
    await panel.waitFor()
  }
  const close=()=>page.locator('#modal-root [data-close]').click()
  const waitFor=async condition=>{
    await page.waitForFunction(condition,null,{timeout:28000})
    assert.equal(await panel.locator('[role=status]').innerText(),'')
  }
  const render=async()=>{
    await button('运行预览').click()
    await waitFor(()=>document.querySelector('.sd-cubism [role=status]').textContent || document.querySelector('.sd-cubism .sd-readout').textContent.includes('个网格'))
  }
  await open()
  await page.locator('#sd-cubism-files').setInputFiles(selected)
  await waitFor(()=>document.querySelector('.sd-cubism .sd-readout').textContent.includes('rig'))
  assert.equal(await button('运行预览').isDisabled(),true)
  assert.equal(await page.evaluate(()=>!!window.mustNotRun),false)
  await page.locator('#sd-cubism-core').setInputFiles(file('live2dcubismcore.min.js','void 0','application/javascript'))
  await button('运行预览').click()
  await page.waitForFunction(()=>document.querySelector('.sd-cubism [role=status]').textContent.includes('浏览器版'))
  assert.equal(await panel.locator('iframe').count(),0)
  await page.locator('#sd-cubism-core').setInputFiles(file('live2dcubismcore.min.js',core,'application/javascript'))
  await render()
  const preview=await (await panel.locator('iframe').elementHandle()).contentFrame()
  if (!preview) console.error(await panel.innerText(),errors)
  assert.ok(preview)
  const pixel=async x=>preview.evaluate(x=>{
    const gl=document.querySelector('canvas').getContext('webgl2')
    const rgba=new Uint8Array(4)
    gl.readPixels(x,512,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
    return [...rgba]
  },x)
  assert.deepEqual(await pixel(200),[255,0,0,255])
  assert.deepEqual(await pixel(600),[0,255,0,255])
  await button('全部加入').click()
  await waitFor(()=>window.OSSA.state.animName==='turn')
  assert.equal(await page.evaluate(()=>window.OSSA.state.doc.studio.inputs.find(p=>p.name==='Angle').min),-1)
  await panel.getByLabel('叠加表情').selectOption('1')
  await waitFor(()=>+document.querySelector('.sd-cubism [aria-label="Angle"]').value===.25)
  await panel.getByLabel('叠加表情').selectOption('')
  await panel.getByLabel('定位时间').fill('0.5')
  await panel.getByLabel('定位时间').press('Tab')
  await panel.getByLabel('Angle 数值').fill('0.75')
  await panel.getByLabel('Angle 数值').press('Tab')
  await button('写入试摆').click()
  await waitFor(()=>window.OSSA.state.doc.animations.turn.studioInputs.Angle.length===3)
  assert.equal(await page.evaluate(()=>window.OSSA.state.doc.animations.turn.studioInputs.Angle[1].value),.75)
  await preview.waitForFunction(()=>{
    const gl=document.querySelector('canvas').getContext('webgl2'),buf=new Uint8Array(4)
    gl.readPixels(600,512,1,1,gl.RGBA,gl.UNSIGNED_BYTE,buf)
    return buf[0]===255
  })
  const download=async name=>{
    const [d]=await Promise.all([page.waitForEvent('download'),button(name).click()])
    return readFile(await d.path())
  }
  const capture=await download('保存 PNG')
  assert.equal(capture.readUInt32BE(16),1024)
  const edited=JSON.parse(await download('导出动作'))
  assert.deepEqual(edited.Curves[0].Segments,[0,0,0,.5,.75,0,1,.5])
  const previous=await page.evaluate(()=>OSSA.state.assets.images.size)
  await panel.getByText('烘焙到当前动作',{exact:true}).click()
  await panel.getByLabel('帧率').fill('2')
  await panel.getByLabel('尺寸').selectOption('256')
  if (process.env.OSSA_CUBISM_TEST_IMAGE) await page.screenshot({path:process.env.OSSA_CUBISM_TEST_IMAGE})
  await button('新增帧图层').click()
  await waitFor(()=>window.OSSA.state.skel.slotByName.has('Live2D_rig') || document.querySelector('.sd-cubism [role=status]').textContent)
  const baked=await page.evaluate(async()=>{
    const {State}=await import('/src/editor/state.js')
    const {openProjectFile,saveProject}=await import('/src/editor/io.js')
    const {state}=window.OSSA
    const text=(await saveProject(state,{download:false})).text
    const restored=new State()
    await openProjectFile(restored,new Blob([text]))
    restored.setAnim('turn',{time:.5})
    const slot=restored.skel.slotByName.get('Live2D_rig')
    const frame=restored.assets.images.get(slot.attachmentName)
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=256
    const ctx=canvas.getContext('2d')
    ctx.drawImage(frame.image,0,0)
    const sample=[...ctx.getImageData(150,128,1,1).data]
    const keys=restored.doc.animations.turn.slots.Live2D_rig.attachment
    restored.setAnim('smile')
    return {name:slot.name,keys:keys.length,width:frame.width,images:restored.assets.images.size,
      otherAnimation:slot.attachmentName,hasCore:text.includes('Live2DCubismCore'),sample}
  })
  assert.deepEqual(baked,{name:'Live2D_rig',keys:3,width:256,images:previous+3,otherAnimation:null,hasCore:false,sample:[255,0,0,255]})
  await button('撤销').click()
  assert.equal(await page.evaluate(()=>OSSA.state.assets.images.size),previous)
  assert.equal(await page.evaluate(()=>OSSA.state.skel.slotByName.has('Live2D_rig')),false)
  await panel.getByLabel('工程动作').selectOption('smile')
  assert.equal(JSON.parse(await download('导出表情')).Parameters[0].Blend,'Add')
  await button('撤销').click()
  assert.equal(await page.evaluate(()=>window.OSSA.state.doc.animations.turn.studioInputs.Angle.length),2)
  await button('撤销').click()
  assert.equal(await page.evaluate(()=>!!window.OSSA.state.doc.animations.turn),false)
  assert.equal(await page.evaluate(()=>document.body.dataset.cubism),undefined)
  await Promise.all([page.waitForEvent('framedetached',frame=>frame===preview),close()])
  await panel.waitFor({state:'detached'})
  assert.ok(preview.isDetached())
  console.log('PASS Edge sandbox, synthetic Core interface, masks, parameter edits, PNG/JSON, baked layer pixels after native reopen and undo')
  const {OSSA_CUBISM_CORE,OSSA_CUBISM_MODEL}=process.env
  if (OSSA_CUBISM_CORE || OSSA_CUBISM_MODEL) {
    assert.ok(OSSA_CUBISM_CORE && OSSA_CUBISM_MODEL,'Supply both a trusted official Core script and a model folder')
    await open()
    await page.locator('#sd-cubism-folder').setInputFiles(resolve(OSSA_CUBISM_MODEL))
    await page.locator('#sd-cubism-core').setInputFiles(resolve(OSSA_CUBISM_CORE))
    await render()
    const f=await (await panel.locator('iframe').elementHandle()).contentFrame()
    const coverage=await f.evaluate(()=>{
      const gl=document.querySelector('canvas').getContext('webgl2'),rgba=new Uint8Array(1024*1024*4)
      gl.readPixels(0,0,1024,1024,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
      let count=0
      for(let i=3;i<rgba.length;i+=4) if(rgba[i]) count++
      return count
    })
    assert.ok(coverage>32,'Real model rendered empty')
    assert.ok((await panel.locator('.parameter-list input[type=range]').count())>0)
    await close()
    console.log('PASS real Core and local model, nontransparent pixels',coverage)
  }
  assert.deepEqual(errors,[])
} finally {
  await browser?.close()
  server.kill()
}
