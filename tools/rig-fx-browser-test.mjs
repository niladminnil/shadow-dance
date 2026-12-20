// Exercise real Canvas PNG encoding and the same built-in artwork as WebGL.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const server=spawn(process.execPath,['serve.mjs','.','0','--headless'],{
  cwd:resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
  const url=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(Error('Server exit '+code)))
    server.stdout.on('data',bytes=>{const site=/http:\/\/127\.0\.0\.1:\d+\//.exec(String(bytes));if(site)ok(site[0])})
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--no-proxy-server']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(url+'src/core/particles.js')
  const results=await page.evaluate(async()=>{
    const {exportUnityRig}=await import('/src/core/unity-rig.js')
    const {exportGodotRig}=await import('/src/core/godot-rig.js')
    const {createEmptyDoc}=await import('/src/core/spine.js')
    const {particlePreset}=await import('/src/core/particles.js')
    const {particleSprite}=await import('/src/render/particle-sprites.js')
    const {unzip}=await import('/src/core/zip.js')
    const doc=createEmptyDoc()
    const art=document.createElement('canvas')
    art.width=24;art.height=9
    const ctx=art.getContext('2d')
    ctx.fillStyle='#d94595';ctx.fillRect(0,0,17,9)
    ctx.fillStyle='#43c59e';ctx.fillRect(12,0,12,4)
    const assets={images:new Map([['shared',{kind:'image',image:art}]])}
    doc.animations={move:{bones:{root:{translatex:[{value:0},{time:1,value:110}]}}}}
    const particles=['edge','silk','beam'].map(trailMaterial=>particlePreset('sword',{bone:'root',trailMaterial,halo:0}))
    particles.push(particlePreset('stars',{image:'shared',originalColor:true,bone:'root',halo:0,
      trailWidth:12,trailImage:'shared',uvRepeat:3.25,uvSpeed:-2.5}))
    doc.studio={particles}
    const expected=[particleSprite('ribbon-edge').image,particleSprite('spark').image,
      particleSprite('ribbon-silk').image,particleSprite('ribbon-beam').image,art]
    const results=[]
    for(const [name,fn,path] of [['unity',exportUnityRig,'Assets/Resources/ShadowDanceRig/rig.json'],
      ['godot',exportGodotRig,'Rig/skeleton.json']]){
      const out=await fn({doc,animName:'move',assets})
      const files=await unzip(new Uint8Array(await out.blob.arrayBuffer()))
      const data=JSON.parse(new TextDecoder().decode(files[path]))
      const read=key=>JSON.parse(new TextDecoder().decode(files[key]))
      const sizes=[]
      for(const [i,source] of expected.entries()){
        const bytes=files[data.textures?.[i]||'Assets/Resources/ShadowDanceRig/tex'+i+'.bytes']
        // Verify bit-for-bit PNG identity before a browser premultiplies
        // semitransparent RGB during decode and Canvas readback.
        const blob=await new Promise(resolve=>source.toBlob(resolve,'image/png'))
        const raw=new Uint8Array(await blob.arrayBuffer())
        if(bytes.length!==raw.length||raw.some((x,j)=>x!==bytes[j]))throw Error(name+' changed encoded PNG '+i)
        const target=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
        const canvas=document.createElement('canvas')
        canvas.width=target.width;canvas.height=target.height
        const g=canvas.getContext('2d')
        g.drawImage(target,0,0)
        const pixels=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data
        const a=pixels(source),b=pixels(canvas)
        if(a.length!==b.length||a.some((x,j)=>(j%4===3||a[(j&~3)+3]===255)&&x!==b[j]))
          throw Error(name+' changed alpha or opaque color '+i)
        sizes.push(a.length/4)
        target.close()
      }
      results.push({name,sizes,count:data.textureCount??data.textures.length,
        ids:data.fx.map(p=>p.textureId),last:data.fx.at(-1).original,
        warnings:read('shadow-dance.runtime.json').warnings.join(' ')})
    }
    return results
  })
  assert.deepEqual(errors,[])
  for(const x of results){
    assert.equal(x.count,5)
    assert.deepEqual(x.ids,[1,2,3,2,4,2,5,5])
    assert.equal(x.last,true)
    assert.doesNotMatch(x.warnings,/近似|缺失|未支持/)
    console.log('PASS',x.name,x.sizes.reduce((a,b)=>a+b,0),'pixels, 8 passes, 5 textures')
  }
}finally{
  await browser?.close()
  server.kill()
}
