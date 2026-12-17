// Desktop WebView ports change when restarting. Use the desktop profile there,
// and a pair of transactional IndexedDB object stores on a stable web origin.
const channel='yingwu:particle-art'
const host=globalThis.chrome?.webview
const outstanding=new Map()
let sequence=0,db
host?.addEventListener('message',({data})=>{
  if(data?.channel!==channel)return
  const req=outstanding.get(data.id)
  if(!req)return
  clearTimeout(req.timer);outstanding.delete(data.id)
  if(data.ok)req.resolve(data.value)
  else req.reject(new Error('ART_STORAGE'))
})
function desktop(method,params={}){
  return new Promise((resolve,reject)=>{
    const id=++sequence
    const timer=setTimeout(()=>{outstanding.delete(id);reject(new Error('ART_STORAGE'))},30000)
    outstanding.set(id,{resolve,reject,timer})
    try{host.postMessage({channel,id,method,...params})}
    catch(e){clearTimeout(timer);outstanding.delete(id);reject(e)}
  })
}
async function transaction(mode,run){
  if(!db)db=await new Promise((done,fail)=>{
    const open=indexedDB.open('shadow-dance-particle-art',1)
    open.onupgradeneeded=()=>{for(const id of ['cards','data'])open.result.createObjectStore(id)}
    open.onsuccess=()=>{open.result.onversionchange=()=>{open.result.close();db=null};done(open.result)}
    open.onerror=()=>fail(open.error)
  })
  return new Promise((done,fail)=>{
    const tx=db.transaction(['cards','data'],mode)
    tx.onabort=()=>fail(tx.error||new Error('ART_STORAGE'))
    const last=run(tx.objectStore('cards'),tx.objectStore('data'))
    tx.oncomplete=()=>done(last.result)
  })
}
export async function cards(){
  const data=host?(await desktop('list')).map(line=>{try{return JSON.parse(line)}catch{return null}})
    :await transaction('readonly',table=>table.getAll())
  return data.filter(v=>v&&typeof v.name==='string'&&/^data:image\/png;base64,/.test(v.thumb)&&/^[0-9a-f-]{36}$/.test(v.id))
    .sort((a,b)=>b.time-a.time)
}
export async function getArt(key){
  if(!key)return null
  const raw=host?await desktop('get',{key}):await transaction('readonly',(_,data)=>data.get(key))
  return raw?JSON.parse(raw):null
}
export async function storeArt(record){
  const {id,name,thumb,width,height,time}=record
  const card={id,name,thumb,width,height,time}
  const payload=JSON.stringify(record)
  if(payload.length>32*1024*1024||JSON.stringify(card).length>65536)throw Error('ART_LARGE')
  if(host)return desktop('add',{key:id,header:JSON.stringify(card),payload})
  return transaction('readwrite',(cards,data)=>{
    cards.add(card,id)
    return data.add(payload,id)
  })
}
export async function removeArt(key){
  if(host)return desktop('remove',{key})
  return transaction('readwrite',(cards,data)=>{
    cards.delete(key)
    return data.delete(key)
  })
}
