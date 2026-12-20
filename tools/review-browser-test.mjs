import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-review-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = await new Promise((resolve, reject) => {
    let text = ''
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Server exit ' + code)))
    server.stdout.on('data', chunk => {
      text += chunk
      const match = /http:\/\/127\.0\.0\.1:\d+\//.exec(text)
      if (match) resolve(match[0])
    })
  })
  browser = await chromium.launch({
    channel: process.env.OSSA_BROWSER || 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'],
  })
  const page=await browser.newPage({viewport:{width:1480,height:960},acceptDownloads:true})
  const errors=[]
  page.on('pageerror',error=>{console.error(error);errors.push(error.message)})
  page.setDefaultTimeout(7500)
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined;localStorage.setItem('studio.autosave','off')})
  await page.goto(url+'?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(()=>window.OSSA?.state?.skel?.boneByName.has('torso'))
  const review=page.locator('.sd-review')
  const button=name=>review.getByRole('button',{name,exact:true})
  const field=name=>review.locator('label').filter({hasText:name}).locator('input,select')
  const open=async()=>{
    await page.locator('[data-menu=studio]').click()
    await page.locator('#ctxmenu').getByText('评审与版本对照').click()
    await review.waitFor()
  }
  const close=()=>page.locator('.modal-foot button').last().click()
  const notes=()=>page.evaluate(()=>OSSA.state.doc.__editor.review?.notes||[])
  const upload=async(label,data)=>{
    const pending=page.waitForEvent('filechooser')
    await button(label).click()
    await (await pending).setFiles({name:'reply.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  }
  const save=()=>page.evaluate(async()=>{
    const {saveProject}=await import('/src/editor/io.js')
    return (await saveProject(OSSA.state,{download:false})).payload
  })
  const setup=await save()
  const started=performance.now()
  await open()
  await field('动作').selectOption('wave')
  await field('骨骼').selectOption('torso')
  await field('当前帧').fill('5')
  await review.locator('textarea').fill('肩部延迟两帧')
  await button('新建批注').click()
  const expected=[{text:'肩部延迟两帧',animation:'wave',frame:5,bone:'torso',resolved:false}]
  assert.deepEqual(await notes(),expected,await review.getByRole('status').textContent())
  await button('解决').click()
  assert.equal((await notes())[0].resolved,true)
  await button('撤销').click()
  assert.deepEqual(await notes(),expected)
  await button('重做').click()
  assert.equal((await notes())[0].resolved,true)
  await button('重新打开').click()
  await upload('选择旧版本',setup)
  const pixels=review.locator('.sd-readout')
  await pixels.getByText(/差异像素 · 0 /).waitFor()
  const changed=structuredClone(setup)
  for (const k of changed.doc.animations.wave.bones.torso.rotate) k.angle+=35
  await upload('选择旧版本',changed)
  await pixels.getByText(/差异像素 · [1-9]/).waitFor()
  assert.match(await review.locator('details').textContent(),/轨道变化 · 1.*torso.*rotate/)
  assert.deepEqual((await save()).doc.animations,setup.doc.animations)
  await button('wave #5 · torso').click()
  assert.deepEqual(await page.evaluate(()=>[OSSA.state.animName,OSSA.state.sel.bone,OSSA.timeline.frameAt(OSSA.state.time)]),['wave','torso',5])
  console.log('PASS frame A/B identity and differences, scope, resolution, undo/redo and location',Math.round(performance.now()-started),'ms')
  await open()
  await field('开始帧').fill('3')
  await field('结束帧').fill('8')
  const pending=page.waitForEvent('download',{timeout:20000})
  await button('导出离线评审 HTML').click()
  await page.getByRole('button',{name:'用浏览器下载',exact:true}).click()
  const html=join(temp,'review.html')
  await (await pending).saveAs(html)
  const text=await readFile(html,'utf8')
  assert.ok(!text.includes('肩部延迟两帧') && !text.includes('atlasText'))
  const visitor=await browser.newContext({offline:true,acceptDownloads:true})
  const outside=await visitor.newPage()
  outside.on('pageerror',e=>errors.push(e.message))
  const requests=[]
  outside.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())})
  await outside.goto(pathToFileURL(html).href)
  await outside.waitForFunction(()=>document.querySelector('#image').naturalWidth===512)
  await outside.locator('#frame').press('ArrowRight')
  await outside.locator('#bone').selectOption('head')
  await outside.locator('#message').fill('抬头 <img> </script>')
  await outside.locator('#add').click()
  const feedback=outside.waitForEvent('download')
  await outside.locator('#save').click()
  const reply=JSON.parse(await readFile(await (await feedback).path(),'utf8'))
  assert.equal(reply.notes[0].frame,4)
  assert.deepEqual(requests,[])
  await visitor.close()
  const saved=await save()
  await page.evaluate(async payload=>{
    const {openProjectFile}=await import('/src/editor/io.js')
    await openProjectFile(OSSA.state,new Blob([JSON.stringify(payload)]))
    document.documentElement.dataset.theme='aurora'
  },saved)
  assert.deepEqual(await notes(),expected)
  await open()
  await upload('导入批注',{...reply,fingerprint:'unrelated'})
  await review.getByRole('status').getByText(/版本不匹配/).waitFor()
  assert.deepEqual(await notes(),expected)
  await upload('导入批注',{...reply,notes:[...reply.notes,{...reply.notes[0],frame:-1}]})
  await review.getByRole('status').getByText(/版本不匹配/).waitFor()
  assert.deepEqual(await notes(),expected)
  await upload('导入批注',reply)
  await review.getByText('抬头 <img> </script>').waitFor()
  assert.equal((await notes()).length,2)
  await upload('导入批注',reply)
  await review.getByRole('status').getByText('没有新批注').waitFor()
  assert.equal((await notes()).length,2)
  await button('撤销').click()
  assert.deepEqual(await notes(),expected)
  await close()
  await page.evaluate(()=>OSSA.state.renameBone('torso','torso2'))
  assert.equal((await notes())[0].bone,'torso2')
  await open()
  await upload('导入批注',reply)
  await review.getByRole('status').getByText(/版本不匹配/).waitFor()
  assert.equal((await notes()).length,1)
  assert.deepEqual(errors,[])
  console.log('PASS note persistence, offline review HTML, JSON return, duplicate/foreign/invalid replies rejected, bone rename')
} finally {
  await browser?.close()
  server.kill()
  await rm(temp,{recursive:true,force:true,maxRetries:3})
}
