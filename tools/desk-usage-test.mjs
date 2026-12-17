// Real Edge desktop workflows. Run with an isolated, temporary project directory.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const root = process.env.OSSA_BROWSER_ROOT || resolve(import.meta.dirname, '..')
const temp = await mkdtemp(join(tmpdir(), 'shadow-workspace-'))
const server = spawn(process.execPath, ['serve.mjs', '.', '0', '--headless', '--write-root', temp], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = await new Promise((resolve, reject) => {
    let output = ''
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Server exit ' + code)))
    server.stdout.on('data', chunk => {
      output += chunk
      const site = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)
      if (site) resolve(site[0])
    })
  })
  browser = await chromium.launch({ channel: process.env.OSSA_BROWSER || 'msedge', headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => {console.error(e);errors.push(e.message)})
  await page.addInitScript(() => localStorage.setItem('studio.autosave', 'off'))
  await page.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(() => window.OSSA?.state?.skel?.boneByName.has('torso'))
  const baseline=process.argv.includes('--baseline')
  const capture=async name=>{
    if(!process.env.OSSA_SCREENSHOTS)return
    await mkdir(process.env.OSSA_SCREENSHOTS,{recursive:true})
    await page.screenshot({path:join(process.env.OSSA_SCREENSHOTS,name+'.png')})
  }
  await page.selectOption('#anim-select','walk')
  await page.click('#btn-mode-graph')
  const stats=await page.evaluate(()=>{
    const s=OSSA.state,t=OSSA.timeline
    const area=id=>document.querySelector(id).getBoundingClientRect()
    const times=[]
    for(let n=0;n<36;n++){
      const start=performance.now()
      s.setTime(n/60);t.draw()
      if(n>=6)times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    return {workspaces:document.querySelectorAll('#desks [data-desk]').length,
      viewport:[area('#viewport').width,area('#viewport').height],timeline:area('#tl-body').height,
      graph:{p50:times[14],p95:times[28]},bones:s.doc.bones.length}
  })
  console.log(JSON.stringify(stats))
  await capture(baseline?'baseline':'anim')
  assert.equal(stats.bones,21)
  assert.ok(stats.timeline>40)
  if(!baseline) assert.equal(stats.workspaces,5)
  if(!baseline){
    const snap=()=>page.evaluate(()=>({time:OSSA.state.time,anim:OSSA.state.animName,hist:OSSA.state.undoStack.length,doc:JSON.parse(JSON.stringify(OSSA.state.doc))}))
    const issue=await page.evaluate(()=>{
      const s=OSSA.state,slot=s.doc.slots[0],saved=slot.attachment
      slot.attachment='test-missing-attachment'
      document.querySelector('#desk-check').click()
      if(saved===undefined)delete slot.attachment
      else slot.attachment=saved
      return slot.name
    })
    await page.fill('#issue-query','test-missing-attachment')
    assert.equal(await page.locator('.sd-issues button').count(),1)
    await page.click('.sd-issues button')
    assert.equal(await page.evaluate(()=>OSSA.state.sel.slot),issue)
    await page.evaluate(()=>OSSA.state.selectSlot(null))
    const before=await snap()
    const click=id=>page.click('#desks [data-desk='+id+']')
    const [screen]=await Promise.all([page.context().waitForEvent('page'),page.click('#desk-monitor')])
    await screen.waitForFunction(()=>document.querySelector('canvas')?.width>300&&document.querySelector('span').textContent.includes('walk'))
    const view=()=>screen.evaluate(()=>document.querySelector('canvas').toDataURL())
    const first=await view()
    await page.evaluate(()=>OSSA.state.setTime(.15))
    await screen.waitForFunction(()=>document.querySelector('span').textContent.includes('0.150'))
    assert.notEqual(first,await view())
    await page.evaluate(time=>OSSA.state.setTime(time),before.time)
    await screen.close()
    await click('rig')
    assert.equal((await snap()).anim,null)
    assert.equal(await page.isVisible('#timeline'),false)
    await capture('rig')
    await page.keyboard.press('Alt+2')
    assert.deepEqual(await snap(),before)
    await click('paint')
    await page.locator('.desk-slices button').filter({hasText:'torso'}).first().click()
    await page.waitForSelector('.slice-mask[open] .desk-tabs')
    await capture('paint')
    await page.click('.slice-mask [data-desk=fx]')
    await page.waitForSelector('.sd-fx-workspace')
    await capture('fx')
    await page.click('.sd-desk-window [data-desk=comp]')
    await page.waitForSelector('[data-workspace=comp] .sd-desk-window')
    await capture('comp')
    await page.click('.sd-desk-window [data-desk=anim]')
    assert.deepEqual(await snap(),before)
    await page.keyboard.press('Control+k')
    await page.fill('.desk-query','torso')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(()=>OSSA.state.sel.bone),'torso')
    const fields=page.locator('#inspector-panel input[type=number]:visible')
    const field=fields.first()
    await field.press('=')
    await page.fill('.desk-math input','x/0')
    assert.equal(await page.isDisabled('.desk-math button'),true)
    await page.fill('.desk-math input','x+1')
    await page.keyboard.press('Enter')
    assert.equal((await snap()).hist,1)
    await page.evaluate(()=>OSSA.state.undo())
    assert.deepEqual((await snap()).doc,before.doc)
    await page.getByRole('button',{name:'动作编排',exact:true}).first().click()
    await page.click('[data-direct=preview]')
    await page.waitForSelector('.desk-beats button')
    assert.equal(await page.locator('.desk-beats button').count(),4)
    assert.equal((await snap()).doc.animations['act-1'],undefined)
    await page.fill('.desk-script','点头，然后打招呼')
    assert.ok(await page.isDisabled('[data-direct=save]'))
    await page.click('[data-direct=preview]')
    await page.click('.desk-beats button:last-child')
    await page.waitForTimeout(120)
    await capture('direction')
    await page.click('[data-direct=save]')
    assert.ok((await snap()).doc.animations['act-1'])
    await page.click('.modal-head [data-close]')
    await page.evaluate(()=>OSSA.state.undo())
    assert.deepEqual((await snap()).doc,before.doc)
    await page.click('#desk-layout')
    await page.check('.desk-layout input[type=checkbox]')
    await page.click('.modal-foot button:last-child')
    assert.ok((await page.locator('#left').boundingBox()).x>700)
    await page.click('#desk-search')
    await page.click('.modal-foot button:last-child')
    await page.selectOption('.desk-layout [data-id=rig]','8')
    await page.click('.modal-foot button:last-child')
    await page.reload()
    await page.waitForFunction(()=>window.OSSA?.state?.doc?.bones.length===21)
    assert.ok((await page.locator('#left').boundingBox()).x>700)
    await page.keyboard.press('Alt+8')
    await page.waitForSelector('body[data-workspace=rig]')
    await click('anim')
    await page.click('#desk-layout')
    await page.click('.modal-foot button:first-child')
    await page.click('.modal-foot button:last-child')
    const head=page.locator('#inspector-panel .panel-head')
    const pos=await head.boundingBox()
    await page.mouse.move(pos.x+pos.width*.62,pos.y+25)
    await page.mouse.down();await page.mouse.move(680,230,{steps:8});await page.mouse.up()
    await page.waitForSelector('#inspector-panel.desk-loose')
    await head.dblclick({position:{x:80,y:20}})
    assert.equal(await page.locator('.desk-loose').count(),0)
    for(const theme of ['atelier','aurora']){
      await page.click('#btn-theme')
      await page.click('[data-theme-option='+theme+']')
      await page.keyboard.press('Escape')
      await click('rig');await capture('rig-'+theme)
      assert.ok((await page.locator('#viewport').boundingBox()).width>640,theme+' rig viewport')
      assert.ok((await page.locator('#left').boundingBox()).width>200,theme+' rig layers')
      await click('anim');await capture('anim-'+theme)
    }
    let layouts=0
    for(const code of ['de','ru','en','ja','zh-CN']){
      await page.goto(url+'?locale='+code+'&proj=samples/paper-robot/paper-robot.json')
      await page.waitForFunction(()=>window.OSSA?.state.skel?.bones?.length===21)
      for(const width of [1440,1391,1280,1211,1024,981,820,781]){
        await page.setViewportSize({width,height:800})
        for(const theme of ['classic','atelier','aurora']){
          for(const desk of ['rig','anim']){
            const result=await page.evaluate(([theme,desk])=>{
              document.documentElement.dataset.theme=theme
              document.querySelector('#desks [data-desk='+desk+']').click()
              const bar=document.querySelector('#desks')
              const boxes=[...bar.querySelectorAll('button')].filter(b=>b.offsetWidth).map(b=>b.getBoundingClientRect())
              return {lang:document.documentElement.lang,overflow:bar.scrollWidth>bar.clientWidth+2,
                collision:boxes.some((b,i)=>b.width<20 || i>0 && boxes[i-1].right>b.left+1)}
            },[theme,desk])
            assert.deepEqual(result,{lang:code,overflow:false,collision:false},[code,width,theme,desk,JSON.stringify(result)].join(' '))
            layouts++
          }
        }
      }
    }
    console.log('PASS switch/cancel, rig pose restore, query, arithmetic, undo, drag/dock, layouts, custom keys and '+layouts+' localized toolbar layouts')
  }
  assert.deepEqual(errors,[])
} finally { await browser?.close(); server.kill() }
