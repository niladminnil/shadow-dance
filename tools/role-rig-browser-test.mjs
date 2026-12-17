// Self-contained PSD import, automated rig and synchronous WebGL readback.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const temp=await mkdtemp(join(tmpdir(),'sd-semantic-'))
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
  if(process.env.OSSA_ROLE_ISOLATED){
    await p.route('**/src/main.js*',async route=>{
      const response=await route.fetch()
      await route.fulfill({response,body:await response.text()+"\nwindow.openRoleTest=async()=>{const {showRoleRig}=await import('./ui/role-rig.js');await showRoleRig({state,modal,t,panels})}"})
    })
  }
  await p.goto(url+'?locale=zh-CN')
  await p.waitForFunction(()=>window.OSSA?.state.doc)
  const report=await p.evaluate(async baseline=>{
    const {state:s,renderer:r}=window.OSSA
    const {importPsd,buildDocFromPsd}=await import('/src/editor/io.js')
    const {encodePsd}=await import('/src/core/psdwrite.js')
    const {rigLayers}=await import('/src/editor/layer-rig.js')
    const labels=['Torso','Head','Arm.L','Hand.L','upper_arm_R','lower_arm_R','右手','Prop']
    const layers=Array.from({length:64},(_,i)=>{
      const w=64,h=64,rgba=new Uint8Array(w*h*4)
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const hook=x>8&&x<29&&y>=7&&y<52&&(x<16||y<16||y>38)
        const dot=(x-47)**2+(y-26)**2<60
        const alpha=hook||dot?255:x===62&&y===62?3:0
        rgba.set([57+i,25+x*3,30+y*3,alpha],4*(y*w+x))
      }
      return {name:labels[i%8]+'_'+Math.floor(i/8),x:(i%8)*64,y:Math.floor(i/8)*64,w,h,rgba}
    })
    const bytes=encodePsd({width:512,height:512,layers})
    await importPsd(s,bytes.buffer,'role-check',r)
    const gl=r.gl
    function frame(){
      r.begin({x:0,y:0,zoom:1},{w:512,h:512},[0,0,0,0])
      r.drawSkeleton(s.skel,s.assets);r.flush()
      const pixels=new Uint8Array(512*512*4)
      gl.readPixels(0,0,512,512,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      return pixels
    }
    const original=JSON.stringify(s.doc),before=frame()
    const {rolePlan,applyRolePlan}=await import('/src/editor/role-rig.js')
    const start=performance.now()
    const result=baseline?rigLayers(s):applyRolePlan(s,rolePlan(s))
    const elapsed=performance.now()-start
    const times=[]
    for(let i=-8;i<40;i++){
      const t=performance.now()
      frame()
      if(i>=0)times.push(performance.now()-t)
    }
    times.sort((a,b)=>a-b)
    const after=frame(),delta=after.reduce((worst,v,i)=>Math.max(worst,Math.abs(v-before[i])),0)
    const changes=after.reduce((n,v,i)=>n+(v!==before[i]),0)
    const {exportSkel}=await import('/src/core/skel-write.js')
    const size42=exportSkel(s.doc).length,size43=exportSkel(s.doc,{version:'4.3.13'}).length
    const {validateDoc}=await import('/src/core/validate.js')
    const invalid=validateDoc(s.doc).errors
    s.undo()
    const undone=JSON.stringify(s.doc)===original
    s.redo()
    const replay=frame().every((v,i)=>v===after[i])
    s.undo()
    return {result,elapsed,p50:times[19],p95:times[37],delta,changes,size42,size43,invalid,undone,replay}
  },process.argv.includes('--baseline'))
  console.log(JSON.stringify(report))
  assert.equal(report.result.layers,64)
  assert.ok(report.undone&&report.replay)
  assert.deepEqual(report.invalid,[])
  assert.equal(report.delta,0)
  if(!process.argv.includes('--baseline')){
    assert.equal(report.result.islands,192)
    assert.equal(report.result.bones,72)
    assert.ok(report.result.vertices>64*4)
    if(process.env.OSSA_ROLE_ISOLATED){
      await p.addStyleTag({url:'/src/ui/role-rig.css'})
      await p.evaluate(()=>openRoleTest())
    }else{
      await p.locator('[data-menu=anim]').click()
      await p.locator('#ctxmenu button').filter({hasText:'部位与轮廓绑骨'}).first().click()
    }
    const panel=p.locator('.rr-root'),first=panel.locator('[data-role-layer="Head_0"]')
    await first.click()
    await panel.getByRole('button',{name:'全不选'}).click()
    const apply=p.locator('.modal-foot button:last-child')
    assert.equal(await apply.isDisabled(),true)
    await panel.getByRole('checkbox',{name:'Head_0',exact:true}).check()
    const part=panel.locator('[data-role-control=part]')
    assert.equal(await part.inputValue(),'head')
    await part.selectOption('arm')
    await panel.locator('[data-role-control=side]').selectOption('L')
    assert.equal(await panel.getByRole('checkbox',{name:'双骨弯曲'}).isChecked(),true)
    const canvas=panel.locator('canvas'),r=await canvas.boundingBox()
    const endpoint=await canvas.evaluate(c=>{
      const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data
      let x=0,y=0,count=0
      for(let i=0;i<data.length;i+=4)if(data[i]===255&&data[i+1]===248&&data[i+2]===203){
        count++;x+=i/4%c.width;y+=Math.floor(i/4/c.width)
      }
      return {x:x/count/c.width,y:y/count/c.height,count}
    })
    assert.ok(endpoint.count>100)
    const move=(x,y)=>p.mouse.move(r.x+x*r.width,r.y+y*r.height)
    await move(endpoint.x,endpoint.y)
    await p.mouse.down();await move(.52,.26);await p.mouse.up()
    assert.equal(await p.evaluate(()=>OSSA.state.doc.bones.length),1)
    if(process.env.OSSA_ROLE_DEMO)await p.locator('.modal').screenshot({path:process.env.OSSA_ROLE_DEMO})
    await apply.click()
    await p.waitForFunction(()=>!document.querySelector('.rr-root'))
    const changed=await p.evaluate(()=>{
      const s=OSSA.state,b=s.doc.bones[1],a=s.doc.skins[0].attachments.Head_0.Head_0
      const result={count:s.doc.bones.length,name:b.name,x:b.x,y:b.y,type:a.type}
      s.undo();result.undo=s.doc.bones.length
      s.redo();result.redo=s.doc.bones.length
      return result
    })
    assert.equal(changed.name,'Head_0_joint')
    assert.equal(changed.count,3)
    assert.equal(changed.type,'mesh')
    assert.ok(Math.abs(changed.x-(-160+.02*880/460*64))<1)
    assert.ok(Math.abs(changed.y-(224+.24*540/460*64))<1)
    assert.equal(changed.undo,1);assert.equal(changed.redo,3)
    console.log('PASS role correction, selection, axis drag, one-step apply and undo/redo',JSON.stringify(changed))
  }
  assert.deepEqual(errors,[])
}finally{await browser?.close();server.kill()}
