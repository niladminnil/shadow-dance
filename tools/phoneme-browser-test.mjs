// Self-contained PSD import, automated rig and synchronous WebGL readback.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const temp=await mkdtemp(join(tmpdir(),'sd-phones-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try {
  const url=await new Promise((done,fail)=>{server.once('exit',fail);server.stdout.on('data',v=>{const m=/http:\/\/127\.0\.0\.1:\d+\//.exec(v.toString());if(m)done(m[0])})})
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(10000)
  await p.goto(url+'?locale=zh-CN')
  await p.waitForFunction(()=>window.OSSA?.state.doc)
  const [wavFile,jsonFile]=process.argv.slice(2)
  const payload=wavFile?(await import('node:fs')).readFileSync(wavFile).toString('base64'):null
  const before=await p.evaluate(async data=>{
    const {state:s}=OSSA
    const {wav}=await import('/src/core/mixer.js')
    const {audioAsset}=await import('/src/ui/studio-events.js')
    const samples=Float32Array.from({length:96000},(_,i)=>Math.sin(i*.15)*.2)
    const bytes=data?Uint8Array.from(atob(data),c=>c.charCodeAt(0)):
      wav({sampleRate:48000,length:samples.length,getChannelData:()=>samples})
    const asset=await audioAsset(new File([bytes],'speech.wav',{type:'audio/wav'}))
    s.loadDoc({bones:[{name:'root'}],slots:[{name:'mouth',bone:'root',attachment:'rest'}],
      skins:[{name:'default',attachments:{mouth:{rest:{},ah:{},oo:{},ss:{},mid:{}}}}],
      animations:{dialogue:{slots:{mouth:{attachment:[{time:8,name:'rest'}]}}}},
      studio:{audioTracks:[{name:'dialogue',asset,start:.5,trim:.125,length:asset.duration-.25,pan:0,volume:1,fadeIn:0,fadeOut:0}]}})
    const snapshot=JSON.stringify(s.doc)
    OSSA.studio.open('多轨混音')
    return snapshot
  },payload)
  const assertStable=async()=>{
    const now=await p.evaluate(()=>JSON.stringify(OSSA.state.doc))
    let k=0
    while(k<now.length&&now[k]===before[k])k++
    assert.ok(now===before,'Document diff '+k+' '+before.slice(k-35,k+80)+' -> '+now.slice(k-35,k+80))
  }
  const box=p.locator('.sd-studio')
  await box.getByRole('button',{name:'编辑',exact:true}).click()
  const picker=box.locator('[data-mouth=cues]')
  await box.locator('summary').first().click()
  for(const [name,target] of [['半开','mid'],['齿音','ss'],['圆唇','oo']])await box.locator('label').filter({has:p.locator('span',{hasText:name})}).locator('select').selectOption(target)
  const invalid={name:'bad.json',mimeType:'application/json',buffer:Buffer.from('[]')}
  const apply=box.getByRole('button',{name:'生成口型切换帧'})
  await picker.setInputFiles(invalid)
  await box.getByText(/时间表无效/).waitFor()
  await apply.click()
  await assertStable()
  const cues={phonemes:[{start:0,end:.25,value:'P'},{start:.25,end:.5,value:'AH'},
    {start:.5,end:.9,value:'UW'},{start:.9,end:1.2,value:'S'},{start:1.2,end:1.4,value:'M'}]}
  await picker.setInputFiles(jsonFile||{name:'speech.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(cues))})
  await box.locator('[aria-live=polite]').filter({hasText:/切换帧/}).first().waitFor()
  await box.locator('summary').last().click()
  await box.locator('[data-phone=P]').selectOption('mid')
  await box.locator('aside input[type=range]').evaluate(input=>{input.value=.625;input.dispatchEvent(new Event('input'))})
  if(process.env.OSSA_PHONEME_DEMO)await p.locator('.modal').screenshot({path:process.env.OSSA_PHONEME_DEMO})
  await assertStable()
  await apply.click()
  const get=()=>p.evaluate(()=>OSSA.state.doc.animations.dialogue.slots.mouth.attachment)
  const keys=await get()
  assert.ok(keys.length>3)
  assert.deepEqual(keys.at(-1),{time:8,name:'rest'})
  if(!jsonFile){
    assert.deepEqual(keys.map(k=>k.name),['mid','ah','oo','ss','rest','rest'])
    assert.equal(keys[0].time,.5)
    assert.equal(keys[1].time,.625)
  }
  await box.getByRole('button',{name:'撤销',exact:true}).click()
  await assertStable()
  await box.getByRole('button',{name:'重做',exact:true}).click()
  assert.deepEqual(await get(),keys)
  assert.deepEqual(errors,[])
  console.log('PASS audio cue import, validation, mapping override, trim, preview and undo/redo',keys.length-1,'new keys')
}finally{await browser?.close();server.kill()}
