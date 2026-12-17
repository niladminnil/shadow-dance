// Encode a transferred copy only. The source bitmap stays available for viewport rendering.
self.onmessage=async({data:bitmap})=>{
  try{
    const surface=new OffscreenCanvas(bitmap.width,bitmap.height)
    surface.getContext('2d').drawImage(bitmap,0,0)
    bitmap.close()
    const buffer=await (await surface.convertToBlob({type:'image/png'})).arrayBuffer()
    self.postMessage(buffer,[buffer])
  }catch{self.postMessage(null)}
}
