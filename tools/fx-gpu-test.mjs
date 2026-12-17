// Particle budget, batching and GPU readback regression in an isolated Edge profile.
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
  const budget=await page.evaluate(async()=>{
    const {Renderer}=await import('/src/render/renderer.js')
    const {particlePreset,LIMITS}=await import('/src/core/particles.js')
    const r=new Renderer(document.createElement('canvas')),gl=r.gl
    const {state:s}=OSSA
    s.setAnim('walk');s.setTime(.62)
    const items=Array.from({length:8},(_,i)=>particlePreset('lights',{
      name:'layer'+i,seed:i+13,x:0,y:118,width:160,height:130,
      life:16,rate:350,variance:.12,size:5,endSize:3,speed:3,opacity:.25,shape:'disc'
    }))
    const bytes=new Uint8Array(256*256*4)
    const draw=arr=>{
      r.begin({x:0,y:130,zoom:.8},{w:256,h:256},[0,0,0,0])
      r.drawSkeleton(s.skel,s.assets,{particles:arr})
      gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL drawing failed')
      return {...r.stats}
    }
    const sha=async()=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
    const get=gl.getExtension('WEBGL_debug_renderer_info')
    const renderer=get?gl.getParameter(get.UNMASKED_RENDERER_WEBGL):'unknown'
    const plain=draw([]),before=await sha()
    const atBirth=draw(items)
    // .62 * 350 is exactly 217. The newest birth consumes budget but has zero opacity.
    s.setTime(.621)
    const one=draw(items.slice(0,1)),all=draw(items),after=await sha()
    const times=[]
    for(let i=0;i<35;i++){
      const start=performance.now()
      draw(items)
      if(i>=5)times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    return {renderer,allocatedAtBirth:atBirth.fxAllocated,limited:all.fxLimited,fxTotal:all.fxDraws,atBirth:atBirth.particles,one:one.particles,all:all.particles,max:LIMITS.particles,fxDraws:all.drawCalls-plain.drawCalls,
      vertices:all.vertices-plain.vertices,before,after,p50:times[14],p95:times[28]}
  })
  console.log(JSON.stringify(budget))
  assert.equal(budget.atBirth,4092)
  assert.equal(budget.one,1024)
  assert.equal(budget.all,4096)
  assert.equal(budget.vertices,budget.all*4)
  assert.ok(budget.fxDraws>=1&&budget.fxDraws<=4)
  if(!process.argv.includes('--baseline')){
    assert.equal(budget.allocatedAtBirth,4096)
    assert.equal(budget.limited,true)
    assert.equal(budget.fxTotal,1)
    assert.equal(budget.fxDraws,1)
  }
  assert.notEqual(budget.before,budget.after)
  assert.deepEqual(errors,[])
} finally {await browser?.close();server.kill()}
