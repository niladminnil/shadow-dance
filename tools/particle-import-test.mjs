// Run with OSSA_PLAYWRIGHT and Edge. No codecs or network required by the tests.
// Original 16x16 quadrant fixtures, encoded with Pillow. First frame red, second blue.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const samples={
  avifs:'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',
  avif:'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAGGbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAHeAAAAUAACAAAAAQAAAa4AAAAwAAAAQmlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABppbmZlAgAAAAACAABhdjAxQWxwaGEAAAAAGmlyZWYAAAAAAAAADmF1eGwAAgABAAEAAADDaXBycAAAAJ1pcGNvAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAAA5waXhpAAAAAAEIAAAADGF2MUOBABwAAAAAOGF1eEMAAAAAdXJuOm1wZWc6bXBlZ0I6Y2ljcDpzeXN0ZW1zOmF1eGlsaWFyeTphbHBoYQAAAAAeaXBtYQAAAAAAAAACAAEEAQKDBAACBAEFhgcAAACIbWRhdBIACgUYDP/YVDIlRAAAxQBEmY7J9ZM597jSLkMbeb8q/epKe2AU1pEMGn7o7rkR4BIACgkYDP/YICGg0IAyQUQAAMR8wwLnH46LFWoN6bez+67kxAcEKsMIYvFQintA3H4j5Sl0iM+QjIxFHQVFYn5oIxb/ZzwPnKAfJLqEs3OA',
  gif:'R0lGODlhEAAQAIEAAAAAAP8AAAD/AAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQBBQAAACwAAAAAEAAQAAAIPQADCBwoEIDBgwYJEkSIUOFAhgcdFoQIQGIAihUlYrS4USNGigJCigyJceTIkiZJgkwpAGVKlyZhnlyZMiAAIfkEAQUAAAAsAAAAAAgACACBAAAAAP8AAAD/AAAACA8ABQgcSLCgwYMIEypMGBAAOw==',
  ico:'AAABAAEAEBAAAAAAIABoAAAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAQAAAAEAgGAAAAH/P/YQAAAC9JREFUeJxj/M/A8J8BD2AEI9yAiYFCwDRqAMPAhwEjQRX/GRpo6gKmUQMYBj4MADSHA54mrm+nAAAAAElFTkSuQmCC',
  png:'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAQAAAAEAAAAAAAAAAAAAEAFAAAdf5BXwAAAC9JREFUeJxj/M/A8J8BD2AEI9yAiYFCwDRqAMPAhwEjQRX/GRpo6gKmUQMYBj4MADSHA54mrm+nAAAAGmZjVEwAAAABAAAACAAAAAgAAAAAAAAAAAABABQAAH+F3swAAAAaZmRBVAAAAAJ4nGNkYPj/nwEPYMInOXwUAAAQXQIOxEPgMAAAAABJRU5ErkJggg==',
  webp:'UklGRpoAAABXRUJQVlA4WAoAAAASAAAADwAADwAAQU5JTQYAAAAAAAAAAABBTk1GPgAAAAAAAAAAAA8AAA8AADIAAAJWUDhMJQAAAC8PwAMQFyAQSNofeo35DwFB0XOmB3aDQIAwadKpg4j+R8EDXQIAQU5NRigAAAAAAAAAAAAHAAAHAAAyAAAAVlA4TA8AAAAvB8ABAAcQ0f/+ByKi/wEA',
  tga:'AAAKAAAAAAAAAAAAEAAQACAIhwAAAACHAP8AgIcAAAAAhwD/AICHAAAAAIcA/wCAhwAAAACHAP8AgIcAAAAAhwD/AICHAAAAAIcA/wCAhwAAAACHAP8AgIcAAAAAhwD/AICHAAD//4cAAAAAhwAA//+HAAAAAIcAAP//hwAAAACHAAD//4cAAAAAhwAA//+HAAAAAIcAAP//hwAAAACHAAD//4cAAAAAhwAA//+HAAAAAAAAAAAAAAAAVFJVRVZJU0lPTi1YRklMRS4A',
}
const {chromium}=createRequire(import.meta.url)(process.env.OSSA_PLAYWRIGHT||'playwright')
const server=spawn(process.execPath,['serve.mjs','.','0','--headless'],{
  cwd:process.env.OSSA_BROWSER_ROOT||resolve(import.meta.dirname,'..'),
  windowsHide:true,stdio:['ignore','pipe','inherit']
})
const baseline=process.argv.includes('--baseline')
let browser
try{
  const origin=await new Promise((ok,fail)=>{
    server.on('exit',code=>fail(new Error('Server stopped '+code)))
    let log=''
    server.stdout.on('data',buf=>{
      log+=buf
      const url=log.match(/http:\/\/127\.0\.0\.1:\d+\//)
      if(url)ok(url[0])
    })
  })
  browser=await chromium.launch({channel:process.env.OSSA_BROWSER||'msedge',headless:true,args:['--no-proxy-server']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(origin+'src/core/assets.js')
  const result=await page.evaluate(async({samples,baseline})=>{
    const {imageFromBlob}=await import('/src/core/assets.js')
    const {encodePsd}=await import('/src/core/psdwrite.js')
    const input=document.createElement('canvas')
    input.width=input.height=16
    const g=input.getContext('2d')
    g.fillStyle='red';g.fillRect(0,0,8,8)
    g.fillStyle='#00ff0080';g.fillRect(8,8,8,8)
    const png=await new Promise(ok=>input.toBlob(ok))
    const jpg=await new Promise(ok=>input.toBlob(ok,'image/jpeg',.95))
    const webp=await new Promise(ok=>input.toBlob(ok,'image/webp',.95))
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect fill="red" width="8" height="8"/><rect fill="lime" fill-opacity=".5" x="8" y="8" width="8" height="8"/></svg>'
    const psd=encodePsd({width:16,height:16,layers:[{name:'base',x:0,y:0,w:16,h:16,rgba:g.getImageData(0,0,16,16).data}]})
    const bmp=new Uint8Array(54+16*16*3),view=new DataView(bmp.buffer)
    bmp.set([66,77]);bmp[10]=54;bmp[14]=40;bmp[18]=16;bmp[22]=16;bmp[26]=1;bmp[28]=24
    view.setUint32(2,bmp.length,true)
    for(let i=8;i<16;i++)for(let j=0;j<8;j++)bmp[54+(i*16+j)*3+2]=255
    const bin=key=>Uint8Array.from(atob(samples[key]),c=>c.charCodeAt(0))
    const files={png,jpg,webp,gif:bin('gif'),bmp,avif:bin('avif'),avifs:bin('avifs'),ico:bin('ico'),psd,tga:bin('tga'),svg,
      apng:bin('png'),'motion.webp':bin('webp')}
    const data={}
    const {decodeParticle}=baseline?{}:await import("/src/ui/particle-import.js")
    async function decode(file){
      if(!baseline)return decodeParticle(file)
      const {image,width,height}=await imageFromBlob(file)
      const canvas=document.createElement('canvas')
      canvas.width=width;canvas.height=height
      canvas.getContext('2d').drawImage(image,0,0)
      image.close?.()
      return {canvas}
    }
    const mime={svg:'image/svg+xml',ico:'image/x-icon',avif:'image/avif'}
    for(const [ext,bytes] of Object.entries(files)){
      const file=new File([bytes],'花火.'+ext,{type:mime[ext]||bytes.type||''})
      try{
        const {canvas,name,warning}=await decode(file)
        const pixel=(x,y)=>Array.from(canvas.getContext('2d').getImageData(x,y,1,1).data)
        data[ext]={w:canvas.width,h:canvas.height,red:pixel(4,4),transparent:pixel(12,4)[3],green:pixel(12,12)[3],name,warning}
      }catch(e){data[ext]={error:e.message}}
    }
    const extra={}
    if(!baseline){
      const {selectLocale}=await import('/src/i18n/index.js')
      const names=['zh-CN','en','ja','ru','de']
      extra.localized=[]
      for(const code of names){
        await selectLocale(code)
        const decoded=await decode(new File([files.gif],'../花火.GIF'))
        let issue
        try{await decode(new File(['no image'],'bad.png'))}catch(e){issue=e.message}
        extra.localized.push([issue,decoded.warning,decoded.name])
      }
      await selectLocale(names[0])
      const badPsd=psd.slice()
      badPsd[23]=16
      const tga=new Uint8Array([0,0,2,0,0,0,0,0,0,0,0,0,2,0,1,0,24,48,0,0,255,0,255,0])
      const right=await decode(new File([tga],'right.tga'))
      extra.rightToLeft=Array.from(right.canvas.getContext('2d').getImageData(0,0,2,1).data)
      const rawPsd=new Uint8Array(43)
      rawPsd.set(psd.subarray(0,26))
      new DataView(rawPsd.buffer).setUint16(12,3)
      rawPsd[17]=1;rawPsd[21]=1;rawPsd.set([12,34,56],40)
      const plain=await decode(new File([rawPsd],'plain.psd'))
      extra.rawPsd=Array.from(plain.canvas.getContext('2d').getImageData(0,0,1,1).data)
      const giant=await new Promise(ok=>{
        const c=document.createElement('canvas')
        c.width=2049;c.height=1;c.toBlob(ok)
      })
      const edge=await decode(new File([svg.replace('16 16','2048 1')],'large.svg'))
      extra.limit=[edge.canvas.width,edge.canvas.height]
      const broken=[
        new File([],'empty.png'),new File([giant],'giant.png'),
        new File([svg.replace('16 16','2049 1')],'giant.svg'),
        new File([svg.replace('16 16','0 0')],'empty.svg'),
        new File([svg.replace('</svg>','<animate attributeName="x" dur="1s"/></svg>')],'motion.svg'),
        new File([svg.replace('</svg>','<image href="/unexpected"/></svg>')],'external.svg'),
        new File([psd.subarray(0,psd.length-3)],'truncated.psd'),
        new File([badPsd],'16bit.psd'),new File([tga.subarray(0,22)],'truncated.tga'),
        new File([files.tga.subarray(0,52)],'short-rle.tga'),
        new File([bin('png').subarray(0,39)],'truncated.png'),
        {size:32*1024*1024+1,name:'oversize.jpg'}
      ]
      extra.rejected=[]
      for(const file of broken){
        let message
        try{await decode(file)}catch(e){message=e.message}
        if(!message)throw new Error('Accepted invalid fixture '+file.name)
        extra.rejected.push(file.name)
      }
      const jpegAlias=await decode(new File([jpg],'folder/spark.JFIF'))
      extra.alias=[jpegAlias.name,jpegAlias.canvas.width]
    }
    input.width=input.height=512
    g.fillStyle='orange';g.fillRect(0,0,512,512)
    const large=new File([await new Promise(ok=>input.toBlob(ok))],'512.png')
    const times=[]
    for(let i=0;i<28;i++){
      const start=performance.now()
      const {canvas}=await decode(large)
      canvas.getContext('2d').getImageData(2,2,1,1)
      if(i>=4)times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    return {data,extra,p50:times[11],p95:times[22]}
  },{samples,baseline})
  console.log(JSON.stringify(result))
  if(!baseline){
    for(const [ext,item] of Object.entries(result.data)){
      assert.deepEqual([item.w,item.h],[16,16],ext+' '+item.error)
      assert.ok(item.red[0]>230&&item.red[1]<25&&item.red[2]<25&&item.red[3]===255,ext+' red')
      assert.equal(item.transparent,['jpg','bmp'].includes(ext)?255:0,ext+' transparency')
      if(!['jpg','bmp','gif'].includes(ext))assert.ok(Math.abs(item.green-128)<=1,ext+' half alpha')
      if(['apng','motion.webp','gif','avifs'].includes(ext))assert.equal(item.warning,'动图仅使用第一帧',ext)
      assert.equal(item.name,ext==='motion.webp'?'花火.motion':'花火')
    }
    const {localized,rejected,limit,rightToLeft,rawPsd,alias}=result.extra
    assert.ok(localized.every(([e,w,n])=>e&&w&&n==='花火'))
    for(const i of [0,1])assert.equal(new Set(localized.map(row=>row[i])).size,5)
    assert.equal(rejected.length,12)
    assert.deepEqual(limit,[2048,1])
    assert.deepEqual(alias,['spark',16])
    assert.deepEqual(rightToLeft,[0,255,0,255,255,0,0,255])
    assert.deepEqual(rawPsd,[12,34,56,255])
  }
  assert.deepEqual(errors,[])
  if(!baseline)console.log('PASS 13 particle images, first frames, alpha, PSD, TGA, SVG, five locales and 12 invalid files')
}finally{
  await browser?.close()
  server.kill()
}
