// Edge performance probe. The larger fixture is opt-in, no existing project is opened.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const root=process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..')
const temp=await mkdtemp(join(tmpdir(),'sd-revision-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let b
try {
  const url=await new Promise((done,fail)=>{server.once('exit',fail);server.stdout.on('data',v=>{let m=/http:\/\/127\.0\.0\.1:\d+\//.exec(v.toString());if(m)done(m[0])})})
  b=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
  const p=await b.newPage()
  await p.goto(url+'?locale=zh-CN')
  await p.waitForFunction(()=>window.OSSA?.state.doc)
  const stats=await p.evaluate(async ({temp,large})=>{
    const {State}=await import('/src/editor/state.js')
    const {Assets}=await import('/src/core/assets.js')
    const {localRead,localList,localWrite,loadLocalBundle}=await import('/src/editor/io.js')
    const {readSnapshot,saveSnapshot}=await import('/src/editor/directory.js')
    const {createRecovery}=await import('/src/ui/recovery.js')
    const s=new State(),assets=new Assets()
    const count=large?1000:20
    const doc={skeleton:{fps:30},bones:[{name:'root'}],slots:[],skins:[{name:'default',attachments:{}}],animations:{idle:{bones:{}},other:{}}}
    const stats={bones:count+1,keys:count*60,images:large?8:2,jsHeapSamplesMiB:[]}
    const sample=()=>stats.jsHeapSamplesMiB.push(Math.round(performance.memory.usedJSHeapSize/1048576))
    for(let i=0;i<count;i++){
      const name='joint'+i
      doc.bones.push({name,parent:'root',x:i,y:i})
      doc.animations.idle.bones[name]={rotate:Array.from({length:60},(_,k)=>({time:k/30,angle:(i+k)%360}))}
    }
    const w=large?2048:64,h=large?1536:64
    let seed=13579
    for(let n=0;n<stats.images;n++) {
      const src=new ImageData(w,h)
      for(let i=0;i<src.data.length;i+=4){
        seed=(Math.imul(1664525,seed)+1013904223)>>>0
        src.data[i]=seed>>>24;src.data[i+1]=seed>>>16&255;src.data[i+2]=seed>>>8&255;src.data[i+3]=255
      }
      assets.addImage('img'+n,{width:w,height:h,image:await createImageBitmap(src)})
    }
    s.loadDoc(doc,assets,{name:'大工程验收'})
    s.setAnim('idle')
    sample()
    const start=performance.now()
    for(let i=0;i<120;i++)s.setTime(i%60/30)
    stats.sample120ms=Math.round(performance.now()-start)
    const dir=temp+'/demo'
    const save=async()=>{
      const begin=performance.now()
      const result=await saveSnapshot(s,dir)
      sample()
      return {...result,ms:Math.round(performance.now()-begin)}
    }
    const first=await save()
    s.commit('update',()=>{s.doc.animations.idle.bones.joint0.rotate[1].angle=58;s.rebuild()})
    const second=await save()
    const unchanged=await save()
    for(const [name,{bytes,ms,written,reused}] of Object.entries({first,second,unchanged}))stats[name]={bytes,ms,written,reused}
    const old=new State()
    const time=performance.now()
    await loadLocalBundle(old,first.file)
    stats.reopenMs=Math.round(performance.now()-time)
    stats.oldAngle=old.doc.animations.idle.bones.joint0.rotate[1].angle
    stats.imagesLoaded=old.assets.images.size
    sample()
    const abort=new AbortController()
    s.dirty=true
    try{await saveSnapshot(s,dir,{signal:abort.signal,progress:()=>abort.abort()})}
    catch(e){stats.aborted=e.name==='AbortError' && s.dirty}
    stats.revisions=(await localList(dir)).files.length
    const manifest=JSON.parse(await localRead(second.file))
    const id=manifest.actions[0][1][0]
    const corrupt=dir+'/objects/'+id.slice(0,2)+'/'+id+'.bin'
    await localWrite(corrupt,'broken test chunk')
    try{await loadLocalBundle(old,second.file)}
    catch(e){stats.integrity=e.message.includes('校验失败') && old.doc.animations.idle.bones.joint0.rotate[1].angle===1}
    manifest.doc=['../wrong']
    try{await readSnapshot(dir,manifest)}catch(e){stats.refsRejected=e.message==='无效资源引用'}
    const recovery=createRecovery({state:s})
    const auto=await recovery.snapshot()
    const restored=new State()
    await loadLocalBundle(restored,temp+'/Shadow Dance Recovery/'+auto)
    stats.recovered=auto.endsWith('.ossadir.json') && s.dirty && restored.doc.animations.idle.bones.joint0.rotate[1].angle===58
    sample()
    return stats
  },{temp,large:process.env.OSSA_STRESS==='1'})
  console.log(JSON.stringify(stats))
  if(process.env.OSSA_STRESS==='1') assert.ok(stats.first.bytes>64*1048576)
  assert.equal(stats.oldAngle,1)
  assert.equal(stats.revisions,3)
  assert.equal(stats.second.written,1)
  assert.equal(stats.unchanged.written,0)
  assert.equal(stats.imagesLoaded,stats.images)
  assert.ok(stats.integrity && stats.refsRejected && stats.aborted && stats.recovered)
  console.log('PASS incremental save, reload, interruption, integrity, resource isolation and recovery')
}finally{await b?.close();server.kill()}
