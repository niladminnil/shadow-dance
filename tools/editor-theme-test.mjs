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
  await page.evaluate(()=>OSSA.state.setTime(.53))
  const sizes=[[1440,900],[1024,768],[750,690]]
  const doc=()=>page.evaluate(()=>JSON.stringify(OSSA.state.doc))
  const original=await doc()
  const pick=async id=>page.click('#desks [data-desk='+id+']')
  const close=async()=>page.click('#modal-root .modal-head [data-close]')
  const shots=async(theme,task,small=true)=>{
    for(const [width,height] of small?sizes:[sizes[0]]){
      await page.setViewportSize({width,height})
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const visual=await page.evaluate(()=>{
        const rect=e=>e?.getBoundingClientRect()
        const root=document.querySelector('.slice-mask[open]')||document.querySelector('.fx-art-dialog[open]')||document.querySelector('#modal-root.open .modal')
        const view=root.querySelector('.slice-stage,aside>canvas,.rr-inspector canvas,.fx-art-stage')
        const container=root.querySelector('.slice-workspace,.sd-studio,.rr-root,.fx-art-main')||root
        const style=getComputedStyle(container)
        const v=rect(view),controls=root.querySelector('.slice-modes,.sd-fx-shelf,.sd-studio>section,.rr-layers,.fx-art-grid')
        const c=rect(controls)
        const panel=root.querySelector('.slice-color-panel')
        const corners=root.querySelector('.slice-actions .primary,.modal-head [data-close],[data-art-action=close]')
        return {width:Math.round(v?.width||0),height:Math.round(v?.height||0),
          x:Math.round(v?.x||0),cx:Math.round(c?.x||0),cy:Math.round(c?.y||0),h:Math.round(c?.height||0),
          overflow:Math.max(...[root,container,...root.querySelectorAll('.modal-head,.slice-head,.sd-fx-shelf,.sd-fx-inspector,.fx-art-tools,.fx-art-footer')].map(el=>el.scrollWidth-el.clientWidth)),
          panel:panel?panel.scrollWidth-panel.clientWidth:0,
          design:style.getPropertyValue('--editor-treatment').trim(),gap:style.columnGap,
          close:rect(corners)?.right<=innerWidth+1,rail:controls?getComputedStyle(controls).flexDirection:''}
      })
      console.log(theme,task,width,JSON.stringify(visual))
      if(!baseline){
        assert.equal(visual.design,theme==='classic'?'':theme)
        assert.ok(visual.close,[theme,task,width,'close'])
        assert.ok(visual.panel<=2,[theme,task,width,'side panel overflow',visual.panel])
        if(width===1440){
          if(task==='art')assert.equal(visual.x<visual.cx,theme==='aurora')
          if(task==='paint'||task==='particle')assert.equal(visual.rail,theme==='aurora'?'row':'column')
          if(['direct','motion','comp','mixer'].includes(task))assert.equal(visual.x<visual.cx,theme==='aurora')
        }
        if(['fx','paint','comp','role','particle','art'].includes(task)){
          assert.ok(visual.width>175&&visual.height>95,[theme,task,width,'preview'])
          assert.ok(visual.overflow<=2,[theme,task,width,'overflow',visual.overflow])
        }
      }
      if(width===sizes[0][0]||process.env.OSSA_THEME_SMALL)await capture((baseline?'before-':'')+theme+'-'+task+'-'+width)
    }
    await page.setViewportSize({width:1440,height:900})
  }
  const [monitor]=baseline?[]:await Promise.all([page.context().waitForEvent('page'),page.click('#desk-monitor')])
  if(monitor){
    monitor.on('pageerror',e=>errors.push(e.message))
    await monitor.waitForFunction(()=>document.querySelector('canvas')?.width>1)
  }
  for(const theme of ['classic','atelier','aurora']){
    await page.click('#btn-theme')
    await page.click('[data-theme-option='+theme+']')
    await page.keyboard.press('Escape')
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme)
    if(monitor){
      await monitor.waitForFunction(t=>document.documentElement.dataset.theme===t,theme)
      if(process.env.OSSA_SCREENSHOTS)await monitor.screenshot({path:join(process.env.OSSA_SCREENSHOTS,theme+'-monitor.png')})
    }
    await page.evaluate(()=>OSSA.state.selectSlot('torso'))
    await pick('paint')
    if(await page.locator('.desk-slices').isVisible())await page.locator('.desk-slices button').filter({hasText:'torso'}).first().click()
    await page.waitForSelector('.slice-mask[open] .desk-tabs')
    await page.click('[data-paint=context]')
    await shots(theme,'paint')
    await page.click('.slice-mask [data-desk=fx]')
    await page.waitForSelector('.sd-fx-workspace')
    await page.click('[data-preset=sword]')
    await page.locator('.sd-fx-workspace aside input[type=range]').evaluate(e=>{e.value=.6;e.dispatchEvent(new Event('input'))})
    await shots(theme,'fx')
    if(!baseline){
      await page.click('.fx-art-launch [data-art-action=open]')
      await page.waitForSelector('.fx-art-dialog[open]:not([aria-busy]) .fx-art-grid')
      const count=await page.locator('.fx-art-grid .fx-art-card').count()
      await page.click('.fx-art-dialog [data-art-action=draw]')
      await page.waitForSelector('.particle-paint[open] .slice-stage')
      const b=await page.locator('.particle-paint .slice-board').boundingBox()
      const x=b.x+b.width/2,y=b.y+b.height/2
      for(let i=0;i<=8;i++){
        const a=i*Math.PI/4,r=(i%2?.11:.36)*b.width
        await page.mouse.move(x+r*Math.cos(a),y+r*Math.sin(a),{steps:i?5:1})
        if(!i)await page.mouse.down()
      }
      await page.mouse.up()
      await shots(theme,'particle')
      await page.click('.particle-paint [data-act=apply]')
      await page.waitForSelector('.particle-paint[open]',{state:'hidden'})
      await page.waitForSelector('.fx-art-dialog:not([aria-busy]) .fx-art-grid .fx-art-card[aria-pressed=true]')
      assert.equal(await page.locator('.fx-art-grid .fx-art-card').count(),count+1)
      await shots(theme,'art')
      await page.click('.fx-art-dialog [data-art-action=close]')
    }
    await page.click('.sd-desk-window [data-desk=comp]')
    await page.waitForSelector('[data-workspace=comp] .sd-desk-window')
    await shots(theme,'comp')
    await page.click('.sd-desk-window [data-desk=anim]')
    for(const [name,key] of [['动作编排','direct'],['动作捕捉','motion'],['多轨混音','mixer']]){
      await page.evaluate(name=>OSSA.studio.open(name),name)
      await shots(theme,key,false)
      await close()
    }
    await page.click('#desk-check')
    await shots(theme,'check',false)
    await close()
    assert.ok(await doc()===original,theme+' changed the project during a preview')
  }
  await monitor?.close()
  // Supply editable image layers and a sound track. The robot sample only has
  // atlas regions and cannot exercise these two editors.
  await page.evaluate(async()=>{
    const {state,renderer}=OSSA
    const {importPsd}=await import('/src/editor/io.js')
    const {encodePsd}=await import('/src/core/psdwrite.js')
    const {wav}=await import('/src/core/mixer.js')
    const {audioAsset}=await import('/src/ui/studio-events.js')
    const layers=['Head','Torso','Arm.L','Mouth'].map((name,i)=>{
      const rgba=new Uint8Array(48*64*4)
      for(let y=0;y<64;y++)for(let x=0;x<48;x++)
        if((x-24)**2*2+(y-32)**2<880)rgba.set([220,75+2*y,55+3*x,255],4*(y*48+x))
      return {name,x:i*48,y:0,w:48,h:64,rgba}
    })
    const bytes=encodePsd({width:192,height:64,layers})
    await importPsd(state,bytes.buffer,'theme-check',renderer)
    const pcm=Float32Array.from({length:24000},(_,i)=>Math.sin(i*.07)*.2)
    const audio=wav({sampleRate:24000,length:pcm.length,getChannelData:()=>pcm})
    const asset=await audioAsset(new File([audio],'example.wav',{type:'audio/wav'}))
    const doc=structuredClone(state.doc)
    const mouth=doc.skins[0].attachments.Mouth
    mouth.open={...Object.values(mouth)[0],scaleY:.6}
    doc.animations={dialogue:{slots:{Mouth:{attachment:[{time:3,name:'Mouth'}]}}}}
    doc.studio??={}
    doc.studio.audioTracks=[{name:'example',asset,start:0,length:asset.duration,trim:0,volume:1,pan:0,fadeIn:0,fadeOut:0}]
    state.loadDoc(doc,state.assets)
  })
  const psd=await doc()
  for(const theme of ['classic','atelier','aurora']){
    await page.click('#btn-theme')
    await page.click('[data-theme-option='+theme+']')
    await page.keyboard.press('Escape')
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme)
    await page.evaluate(()=>OSSA.app.showRoleRig())
    await page.waitForSelector('.rr-inspector canvas')
    await shots(theme,'role',false)
    await close()
    await page.evaluate(()=>OSSA.studio.open('多轨混音'))
    const mixer=page.locator('.sd-studio')
    await mixer.getByRole('button',{name:'编辑',exact:true}).click()
    await mixer.locator('summary').first().click()
    await mixer.locator('[data-mouth=cues]').waitFor({state:'attached'})
    await shots(theme,'mouth',false)
    await close()
    assert.ok(await doc()===psd,theme+' changed the PSD during a preview')
  }
  assert.deepEqual(errors,[])
  console.log('PASS three themes, unchanged project, paint, particles, art library, texture painter, composition, motion, mixer, mouth cues, role rig, diagnostics and monitor')
} finally {await browser?.close();server.kill()}
