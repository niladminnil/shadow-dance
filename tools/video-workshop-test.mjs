import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const root=resolve(import.meta.dirname,'..')
const [, ,python,model,video,end]=process.argv
if(!video)throw Error('Usage: node tools/video-workshop-test.mjs python pose_landmarker.task video.mp4 [endSeconds]')
const temp=await mkdtemp(join(tmpdir(),'shadow-mocap-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],
  {cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']})
const helper=spawn(python,['tools/pose_bridge.py','--model',model],
  {cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
  const ready=new Promise((ok,fail)=>{
    helper.once('error',fail)
    helper.once('exit',n=>fail(Error('Pose helper exit '+n)))
    let stdout=''
    helper.stdout.on('data',b=>{
      stdout+=b.toString()
      const code=/Shadow Dance \| (\d+:[\w-]{32})/.exec(stdout)
      if(code)ok(code[1])
    })
  })
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString());if(site)ok(site[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1440,height:940}})
  const errors=[]
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.setDefaultTimeout(12000)
  await page.goto(url+'?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(()=>window.OSSA?.state.doc.bones.length===21)
  const studio=page.locator('.sd-studio')
  const snapshot=()=>page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const before=await snapshot()
  const undo=await page.evaluate(()=>OSSA.state.undoStack.length)
  await page.locator('[data-menu=studio]').click()
  await page.locator('#ctxmenu').getByText('动作捕捉').click()
  const button=name=>studio.getByRole('button',{name,exact:true})
  const save=button('另存为新动作'),run=button('提取动作')
  const status=studio.locator('[role=status]')
  const code=await ready
  const local='http://127.0.0.1:'+code.split(':')[0]
  const headers={Origin:new URL(url).origin}
  assert.equal((await fetch(local+'/ready',{method:'POST',headers})).status,403)
  headers.Authorization='Bearer '+code.split(':')[1]
  assert.equal((await fetch(local+'/ready',{method:'POST',headers:{...headers,Origin:'https://example.com'}})).status,403)
  assert.equal((await fetch(local+'/frame',{method:'POST',headers})).status,400)
  await studio.locator('input[accept="video/*"]').setInputFiles(video)
  await studio.getByLabel('采样帧率').fill('6')
  if(end)await studio.getByLabel('结束秒').fill(end)
  await run.click()
  assert.match(await status.textContent(),/连接码/)
  await studio.getByLabel('本机连接码').fill(code)
  await studio.getByLabel('支撑脚锁定').check()
  await studio.getByLabel('短遮挡补点与接地纠偏').check()
  const done=async()=>page.waitForFunction(()=>document.querySelector('.sd-studio output[data-tracks]') ||
    document.querySelector('.sd-studio [role=status]').textContent,null,{timeout:240000})
  await run.click()
  await page.waitForFunction(()=>document.querySelector('.sd-studio progress').value>0 ||
    document.querySelector('.sd-studio [role=status]').textContent)
  assert.equal(await status.textContent(),'')
  await button('停止提取').click()
  await studio.locator('output').getByText('已停止提取').waitFor()
  assert.equal(await snapshot(),before)
  assert(await save.isDisabled())
  const started=performance.now()
  await run.click()
  await done()
  assert.equal(await status.textContent(),'')
  assert(!await save.isDisabled())
  const tracks=await studio.locator('output').evaluate(node=>({...node.dataset,count:node.textContent}))
  const name=studio.getByLabel('跟踪片段')
  const segment=await name.evaluate(select=>select.selectedOptions[0].text)
  assert(+tracks.tracks>=1 && +tracks.detected>=2)
  console.log({tracks,segment,seconds:(performance.now()-started)/1000,metrics:await studio.locator('.sd-tools .sd-readout').textContent()})
  const scrub=studio.locator('input[type=range]')
  const overlay=studio.locator('.sd-pose-overlay')
  await page.waitForFunction(()=>document.querySelector('.sd-pose-overlay').dataset.sample==='0')
  const original=await studio.locator('video').evaluate(v=>v.currentTime)
  const timestamp=await scrub.evaluate(el=>{
    el.value=Number(el.max)*.5
    el.dispatchEvent(new Event('input',{bubbles:true}))
    return +el.value
  })
  await page.waitForFunction(({target,original})=>{
    const v=document.querySelector('.sd-studio video')
    return !v.seeking&&Math.abs(v.currentTime-(target+original))<.01&&
      Math.abs(+document.querySelector('.sd-pose-overlay').dataset.sample-target)<.09
  },{target:timestamp,original})
  assert.match(await studio.locator('aside>.sd-readout').textContent(),/Motion/)
  assert(await overlay.isVisible())
  assert.equal(await snapshot(),before)
  const download=page.waitForEvent('download')
  await button('保存跟踪文件').click()
  const track=JSON.parse(await (await download).createReadStream().then(stream=>stream.toArray()).then(bytes=>Buffer.concat(bytes)))
  assert.equal(track.frames[0].points.length,33)
  assert.equal(track.detected>=2,true)
  if(+tracks.tracks>1){
    await name.selectOption({index:1})
    await name.selectOption({index:0})
    assert(!await save.isDisabled())
  }
  await studio.getByLabel('动作名').fill('Local capture')
  await save.click()
  const after=await snapshot()
  assert(Object.keys(JSON.parse(after).animations['Local capture'].bones).length>0)
  assert.equal(await page.evaluate(()=>OSSA.state.undoStack.length),undo+1)
  assert(!after.includes(code.split(':')[1]))
  assert(!after.includes('blob:'))
  await button('撤销').click()
  assert.equal(await snapshot(),before)
  await button('重做').click()
  assert.equal(await snapshot(),after)
  assert.deepEqual(errors,[])
  console.log('Local video extraction, cancel, scrub, export, clip commit, undo/redo passed')
}finally{
  helper.kill()
  server.kill()
  await browser?.close()
}
