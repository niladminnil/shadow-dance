import {artText as t} from './particle-labels.js'
import {cards,storeArt,getArt,removeArt} from './particle-store.js'
import {particleAccept,decodeParticle} from './particle-import.js'
import {mapPaint,paintForSave} from '../core/paint-layers.js'
import {particleSprite} from '../render/particle-sprites.js'

const ref=id=>'particle-'+id+'.png'
const idOf=key=>/^particle-([a-f0-9-]{36})\.png$/.exec(key)?.[1]
const clean=name=>name.trim().replace(/[\\/:*?"<>|]/g,'_').slice(0,72)||t('未命名粒子')
function plane(w,h,image){
  const c=document.createElement('canvas')
  c.width=w;c.height=h
  if(image)c.getContext('2d').drawImage(image,0,0,w,h)
  return c
}
function preview(canvas){
  const scale=Math.min(1,88/Math.max(canvas.width,canvas.height))
  return plane(Math.max(1,Math.round(canvas.width*scale)),Math.max(1,Math.round(canvas.height*scale)),canvas).toDataURL()
}
const element=(parent,name,cls,text)=>{
  const e=document.createElement(name)
  if(cls)e.className=cls
  if(text!=null)e.textContent=text
  parent.append(e);return e
}
function action(root,id,label,fn){
  const b=element(root,'button',null,t(label))
  b.type='button';b.dataset.artAction=id;b.onclick=fn
  return b
}
async function material(record){
  if(!record)throw Error(t('画库中已没有这张图片'))
  if(record.canvas)return record
  const image=new Image()
  if(!record.png?.startsWith('data:image/png;base64,'))throw Error(t('画库中已没有这张图片'))
  image.src=record.png
  await image.decode()
  return {...record,canvas:plane(image.naturalWidth,image.naturalHeight,image)}
}
async function toAsset(record){
  const {canvas,layers,name}=await material(record)
  const item={image:canvas,width:canvas.width,height:canvas.height,artName:name}
  if(layers)item.paint=await (await import('./particle-paint.js')).decodeParticleLayers(layers,canvas)
  return item
}
export async function artworkThumbs(){
  return new Map((await cards()).map(({id,thumb})=>[ref(id),thumb]))
}
export async function resolvePresetArtwork(copy,assets){
  const pending=new Map()
  for(const k of ['image','trailImage']){
    const key=copy[k],id=idOf(key)
    if(!id||assets.images.has(key)||pending.has(key))continue
    const record=await getArt(id)
    if(record)pending.set(key,await toAsset(record))
  }
  return pending
}
export function withArtwork(assets,draft,pending){
  let copy
  for(const key of new Set([draft.image,draft.trailImage])){
    const entry=pending.get(key)
    if(!entry||assets.images.has(key))continue
    copy??=assets.clone()
    const item=copy.addImage(key,entry)
    item.artName=entry.artName
    if(entry.paint)item.paint=entry.paint
  }
  return copy
}

// The library is independent from editing history. Only Save Emitter commits the
// referenced raster and paint stack to the project, in the same undo step.
export function artworkShelf(ctx,draft,fields,changed,options){
  const {body,s}=ctx
  const pending=ctx.edit.pendingArt||new Map()
  ctx.pendingArt=pending
  ctx.prepareArt=()=>withArtwork(s.assets,draft,pending)
  const display=element(body,'div','fx-art-launch')
  const image=element(display,'canvas')
  image.width=image.height=72
  const label=element(display,'span')
  const open=action(display,'open','粒子画库',()=>show('image'))
  image.onclick=()=>open.click()
  function sync(){
    ctx.previewAssets=ctx.prepareArt()
    const entry=(ctx.previewAssets||s.assets).images.get(draft.image)
    const source=entry?.image||particleSprite(draft.shape).image
    const scale=72/Math.max(1,source.width,source.height)
    const g=image.getContext('2d')
    g.clearRect(0,0,72,72)
    g.drawImage(source,(72-source.width*scale)/2,(72-source.height*scale)/2,source.width*scale,source.height*scale)
    label.textContent=entry?.artName||entry?.name||fields.shape.selectedOptions[0]?.textContent||''
    label.title=label.textContent
    fields.shape.disabled=!!entry
    fields.originalColor.disabled=!entry
  }
  for(const k of ['shape','image','trailImage'])fields[k].addEventListener('input',sync)
  function listOption(key,record){
    for(const f of [fields.image,fields.trailImage])if(![...f.options].some(o=>o.value===key))
      f.add(new Option(record.artName||key,key))
  }
  for(const [key,item] of pending)listOption(key,item)
  for(const field of [fields.image,fields.trailImage]){
    field.value=draft[field.dataset.fx]||''
    const b=action(field.parentElement.parentElement,'pick-'+field.dataset.fx,'粒子画库',()=>show(field.dataset.fx))
    b.className='fx-art-pick';b.title=t(field.dataset.fx==='image'?'粒子贴图':'拖尾贴图')
  }
  sync()
  async function show(target){
    if(document.querySelector('.fx-art-dialog'))return
    const playing=ctx.play
    ctx.play=false
    try{
      await library(ctx,target,async(record,where,original)=>{
        const key=record.key||ref(record.id)
        if(!s.assets.images.has(key)&&!pending.has(key))pending.set(key,await toAsset(record))
        if(!body.isConnected)return
        listOption(key,pending.get(key)||s.assets.images.get(key))
        draft[where]=fields[where].value=key
        if(where==='image'){
          draft.originalColor=fields.originalColor.checked=original
          if(original)draft.blend=fields.blend.value='normal'
        }else if(!draft.trailWidth&&!draft.curves?.trailWidth){
          draft.trailWidth=fields.trailWidth.valueAsNumber=16
        }
        sync();changed()
        if(where==='trailImage')fields.trailImage.closest('details').open=true
      })
    }finally{
      if(body.isConnected){ctx.play=playing;open.focus({preventScroll:true})}
    }
  }
}

async function library(ctx,initial,use){
  const root=element(document.body,'dialog','fx-art-dialog')
  root.setAttribute('aria-label',t('粒子画库'))
  const head=element(root,'header')
  element(head,'strong',null,t('粒子画库'))
  const nav=element(head,'div','fx-art-tabs')
  const mine=action(nav,'mine','我的粒子',()=>switchTab('mine'))
  const project=action(nav,'project','工程图片',()=>switchTab('project'))
  const exit=action(head,'close','关闭',()=>root.close())
  const toolbar=element(root,'div','fx-art-tools')
  const search=element(toolbar,'input')
  search.type='search';search.placeholder=t('搜索画稿');search.setAttribute('aria-label',search.placeholder)
  const browse=element(toolbar,'input')
  browse.type='file';browse.accept=particleAccept;browse.multiple=true;browse.hidden=true
  action(toolbar,'import','导入图片',()=>browse.click())
  const format=element(toolbar,'select')
  format.setAttribute('aria-label',t('新建尺寸'))
  for(const n of [32,64,128,256,512,1024,2048])format.add(new Option(n+' × '+n,n))
  format.value='128'
  action(toolbar,'draw','新建绘制',()=>task(async()=>{
    const n=Number(format.value)
    await paint({name:t('未命名粒子'),canvas:plane(n,n)})
  }))
  const main=element(root,'div','fx-art-main')
  const grid=element(main,'div','fx-art-grid')
  const side=element(main,'section','fx-art-side')
  const stage=element(side,'div','fx-art-stage')
  const large=element(stage,'canvas')
  large.width=large.height=360
  const info=element(side,'small')
  const name=element(side,'input')
  name.maxLength=72;name.placeholder=t('画稿名称');name.setAttribute('aria-label',name.placeholder)
  const actions=element(side,'div','fx-art-actions')
  const edit=action(actions,'paint','改画副本',()=>task(()=>paint({...current,name:clean(name.value)})))
  const save=action(actions,'copy','保存副本',()=>task(()=>saveItem({...current,name:clean(name.value)})))
  const png=action(actions,'export','导出 PNG',()=>{
    const link=document.createElement('a');link.download=clean(name.value)+'.png';link.href=current.canvas.toDataURL();link.click()
  })
  const del=action(actions,'delete','删除画稿',()=>task(async()=>{
    if(!current?.id||tab!=='mine'||!confirm(t('删除个人画库中的这张画稿？已使用的工程保留副本，预设可能需要重新指定图片。')))return
    const key=current.id
    await removeArt(key)
    entries=entries.filter(e=>e.id!==key)
    render()
  }))
  const footer=element(root,'div','fx-art-footer')
  const status=element(footer,'span',null,t('将画稿存入个人画库，已保存的工程保留独立副本。'))
  status.setAttribute('role','status')
  const target=element(footer,'select')
  target.add(new Option(t('粒子贴图'),'image'));target.add(new Option(t('拖尾贴图'),'trailImage'));target.value=initial
  target.setAttribute('aria-label',t('使用此图'))
  const original=element(footer,'label')
  const check=element(original,'input');check.type='checkbox';check.checked=true
  element(original,'span',null,t('保留图片原色'))
  target.onchange=()=>original.hidden=target.value!=='image';target.onchange()
  const apply=action(footer,'use','使用此图',()=>task(async()=>{
    const selected=current
    if(!selected)return
    const title=clean(name.value)
    const artwork=title===selected.name ? selected : await saveItem({...selected,name:title},false)
    await use(artwork,target.value,check.checked)
    root.close()
  }))
  let entries=[],tab='mine',current,generation=0,busy=false
  const setActions=ready=>{
    for(const b of [name,edit,save,png,del,apply])b.disabled=!ready
    del.hidden=tab!=='mine'
  }
  const report=error=>{
    status.textContent=error.message==='ART_LARGE'?t('画稿超过 32 MiB，请减少图层或缩小尺寸。'):
      error.message==='ART_STORAGE'||error.name==='QuotaExceededError'?t('画库保存失败，请检查可用空间。'):error.message
    status.classList.add('error')
  }
  async function task(fn){
    if(busy)return
    busy=true;root.setAttribute('aria-busy','true');exit.disabled=true
    status.classList.remove('error')
    try{await fn()}catch(err){report(err)}
    finally{busy=false;root.removeAttribute('aria-busy');exit.disabled=false}
  }
  async function paint(source){
    const {paintParticle}=await import('./particle-paint.js')
    const result=await paintParticle(source)
    if(result)await saveItem({name:source.name,...result})
  }
  async function saveItem({canvas,layers,name},redraw=true){
    if(entries.length>=256)throw Error(t('最多保存 256 张画稿'))
    const {width,height}=canvas
    if(Math.max(width,height)>2048)throw Error(t('请检查尺寸，最大边长为 2048 像素。'))
    const title=clean(name)
    let display=title,n=1
    while(entries.some(e=>e.name===display))display=title.slice(0,68)+' '+(++n)
    const item={id:crypto.randomUUID(),name:display,width,height,thumb:preview(canvas),time:Date.now(),png:canvas.toDataURL(),layers}
    await storeArt(item)
    entries.unshift({id:item.id,name:display,width,height,thumb:item.thumb})
    status.textContent=t('已保存到画库')+' · '+display
    if(redraw)switchTab('mine')
    return {...item,canvas}
  }
  const files=list=>task(async()=>{
    const messages=[];let added=0
    for(const file of list){
      try{
        const data=await decodeParticle(file)
        await saveItem(data,false);added++
        if(data.warning)messages.push(file.name+' · '+data.warning)
      }catch(err){messages.push(file.name+' · '+err.message)}
    }
    if(added)switchTab('mine')
    if(messages.length)status.textContent=messages.join(' / ')
    status.title=status.textContent
  })
  browse.onchange=()=>{files([...browse.files]);browse.value=''}
  root.ondragover=e=>{e.stopPropagation();e.preventDefault();e.dataTransfer.dropEffect='copy'}
  root.ondrop=e=>{e.stopPropagation();e.preventDefault();files([...e.dataTransfer.files])}
  function switchTab(id){tab=id;search.value='';render()}
  function render(){
    generation++
    current=null;setActions(false)
    mine.setAttribute('aria-pressed',tab==='mine');project.setAttribute('aria-pressed',tab==='project')
    name.value='';info.textContent=''
    const g=large.getContext('2d')
    g.clearRect(0,0,360,360)
    const query=search.value.toLowerCase().trim()
    grid.replaceChildren()
    const items=tab==='mine'?entries:[...ctx.s.assets.images.values()].filter(a=>a.image).map(a=>({name:a.artName||a.name,key:a.name,source:a}))
    let first
    for(const entry of items){
      if(!entry.name.toLowerCase().includes(query))continue
      const b=element(grid,'button','fx-art-card')
      b.type='button';b.title=entry.name;b.dataset.key=entry.id||entry.key
      const img=element(b,'img')
      img.alt='';img.src=entry.thumb||preview(entry.source.image)
      element(b,'span',null,entry.name)
      b.onclick=async()=>{
        if(!b.isConnected||!grid.contains(b))return
        const index=++generation
        setActions(false);current=null
        for(const card of grid.children)card.setAttribute('aria-pressed',String(card===b))
        try{
          const a=entry.source
          const obj=a?{key:entry.key,canvas:plane(a.width,a.height,a.image),name:entry.name,
            layers:a.paint?await mapPaint(paintForSave(a.paint),c=>plane(c.width,c.height,c).toDataURL()):undefined}
            :await material(await getArt(entry.id))
          if(index!==generation||!root.isConnected)return
          current=obj
          name.value=obj.name
          const {canvas}=obj,k=Math.min(310/canvas.width,310/canvas.height)
          g.clearRect(0,0,360,360);g.drawImage(canvas,(360-k*canvas.width)/2,(360-k*canvas.height)/2,k*canvas.width,k*canvas.height)
          info.textContent=canvas.width+' × '+canvas.height+' px  ·  '+(obj.layers?.layers?.length||1)+' '+t('图层')
          setActions(true)
        }catch(e){if(index===generation)report(e)}
      }
      first??=b
    }
    if(first)first.click()
    else element(grid,'p',null,t(query?'没有匹配项':'拖放图片到这里，或新建绘制。'))
  }
  search.oninput=render
  root.oncancel=e=>{if(busy)e.preventDefault()}
  const closed=new Promise(resolve=>root.onclose=resolve)
  root.showModal()
  setActions(false)
  await task(async()=>{entries=await cards();render()})
  await closed
  root.remove()
}
