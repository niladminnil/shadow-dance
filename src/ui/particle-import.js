// Read one user-selected texture into a detached RGBA canvas. No document or asset changes.
import { createTranslator } from '../i18n/index.js'
import { decodeRle } from '../core/psd.js'
import { sanitizedSvg } from '../core/svg.js'

export const particleAccept='.png,.apng,.jpg,.jpeg,.jfif,.webp,.gif,.bmp,.avif,.avifs,.ico,.svg,.tga,.psd'
const t=createTranslator({
  '图片文件须为 1 字节到 32 MiB':['Select an image between 1 byte and 32 MiB','画像は 1 バイト～32 MiB までです','Допустимый размер файла от 1 байта до 32 МиБ','Bilddatei mit 1 Byte bis 32 MiB wählen'],
  '粒子图片宽高须为 1 到 2048 像素':['Particle dimensions must be 1–2048 px','画像の幅と高さは 1～2048 px です','Ширина и высота от 1 до 2048 пикселей','Breite und Höhe müssen 1–2048 px betragen'],
  '图片已损坏或格式不支持':['Invalid or unsupported image','画像が破損しているか未対応です','Повреждённое или неподдерживаемое изображение','Bild beschädigt oder Format nicht unterstützt'],
  '动图仅使用第一帧':['Only the first frame of an animation is used','アニメーションは先頭フレームのみ使用します','Используется только первый кадр анимации','Nur das erste Bild einer Animation wird verwendet'],
  '请选择带尺寸或 viewBox 的静态 SVG，最大 2 MiB':['Choose a static SVG with dimensions or viewBox, up to 2 MiB','サイズまたは viewBox を持つ 2 MiB 以下の静的 SVG を選択してください','Выберите статичный SVG до 2 МиБ с размерами или viewBox','Statisches SVG bis 2 MiB mit Größe oder viewBox wählen'],
  'SVG 已栅格化':['SVG rasterized','SVG をラスタライズしました','SVG преобразован в растр','SVG gerastert'],
  '请使用含兼容合成图的 8 位 RGB 或灰度 PSD':['Use an 8-bit RGB or grayscale PSD with a compatibility composite','合成画像を含む 8 ビット RGB またはグレースケールの PSD を使用してください','Требуется 8-битный RGB или серый PSD со сведённым изображением','8-Bit-PSD in RGB oder Graustufen mit Kompatibilitätsbild verwenden'],
  '已使用 PSD 合成图':['Using the PSD composite','PSD の合成画像を使用しました','Используется сводное изображение PSD','PSD-Gesamtbild wird verwendet'],
  '粒子':['Particle','パーティクル','Частица','Partikel'],
})
class ImportError extends Error {}
function reject(key){throw new ImportError(t(key))}
function check(width,height){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>2048||height>2048)
    reject('粒子图片宽高须为 1 到 2048 像素')
}
function surface(w,h){
  check(w,h)
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  return canvas.getContext('2d')
}
function tag(b,i,n=4){return String.fromCharCode(...b.subarray(i,i+n))}

function tga(b){
  const v=new DataView(b.buffer),type=b[2],bits=b[16],step=bits/8,flags=b[17]
  const gray=type===3||type===11
  if(b[1]||flags&192||!(gray?bits===8:(type===2||type===10)&&(bits===24||bits===32)))
    reject('图片已损坏或格式不支持')
  const w=v.getUint16(12,true),h=v.getUint16(14,true)
  const g=surface(w,h),pixels=g.createImageData(w,h)
  let pos=18+b[0],i=0
  while(i<w*h){
    const header=type>=10?b[pos++]:0
    const repeat=header&128,count=1+(header&127),end=pos+step*(repeat?1:count)
    if(end>b.length||i+count>w*h)reject('图片已损坏或格式不支持')
    for(let j=0;j<count;j++,i++){
      const x=i%w,y=Math.floor(i/w)
      const p=pos+(repeat?0:step*j),k=4*((flags&32?y:h-1-y)*w+(flags&16?w-1-x:x))
      pixels.data[k]=b[p+(gray?0:2)]
      pixels.data[k+1]=b[p+(gray?0:1)]
      pixels.data[k+2]=b[p]
      pixels.data[k+3]=bits===32&&(flags&15)?b[p+3]:255
    }
    pos=end
  }
  g.putImageData(pixels,0,0)
  return g.canvas
}

// The merged PSD composite already accounts for groups, masks and layer blending.
// Bound all sizes before allocating. Ignore extra spot channels.
function psd(b){
  const v=new DataView(b.buffer),w=v.getUint32(18),h=v.getUint32(14)
  const planes=v.getUint16(12),mode=v.getUint16(24),channels=mode===1?1:3
  const unsupported='请使用含兼容合成图的 8 位 RGB 或灰度 PSD'
  check(w,h)
  if(v.getUint16(4)!==1||v.getUint16(22)!==8||![1,3].includes(mode)||planes<channels||planes>56)
    reject(unsupported)
  let pos=26
  for(let i=0;i<2;i++)pos+=4+v.getUint32(pos)
  const layerBytes=v.getUint32(pos)
  // Negative layer count marks a transparency plane as part of the merged image.
  const alpha=planes>channels&&layerBytes>=6&&v.getUint32(pos+4)>=2&&v.getInt16(pos+8)<0
  pos+=4+layerBytes
  const compression=v.getUint16(pos)
  if(compression>1)reject(unsupported)
  pos+=2
  const rows=pos,area=w*h
  if(compression)pos+=2*h*planes
  const g=surface(w,h),pixels=g.createImageData(w,h)
  for(let i=0;i<planes;i++){
    let lengths,size=area
    if(compression){
      lengths=Array.from({length:h},(_,y)=>v.getUint16(rows+2*(i*h+y)))
      size=lengths.reduce((sum,n)=>sum+n,0)
    }
    if(pos+size>b.length)reject(unsupported)
    const bytes=b.subarray(pos,pos+size)
    pos+=size
    if(i>=channels+Number(alpha))continue
    const plane=compression?decodeRle(bytes,w,lengths):bytes
    const k=i===channels?3:i
    for(let j=0;j<area;j++)pixels.data[4*j+k]=plane[j]
  }
  for(let j=0;j<area*4;j+=4){
    if(!alpha)pixels.data[j+3]=255
    if(channels===1)pixels.data[j+1]=pixels.data[j+2]=pixels.data[j]
  }
  g.putImageData(pixels,0,0)
  return g.canvas
}

async function staticSvg(file){
  const message='请选择带尺寸或 viewBox 的静态 SVG，最大 2 MiB'
  if(file.size>2*1024*1024)reject(message)
  const text=await file.text()
  if(/<!DOCTYPE|<!ENTITY|<(?:\w+:)?(?:script|foreignObject|image|feImage|animate\w*|set|discard)\b/i.test(text))reject(message)
  const {svg}=sanitizedSvg(text)
  const rect=(svg.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number)
  const intrinsic=rect.length===4&&rect.every(Number.isFinite)&&rect[2]>0&&rect[3]>0
  const length=key=>{
    const raw=(svg.getAttribute(key)||'').trim()
    return /^\d*\.?\d+(?:px)?$/i.test(raw)?parseFloat(raw):null
  }
  let w=length('width'),h=length('height')
  if(intrinsic){
    w??=h==null?rect[2]:h*rect[2]/rect[3]
    h??=w*rect[3]/rect[2]
  }
  if(!(w>0&&h>0))reject(message)
  check(Math.ceil(w),Math.ceil(h))
  svg.setAttribute('width',Math.ceil(w));svg.setAttribute('height',Math.ceil(h))
  return new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'})
}

function formatOf(b,file){
  const sig=tag(b,0)
  if(sig==='\x89PNG')return 'png'
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'jpeg'
  if(sig==='RIFF'&&tag(b,8)==='WEBP')return 'webp'
  if(sig==='GIF8')return 'gif'
  if(tag(b,0,2)==='BM')return 'bmp'
  if(tag(b,4)==='ftyp'&&/avi[fs]/.test(tag(b,8,64)))return 'avif'
  if(sig==='\0\0\x01\0')return 'x-icon'
  if(sig==='8BPS')return 'psd'
  if(/\.tga$/i.test(file.name))return 'tga'
  if(/\.svg$/i.test(file.name)||file.type==='image/svg+xml'||/<svg[\s>]/i.test(tag(b,0,256)))return 'svg'
  reject('图片已损坏或格式不支持')
}

// PNG animation control may follow a long color profile or text chunk.
// Walk chunk boundaries instead of probing a fixed offset or matching compressed pixels.
async function pngInfo(file,head){
  let b=head,v=new DataView(head.buffer)
  if(b.length<33||v.getUint32(8)!==13||tag(b,12)!=='IHDR')reject('图片已损坏或格式不支持')
  const width=v.getUint32(16),height=v.getUint32(20)
  check(width,height)
  let animated=false
  for(let i=33;i+12<=file.size;){
    if(i+8>b.length){b=new Uint8Array(await file.arrayBuffer());v=new DataView(b.buffer)}
    const kind=tag(b,i+4),next=i+12+v.getUint32(i)
    if(next>file.size)break
    if(kind==='acTL')animated=true
    if(kind==='IDAT')return {animated,width,height}
    i=next
  }
  reject('图片已损坏或格式不支持')
}

async function raster(file,animated,info){
  if(info&&typeof createImageBitmap==='function'){
    const frame=await createImageBitmap(file)
    try{
      const g=surface(frame.width,frame.height)
      g.drawImage(frame,0,0)
      return g.canvas
    }finally{frame.close()}
  }
  const image=new Image()
  const url=URL.createObjectURL(file)
  let frame
  try{
    // Check intrinsic dimensions before asking the codec to materialize all pixels.
    image.decoding='async'
    await new Promise((resolve,reject)=>{
      image.onload=resolve;image.onerror=reject;image.src=url
    })
    const g=surface(image.naturalWidth,image.naturalHeight)
    if(animated)frame=await createImageBitmap(file)
    g.drawImage(frame||image,0,0)
    return g.canvas
  }finally{
    frame?.close()
    image.onload=image.onerror=null
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function decodeParticle(file){
  if(!file?.size||file.size>32*1024*1024)reject('图片文件须为 1 字节到 32 MiB')
  try{
    const head=new Uint8Array(await file.slice(0,512).arrayBuffer())
    const kind=formatOf(head,file)
    let canvas,warning
    if(kind==='tga')canvas=tga(new Uint8Array(await file.arrayBuffer()))
    else if(kind==='psd'){
      canvas=psd(new Uint8Array(await file.arrayBuffer()))
      warning=t('已使用 PSD 合成图')
    }else if(kind==='svg'){
      canvas=await raster(await staticSvg(file),false)
      warning=t('SVG 已栅格化')
    }else{
      const info=kind==='png'?await pngInfo(file,head):null
      const animated=info?.animated||kind==='gif'||kind==='avif'&&tag(head,8)==='avis'||
        kind==='webp'&&tag(head,12)==='VP8X'&&!!(head[20]&2)
      canvas=await raster(file.slice(0,file.size,'image/'+kind),animated,info)
      if(animated)warning=t('动图仅使用第一帧')
    }
    const name=String(file.name||'').split(/[\\/]/).pop().replace(/\.[^.]*$/,'')
      .replace(/[\u0000-\u001f<>:"|?*]/g,'_').trim().slice(0,80)
    return {canvas,name:name&&!Object.hasOwn(Object.prototype,name)?name:t('粒子'),warning}
  }catch(e){
    if(e instanceof ImportError)throw e
    reject('图片已损坏或格式不支持')
  }
}
