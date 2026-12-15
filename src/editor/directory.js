// A revision is published last. Older revisions keep their immutable media and action references.
import { imageToBytes, projectHeader, localWrite, localReadBytes, markProjectSaved } from './io.js'
import { archivePng, originalPng } from '../core/assets.js'

const CHUNK=8*1024*1024
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
const hashPattern=/^[0-9a-f]{64}$/
const bitmaps=new WeakMap()
// Limit transient canvases and response buffers, and settle outstanding work
// before returning an error to the editor. Keep the manifest order unchanged.
async function mapMedia(rows,fn) {
  const out=new Array(rows.length)
  let cursor=0,failed=false,failure
  async function worker() {
    while(!failed && cursor<rows.length) {
      const i=cursor++
      try { out[i]=await fn(rows[i]) }
      catch(e) { if(!failed) failure=e; failed=true }
    }
  }
  await Promise.all(Array.from({length:Math.min(rows.length,3)},worker))
  if(failed) throw failure
  return out
}
const pathOf=(dir,id)=>dir+'/objects/'+id.slice(0,2)+'/'+id+'.bin'
async function hash(bytes) {
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}
async function matches(path,id) {
  const res=await fetch('/api/read?digest=1&path='+encodeURIComponent(path))
  if(res.status===404) return false
  if(!res.ok) throw new Error('无法校验资源 · '+res.status)
  const json=await res.json()
  if(json.sha256!==id) throw new Error('已有资源损坏，请恢复备份或另选目录 · '+id)
  return true
}
export async function saveSnapshot(state,dir,{progress=()=>{},signal,automatic=false}={}) {
  if(automatic && !/^[-_\p{L}\p{N}]+-[a-f0-9]{12}-[012]\.ossadir\.json$/u.test(automatic)) throw new Error('恢复文件名无效')
  if(state.pendingEdit) throw new Error('请先完成当前编辑')
  signal?.throwIfAborted()
  // Capture every action synchronously. The serialized action is the snapshot,
  // so a second structured clone of the largest document branch is unnecessary.
  const revision=state.revision, {animations,...header}=state.doc
  const data=projectHeader(state,header)
  const encodedActions=Object.entries(animations||{}).map(([name,value])=>[name,JSON.stringify(value)])
  const images=['pages','images'].map(type=>[type,[...state.assets[type].values()].map(v=>({...v}))])
  const seen=new Map(), verified=new Map(), stats={written:0,reused:0,bytes:0}
  const check=()=>{
    signal?.throwIfAborted()
    if(revision!==state.revision || state.pendingEdit) throw new Error('保存过程中工程已修改，请重新保存')
  }
  async function store(id,part) {
    const path=pathOf(dir,id)
    if(await matches(path,id)) return false
    check()
    await localWrite(path,part)
    if(!await matches(path,id)) throw new Error('未能核对落盘资源')
    return true
  }
  function verify(id) {
    check()
    if(!verified.has(id)) verified.set(id,matches(pathOf(dir,id),id))
    return verified.get(id)
  }
  async function put(bytes) {
    const refs=[]
    for(let pos=0;pos<bytes.length;pos+=CHUNK) {
      check()
      const part=bytes.subarray(pos,pos+CHUNK)
      const id=await hash(part)
      refs.push(id)
      const pending=seen.get(id)
      if(!pending) seen.set(id,store(id,part))
      if(await seen.get(id) && !pending) {
        stats.written++
        stats.bytes+=part.length
      } else stats.reused++
      progress({...stats})
    }
    return refs
  }
  for(const [type,records] of images) data.assets[type]=await mapMedia(records,async ({image,...fields})=>{
    check()
    let refs=null
    if(image) {
      // Reuse only verified original PNGs and immutable bitmaps, never canvases.
      const immutable=typeof ImageBitmap!=='undefined' && image instanceof ImageBitmap
      refs=immutable ? bitmaps.get(image) : originalPng(image)?.refs
      if(refs && (await mapMedia(refs,verify)).every(Boolean)) {
        stats.reused+=refs.length
        progress({...stats})
      }
      else {
        refs=await put(await imageToBytes(image))
        if(immutable) bitmaps.set(image,refs)
      }
    }
    return {...fields,image:refs}
  })
  const storeJson=v=>put(encoder.encode(JSON.stringify(v)))
  const actions=[]
  for(const [key,text] of encodedActions) actions.push([key,await put(encoder.encode(text))])
  const studio=data.doc.studio
  for(const item of Object.values(studio?.sounds||{})) item.url=await put(encoder.encode(item.url))
  for(const track of studio?.audioTracks||[]) track.asset.url=await put(encoder.encode(track.asset.url))
  for(const item of studio?.cast||[]) item.json=await put(encoder.encode(item.json))
  const doc=await storeJson(data.doc)
  const meta={...data,doc,actions,app:'ossa-directory',version:1}
  const id=data.savedAt.replace(/[-:.]/g,'').replace('T','-').replace('Z','')
  const file=dir+'/'+(automatic||id+'-'+crypto.randomUUID().slice(0,12)+'.ossadir.json')
  check()
  await localWrite(file,JSON.stringify(meta,null,2))
  if(!automatic && markProjectSaved(state,revision)) state.snapshotDir=dir
  return {file,revision,...stats}
}

export async function readSnapshot(dir,meta) {
  if(meta?.app!=='ossa-directory' || meta.version!==1 || !Array.isArray(meta.actions)) throw new Error('目录工程版本或索引无效')
  function validate(refs) {
    if (!Array.isArray(refs) || refs.length>512 || !refs.every(id=>typeof id==='string' && hashPattern.test(id))) throw new Error('无效资源引用')
  }
  async function get(refs) {
    validate(refs)
    const parts=[]
    for(const id of refs) {
      let bytes
      try { bytes=await localReadBytes(pathOf(dir,id)) } catch { throw new Error('工程资源丢失 · '+id) }
      if(bytes.length>CHUNK || await hash(bytes)!==id) throw new Error('工程资源校验失败 · '+id)
      parts.push(bytes)
    }
    return new Blob(parts)
  }
  const text=async refs=>decoder.decode(await (await get(refs)).arrayBuffer())
  const doc=JSON.parse(await text(meta.doc))
  const actions=new Map()
  for (const [name,refs] of meta.actions) {
    if(typeof name!=='string' || actions.has(name)) throw new Error('动作索引损坏')
    actions.set(name,JSON.parse(await text(refs)))
  }
  doc.animations=Object.fromEntries(actions)
  for(const item of Object.values(doc.studio?.sounds||{})) item.url=await text(item.url)
  for(const track of doc.studio?.audioTracks||[]) track.asset.url=await text(track.asset.url)
  for(const item of doc.studio?.cast||[]) item.json=await text(item.json)
  const assets={atlasText:meta.assets.atlasText}
  const sources=new Map()
  async function readPng(refs) {
    const data=await get(refs)
    const signature=new Uint8Array(await data.slice(0,8).arrayBuffer())
    if(![137,80,78,71,13,10,26,10].every((v,i)=>signature[i]===v)) throw new Error('目录贴图格式无效')
    return archivePng(data.slice(0,data.size,'image/png'),refs)
  }
  for(const type of ['pages','images']) {
    if(!Array.isArray(meta.assets[type])) throw new Error('目录贴图索引无效')
    assets[type]=await mapMedia(meta.assets[type],async record=>{
      if(!record.image) return {...record,image:null}
      validate(record.image)
      const key=record.image.join(',')
      if(!sources.has(key)) sources.set(key,readPng(record.image))
      return {...record,image:await sources.get(key)}
    })
  }
  return {...meta,assets,app:'ossa',doc}
}
