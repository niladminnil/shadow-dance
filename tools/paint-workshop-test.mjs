// Edge timing uses identical inputs before/after. --baseline only for pre-workshop checkouts.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const temp=await mkdtemp(join(tmpdir(),'sd-paint-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((done,fail)=>{server.once('exit',fail);server.stdout.on('data',v=>{const m=/http:\/\/127\.0\.0\.1:\d+\//.exec(v.toString());if(m)done(m[0])})})
  browser=await chromium.launch({channel:'msedge',headless:true})
  const p=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)})
  for(const test of ['editor','rotation','brush']){
    await p.goto(url+'tools/slice_'+test+'_test.html')
    await p.waitForFunction(()=>['pass','fail'].includes(document.querySelector('#result')?.dataset.status))
    const result=p.locator('#result')
    assert.equal(await result.getAttribute('data-status'),'pass',await result.textContent())
    console.log(await result.textContent())
  }
  await p.goto(url+'?locale=zh-CN')
  await p.waitForFunction(()=>window.OSSA?.state.doc)
  const stats=await p.evaluate(async()=>{
    const {State}=await import('/src/editor/state.js')
    const {SliceEditor}=await import('/src/editor/slice-editor.js')
    const {Assets}=await import('/src/core/assets.js')
    const {canvasOf}=await import('/src/core/sliceedit.js')
    window.openPaint=(size=1024)=>{
      const assets=new Assets(),image=canvasOf(size,size),ctx=image.getContext('2d')
      ctx.fillStyle='#274568'
      ctx.fillRect(size/4,size/4,size/2,size/2)
      assets.addImage('paper',{image,width:size,height:size})
      const state=new State()
      state.loadDoc({bones:[{name:'root'}],slots:[{name:'s',bone:'root',attachment:'paper'}],
        skins:[{name:'default',attachments:{s:{paper:{type:'region',width:size,height:size}}}}],animations:{}},assets)
      const e=new SliceEditor({state,onApply:s=>state.applySliceSession(s)})
      e.open(state.openSliceSession('s'))
      return e
    }
    const e=openPaint(),s=e.session
    const point=(i,j)=>({x:s.original.x+307+j*6,y:s.original.y+310+i*11,p:(1+j)/25,type:'pen'})
    const values=[]
    for(let i=0;i<35;i++){
      const t=performance.now()
      e.startStroke(point(i,0),e.brush)
      const start=performance.now()
      for(let j=1;j<25;j++)e.moveStroke(point(i,j))
      const draw=performance.now()
      e.finishStroke()
      const end=performance.now()
      if(i>=5)values.push([start-t,draw-start,end-draw,end-t])
    }
    const pixels=s.canvas.getContext('2d').getImageData(0,0,s.canvas.width,s.canvas.height)
    const digest=await crypto.subtle.digest('SHA-256',pixels.data)
    const stats={size:pixels.width,strokes:values.length,sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')}
    for(const [k,i] of Object.entries({start:0,draw:1,end:2,total:3})){
      const sorted=values.map(row=>row[i]).sort((a,b)=>a-b)
      stats[k]=[sorted[14],sorted[28]].map(x=>+x.toFixed(2))
    }
    window.paintPixels=s.canvas.toDataURL()
    e.close()
    e.resizeObserver.disconnect()
    e.root.remove()
    return stats
  })
  if(process.env.PAINT_OUTPUT){
    const data=await p.evaluate(()=>window.paintPixels)
    await (await import('node:fs/promises')).writeFile(process.env.PAINT_OUTPUT,Buffer.from(data.split(',')[1],'base64'))
  }
  console.log(JSON.stringify(stats))
  if(!process.argv.includes('--baseline')){
    const result=await p.evaluate(async temp=>{
      const {canvasOf,beginStroke,endStroke}=await import('/src/core/sliceedit.js')
      const {layer,composePaint}=await import('/src/core/paint-layers.js')
      const {saveProject,openProjectFile}=await import('/src/editor/io.js')
      const {saveSnapshot,readSnapshot}=await import('/src/editor/directory.js')
      const {forkWorkspace,createWorkspace}=await import('/src/headless/workspace.js')
      const e=openPaint(64),s=e.session,state=e.state
      const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
      const draw=(x,y)=>{
        e.startStroke({x:s.original.x+x,y:s.original.y+y,p:1},e.brush)
        e.finishStroke()
      }
      const read=(s,x,y)=>s.canvas.getContext('2d').getImageData(s.original.x+x,s.original.y+y,1,1).data.join()
      const unchanged='39,69,104,255',red='255,0,0,255',clear='0,0,0,0'
      const verify=s=>assert(s.layers.length===3&&s.layers[2].mask&&s.layers[0].locked&&
        read(s,30,30)===unchanged&&read(s,34,28)===red,'paint restore')
      Object.assign(e.brush,{size:12,color:'#ff0000',opacity:1,flow:1,hardness:1})
      s.layers[s.active].alphaLock=true
      draw(8,8)
      assert(read(s,8,8)===clear,'alpha lock')
      beginStroke(s)
      s.layers.push(layer(canvasOf(s.canvas.width,s.canvas.height),'Ink'))
      s.active=2
      endStroke(s)
      s.selection={x:s.original.x+28,y:s.original.y+20,w:10,h:17}
      draw(32,30)
      assert(read(s,26,30)===unchanged&&read(s,35,30)===red,'marquee')
      s.selection=null
      const mask=canvasOf(s.canvas.width,s.canvas.height)
      mask.getContext('2d').fillRect(0,0,mask.width,mask.height)
      s.layers[2].mask=mask
      s.editMask=true
      Object.assign(e.presets.eraser,{size:4,opacity:1,flow:1,hardness:1})
      e.setTool('eraser')
      draw(30,30)
      verify(s)
      e.action('undo')
      assert(read(s,30,30)===red,'mask undo')
      e.action('redo')
      verify(s)
      s.editMask=false
      e.setTool('brush')
      const {paintPsd,readPaintPsd}=await import('/src/core/paint-psd.js')
      const psd=paintPsd(s)
      assert(new DataView(psd.buffer).getInt16(42)===-3,'merged transparency declared')
      const imported=readPaintPsd(s,psd)
      assert(imported[1].alphaLock,'PSD alpha lock')
      const bad=psd.slice()
      const view=new DataView(bad.buffer)
      let channel=44
      for(let i=0;i<3;i++){
        channel+=18+6*view.getUint16(channel+16)+12
        channel+=4+view.getUint32(channel)
      }
      view.setUint16(channel+2,0)
      let rejected=false
      try{readPaintPsd(s,bad)}catch{rejected=true}
      assert(rejected,'truncated row rejected')
      const test={...s,layers:imported,buffer:null,maskBuffer:null}
      composePaint(test)
      assert(test.layers.length===3&&!test.layers[0].visible&&test.layers[2].name==='Ink'&&
        read(test,30,30)===unchanged&&read(test,34,28)===red,'layer PSD alpha')
      window.samplePsd=psd
      draw(87,30)
      verify(s)
      e.action('apply')
      assert(!e.isOpen(),'apply')
      verify(state.openSliceSession('s'))
      state.undo()
      assert(!state.openSliceSession('s').layers,'asset undo')
      state.redo()
      verify(state.openSliceSession('s'))
      const {text}=await saveProject(state,{download:false})
      await openProjectFile(state,new File([text],'test.ossa.json'))
      verify(state.openSliceSession('s'))
      const source=createWorkspace(state,{sliceSession:state.openSliceSession('s')})
      const fork=forkWorkspace(source)
      const origin=fork.context.sliceSession.original
      fork.commands['slice.stroke'].run({points:[[origin.x+54,origin.y+30]],color:'#00ff00',size:6})
      assert(read(source.context.sliceSession,54,30)===clear&&read(fork.context.sliceSession,54,30)!==clear,'dry run')
      const first=await saveSnapshot(state,temp)
      const second=await saveSnapshot(state,temp)
      assert(first.written>2&&second.written===0&&second.reused>=5,'incremental')
      const manifest=await (await fetch('/api/read?path='+encodeURIComponent(second.file))).json()
      const recovered=await readSnapshot(temp,manifest)
      const {loadLocalBundle}=await import('/src/editor/io.js')
      await loadLocalBundle(state,second.file)
      verify(state.openSliceSession('s'))
      assert(recovered.assets.images[0].paint.layers[2].mask instanceof Blob,'mask archive')
      // A viewport stroke on a previously layered slice must not detach its stack.
      const sample=(target,x,y)=>target.canvas.getContext('2d').getImageData(x,y,1,1).data.join()
      state.brush={size:12,color:'#ff0000',opacity:1}
      const quick=state.ensurePaintTarget('s')
      assert(quick&&!quick.error,'quick target')
      state.stampPaint(quick,8,8)
      const quickPath=quick.att.path
      const q1=state.openSliceSession('s')
      assert(q1.layers?.length===4&&q1.layers[2].mask&&q1.layers[0].locked,'quick layer preservation')
      assert(read(q1,8,8)===sample(quick,8,8)&&read(q1,8,8)!==clear,'quick merged pixels')
      const firstMark=read(q1,8,8)
      state.brush.color='#00ff00'
      const next=state.ensurePaintTarget('s')
      assert(next?.att?.path===quickPath,'quick reuse')
      state.stampPaint(next,21,8)
      const pending=saveProject(state,{download:false})
      state.stampPaint(next,14,51)
      const frozen=new (state.constructor)()
      await openProjectFile(frozen,new File([(await pending).text],'frozen.ossa.json'))
      const frozenSlice=frozen.openSliceSession('s')
      assert(read(frozenSlice,14,51)===clear,'save while quick brush is active')
      const q2=state.openSliceSession('s')
      assert(q2.layers.length===4&&read(q2,8,8)===firstMark&&read(q2,21,8)===sample(next,21,8),'quick accumulated')
      state.undo()
      const back=state.openSliceSession('s')
      assert(back.layers.length===4&&read(back,8,8)===firstMark&&read(back,21,8)===clear,'quick undo')
      state.undo()
      verify(state.openSliceSession('s'))
      state.redo()
      state.redo()
      await openProjectFile(state,new File([(await saveProject(state,{download:false})).text],'quick.ossa.json'))
      const q3=state.openSliceSession('s')
      assert(q3.layers.length===4&&q3.layers[2].mask&&read(q3,8,8)===firstMark&&read(q3,21,8)===sample(next,21,8),'quick persisted')
      e.resizeObserver.disconnect()
      e.root.remove()
      return {layers:s.layers.length,first:first.written,reused:second.reused,quickLayers:q3.layers.length}
    },temp.replaceAll('\\','/'))
    if(process.env.PAINT_PSD)await (await import('node:fs/promises')).writeFile(process.env.PAINT_PSD,
      Buffer.from(await p.evaluate(()=>Array.from(window.samplePsd))))
    console.log(JSON.stringify(result))
    const hand=await p.evaluate(()=>{
      const e=openPaint(64),s=e.session
      const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
      const pt=(x,y=32)=>({x:s.original.x+x,y:s.original.y+y,p:1,type:'mouse'})
      const read=(x,y=32)=>s.canvas.getContext('2d').getImageData(s.original.x+x,s.original.y+y,1,1).data
      const stroke=(mode,x,end)=>{
        e.setTool(mode)
        e.startStroke(pt(x),e.brush)
        if(end!==undefined)e.moveStroke(pt(end))
        e.finishStroke()
      }
      Object.assign(e.brush,{size:10,hardness:1,spacing:.1,color:'#ff0000',opacity:1,flow:1})
      stroke('smudge',42,54)
      const smudge=read(52)[3]
      assert(smudge>128,'smudge pulls color across a transparent edge')
      e.action('undo')
      assert(read(52)[3]===0,'smudge undo')
      e.action('redo')
      assert(read(52)[3]===smudge,'smudge redo')
      stroke('blend',30)
      const mixed=read(30)[0]
      assert(mixed>39&&mixed<255,'color mixing')
      stroke('blur',16)
      const blur=read(15)[3]
      assert(blur>0&&blur<255,'blur halo')
      e.paint.action('flip')
      const anchor=e.canvasToStage(pt(32))
      stroke('brush',85)
      assert(Math.abs(e.canvasToStage(pt(32)).x-anchor.x)<.01,'mirror growth anchor')
      e.action('undo')
      assert(Math.abs(e.canvasToStage(pt(32)).x-anchor.x)<.01,'mirror undo anchor')
      while(s.layers.length<24)e.paint.action('add')
      e.paint.action('add')
      assert(!s.redo.length&&s.layers.length===24,'capacity must not create an invalid redo stack')
      e.close()
      e.resizeObserver.disconnect()
      e.root.remove()
      return {smudge,mixed,blur}
    })
    console.log(JSON.stringify(hand))
    const pose=await p.evaluate(async()=>{
      const {loadFromUrl}=await import('/src/editor/io.js')
      const {State}=await import('/src/editor/state.js')
      const {SliceEditor}=await import('/src/editor/slice-editor.js')
      const {characterView}=await import('/src/editor/paint-context.js')
      const {saveProject,openProjectFile}=await import('/src/editor/io.js')
      const s=new State()
      document.querySelector('.slice-mask')?.remove()
      await loadFromUrl(s,'samples/paper-robot/paper-robot.json?studio=1')
      s.setAnim('walk',{time:.6})
      const e=window.paintEditor=new SliceEditor({state:s,onApply:session=>s.applySliceSession(session)})
      const check=(ok,label)=>{if(!ok)throw Error(label)}
      const target=s.openSliceSession('torso')
      check(target.att.type==='mesh','studio mesh')
      const mesh=characterView(s,target)
      const region=s.openSliceSession('head')
      const head=characterView(s,region)
      let worst=0
      for(const [view,sess] of [[mesh,target],[head,region]]){
        const a=sess.original
        for(let x=1;x<10;x++)for(let y=1;y<10;y++){
          const uv={x:a.x+a.w*x/10,y:a.y+a.h*y/10}
          const point=view.toView(uv)
          const q=view.hit(point)
          check(q,'context reverse')
          worst=Math.max(worst,Math.hypot(q.x-uv.x,q.y-uv.y))
        }
      }
      check(worst<1e-6,'context error')
      e.open(target)
      const paint=key=>e.root.querySelector('[data-paint="'+key+'"]').click()
      const tool=key=>e.root.querySelector('[data-tool="'+key+'"]').click()
      const press=(name,pt,{tilt=0,pressure=.8}={})=>{
        const stage=e.canvasToStage(e.paint.view?e.paint.view.toView(pt):pt)
        const r=e.stage.getBoundingClientRect()
        e.display.dispatchEvent(new PointerEvent(name,{clientX:r.x+stage.x,clientY:r.y+stage.y,
          pointerType:'pen',pointerId:2,pressure,tiltX:tilt,bubbles:true,cancelable:true}))
      }
      const point=(x,y)=>({x:target.original.x+x,y:target.original.y+y})
      const rgba=(x,y)=>target.canvas.getContext('2d').getImageData(target.original.x+x,target.original.y+y,1,1).data.join()
      paint('add')
      paint('context')
      check(e.paint.view?.slot==='torso','context on')
      Object.assign(e.brush,{size:18,hardness:1,color:'#de1234',flow:1,opacity:1,pressureSize:false})
      press('pointerdown',point(61,43),{tilt:74})
      press('pointerup',point(61,43))
      check(rgba(61,43)==='222,18,52,255'&&rgba(68,43)==='222,18,52,255'&&rgba(61,50)!=='222,18,52,255','tilt')
      tool('guide')
      press('pointerdown',point(51,43))
      press('pointerup',point(51,43))
      paint('single')
      tool('select')
      press('pointerdown',point(22,20))
      press('pointermove',point(56,51))
      press('pointerup',point(56,51))
      check(target.selection?.w>30,'selection')
      tool('gradient')
      press('pointerdown',point(23,27))
      press('pointermove',point(49,29))
      press('pointerup',point(49,29))
      check(rgba(24,28)!==rgba(49,28),'gradient')
      paint('mask')
      check(target.editMask&&target.layers[target.active].mask,'mask')
      paint('unmask')
      paint('deselect')
      paint('alpha')
      check(target.layers[target.active].alphaLock,'alpha')
      paint('alpha')
      paint('copy')
      paint('down')
      check(target.active===2&&target.layers.length===4,'copy/order')
      paint('remove')
      check(target.layers.length===3,'remove')
      for(const effect of ['smudge','blur','blend']){
        tool(effect)
        press('pointerdown',point(26,25))
        press('pointermove',point(43,40))
        press('pointerup',point(43,40))
      }
      paint('wheel')
      check(e.root.querySelectorAll('.paint-wheel button').length===13,'wheel')
      e.root.querySelector('.paint-wheel button').click()
      e.root.querySelector('[data-preset="6"]').click()
      check(e.brush.tip.mask.length===2304,'texture')
      paint('flip')
      const pos=point(11,18),q=e.stageToCanvas(e.canvasToStage(pos))
      check(Math.abs(q.x-pos.x)<1e-6,'mirror')
      paint('flip')
      paint('add')
      const symmetry=e.root.querySelector('#paint-mirror')
      symmetry.checked=true
      const steady=e.root.querySelector('#paint-steady')
      steady.value=80
      e.root.querySelector('[data-preset="0"]').click()
      Object.assign(e.brush,{size:8,color:'#de1234',hardness:1})
      press('pointerdown',point(20,57))
      press('pointermove',point(40,55))
      check(e.last.x<point(40,55).x,'filtered')
      press('pointerup',point(40,55))
      check(rgba(40,55)==='222,18,52,255'&&rgba(73,55)==='222,18,52,255','end correction and symmetry')
      e.action('apply')
      check(!e.isOpen(),'apply mesh')
      await openProjectFile(s,new File([(await saveProject(s,{download:false})).text],'courier.ossa.json'))
      check(s.openSliceSession('torso').layers.length===4,'atlas reload')
      symmetry.checked=false
      e.open(s.openSliceSession('head'))
      paint('context')
      return {points:162,worst,layers:4,clip:s.animName}
    })
    console.log(JSON.stringify(pose))
    if(process.env.PAINT_CAPTURE)await p.screenshot({path:process.env.PAINT_CAPTURE})
  }
  assert.deepEqual(errors,[])
} finally {await browser?.close(); server.kill()}
