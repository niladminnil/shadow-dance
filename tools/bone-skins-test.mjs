// Run with --browser for the real picker and rendering checks in Edge.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { boneDisplay, boneSkin, boneTones } from '../src/editor/bone-display.js'
import { boneSkinFile, freeSkinName, maxBoneSkins, maxSkinName, readBoneSkinFile, readBoneSkins, skinName } from '../src/editor/bone-skins.js'
import { boneSkinMessages } from '../src/i18n/bone-skins.js'

for(const values of Object.values(boneSkinMessages)){
  assert.equal(values.length,4)
  assert.ok(values.every(v=>v.trim()))
}
const legacy=boneDisplay({tone:'mint',scale:1.3,alpha:.4,links:true,labels:false})
assert.equal(legacy.body,boneTones.mint[1])
assert.equal(legacy.links,true)
assert.equal(legacy.outline,'cone')
assert.equal(boneDisplay().outline,'ring')
const oldFile=JSON.parse(boneSkinFile('Old',legacy))
delete oldFile.skin.outline
assert.equal(readBoneSkinFile(JSON.stringify(oldFile)).skin.outline,'cone')
oldFile.skin.outline='unknown'
assert.equal(readBoneSkinFile(JSON.stringify(oldFile)),null)
assert.equal(readBoneSkinFile(boneSkinFile('New',boneDisplay())).skin.outline,'ring')
assert.equal(legacy.labels,false)
assert.equal(legacy.surface,'satin')
assert.equal(boneSkin({tone:['sky']}).tone,'sky')
assert.equal(boneSkin({tone:'constructor',body:'url(bad)'}).body,boneTones.sky[1])
assert.equal(boneSkin({surface:'hollow'}).surface,'satin')
assert.equal(boneSkin({pivot:0}).pivot,.2)
assert.equal(boneSkin({taper:8}).taper,.75)
assert.equal(boneSkin({taper:-8}).taper,-.75)
assert.equal(boneSkin({edge:-1}).edge,.25)
assert.equal(boneSkin({edge:Infinity}).edge,1)
const custom=boneDisplay({...legacy,selected:'#FF77AA',body:'#334455',surface:'facet',pivot:.42,taper:.3})
const file=boneSkinFile('关节 1',custom)
const item=readBoneSkinFile(file)
assert.equal(item.name,'关节 1')
assert.deepEqual(item.skin,boneSkin(custom))
assert.equal(item.skin.selected,'#ff77aa')
assert.ok(!('links' in item.skin))
assert.ok(!('labels' in item.skin))
for(const invalid of [null,'{','[]','{}','x'.repeat(9000),file.replace('#334455','red'),file.replace('0.42','7.1'),file.replace('"version": 1','"version": 8')])assert.equal(readBoneSkinFile(invalid),null)
assert.deepEqual(readBoneSkins(JSON.stringify([null,item,{...item,skin:{}},item])),[item])
assert.deepEqual(readBoneSkins('{'),[])
assert.equal(freeSkinName([item],'关节 1'),'关节 1 (2)')
assert.equal(skinName('\u0000\u202E  '),'')
const name='⚙'.repeat(maxSkinName)
assert.equal(freeSkinName([{name}],name).length,maxSkinName)
const all=Array.from({length:maxBoneSkins},(_,i)=>({name:skinName(i+'𠮷'.repeat(40)),skin:item.skin}))
assert.ok(JSON.stringify(all).length<32768)
assert.ok(JSON.stringify(custom).length<2048)
assert.deepEqual(readBoneSkins(JSON.stringify(all)),all)
console.log('PASS bone appearance migration, palette bounds, role colors, library limits, JSON validation and round-trip')

if(process.argv.includes('--browser'))await browserTest()

async function browserTest(){
  const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
  const root=resolve(import.meta.dirname,'..')
  const temp=await mkdtemp(join(tmpdir(),'shadow-bone-skin-'))
  const server=spawn(process.execPath,['serve.mjs','.','0','--headless','--write-root',temp],{cwd:process.env.OSSA_BROWSER_ROOT||root,windowsHide:true,stdio:['ignore','pipe','inherit']})
  let browser
  try {
    const url=await new Promise((ok,fail)=>{
      server.on('exit',code=>fail(new Error('Server exit '+code)))
      server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString()); if(site)ok(site[0])})
    })
    browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
    const page=await browser.newPage({viewport:{width:1480,height:920}})
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    page.setDefaultTimeout(12000)

    await page.goto(url+'?locale=zh-CN')
    await page.waitForFunction(()=>window.OSSA?.state.doc)
    const panel=page.locator('#sd-bone-panel')
    const open=()=>page.locator('#bone-display').click()
    const action=key=>panel.locator('[data-action="'+key+'"]').click()
    const field=name=>panel.locator('[name="'+name+'"]')
    const prefs=()=>page.evaluate(()=>OSSA.state.view.boneDisplay)
    const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yingwu.boneSkins')))
    const screenshot=async name=>{
      if(process.env.OSSA_BONE_LOG)await panel.screenshot({path:join(process.env.OSSA_BONE_LOG,name+'.png')})
    }
    const original=await page.evaluate(()=>({doc:JSON.stringify(OSSA.state.doc),dirty:OSSA.state.dirty}))
    await open()
    assert.equal((await prefs()).outline,'ring')
    await panel.locator('[data-outline=cone]').click()
    assert.equal((await prefs()).outline,'cone')
    await action('undo')
    assert.equal((await prefs()).outline,'ring')
    await panel.locator('[data-tone=peach]').click()
    await field('links').check()
    await field('selected').fill('#50e0f1')
    await field('taper').fill('70')
    await field('edge').fill('144')
    await panel.locator('[data-surface=flat]').click()
    const edited=await prefs()
    assert.equal(edited.selected,'#50e0f1')
    assert.equal(edited.taper,.7)
    assert.equal(edited.edge,1.44)
    assert.equal(edited.surface,'flat')
    await action('undo')
    assert.equal((await prefs()).surface,'facet')
    await action('redo')
    assert.deepEqual(await prefs(),edited)
    await action('save-as')
    await field('skinName').fill('晨曦')
    await action('confirm')
    assert.equal((await saved())[0].name,'晨曦')
    await screenshot('bone-skin')
    await field('alpha').fill('95')
    await action('update')
    await action('rename')
    await field('skinName').fill('月色')
    await action('confirm')
    assert.equal((await saved())[0].name,'月色')
    assert.equal((await saved())[0].skin.alpha,.95)
    await action('reset')
    assert.deepEqual(await prefs(),boneDisplay())
    await field('boneSkin').selectOption('月色')
    assert.equal((await prefs()).links,false)
    assert.equal((await prefs()).taper,.7)
    const [download]=await Promise.all([page.waitForEvent('download'),action('export')])
    const raw=await readFile(await download.path(),'utf8')
    assert.deepEqual(readBoneSkinFile(raw),(await saved())[0])
    async function load(text){
      const [fc]=await Promise.all([page.waitForEvent('filechooser'),action('import')])
      await fc.setFiles({name:'skin.json',mimeType:'application/json',buffer:Buffer.from(text)})
    }
    await load('{}')
    await panel.locator('[role=status]').waitFor({state:'visible'})
    assert.equal((await saved()).length,1)
    await load(raw)
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yingwu.boneSkins')).length===2)
    assert.equal((await saved())[1].name,'月色 (2)')
    await action('remove')
    await action('confirm')
    assert.equal((await saved()).length,1)
    await action('undo')
    assert.equal((await saved()).length,2)
    await action('redo')
    await page.keyboard.press('Escape')
    assert.ok(await panel.isHidden())
    assert.deepEqual(await page.evaluate(()=>({doc:JSON.stringify(OSSA.state.doc),dirty:OSSA.state.dirty})),original)
    await page.reload()
    await page.waitForFunction(()=>window.OSSA?.state.doc)
    assert.equal((await prefs()).taper,.7)
    await open()
    assert.equal(await field('boneSkin').inputValue(),'月色')

    const rings=await page.evaluate(async()=>{
      const {paintBone,boneDisplay}=await import('/src/editor/bone-display.js')
      const c=document.createElement('canvas');c.width=200;c.height=60
      const g=c.getContext('2d',{willReadFrequently:true})
      const width=x=>Array.from(g.getImageData(x,0,1,60).data).filter((v,i)=>i%4===3&&v>110).length
      const samples=[]
      for(const role of ['passive','selected','hover'])for(const surface of ['flat','satin','facet']){
        const display=boneDisplay({outline:'ring',surface})
        for(const length of [0,.01,4,12,144]){
          g.clearRect(0,0,200,60)
          paintBone(g,{head:{x:24,y:30},tail:{x:24+length,y:30},length,clearance:6},role,display)
          samples.push([length,g.getImageData(24,30,1,1).data[3],...[24,32,57,110,145,166].map(width)])
        }
      }
      return samples
    })
    for(const [length,hole,ring,base,peak,mid,tip,gap] of rings){
      assert.ok(hole===0 && ring>0 && gap===0,'ring/hole '+length)
      if(length===144)assert.ok(base<peak && peak>mid && mid>tip && tip>0,[base,peak,mid,tip].join())
    }
    const contours=await page.evaluate(async()=>{
      const {paintBone,boneDisplay}=await import('/src/editor/bone-display.js')
      const c=document.createElement('canvas');c.width=170;c.height=48
      const g=c.getContext('2d')
      const width=x=>Array.from(g.getImageData(x,0,1,48).data).filter((v,i)=>i%4===3&&v>120).length
      const samples=[]
      for(const taper of [-.75,0,.75])for(const surface of ['satin','flat','facet'])for(const role of ['passive','hover','selected']){
        const style=boneDisplay({surface,taper,scale:1.7})
        for(const length of [0,2,7,120]){
          g.clearRect(0,0,170,48)
          paintBone(g,{head:{x:24,y:24},tail:{x:24+length,y:24},length},role,style)
        }
        samples.push([15,24,64,104,136,148].map(width))
      }
      return samples
    })
    for(const [back,base,mid,near,end,after] of contours)assert.ok(back>0 && back<base && base>mid && mid>near && near>end && end>0 && !after,[back,base,mid,near,end,after].join())
    for(const loc of ['zh-CN','en','de','ru','ja']){
      await page.setViewportSize({width:1280,height:720})
      await page.goto(url+'?locale='+loc)
      await page.waitForFunction(()=>window.OSSA?.state.doc)
      await open()
      for(const theme of ['classic','atelier','aurora']){
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
        const layout=await panel.evaluate(el=>{
          const r=el.getBoundingClientRect()
          return el.scrollWidth<=el.clientWidth+1 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth
        })
        assert.ok(layout,'panel overflow '+loc+' '+theme)
        if(loc==='zh-CN'||(loc==='ru'&&theme==='classic'))await screenshot(theme+'-'+loc)
      }
    }
    // A desktop window sees preferences through the WebView bridge, even
    // when its localStorage was created on a different loopback port.
    await page.addInitScript(()=>{
      const listeners=[]
      window.testUI={boneDisplay:JSON.stringify({tone:'mint',scale:1.2,links:true}),boneSkins:'[]'}
      window.testWrites=[]
      window.chrome.webview={
        addEventListener(key,listener){if(key==='message')listeners.push(listener)},
        postMessage({channel,id,method,patch}){
          if(patch?.ui){
            window.testWrites.push(patch.ui)
            Object.assign(window.testUI,patch.ui)
          }
          const value=method==='readUI'?{...window.testUI}:{ui:{...window.testUI}}
          queueMicrotask(()=>listeners.forEach(listener=>listener({data:{channel,id,value,ok:true}})))
        }
      }
    })
    await page.goto(url+'?locale=zh-CN')
    await page.waitForFunction(()=>window.OSSA?.state.doc && OSSA.state.view.boneDisplay.tone==='mint')
    assert.equal((await prefs()).links,true)
    await open()
    await panel.locator('[data-tone=ink]').click()
    await action('close')
    await page.waitForFunction(()=>window.testWrites.some(ui=>ui.boneDisplay))
    assert.equal(await page.evaluate(()=>testWrites.some(ui=>ui.boneSkins)),false)
    await page.evaluate(()=>{
      testUI.boneDisplay=JSON.stringify({tone:'peach',alpha:.66})
      window.dispatchEvent(new Event('focus'))
    })
    await page.waitForFunction(()=>OSSA.state.view.boneDisplay.tone==='peach')
    assert.equal((await prefs()).alpha,.66)
    await open()
    await action('save-as')
    await field('skinName').fill('外观')
    await action('confirm')
    await action('close')
    await page.waitForFunction(()=>window.testWrites.some(ui=>ui.boneSkins))
    assert.equal(await page.evaluate(()=>JSON.parse(testUI.boneSkins)[0].name),'外观')
    assert.equal(await page.evaluate(()=>testWrites.some(ui=>ui.boneSkins && ui.boneDisplay)),false)
    assert.deepEqual(errors,[])
    console.log('PASS Edge preview, desktop preference bridge, undo/redo, five locales, material contours, library, import/export, reload and isolated project history')
  }finally{await browser?.close();server.kill()}
}
