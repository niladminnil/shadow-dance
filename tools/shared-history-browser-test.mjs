import {createRequire} from 'node:module'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const root=resolve(import.meta.dirname,'..'),temp=await mkdtemp(join(tmpdir(),'sd-share-'))
const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(Error('server '+code)))
    server.stdout.on('data',b=>{const url=/http:\/\/127\.0\.0\.1:\d+\//.exec(String(b));if(url)ok(url[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1366,height:850}})
  page.setDefaultTimeout(11000)
  const errors=[]
  page.on('pageerror',err=>{errors.push(err.message);console.log(err.message)})
  await page.goto(url+'?locale=zh-CN')
  await page.waitForFunction(()=>window.OSSA?.state.doc)
  assert.ok(await page.evaluate(()=>OSSA.app.loadSample('samples/paper-robot/paper-robot.json')))
  const menu=label=>page.evaluate(l=>OSSA.studio.menu().find(m=>m.label?.includes(l)).action(),label)
  const close=()=>page.locator('#modal-root [data-close]').click()
  const press=name=>page.locator('#modal-root').getByRole('button',{name,exact:true}).first().click()
  await page.evaluate(()=>OSSA.studio.open('镜头与合成'))
  await press('保存镜头')
  await press('保存片段')
  await page.locator('.sd-cut-lane>div>button').first().waitFor()
  await press('复制镜头')
  assert.equal(await page.evaluate(()=>OSSA.state.doc.studio.shots.length),2)
  await close()
  await menu('交付诊断')
  await page.getByText('STUDIO_ONLY',{exact:false}).first().waitFor()
  await close()
  const count=()=>page.evaluate(()=>OSSA.state.undoStack.length)
  const before=await count()
  await menu('共享操作历史')
  async function propose(action='edit',bad=false){
    const [d]=await Promise.all([page.waitForEvent('download'),press('导出会话')])
    await d.saveAs(join(temp,'session.json'))
    const path=join(temp,Date.now()+'.json')
    execFileSync('python',['-B','-c',`import sys
sys.path.insert(0,'tools')
from shadow_dance import EditorSession
e=EditorSession(sys.argv[1])
e.propose([{"name":"bone.update","args":{"name":"root","x":12}}],
 [{"anim":"walk","time":0.3,"minChanged":${bad?65536:5}}],action=sys.argv[3],output=sys.argv[2])`,temp,path,action],{cwd:root})
    await page.locator('.sd-share input[type=file]').setInputFiles(path)
    if(bad)await page.getByText('No candidate committed',{exact:false}).waitFor()
    else await page.locator('.sd-share .sd-primary').waitFor()
  }
  await propose('edit',true)
  assert.equal(await count(),before)
  await propose()
  assert.equal(await page.locator('.sd-share img').count(),2)
  await press('拒绝')
  assert.equal(await count(),before)
  await propose()
  await press('应用到历史')
  assert.equal(await count(),before+1)
  const pos=()=>page.evaluate(()=>OSSA.state.doc.bones[0].x||0)
  assert.equal(await pos(),12)
  await propose('undo');await press('应用到历史');assert.equal(await pos(),0)
  await propose('redo');await press('应用到历史');assert.equal(await pos(),12)
  await propose('undo')
  await page.evaluate(()=>OSSA.state.commit('local',()=>{OSSA.state.doc.bones[0].x=17}))
  await press('应用到历史')
  await page.getByText('STALE_SESSION',{exact:true}).waitFor()
  assert.equal(await pos(),17)
  await close()
  // Exercise the real File System Access API without opening an OS picker.
  // OPFS supplies the directory. The editor still uses normal file handles.
  await page.evaluate(()=>{window.showDirectoryPicker=()=>navigator.storage.getDirectory()})
  await menu('共享操作历史')
  await press('选择协作目录')
  await page.waitForFunction(()=>document.querySelector('.sd-share p')?.textContent.includes('shadow-'))
  const id=await page.evaluate(async()=>{
    const folder=await navigator.storage.getDirectory()
    const name=document.querySelector('.sd-share p').textContent.match(/shadow-[0-9a-f-]+/)[0]
    const dir=window.shareTest=await folder.getDirectoryHandle(name)
    const read=async name=>JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text())
    const {session,revision}=await read('session.json')
    const id='a'.repeat(32),file=await dir.getFileHandle('request.json',{create:true}),stream=await file.createWritable()
    await stream.write(JSON.stringify({session,revision,id,action:'undo'}));await stream.close()
    return id
  })
  await press('应用到历史')
  await page.waitForFunction(async id=>{
    try{
      const file=await (await window.shareTest.getFileHandle('reply-'+id+'.json')).getFile()
      const reply=JSON.parse(await file.text())
      return reply.ok&&reply.id===id&&reply.revision===OSSA.state.revision
    }catch{return false}
  },id)
  assert.equal(await pos(),12)
  await close()
  assert.deepEqual(errors,[])
  console.log('PASS Edge diagnostics, clip cuts, Python proposals, pixel guard, reject, approve, GUI undo/redo and revision conflict')
}finally{await browser?.close();server.kill()}
