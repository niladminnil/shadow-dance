// Run with OSSA_PLAYWRIGHT set to the Playwright module or install Playwright locally.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const {chromium} = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = resolve(import.meta.dirname,'..')
const temp = await mkdtemp(join(tmpdir(),'shadow-theme-'))
const server = spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{
  cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']
})
let browser
try {
  const url = await new Promise((resolve,reject)=>{
    server.once('exit',code=>reject(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{
      const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString())
      if(site)resolve(site[0])
    })
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const context=await browser.newContext({viewport:{width:1440,height:940}})
  const p=await context.newPage()
  p.setDefaultTimeout(10000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(url+'?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await p.waitForFunction(()=>window.OSSA?.state?.skel?.bones.length>4)
  const theme=()=>p.evaluate(()=>document.documentElement.dataset.theme)
  const snapshot=()=>p.evaluate(()=>{
    const s=OSSA.state
    return JSON.stringify([s.doc,s.animName,s.time,s.skel.skinLayers,s.view.boneDisplay,s.view.canvasBackground,s.dirty,s.undoStack?.length])
  })
  assert.equal(await theme(),'classic')
  await p.evaluate(()=>OSSA.state.setCanvasBackground('#875544'))
  const original=await snapshot()
  await p.click('[data-menu=view]')
  await p.locator('#ctxmenu').getByText('界面主题',{exact:false}).click()
  assert.equal(await p.getAttribute('#btn-theme','aria-expanded'),'true')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  assert.equal(await theme(),'atelier')
  await p.click('[data-theme-option=aurora]')
  assert.equal(await theme(),'aurora')
  assert.equal(await p.evaluate(()=>OSSA.viewport.canvasBackground().color),'#875544')
  assert.equal(await snapshot(),original)
  await p.keyboard.press('Escape')
  assert.equal(await p.evaluate(()=>document.activeElement.id),'btn-theme')
  await p.click('#btn-theme')
  await p.locator('#theme-picker footer button').last().click()
  await p.check('input[name=canvas-background][value=theme]')
  await p.locator('.modal-foot button').last().click()
  assert.equal(await p.evaluate(()=>OSSA.viewport.canvasBackground().color),'#e4ecf2')
  await p.click('#btn-theme')
  await p.locator('#theme-picker footer button').first().click()
  await p.click('[data-tone=ink]')
  await p.keyboard.press('Escape')
  await p.evaluate(()=>{OSSA.state.dirty=false})
  await p.reload()
  await p.waitForFunction(()=>!!window.OSSA?.state.skel)
  assert.equal(await theme(),'aurora')
  assert.equal(await p.evaluate(()=>OSSA.state.view.boneDisplay.tone),'ink')
  const second=await context.newPage()
  await second.goto(url)
  await second.waitForFunction(()=>!!window.OSSA?.state.skel)
  await second.click('#btn-theme')
  await second.click('[data-theme-option=atelier]')
  await p.waitForFunction(()=>document.documentElement.dataset.theme==='atelier')
  await second.close()
  const issues=[]
  for(const locale of ['zh-CN','en','ja','ru','de']){
    await p.evaluate(async lang=>{const {selectLocale}=await import('/src/i18n/index.js'); await selectLocale(lang)},locale)
    for(const [width,height] of [[1440,900],[1280,720],[1024,768],[760,720],[400,750]]){
      await p.setViewportSize({width,height})
      await p.click('#btn-theme')
      for (const id of ['aurora','atelier']){
        await p.click('[data-theme-option='+id+']')
        const clipped=await p.evaluate(()=>{
          const result=[]
          for(const sel of ['#btn-theme','#btn-help','#theme-picker','#menubar','#toolbar','#tl-head','.tl-transport']){
            const el=document.querySelector(sel), box=el.getBoundingClientRect()
            if(box.right>innerWidth+1 || box.left< -1 || el.scrollWidth>el.clientWidth+2 || (sel==='#theme-picker' && box.bottom>innerHeight+1))result.push(sel+' '+Math.round(box.right)+' '+el.scrollWidth+'/'+el.clientWidth)
          }
          if(document.querySelector('#tl-body').clientHeight<40)result.push('timeline height')
          return result
        })
        if(clipped.length)issues.push([locale,width,id,clipped.join(', ')])
      }
      await p.keyboard.press('Escape')
    }
  }
  assert.deepEqual(issues,[])
  await p.evaluate(()=>localStorage.setItem('yingwu.ui.theme','unknown'))
  await p.reload()
  await p.waitForFunction(()=>!!window.OSSA)
  assert.equal(await theme(),'classic')
  assert.deepEqual(errors,[])
  console.log('主题切换、恢复、跨页同步、工程隔离、键盘、自选背景、5 种语言 × 5 档宽度 × 2 套主题通过')
} finally {
  await browser?.close()
  server.kill()
}
