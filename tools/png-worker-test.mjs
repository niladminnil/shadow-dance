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
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('studio.autosave', 'off'))
  await page.goto(url + '?locale=zh-CN&proj=samples/paper-robot/paper-robot.json')
  await page.waitForFunction(() => window.OSSA?.state?.skel?.boneByName.has('torso'))
  const result=await page.evaluate(async temp=>{
    const {imageToBytes}=await import('/src/editor/io.js')
    const {saveSnapshot}=await import('/src/editor/directory.js')
    const {Assets}=await import('/src/core/assets.js')
    const {createEmptyDoc}=await import('/src/core/spine.js')
    const {State}=await import('/src/editor/state.js')
    const w=1024,h=1024,img=new ImageData(w,h)
    for(let i=0;i<img.data.length;i+=4){
      img.data[i]=i/4%251;img.data[i+1]=i%241;img.data[i+2]=i%199;img.data[i+3]=(i>>2)%256
    }
    const bitmap=await createImageBitmap(img)
    const bytes=await imageToBytes(bitmap)
    const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).join('/')
    const expected=await digest(bytes)
    const worker=new Worker('/src/editor/png-worker.js')
    const copy=await createImageBitmap(bitmap)
    const data=await new Promise((ok,fail)=>{
      worker.onerror=fail
      worker.onmessage=({data})=>ok(data)
      worker.postMessage(copy,[copy])
    })
    worker.terminate()
    const assets=new Assets(),state=new State()
    assets.addImage('rgba',{width:w,height:h,image:bitmap})
    state.loadDoc(createEmptyDoc(),assets)
    const Native=window.Worker
    let attempts=0
    window.Worker=class {constructor(){attempts++;throw Error('worker not available')}}
    let r
    try{r=await saveSnapshot(state,temp+'/snapshot')}catch(e){r=e.message}finally{window.Worker=Native}
    const matches=expected===await digest(data)
    return {matches,width:bitmap.width,attempts,fallback:r?.written||r}
  },temp)
  assert.equal(result.width,1024)
  assert.ok(result.matches,JSON.stringify(result))
  assert.equal(result.attempts,1)
  assert.ok(typeof result.fallback==='number'&&result.fallback>=2,JSON.stringify(result))
  console.log('PASS worker transparent PNG SHA-256, live bitmap and worker unavailable fallback')
  assert.deepEqual(errors,[])
} finally { await browser?.close(); server.kill() }
