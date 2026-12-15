// Optional integration run. Provide Playwright through NODE_PATH or OSSA_PLAYWRIGHT.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const { chromium }=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root=resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'shadow-studio-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString()); if(site)ok(site[0])})
  })
  console.log('Server started')
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server'],timeout:20000})
  console.log('Edge started')
  const page=await browser.newPage({viewport:{width:1440,height:940}})
  const errors=[]
  page.on('response',r=>{if (r.status()>=400 && !r.url().includes('digest=1') && !r.url().endsWith('favicon.ico'))console.log('HTTP',r.status(),r.url().slice(0,120))})
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('dialog',dialog=>dialog.accept())
  page.setDefaultTimeout(10000)

  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=2')))
  const log=process.env.OSSA_TEST_LOG
  const result=await page.evaluate(async log=>{
    const {state:s}=OSSA
    const {sceneExport}=await import('/src/ui/studio-scenes.js')
    const {Renderer}=await import('/src/render/renderer.js')
    const {State}=await import('/src/editor/state.js')
    const {Assets}=await import('/src/core/assets.js')
    const {validateDoc}=await import('/src/core/validate.js')
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {saveSnapshot}=await import('/src/editor/directory.js')
    const {mix,wav,envelope}=await import('/src/core/mixer.js')
    const {Cloth}=await import('/src/core/shot-art.js')
    const {unzip}=await import('/src/core/zip.js')
    const {text}=await saveProject(s,{download:false})
    const other=new State()
    await openProjectFile(other,new Blob([text]))
    const data=other.doc.studio
    const r=new Renderer(document.createElement('canvas'))
    const cloth=new Cloth(data.shots[0].nodes[1],t=>({x:Math.sin(t)*10,y:231}))
    const capture=t=>JSON.stringify(cloth.sample(t))
    const one=capture(1.5), two=capture(2.2)
    capture(.35)
    const repeat=one!==two && capture(1.5)===one
    const {buffer,peak}=await mix(data)
    const lip=envelope(buffer.getChannelData(0),48000,{start:0,trim:0,length:1.6,volume:1},{min:0,max:1})
    const present=lip.some(k=>k.value>.1)
    const isolated=await mix({...data,audioTracks:data.audioTracks.map((t,i)=>({...t,muted:i===0}))})
    const muted=!isolated.buffer.getChannelData(0).slice(0,48000).some(x=>x!==0)
    const rig=new State(),assets=new Assets()
    const img=document.createElement('canvas')
    img.width=img.height=4
    img.getContext('2d').fillRect(0,0,4,4)
    assets.addImage('art',{image:img,width:4,height:4})
    const alphas=[]
    for(const inverse of [false,true]) {
      const slots=[{name:'mask',attachment:'mask',bone:'root'},{name:'art',attachment:'art',bone:'root'}]
      rig.loadDoc({bones:[{name:'root'}],slots,skins:[{name:'default',attachments:{
        mask:{mask:{type:'clipping',inverse,vertexCount:4,vertices:[-16,-16,16,-16,16,16,-16,16],end:'art'}},
        art:{art:{type:'region',width:60,height:60}}}}],animations:{}},assets)
      r.begin({x:0,y:0,zoom:1},{w:64,h:64},[0,0,0,0])
      r.drawSkeleton(rig.skel,assets)
      for(const x of [32,8]){
        const p=new Uint8Array(4)
        r.gl.readPixels(x,32,1,1,r.gl.RGBA,r.gl.UNSIGNED_BYTE,p)
        alphas.push(p[3])
      }
    }
    if(!log){data.fps=2;data.width=480}
    const out=await sceneExport(other,r)
    const movie=await sceneExport(other,r,true)
    const video=document.createElement('video')
    video.muted=true
    const wait=event=>new Promise((done,fail)=>{
      video.addEventListener(event,done,{once:true})
      video.onerror=()=>fail(new Error(video.error.message))
      setTimeout(()=>fail(new Error('WebM '+event+' timeout')),12000)
    })
    let ready=wait('loadeddata')
    video.src=URL.createObjectURL(movie.blob)
    await ready
    if(Math.abs(video.duration-4.7)>.03 || video.videoWidth!==data.width)throw new Error('WebM metadata')
    ready=wait('seeked')
    video.currentTime=3.15
    await ready
    await video.play()
    await new Promise(r=>setTimeout(r,400))
    video.pause()
    const audio=await new OfflineAudioContext(2,1,48000).decodeAudioData(await movie.blob.arrayBuffer())
    if(!audio.getChannelData(0).some(v=>Math.abs(v)>.04) || video.currentTime<=3.15 || Math.abs(audio.duration-video.duration)>.021)throw new Error('WebM audio or playback issue · '+audio.duration)
    URL.revokeObjectURL(video.src)
    const entries=await unzip(await out.blob.arrayBuffer())
    const wavData=entries['mix.wav']
    const bit=await createImageBitmap(new Blob([entries['frames/00000.png']]))
    const inspect=document.createElement('canvas')
    inspect.width=bit.width;inspect.height=bit.height
    const gc=inspect.getContext('2d')
    gc.drawImage(bit,0,0)
    const sky=gc.getImageData(1,1,1,1).data[3]
    if(log){
      const files=[out.blob,new Blob([text]),new Blob([entries['frames/00010.png']]),new Blob([wavData]),movie.blob]
      window.getDemo=i=>{const a=document.createElement('a');a.download='demo';a.href=URL.createObjectURL(files[i]);a.click()}
    }
    return {repeat,peak,present,muted,alphas,sky,webmSeconds:video.duration,decodedAudio:audio.duration,errors:validateDoc(other.doc,{assets:other.assets}).errors,
      wave:wavData?.length===wav(buffer).length,frames:Object.keys(entries).filter(k=>k.endsWith('.png')).length}
  },!!log)
  console.log(JSON.stringify(result))
  assert.deepEqual(result.errors,[])
  assert.deepEqual(result.alphas,[255,0,0,255])
  assert.ok(result.repeat && result.peak>.01 && result.present && result.muted && result.wave && result.sky===255)
  assert.equal(result.frames,log?113:10)
  if(log)for(const [i,name] of ['夜班信使-镜头和混音.zip','夜班信使.ossa.json','夜班信使.png','夜班信使.wav','夜班信使.webm'].entries()){
    const [d]=await Promise.all([page.waitForEvent('download'),page.evaluate(i=>getDemo(i),i)])
    await d.saveAs(join(log,name))
  }
  const close=()=>page.locator('#modal-root [data-close]').click()
  const studio=page.locator('.sd-studio')
  const button=name=>studio.getByRole('button',{name,exact:true}).first()
  await page.evaluate(()=>OSSA.studio.open('镜头与合成'))
  await page.waitForFunction(()=>document.querySelector('.sd-readout')?.textContent.includes('Delivery'))
  const graph=studio.locator('.sd-graph')
  const node=name=>graph.locator('.sd-node').filter({hasText:name}).first()
  const grip=node('Night').locator('.sd-grip')
  await grip.scrollIntoViewIfNeeded()
  const pos=await grip.boundingBox()
  await page.mouse.move(pos.x+12,pos.y+8)
  await page.mouse.down()
  await page.mouse.move(pos.x+25,pos.y+13,{steps:4})
  await page.mouse.up()
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.shots[0].nodes[0].layout.x),31)
  await node('Night').locator('.sd-out').dragTo(node('Background').locator('.sd-in.b'))
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.shots[0].nodes[2].b),'Night')
  await button('撤销').click()
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.shots[0].nodes[2].b),'Flag')
  await studio.getByLabel('节点类型').selectOption('vector')
  const pen=studio.locator('.sd-drawing')
  await pen.scrollIntoViewIfNeeded()
  const rect=await pen.boundingBox()
  await page.mouse.move(rect.x+40,rect.y+50)
  await page.mouse.down()
  await page.mouse.move(rect.x+140,rect.y+85,{steps:12})
  await page.mouse.up()
  await button('保存节点').click()
  assert.ok(await page.evaluate(()=>OSSA.state.doc.studio.shots[0].nodes.at(-1).cels[0].lines[0].points.length>4))
  await close()
  await page.evaluate(()=>OSSA.studio.open('多轨混音'))
  await button('编辑').click()
  await button('生成开合关键帧').click()
  await page.waitForFunction(()=>OSSA.state.doc.animations[OSSA.state.animName].studioInputs.ParamAngleZ.length>20)
  await close()
  await page.keyboard.press('Control+Alt+s')
  await button('保存新版本').click()
  await studio.getByText('已保存',{exact:false}).waitFor()
  await close()
  assert.deepEqual(errors,[])
  console.log('PASS node wiring, undo, vector ink, cloth seek, stereo mix, mouth keys, WebGL inverse clipping and folder save')
} finally {await browser?.close();server.kill()}
