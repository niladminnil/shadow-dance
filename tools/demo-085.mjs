import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Reproducible, offline demonstration. The courier comes from samples/paper-robot.
// All scenery is drawn by this script, without external images, fonts or services.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const out=process.argv[2]
if (!out)throw Error('Usage: node tools/demo-085.mjs <output-directory>')
await mkdir(out,{recursive:true})
const stem=join(out,'Snowpost-085')
const project=stem+'.ossa.json',interactive=stem+'.html'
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
  const payload=await page.evaluate(async()=>{
    const {GRID,blankForm,compileWarp}=await import('/src/core/warp.js')
    const {newWarp,tessellateRegion,prepareWarp}=await import('/src/editor/warp.js')
    const {saveProject}=await import('/src/editor/io.js')
    const {particlePreset:fx}=await import('/src/core/particles.js')
    const {validateDoc}=await import('/src/core/validate.js')
    const s=OSSA.state,doc=s.doc
    s.setPlaying(false)
    s.projectName='雪夜邮局 · Snowpost'
    const width=540,height=356,scale=3
    const canvas=document.createElement('canvas')
    canvas.width=width*scale;canvas.height=height*scale
    const g=canvas.getContext('2d')
    g.scale(scale,scale)
    let seed=8541
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    function gradient(y0,y1,stops){
      const fill=g.createLinearGradient(0,y0,0,y1)
      stops.forEach(([k,c])=>fill.addColorStop(k,c))
      return fill
    }
    function rect(x,y,w,h,c,r=0){
      g.beginPath()
      g.roundRect(x,y,w,h,r)
      g.fillStyle=c;g.fill()
    }
    function oval(x,y,rx,ry,c){
      g.beginPath();g.ellipse(x,y,rx,ry,0,0,Math.PI*2)
      g.fillStyle=c;g.fill()
    }
    function stroke(points,c,w=1,closed=false){
      g.beginPath()
      for(const [x,y] of points)g.lineTo(x,y)
      if(closed){g.closePath();g.fillStyle=c;g.fill()}
      else {g.strokeStyle=c;g.lineWidth=w;g.stroke()}
    }
    const poly=(points,c)=>stroke(points,c,0,true)
    function glow(x,y,r,c){
      const tone=g.createRadialGradient(x,y,0,x,y,r)
      tone.addColorStop(0,c);tone.addColorStop(1,'#ffc68200')
      oval(x,y,r,r,tone)
    }
    function star(x,y,r,c) {
      poly([[x,y-r],[x+r*.17,y-r*.2],[x+r*.8,y],[x+r*.17,y+r*.2],
        [x,y+r],[x-r*.17,y+r*.2],[x-r*.8,y],[x-r*.17,y-r*.2]],c)
    }
    g.lineJoin='round';g.lineCap='round'
    rect(0,0,width,height,gradient(0,270,[[0,'#101938'],[.37,'#294970'],[.67,'#7982a5'],[.9,'#ffa989'],[1,'#ffd3aa']]))
    for(let i=0;i<175;i++){
      const x=random()*width,y=random()*180
      if(i%12===0)star(x,y,2+random()*3,'#fff7d7')
      else oval(x,y,.25+random()*.62,.6,'#e2f9ffb0')
    }
    const moon=[405,89]
    glow(...moon,96,'#ffe0ab95')
    oval(...moon,37,37,'#fff0c8')
    oval(392,79,6,6,'#fbe3b0')
    oval(402,74,2,2,'#fbe3b0')
    oval(424,99,8,8,'#fbe3b0')
    for(let i=0;i<18;i++)rect(random()*530,105+random()*75,20+random()*80,random()*2+.6,'#ffe6c43b',2)
    for(let k=0;k<2;k++) {
      const points=[[0,280]]
      for(let i=0;i<18;i++)points.push([i*34,145+48*k+random()*51])
      points.push([560,280])
      poly(points,k?'#315373':'#647699')
      for(let i=1;i<points.length-2;i++) {
        const [x,y]=points[i]
        if(y<points[i+1][1]&&y<points[i-1][1])poly([[x,y],[x+17,(y+points[i+1][1])/2],[x+3,y+6],[x-3,y+11],[x-9,y+8],[x-16,(y+points[i-1][1])/2]],'#c4ddee99')
      }
    }
    for(let layer=0;layer<2;layer++){
      for(let x=-10;x<550;){
        const w=15+random()*23,y=194+layer*32+random()*33,h=10+random()*17
        const c=layer?'#193451':'#385378'
        rect(x,y,w,282-y,c)
        rect(x+w*.7,y-h*.85,4,h,c)
        poly([[x-2,y+2],[x+w/2,y-h],[x+w+2,y+2]],c)
        stroke([[x-2,y],[x+w/2,y-h],[x+w+2,y]],layer?'#7294ad':'#aec6d5',2)
        for(let a=4;a<w-3;a+=7)for(let b=y+6;b<266;b+=11)if(random()<.63){
          const color=random()<.7?'#ffbf71':'#ffe3ac'
          rect(x+a,b,2.6,5.2,color,.6)
          glow(x+a+1,b+2,6,'#ffbf6530')
        }
        x+=w+.5
      }
    }
    const pine=(x,y,h,c)=>{
      rect(x-h*.025,y-h,h*.05,h,c)
      for(let i=0;i<5;i++){
        const w=h*(.12+i*.03),v=y-h*(1-i*.14)
        poly([[x,v],[x+w,v+h*.33],[x,v+h*.28],[x-w,v+h*.33]],c)
        stroke([[x-w*.79,v+h*.264],[x,v],[x+w*.37,v+h*.12]],'#87a9bd',1.4)
      }
    }
    for(const x of [2,26,53,105,142,384,417,473,498,526,547])pine(x,287,60+random()*80,'#112944')
    rect(0,273,width,90,gradient(271,356,[[0,'#d4e9ef'],[.26,'#a3c3d6'],[1,'#557b9c']]))
    oval(42,285,183,22,'#c5e0e9')
    oval(496,287,163,19,'#c5e0e9')
    for(let i=0;i<140;i++)oval(random()*width,278+random()*77,random()*8,.5,'#e9fbff60')
    for(const x of [0,540]){
      g.save()
      g.translate(x,0);if(x)g.scale(-1,1)
      const wire=Array.from({length:91},(_,i)=>[i*3,24+66*Math.sin(i*Math.PI/180)])
      stroke(wire,'#14243d',1.2)
      for(let i=3;i<90;i+=7){
        const [a,b]=wire[i]
        rect(a-.7,b,1.4,5,'#14243d')
        glow(a,b+6,14,'#ffbd7090')
        oval(a,b+6,2.1,2.9,i%4?'#fff1b1':'#ff9972')
      }
      pine(2,351,188,'#10253f')
      g.restore()
    }
    // Snow-covered letter box with its own miniature postmark.
    rect(86,237,7,72,'#193451',2)
    rect(73,304,33,5,'#193451',2)
    rect(55,215,70,45,'#9f3840',8)
    rect(56,211,68,40,'#e46649',7)
    rect(52,207,75,9,'#e6f4f5',4)
    rect(64,221,52,5,'#6a2f40',2)
    stroke([[79,232],[99,232],[99,245],[79,245],[79,232],[89,240],[99,232]],'#ffefca',1.7)
    oval(90,309,27,4,'#d6ebed')
    rect(448,136,5,173,'#172944',3)
    rect(440,293,21,16,'#172944',3)
    glow(451,138,69,'#ffaf728d')
    poly([[435,122],[466,122],[461,155],[440,155]],'#ffe399')
    stroke([[435,122],[466,122],[461,155],[440,155],[435,122]],'#162b41',3)
    poly([[430,122],[451,106],[471,122]],'#162b41')
    stroke([[431,120],[451,104],[471,120]],'#d9edf0',3)
    oval(451,101,4,4,'#ffd890')
    glow(450,137,27,'#ffdda390')
    oval(451,310,31,4,'#d6ebed')
    for(const x of [0,540])oval(x,366,144,36,'#213d5e')
    for(let i=0;i<120;i++)oval(random()*540,random()*349,.8,.8,'#f9fcff9c')
    s.assets.addImage('Snowpost',{image:canvas,width:canvas.width,height:canvas.height})
    doc.slots.unshift({name:'sky',bone:'root',attachment:'Snowpost'})
    const skin=doc.skins[0].attachments
    skin.sky={Snowpost:{type:'region',path:'Snowpost',width,height,x:0,y:135}}
    s.rebuild()
    const x='风向',y='仰角',press='投递'
    const input=(name,listener,min=-1)=>({name,listener,min,max:1,value:0})
    const guard=(to,op)=>({from:'idle',to,input:press,op:'>=',threshold:.5,match:'all',
      conditions:[{input:y,op,threshold:0}],hold:.12,exit:0,fade:.14})
    const finish=from=>({from,to:'idle',input:press,op:'<',threshold:.5,exit:.28,fade:.2})
    doc.studio={
      inputs:[input(x,'pointerX'),input(y,'pointerY'),input(press,'pressed',0)],
      drivers:[{input:x,target:'head',field:'rotation',from:-1,to:1,low:9,high:-9},
        {input:y,target:'head',field:'y',from:-1,to:1,low:-3,high:3}],
      transitions:[guard('wave','>='),guard('walk','<'),finish('walk'),finish('wave')],
      particles:[
        fx('snow',{name:'雪粉',layer:'slot',slot:'sky',width:515,y:295,rate:24,life:3.9,speed:52,size:6,endSize:2,opacity:.8,gravity:-6,wind:0,seed:352,
          rules:[{source:'input',input:x,target:'x',curve:'linear',low:-14,high:14},
            {source:'seed',target:'size',curve:'smooth',low:.5,high:1.4}]}),
        fx('stars',{name:'灯火',layer:'slot',slot:'sky',width:367,height:158,y:126,life:2,rate:13,size:10,endSize:3,speed:11,endColor:'#ffbc72',seed:72,
          rules:[{source:'input',input:y,target:'opacity',curve:'smooth',low:.16,high:1},
            {source:'time',target:'size',curve:'wave',frequency:.85,low:.75,high:1.5}]}),
        fx('stars',{name:'招手星光',clip:'wave',bone:'near-hand',space:'trail',width:14,height:10,life:.48,
          rate:29,size:15,endSize:2,endColor:'#ffba4e',speed:50,seed:77}),
        fx('lights',{name:'脚印',clip:'walk',bone:'near-foot',space:'trail',width:12,height:5,life:.4,rate:18,
          size:16,endSize:4,angle:162,speed:60,color:'#eeffff',endColor:'#7bb4ff',seed:91}),
      ]}
    Object.assign(skin.ribbon['neck-ribbon'],{x:-39,width:100})
    for(const [slot,name] of [['ribbon','neck-ribbon'],['face','face-open'],['face','face-smile'],['face','face-shut']]){
      const model=newWarp({slot,skin:'default',attachment:name},doc.studio.inputs)
      model.xInput=x;model.yInput=y
      model.forms=Array.from({length:9},(_,k)=>{
        const dx=k%3-1,dy=Math.floor(k/3)-1,form=blankForm()
        for(let j=0;j<GRID;j++)for(let i=0;i<GRID;i++){
          const u=i/(GRID-1),v=j/(GRID-1),idx=2*(j*GRID+i)
          form[idx]=slot==='ribbon'?.20*dx*(1-u):.09*dx+.035*dy*(.5-u)
          form[idx+1]=slot==='ribbon'?(1-u)*(.30*dy+.08*dx):.10*dy+.12*dy*(v-.5)
        }
        return form
      })
      const mesh=tessellateRegion(skin[slot][name],name,s.assets.resolve(name)?.region)
      const compiled=compileWarp(s.skel,s.skel.slotByName.get(slot),mesh)
      if(!compiled)throw Error(name)
      prepareWarp(doc,model,mesh,compiled,'bind').apply()
    }
    const track=values=>values.map((value,i)=>({time:i*.6,value}))
    doc.animations.idle.studioInputs={[x]:track([-.36,.18,.48,.14,-.36]),[y]:track([.18,.52,.19,-.15,.18])}
    s.rebuild()
    s.setAnim('idle',{time:.48})
    s.cam={...s.cam,x:0,y:135,zoom:1.25}
    const report=validateDoc(doc,{assets:s.assets})
    if(!report.ok)throw Error(JSON.stringify(report.errors))
    return (await saveProject(s,{download:false})).text
  })
  await writeFile(project,payload)
  const {html,png}=await page.evaluate(async raw=>{
    const {openProjectFile}=await import('/src/editor/io.js')
    const {exportInteractive}=await import('/src/ui/interactive-export.js')
    const {Renderer}=await import('/src/render/renderer.js')
    const s=OSSA.state
    await openProjectFile(s,new Blob([raw]))
    if(s.doc.studio.warps.length!==4||s.doc.studio.transitions.length!==4||!s.assets.resolve('Snowpost'))throw Error('Reload mismatch')
    const html=await (await exportInteractive(s)).blob.text()
    s.skel.inputOverrides={'风向':.46,'仰角':.7,'投递':1}
    s.skel.applyAnimationAtTime('wave',.9)
    const canvas=document.createElement('canvas'),r=new Renderer(canvas)
    r.begin({x:0,y:135,zoom:3},{w:1620,h:1068},[0,0,0,0])
    r.drawSkeleton(s.skel,s.assets,{meshFlipV:s.meshFlipV})
    return {html,png:canvas.toDataURL().split(',')[1]}
  },await readFile(project,'utf8'))
  assert.ok(html.includes('GPL-3.0-only'))
  await writeFile(interactive,html)
  await writeFile(stem+'.png',Buffer.from(png,'base64'))
  await page.goto(pathToFileURL(interactive).href)
  await page.waitForSelector('#notice[hidden]',{state:'attached'})
  const view=await page.locator('#stage').boundingBox()
  const move=(x,y)=>page.mouse.move(view.x+view.width*x,view.y+view.height*y)
  const wait=state=>page.waitForFunction(s=>document.querySelector('#state').textContent===s,state)
  for(const [v,state]of [[.26,'wave'],[.72,'walk']]) {
    await move(.6,v);await page.mouse.down();await wait(state)
    await page.mouse.up();await wait('idle')
  }
  await page.locator('#toggle').click()
  const frame=async x=>{
    await move(x,.4)
    return page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(document.querySelector('#stage').toDataURL())))))
  }
  const l=await frame(.2),r=await frame(.8)
  assert.ok(l!==r&&l===await frame(.2))
  assert.deepEqual(errors,[])
  await writeFile(join(out,'README.md'),await readFile(resolve(root,'docs/rd/DEMO-085.md')))
  console.log('PASS Snowpost · save, reopen, rendered PNG, offline pointer control, wave, walk, idle and reversible pixels')
}finally{await browser?.close();server.kill()}
