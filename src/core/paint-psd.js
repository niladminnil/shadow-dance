import {parsePsd} from './psd.js'
import {encodePsd} from './psdwrite.js'
import {paintLimit,fits,layer,plane} from './paint-layers.js'

export function paintPsd(s){
  const {width,height}=s.canvas
  return encodePsd({width,height,layers:s.layers.map(l=>{
    const ctx=plane(width,height,l.pixels).getContext('2d')
    if(l.mask){ctx.globalCompositeOperation='destination-in';ctx.drawImage(l.mask,0,0)}
    return {name:l.name,x:0,y:0,w:width,h:height,visible:l.visible,alphaLock:l.alphaLock,opacity:Math.round(l.opacity*255),
      rgba:ctx.getImageData(0,0,width,height).data}
  })})
}

export function readPaintPsd(s,bytes){
  const {width,height}=s.canvas
  const file=parsePsd(bytes,{maxPixels:paintLimit,maxLayers:24,plainLayers:true})
  const aligned=file.width===width&&file.height===height
  if(!aligned&&(file.width!==s.original.w||file.height!==s.original.h))
    throw Error('导入的 PSD 尺寸必须与导出的画布一致')
  if(!file.layers.length||!fits([...s.layers,...file.layers],width,height))
    throw Error('图层容量不足')
  return file.layers.map(l=>{
    const x=l.x+(aligned?0:s.original.x),y=l.y+(aligned?0:s.original.y)
    if(x<0||y<0||x+l.width>width||y+l.height>height)throw Error('导入的 PSD 尺寸必须与导出的画布一致')
    const c=plane(width,height)
    if(l.width&&l.height){
      const data=new ImageData(new Uint8ClampedArray(l.rgba.buffer),l.width,l.height)
      c.getContext('2d').putImageData(data,x,y)
    }
    return {...layer(c,l.name.slice(0,200)),opacity:l.opacity/255,visible:l.visible,alphaLock:l.alphaLock}
  })
}
