import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const { chromium }=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT || 'playwright')
const server=spawn(process.execPath,['serve.mjs','.','0','--headless'],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server exit '+code)))
    server.stdout.on('data',b=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(b.toString());if(site)ok(site[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--enable-unsafe-swiftshader','--no-proxy-server']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url+'src/core/particles.js')
  const result=await page.evaluate(async()=>{
    const {Renderer}=await import('/src/render/renderer.js')
    const {particlePreset}=await import('/src/core/particles.js')
    const {createEmptyDoc}=await import('/src/core/spine.js')
    const {Skeleton}=await import('/src/core/skeleton.js')
    const doc=createEmptyDoc()
    doc.animations={move:{duration:2,bones:{root:{translatex:[{value:0},{time:2,value:200}]}}}}
    const skel=new Skeleton(doc)
    skel.applyAnimationAtTime('move',1)
    const r=new Renderer(document.createElement('canvas')),gl=r.gl
    const image=document.createElement('canvas')
    image.width=24;image.height=6
    const c=image.getContext('2d')
    c.fillStyle='#f00';c.fillRect(0,0,12,6);c.fillStyle='#00f';c.fillRect(12,0,12,6)
    const assets={images:new Map([['strip',{kind:'image',name:'strip',image}]])}
    const draw=(particles,alpha=1)=>{
      r.begin({x:50,y:0,zoom:1},{w:120,h:64},[.4,.4,.4,alpha])
      r.drawSkeleton(skel,assets,{particles})
      if(gl.getError()!==gl.NO_ERROR||gl.getParameter(gl.SAMPLER_BINDING)!==null)throw new Error('GL state leak')
      const data=new Uint8Array(120*64*4)
      gl.readPixels(0,0,120,64,gl.RGBA,gl.UNSIGNED_BYTE,data)
      const color=x=>Array.from(data.slice((32*120+x)*4,(32*120+x+1)*4))
      return {data,center:color(60),edge:color(2),stats:{...r.stats}}
    }
    const sprite=particlePreset('stars',{shape:'disc',rate:0,burst:1,width:0,height:0,x:50,y:0,
      life:2,speed:0,sway:0,opacity:.5,size:40,endSize:40,variance:0,color:'#ff0000',endColor:'#ff0000'})
    const modes=['normal','additive','multiply','screen'].map(blend=>{
      const {center,edge}=draw([{...sprite,blend}])
      const transparent=draw([{...sprite,blend}],0)
      return {center,edge,alpha:transparent.center[3]}
    })
    const batch=draw(Array(4).fill({...sprite,burst:512,rate:500,warm:true,life:6})).stats
    const strip=particlePreset('sword',{rate:0,bone:'root',trailImage:'strip',trailWidth:28,trailDuration:1,
      color:'#ffffff',endColor:'#ffffff',trailTaper:0,blend:'normal'})
    const a=draw([strip]),b=draw([{...strip,uvRepeat:3}]),d=draw([{...strip,uvRepeat:3,uvSpeed:.5}])
    const diff=(u,v)=>u.data.reduce((n,x,i)=>n+(x!==v.data[i]),0)
    return {modes,batch,repeat:diff(a,b),scroll:diff(b,d),replay:diff(a,draw([strip])),
      missing:diff(draw([{...strip,trailImage:'missing'}]),draw([{...strip,trailImage:''}]))}
  })
  console.log(JSON.stringify(result))
  const expected=[[179,51,51,255],[230,102,102,255],[102,51,51,255],[179,102,102,255]]
  for(const [i,m] of result.modes.entries()){
    assert.ok(m.center.every((x,j)=>Math.abs(x-expected[i][j])<=2))
    assert.deepEqual(m.edge,[102,102,102,255])
    assert.ok(Math.abs(m.alpha-128)<=1)
  }
  assert.equal(result.batch.fxAllocated,4096)
  assert.equal(result.batch.fxLimited,true)
  assert.equal(result.batch.fxDraws,1)
  assert.ok(result.repeat>500&&result.scroll>500)
  assert.equal(result.replay,0)
  assert.equal(result.missing,0)
  assert.deepEqual(errors,[])
  console.log('PASS GPU batching, blend readback, transparent coverage, repeat, scroll, missing fallback and sampler isolation')
}finally{await browser?.close();server.kill()}
