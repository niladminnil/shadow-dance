// Self-contained PSD import, automated rig and synchronous WebGL readback.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const temp=await mkdtemp(join(tmpdir(),'sd-production-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((done,fail)=>{server.once('exit',fail);server.stdout.on('data',v=>{const m=/http:\/\/127\.0\.0\.1:\d+\//.exec(v.toString());if(m)done(m[0])})})
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(url+'?locale=zh-CN')
  await p.waitForFunction(()=>window.OSSA?.state.doc)
  const report=await p.evaluate(async baseline=>{
    const {state:s,renderer:r}=window.OSSA
    const {importPsd,buildDocFromPsd}=await import('/src/editor/io.js')
    const {encodePsd}=await import('/src/core/psdwrite.js')
    const {makeCommands}=await import('/src/headless/commands.js')
    const layers=Array.from({length:64},(_,i)=>{
      const w=i%2?56:14,h=i%2?14:56,rgba=new Uint8Array(w*h*4)
      for(let j=0;j<w*h;j++) rgba.set([50+i,20+j%w*4,20+Math.floor(j/w)*4,255],4*j)
      return {name:'layer'+i,x:(i%8)*64,y:Math.floor(i/8)*64,w,h,rgba}
    })
    const bytes=encodePsd({width:512,height:512,layers})
    const start=performance.now()
    await importPsd(s,bytes.buffer,'rig-check',r)
    const gl=r.gl,debug=gl.getExtension('WEBGL_debug_renderer_info')
    const result={layers:s.doc.slots.length,bones:s.doc.bones.length,importMs:performance.now()-start,
      device:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null}
    function frame() {
      r.begin({x:0,y:0,zoom:1},{w:512,h:512},[0,0,0,0])
      r.drawSkeleton(s.skel,s.assets,{showImages:true})
      r.flush()
      const pixels=new Uint8Array(512*512*4)
      gl.readPixels(0,0,512,512,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      return pixels
    }
    const before=frame()
    result.opaque=before.filter((c,i)=>i%4===3 && c===255).length
    const times=[]
    for(let i=-8;i<60;i++) {
      const t=performance.now()
      frame()
      if (i>=0) times.push(performance.now()-t)
    }
    times.sort((a,b)=>a-b)
    result.readback={p50ms:times[29],p95ms:times[56],fps:60000/times.reduce((a,b)=>a+b)}
    result.heapMiB=performance.memory?.usedJSHeapSize/1048576
    if(baseline) return result
    const {Assets}=await import('/src/core/assets.js')
    const repeated=buildDocFromPsd({width:8,height:8,layers:['L','R'].map((side,i)=>({
      name:'hand'+i,groups:[side,'arm'],width:2,height:2,visible:true,x:i*4,y:1,rgba:new Uint8Array(16)}))},'groups',new Assets())
    result.parents=repeated.doc.slots.map(slot=>slot.bone)
    const t=performance.now()
    result.rig=await makeCommands(s)['rig.layers'].run({})
    result.rigMs=performance.now()-t
    const after=frame()
    result.delta=after.reduce((max,v,i)=>Math.max(max,Math.abs(v-before[i])),0)
    s.undo()
    result.undo=s.doc.bones.length
    s.redo()
    result.redo=s.doc.bones.length
    const {exportSkel}=await import('/src/core/skel-write.js')
    result.bytes=exportSkel(s.doc).length
    s.undo()
    document.querySelector('[data-menu="anim"]').click()
    Array.from(document.querySelectorAll('#ctxmenu button')).find(b=>b.textContent.includes('图层自动绑骨')).click()
    document.querySelector('#rig-type').value='rigid'
    Array.from(document.querySelectorAll('#modal-root button')).find(b=>b.textContent==='生成骨骼与权重').click()
    result.rigid=s.doc.bones.length
    const {wav}=await import('/src/core/mixer.js')
    const {State}=await import('/src/editor/state.js')
    const audio=new OfflineAudioContext(2,48000,48000).createBuffer(2,48000,48000)
    const data=audio.getChannelData(1)
    for(let i=12000;i<36000;i++) data[i]=Math.sin(i*(i<24000?.03:1.1))*.4
    const url=await new Promise(resolve=>{
      const r=new FileReader()
      r.onload=()=>resolve(r.result)
      r.readAsDataURL(new Blob([wav(audio)],{type:'audio/wav'}))
    })
    const face=new State()
    face.loadDoc({bones:[{name:'root'}],slots:[{name:'mouth',bone:'root',attachment:'closed'}],
      skins:[{name:'default',attachments:{mouth:{closed:{},open:{},teeth:{}}}}],
      studio:{audioTracks:[{name:'voice',start:.5,trim:0,length:1,volume:1,pan:0,fadeIn:0,fadeOut:0,asset:{duration:1,url}}]},
      animations:{talk:{slots:{mouth:{attachment:[{time:3,name:'open'}]}}}}})
    const cmd=makeCommands(face)['audio.mouth'], args={slot:'mouth',track:0,closed:'closed',open:'open',teeth:'teeth'}
    await cmd.run(args)
    const track=()=>face.doc.animations.talk.slots.mouth.attachment
    result.mouth=track().map(k=>k.name)
    try {await cmd.run(args)} catch(e) {result.rejected=e.message.includes('already exist')}
    face.undo()
    result.left=track().length
    return result
  },process.argv.includes('--baseline'))
  console.log(JSON.stringify(report))
  assert.equal(report.layers,64)
  assert.equal(report.bones,1)
  assert.ok(report.opaque>45000)
  if (!process.argv.includes('--baseline')) {
    assert.equal(report.rig.layers,64)
    assert.deepEqual(report.parents,['arm','arm_2'])
    assert.equal(report.rigid,65)
    assert.deepEqual(report.mouth,['closed','open','teeth','closed','closed','open'])
    assert.ok(report.rejected && report.left===1)
    assert.equal(report.undo,1)
    assert.equal(report.redo,129)
    assert.ok(report.delta<=1)
  }
  assert.deepEqual(errors,[])
} finally {await browser?.close();server.kill()}
