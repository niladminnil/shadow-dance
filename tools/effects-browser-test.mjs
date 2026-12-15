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
  const page=await browser.newPage({viewport:{width:1550,height:1020}})
  const errors=[]
  page.on('response',r=>{if (r.status()>=400 && !r.url().includes('digest=1') && !r.url().endsWith('favicon.ico'))console.log('HTTP',r.status(),r.url().slice(0,120))})
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('dialog',dialog=>dialog.accept())
  page.setDefaultTimeout(10000)

  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=2')))
  const log=process.env.OSSA_EFFECTS_DEMO
  page.on('console',m=>{if(m.text().startsWith('QA '))console.log(m.text())})

  const view=page.locator('#viewport')
  await page.evaluate(()=>{
    const {state:s,viewport:v}=OSSA
    s.selectBone('torso');s.emit('sel');v.draw()
  })
  const dirty=await page.evaluate(()=>OSSA.state.dirty)
  for(const [tone,label] of [['lilac','藤紫'],['mint','薄荷'],['sky','晴蓝']]){
    await page.locator('#bone-display').click()
    await page.locator('[data-tone="'+tone+'"]').click()
    if(tone==='sky'){
      await page.locator('.sd-bone-panel [name=links]').check()
      if(log)await page.screenshot({path:join(log,'骨骼外观设置.png')})
    }
    await page.keyboard.press('Escape')
    await page.mouse.move(10,10)
    assert.equal(await page.evaluate(()=>OSSA.state.view.boneDisplay.tone),tone)
    if(log)await view.screenshot({path:join(log,'骨骼-'+label+'.png')})
  }
  assert.equal(await page.evaluate(()=>OSSA.state.dirty),dirty)
  assert.equal(await page.evaluate(()=>{
    const {viewport:v,state:s}=OSSA
    s.view.cleanPreview=true
    const hidden=v.visibleBoneGeometry().length
    s.view.cleanPreview=false
    s.selectBone('root')
    const root=v.visibleBoneGeometry().find(p=>p.selected)
    const name=v.pickBone(root.head.x,root.head.y-3,true)?.name
    return !hidden&&name!=='root'&&!!name
  }),true)
  await page.reload()
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.equal(await page.evaluate(()=>OSSA.state.view.boneDisplay.links),true)
  const contours=await page.evaluate(async()=>{
    const {paintBone,boneDisplay}=await import('/src/editor/bone-display.js')
    const c=document.createElement('canvas');c.width=160;c.height=48
    const g=c.getContext('2d')
    const widths=x=>Array.from(g.getImageData(x,0,1,48).data).filter((v,i)=>i%4===3&&v>100).length
    const samples=[]
    for(const role of ['passive','hover','selected']) {
      g.clearRect(0,0,160,48)
      paintBone(g,{head:{x:24,y:24},tail:{x:144,y:24},length:120},role,boneDisplay({scale:1.5}))
      samples.push([15,24,68,100,134,144,147].map(widths))
    }
    return samples
  })
  for(const [back,base,mid,lower,end,tip,after] of contours) {
    assert.ok(back>0 && back<base && base>mid && mid>lower && lower>end && end>=tip && !after,JSON.stringify(contours))
  }
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json?studio=3')))
  await page.evaluate(()=>{
    OSSA.state.setAnim(null)
    OSSA.state.selectBone('near-upper-arm')
  })
  await page.locator('#toolbar [data-tool=bone]').click()
  const bounds=await page.locator('#overlay').boundingBox()
  await page.mouse.move(bounds.x+64,bounds.y+160)
  await page.mouse.down()
  await page.mouse.move(bounds.x+170,bounds.y+95,{steps:4})
  assert.equal(await page.evaluate(()=>OSSA.viewport.drag?.type),'createbone')
  await page.mouse.up()
  const created=await page.evaluate(()=>{
    const {state:s,viewport:v}=OSSA
    const shape=v.visibleBoneGeometry().find(e=>e.selected)
    const result=[shape.head.x,shape.head.y,shape.tail.x,shape.tail.y].map(Math.round)
    s.undo()
    return [result,s.doc.bones.length]
  })
  assert.deepEqual(created,[[64,160,170,95],21])
  await page.locator('#toolbar [data-tool=select]').click()
  await page.evaluate(()=>{const {state:s,studio}=OSSA;s.setAnim('walk');s.setTime(.45);studio.open('粒子特效')})
  const pane=page.locator('.sd-studio')
  await page.waitForFunction(()=>document.querySelector('.sd-tools .sd-readout')?.textContent.includes('粒子'))
  await page.locator('.sd-studio aside input[type=range]').evaluate(e=>{e.value=.48;e.dispatchEvent(new Event('input'))})
  await page.waitForTimeout(200)
  if(log)await page.locator('.modal').screenshot({path:join(log,'粒子面板.png')})
  await pane.locator('[data-preset=snow]').click()
  const canvas=pane.locator('aside > canvas')
  const rect=await canvas.boundingBox()
  await page.mouse.move(rect.x+130,rect.y+48)
  await page.mouse.down()
  await page.mouse.move(rect.x+200,rect.y+75,{steps:4})
  await page.mouse.up()
  const x=Number(await pane.locator('[data-fx=x]').inputValue())
  await pane.locator('[data-fx=seed]').fill('7027')
  await pane.locator('[data-action=save]').click()
  const read=()=>page.evaluate(()=>OSSA.state.doc.studio.particles.at(-1))
  assert.equal((await read()).seed,7027)
  assert.equal((await read()).x,x)
  await pane.getByRole('button',{name:'撤销',exact:true}).click()
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.particles.length),4)
  await pane.getByRole('button',{name:'重做',exact:true}).click()
  assert.equal((await read()).shape,'flake')
  await pane.getByRole('button',{name:'撤销',exact:true}).click()
  await page.keyboard.press('Escape')
  await page.evaluate(()=>{OSSA.state.setTime(.3);OSSA.studio.open('姿势库')})
  await pane.getByRole('button',{name:'记录当前帧'}).click()
  await page.locator('.sd-studio aside input[type=range]').first().evaluate(e=>{e.value=.87;e.dispatchEvent(new Event('input'))})
  await page.waitForTimeout(200)
  await pane.getByRole('button',{name:'应用并写入关键帧'}).click()
  assert.equal(await page.evaluate(()=>OSSA.state.time),.87)
  await pane.getByRole('button',{name:'撤销',exact:true}).click()
  await pane.getByRole('button',{name:'撤销',exact:true}).click()
  await page.keyboard.press('Escape')
  const result=await page.evaluate(async demo=>{
    const {state:s}=OSSA
    const {Renderer}=await import('/src/render/renderer.js')
    const {exportInteractive}=await import('/src/ui/interactive-export.js')
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {State}=await import('/src/editor/state.js')
    const {exportGamePack}=await import('/src/core/game-export.js')
    const {validateDoc}=await import('/src/core/validate.js')
    const {sceneExport}=await import('/src/ui/studio-scenes.js')
    const {Compositor}=await import('/src/core/composition.js')
    s.setTime(.48)
    const {text}=await saveProject(s,{download:false})
    const other=new State()
    await openProjectFile(other,new Blob([text]))
    const r=new Renderer(document.createElement('canvas'))
    function frame(state,time,particles){
      state.setAnim('walk');state.setTime(time)
      r.begin({x:0,y:135,zoom:1.4},{w:640,h:480},[0,0,0,0])
      r.drawSkeleton(state.skel,state.assets,{particles})
      return r.canvas.toDataURL()
    }
    const original=frame(s,.48)
    const count=r.stats.particles
    const empty=frame(s,.48,[])
    frame(s,.9)
    const same=original===frame(s,.48)&&original===frame(other,.48)
    const previous=s.time
    const baked=await exportGamePack(s,r,demo?{onProgress:f=>{if(Math.round(f*100)%20===0)console.log('QA baked '+Math.round(f*100)+'%')}}:{animations:['walk'],fps:4})
    const html=await exportInteractive(s)
    const files=[html.blob]
    let video
    if(demo){
      const poster=document.createElement('canvas');poster.width=960;poster.height=540
      new Compositor(s,r).frame(s.doc.studio.shots,.48,poster)
      const movie=await sceneExport(s,r,true,(i,count)=>{if(i%25===0)console.log('QA movie '+i+'/'+count)})
      const v=document.createElement('video')
      v.muted=true
      const wait=event=>new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error('WebM '+event+' timeout')),20000)
        v.addEventListener(event,()=>{clearTimeout(timer);ok()},{once:true})
        v.onerror=()=>fail(Error('WebM '+v.error.message))
      })
      let ready=wait('loadeddata')
      v.src=URL.createObjectURL(movie.blob)
      await ready
      ready=wait('seeked')
      v.currentTime=3.4
      await ready
      const audio=await new OfflineAudioContext(2,1,48000).decodeAudioData(await movie.blob.arrayBuffer())
      video={duration:v.duration,w:v.videoWidth,h:v.videoHeight,audio:audio.duration}
      URL.revokeObjectURL(v.src)
      files.push(new Blob([text]),movie.blob,baked.blob,await new Promise(resolve=>poster.toBlob(resolve)))
    }
    window.take=i=>{const a=document.createElement('a');a.download='demo';a.href=URL.createObjectURL(files[i]);a.click()}
    return {count,same,different:original!==empty,ok:s.time===previous,video,errors:validateDoc(s.doc,{assets:s.assets}).errors,frames:baked.manifest.clips.reduce((n,c)=>n+c.count,0)}
  },!!log)
  console.log(JSON.stringify(result))
  assert.ok(result.same&&result.different&&result.ok&&result.count>0&&result.frames>=6)
  assert.deepEqual(result.errors,[])
  if(log)assert.ok(result.video.duration>4.6&&result.video.audio>4.6&&result.video.w===960)
  for(const [i,ext] of (log?['html','ossa.json','webm','zip','png']:['html']).entries()){
    const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(i=>take(i),i)])
    const path=join(log||temp,i===3?'星火信使-烘焙播放包.zip':'星火信使.'+ext)
    await download.saveAs(path)
    if(!i){
      const standalone=await browser.newPage()
      standalone.on('pageerror',e=>errors.push(e.message))
      await standalone.goto((await import('node:url')).pathToFileURL(path).href)
      await standalone.waitForFunction(()=>document.querySelector('#notice').hidden)
      await standalone.close()
    }
  }
  assert.deepEqual(errors,[])
  console.log('PASS bone styles, picking, particle UI, undo/redo, pose keys, WebGL seek, bake and standalone HTML')
} finally {await browser?.close();server.kill()}
