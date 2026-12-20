import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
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
  const close=()=>page.locator('#modal-root [data-close]').click()
  const studio=page.locator('.sd-studio')
  const open=async title=>{
    await page.locator('[data-menu=studio]').click()
    await page.locator('#ctxmenu').getByText(title,{exact:false}).click()
    await studio.waitFor()
  }
  const setRange=(locator,v)=>locator.evaluate((input,v)=>{
    input.value=v
    input.dispatchEvent(new Event('input',{bubbles:true}))
  },v)
  const shot=async label=>{
    if(process.env.WARP_SHOTS)await page.screenshot({path:join(process.env.WARP_SHOTS,label+'.png')})
  }
  await page.evaluate(()=>{
    const s=OSSA.state
    document.documentElement.dataset.theme='aurora'
    s.doc.studio={inputs:['amp','gate'].map(name=>({name,min:0,max:1,value:0,listener:''}))}
    s.rebuild()
    s.setAnim('idle',{time:.45})
  })
  await open('粒子特效')
  const fx=studio.locator('.sd-fx-rules')
  await fx.locator('summary').click()
  const rule=id=>fx.locator('[data-rule="'+id+'"]')
  await rule('add-size').click()
  await rule('source').selectOption('i:amp')
  await rule('target').selectOption('opacity')
  await page.waitForFunction(()=>document.querySelector('.sd-tools .sd-readout')?.textContent.includes('可见粒子 0'))
  await setRange(rule('preview'),1)
  await page.waitForFunction(()=>/可见粒子 [1-9]/.test(document.querySelector('.sd-tools .sd-readout')?.textContent))
  await rule('add-y').click()
  await rule('frequency').fill('.25')
  await shot('particle-rule')
  await studio.locator('[data-action=save]').click()
  await page.waitForFunction(()=>OSSA.state.doc.studio.particles?.[0]?.rules?.length===2)
  await close()
  await page.evaluate(()=>{document.documentElement.dataset.theme='atelier'})
  await open('交互状态机')
  const graph=studio.locator('.sd-state-graph')
  const connect=async(a,b)=>{
    await studio.locator('[data-guard=connect]').click()
    await graph.locator('[data-state="'+a+'"]').click()
    await graph.locator('[data-state="'+b+'"]').click()
    assert.deepEqual(await studio.locator('section select').evaluateAll(all=>all.slice(0,2).map(n=>n.value)),[a,b])
  }
  await connect('walk','wave')
  await connect('idle','walk')
  await studio.locator('[data-guard=hold]').fill('0.2')
  await studio.locator('[data-guard=add]').click()
  await studio.locator('.sd-extra-condition select').first().selectOption('gate')
  await studio.getByRole('button',{name:'保存转换',exact:true}).click()
  await graph.waitFor()
  const state=studio.locator('aside > .sd-readout')
  await setRange(studio.locator('.sd-tools input[aria-label=amp]'),1)
  await page.waitForTimeout(430)
  assert.match(await state.textContent(),/idle/)
  await setRange(studio.locator('.sd-tools input[aria-label=gate]'),1)
  await page.waitForFunction(()=>document.querySelector('.sd-studio aside > .sd-readout')?.textContent.startsWith('walk'))
  await setRange(studio.locator('.sd-tools input[aria-label=gate]'),0)
  await graph.locator('[data-state=idle]').click()
  await page.waitForFunction(()=>document.querySelector('.sd-studio aside > .sd-readout')?.textContent.startsWith('idle'))
  await shot('state-graph')
  await graph.locator('[data-edge="0"] circle').click()
  assert.equal(await studio.locator('[data-guard=hold]').inputValue(),'0.2')
  assert.equal(await studio.locator('.sd-extra-condition select').first().inputValue(),'gate')
  await close()
  const html=await page.evaluate(async()=>{
    const {saveProject,openProjectFile}=await import('/src/editor/io.js')
    const {exportInteractive}=await import('/src/ui/interactive-export.js')
    const {validateDoc}=await import('/src/core/validate.js')
    const s=OSSA.state
    const {text}=await saveProject(s,{download:false})
    await openProjectFile(s,new Blob([text]))
    const report=validateDoc(s.doc,{assets:s.assets})
    if(!report.ok)throw Error(JSON.stringify(report.errors))
    if(s.doc.studio.particles[0].rules[1].frequency!==.25)throw Error('Rule save mismatch')
    return (await exportInteractive(s)).blob.text()
  })
  const {writeFile}=await import('node:fs/promises')
  const {pathToFileURL}=await import('node:url')
  const path=join(temp,'rules.html')
  await writeFile(path,html)
  await page.goto(pathToFileURL(path).href)
  await page.waitForSelector('#notice[hidden]',{state:'attached'})
  assert.match(await page.locator('#edges').textContent(),/amp.*∧.*gate.*0.2/)
  await page.locator('#toggle').click()
  const pixels=()=>page.locator('#stage').evaluate(canvas=>canvas.toDataURL())
  const amp=page.locator('#inputs [aria-label=amp]')
  const gate=page.locator('#inputs [aria-label=gate]')
  const redraw=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await redraw()
  const dark=await pixels()
  await setRange(amp,1)
  await redraw()
  assert.ok(dark!==(await pixels()),'Opacity rule should change paused player pixels')
  await setRange(amp,0)
  await redraw()
  assert.ok(dark===(await pixels()),'A paused rule must be reversible')
  await setRange(amp,1)
  await setRange(gate,1)
  await page.locator('#toggle').click()
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='walk')
  await shot('standalone-rules')
  assert.deepEqual(errors,[])
  console.log('PASS Edge rule editor, state graph, held AND, project reload and offline HTML pixel reversal')
}finally{await browser?.close();server.kill()}
