// Local, licensed runtime checkouts only. Each package is loaded live in an
// isolated browser process. No runtime code goes into the output directory.
import {stripTypeScriptTypes,createRequire} from 'node:module'
import {readFile,realpath,mkdir,writeFile} from 'node:fs/promises'
import {join,resolve,relative,isAbsolute,extname} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {profileGPU} from './windows-gpu-profile.mjs'
import {normalizeDoc,serializeDoc} from '../src/core/spine.js'

const args=process.argv.slice(2)
const reverse=args.at(-1)==='--reverse'
if (reverse) args.pop()
if(args.length!==5) throw Error('Usage: node tools/compare-webgl.mjs <new-output> <rigby2d> <Bone-2D> <open-bone> <spine-core-4.2/dist> [--reverse]')
assert.equal(process.platform,'win32','Windows GPU counters required')
const [out,...sources]=args
const root=resolve(import.meta.dirname,'..')
const roots={shadow:root}
for (const [i,name] of ['rigby','bone','openbone','spine42'].entries()) roots[name]=await realpath(sources[i])
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const asset=ext=>readFile(join(root,'samples/paper-robot/paper-robot.'+ext))
const atlas=(await asset('atlas')).toString(),image=await asset('png')
const fixture=JSON.stringify(serializeDoc(normalizeDoc(JSON.parse(await asset('json'))),{version:'4.2.0',strict:true}))
const sha256=hash(fixture)
assert.equal(sha256,'0c3af190f97a8c099000d30b49d6cf1e4793e6b122185608d8f7a2388178021a')
const absolute=resolve(out)
await mkdir(absolute)
const write=(name,data)=>writeFile(join(absolute,name),data,{flag:'wx'})
const report={sha256,atlas:hash(atlas),image:hash(image),node:process.version,reverse,runs:[]}
const url='http://127.0.0.1:18201'
const imports={'@openbone/core':'/runtime/packages/core/src/index.ts','@/':'/runtime/src/',
  zod:'/runtime/node_modules/zod/index.js',earcut:'/runtime/node_modules/earcut/src/earcut.js',
  immer:'/runtime/node_modules/immer/dist/immer.production.mjs',delaunator:'/runtime/node_modules/delaunator/index.js',
  'robust-predicates':'/runtime/node_modules/robust-predicates/index.js'}
const inside=(folder,file)=>{
  const part=relative(folder,file)
  assert.ok(part && !part.startsWith('..') && !isAbsolute(part),'Path outside module root')
}

async function browserPass(engine) {
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-gpu','--use-angle=d3d11']})
  const errors=[]
  try {
    const page=await browser.newPage({viewport:{width:1024,height:1024},serviceWorkers:'block'})
    const sources={}
    page.on('pageerror',e=>errors.push(String(e)))
    await page.route('**/*',async route=>{
      try {
        const req=new URL(route.request().url())
        assert.equal(req.origin,url)
        const key=decodeURIComponent(req.pathname)
        if(key==='/') {
          const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}
          return route.fulfill({contentType:'text/html',headers,body:'<script type="importmap">'+JSON.stringify({imports})+'</script><canvas></canvas>'})
        }
        if(key==='/robot.png')return route.fulfill({contentType:'image/png',body:image})
        if(key==='/favicon.ico')return route.fulfill({status:204})
        const external=key.startsWith('/runtime/')
        let dir=external?roots[engine]:root
        let name=key.slice(external?9:1)
        if (external && name.startsWith('node_modules/')) {
          // A pnpm workspace can link a named dependency outside the checkout.
          // Resolve only its explicitly allowed root, then check each file below it.
          const dep=name.split('/')[1]
          const allowed={bone:['delaunator','robust-predicates','immer'],openbone:['zod','earcut']}
          assert.ok(allowed[engine]?.includes(dep),'Unlisted package '+dep)
          dir=await realpath(join(dir,'node_modules',dep))
          name=name.slice(dep.length+14)
        }
        if(!external) assert.match(name,/^(src\/|tools\/compare-)/)
        const file=resolve(dir,extname(name)?name:name+'.ts')
        inside(dir,file)
        const location=await realpath(file)
        inside(dir,location)
        assert.match(location,/\.(m?js|ts)$/)
        const source=await readFile(location,'utf8')
        sources[key]=hash(source)
        const code=location.endsWith('.ts') ? stripTypeScriptTypes(source,{mode:'transform'}) : source
        await route.fulfill({contentType:'application/javascript',body:code})
      } catch(e) {
        errors.push(String(e))
        await route.abort()
      }
    })
    await page.goto(url+'/')
    const {pngs,...scene}=await page.evaluate(async input=>(await import('/tools/compare-browser-workload.mjs')).start(input),{engine,fixture,atlas})
    const profile=await profileGPU(page,browser)
    assert.equal(profile.rows.length,6)
    assert.deepEqual(errors,[])
    assert.equal(scene.diffs.length,3)
    assert.equal(pngs.length,3)
    const captures=[]
    for(const {clip,png} of pngs) {
      const file=engine+'-'+clip+'.png'
      const bytes=Buffer.from(png,'base64')
      await write(file,bytes)
      captures.push({file,sha256:hash(bytes)})
    }
    if (engine==='spine42') for (const clip of scene.diffs) {
      assert.ok(clip.translation<1e-4 && clip.axis<1e-5,clip.clip+' reference pose error')
    }
    const summary={fps:profile.timing.fps,p95ms:profile.timing.p95ms,solveP50us:profile.timing.cpuMedianUs,
      cpuMsPerFrame:profile.cpuMs/profile.timing.frames,
      gpuActivePercent:profile.rows.reduce((n,r)=>n+r.busiestPercent,0)/profile.rows.length}
    for (const k of ['private','workingSet','dedicated','shared']) {
      summary[k+'PeakMiB']=Math.max(...profile.rows.map(r=>r[k+'Bytes']))/1048576
    }
    console.error(engine,JSON.stringify(summary))
    return {engine,browser:browser.version(),scene,captures,summary,
      modules:Object.keys(sources).length,sourceHash:hash(JSON.stringify(Object.entries(sources).sort())),...profile}
  } catch(e) {
    console.error('Failed engine',engine,errors.slice(0,3))
    throw e
  } finally {await browser.close()}
}
const order=Object.keys(roots)
if (reverse) order.reverse()
for (const engine of order) {
  const run=await browserPass(engine)
  const first=report.runs[0]
  if (first) {
    assert.equal(run.scene.gpu,first.scene.gpu)
    assert.equal(run.browser,first.browser)
    const references=r=>r.scene.diffs.flatMap(c=>c.images.map(i=>i.reference))
    assert.deepEqual(references(run),references(first))
  }
  report.runs.push(run)
  await write(engine+'.json',JSON.stringify(run,null,2)+'\n')
}
await write('report.json',JSON.stringify(report,null,2)+'\n')
console.log('PASS five runtimes, live JS/TS solves, 45 images and six PID-filtered GPU samples each')
