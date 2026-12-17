import { resolvePresetArtwork, artworkThumbs } from './particle-art.js'
import { artText } from './particle-labels.js'
import { el,row,button,nameOf } from './studio-form.js'
import { particlePreset,presets,normalizeEmitter,sampleParticles,LIMITS } from '../core/particles.js'
import { particleSprite } from '../render/particle-sprites.js'
import { desktopPreferences as bridge } from './desktop-preferences.js'

const key='shadow.fx.1'
const categories={ambient:['lights','stars','petals','snow','mist'],burst:['flame','sparks'],trail:['comet','sword']}
const categoriesUI={all:'全部预设',ambient:'环境',burst:'火花与爆发',trail:'拖尾',favorites:'收藏',user:'我的预设',hidden:'已隐藏'}
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let section='all'
function load(raw){
  try {
    const data=JSON.parse(raw)
    if(data.version===1&&Array.isArray(data.favorites)&&Array.isArray(data.custom)&&data.custom.length<=48&&
      data.custom.every(p=>typeof p?.id==='string'&&typeof p.emitter?.name==='string'))return data
  }catch{}
  return {version:1,favorites:[],custom:[]}
}

// Thumbnails use the same absolute-time simulation with a normalized viewport and no project references.
function tile(parent,source,lookup){
  const canvas=el(parent,'canvas')
  canvas.width=144;canvas.height=80;canvas.setAttribute('aria-hidden','true')
  parent.prepend(canvas)
  const g=canvas.getContext('2d'),fallback=particleSprite(source.shape).image
  let sprite=fallback
  const p={...source,enabled:true,bone:'',x:0,y:0,start:0,end:0,clip:'',event:'',image:'',trailImage:'',
    width:Math.min(source.width,125),height:Math.min(source.height,44),speed:Math.min(source.speed,82),
    gravity:Math.max(-70,Math.min(70,source.gravity)),rate:Math.min(44,source.rate),burst:Math.min(38,source.burst),
    life:Math.min(1.7,source.life),warm:true,collision:false}
  const rig={animDuration:()=>0}
  const draw=time=>{
    rig.time=time%(p.burst?Math.min(p.life,1.2):12)
    const points=sampleParticles(rig,[p])[0]?.particles||[]
    g.clearRect(0,0,144,80)
    g.save()
    const trail=source.trailWidth||source.curves?.trailWidth
    if(trail){
      for(let i=0;i<40;i++){
        const u=i/39,y=40+21*Math.sin(time*3-3*u),x=15+u*114
        g.globalAlpha=u;g.drawImage(sprite,x-17*u,y-17*u,34*u,34*u)
      }
    }else{
      const down=p.angle<0,oy=down?17:p.height>40?54:66
      for(const pt of points.slice(0,64)){
        const s=Math.max(2,Math.min(72,pt.size*1.5))
        g.save();g.globalAlpha=Math.min(1,pt.a*1.4)
        g.translate(72+pt.x,oy-pt.y);g.rotate(-pt.angle);g.drawImage(sprite,-s/2,-s/2,s,s);g.restore()
      }
    }
    if(source.originalColor&&sprite!==fallback){g.restore();return}
    g.globalCompositeOperation='source-in';g.globalAlpha=1
    const grad=g.createLinearGradient(64,80,64,0)
    if(p.gradient?.length)for(const k of p.gradient)grad.addColorStop(k.time,k.color)
    else{grad.addColorStop(0,p.color);grad.addColorStop(1,p.endColor)}
    g.fillStyle=grad;g.fillRect(0,0,144,80)
    g.restore()
  }
  if(source.image)lookup(source.image,img=>{sprite=img;draw(.24)})
  draw(.24)
  return draw
}

export function fxLibrary(ctx,draft,fields,selected,t){
  const {body,refresh,edit,data,s}=ctx
  const tools=row(body)
  tools.classList.add('fx-library')
  const picker=el(tools,'select')
  picker.setAttribute('aria-label',t('预设资源库'))
  for(const [id,label] of Object.entries(categoriesUI))picker.add(new Option(id==='hidden'?artText(label):t(label),id))
  picker.value=section
  picker.onchange=()=>{section=picker.value;render()}
  const save=button(tools,'＋',async()=>{
    const name=nameOf(fields.name)
    for(const input of Object.values(fields))if(!input.checkValidity())throw Error(t('请检查预设参数'))
    if(draft.end&&draft.end<=draft.start)throw Error(t('结束时间必须大于开始时间'))
    const copy=structuredClone(draft)
    copy.name=name;copy.enabled=true
    const same=library.custom.find(p=>p.emitter.name===name)
    if(same&&!confirm(t('替换同名预设？')))return
    const next=structuredClone(library)
    if(same)next.custom.find(p=>p.id===same.id).emitter=copy
    else next.custom.unshift({id:'p-'+crypto.randomUUID(),emitter:copy})
    await store(next,'user')
  })
  save.dataset.fxSavePreset=''
  save.title=t('保存为预设')
  save.textContent='＋ '+save.title
  const grid=el(body,'div',null,'sd-fx-presets')
  const favorites=()=>new Set(library.favorites)
  let raw
  try{raw=localStorage.getItem(key)}catch{}
  let library=load(raw),pending=false,active,focus,chosen,prev=0
  async function store(next,tab){
    if(pending)return
    const payload=JSON.stringify(next)
    if(payload.length>49152||next.custom.length>48)throw Error(t('预设库已满'))
    pending=true
    try{
      if(bridge)await bridge.write({ui:{fxLibrary:payload}})
      try{localStorage.setItem(key,payload)}catch(e){if(!bridge)throw e}
      library=next
      if(tab)picker.value=section=tab
      render()
    } finally {pending=false}
  }
  async function reuse(p,id){
    const copy=structuredClone(p)
    const root=body.parentElement
    if(root.inert)return
    root.inert=true
    ctx.status.textContent=artText('读取中…')
    let pendingArt
    try{pendingArt=await resolvePresetArtwork(copy,s.assets)}
    finally{root.inert=false;ctx.status.textContent=''}
    if(!body.isConnected)return
    const lost=[]
    for(const [k,exists] of [
      ['bone',n=>ctx.bones.includes(n)],['clip',n=>ctx.clips.includes(n)],['slot',n=>s.doc.slots.some(slot=>slot.name===n)],
      ['image',n=>s.assets.images.has(n)||pendingArt.has(n)],['trailImage',n=>s.assets.images.has(n)||pendingArt.has(n)],
      ['event',n=>Object.hasOwn(s.doc.events||{},n)||Object.values(s.doc.animations).some(a=>a.events?.some(e=>e.name===n))]
    ])if(copy[k]&&!exists(copy[k]))lost.push(k)
    if(lost.length&&!confirm(t('工程中缺少以下引用，将清空后预览。')+' '+lost.map(k=>copy[k]).join(', ')))return
    for(const k of lost)copy[k]=''
    if(!copy.slot&&copy.layer==='slot')copy.layer='front'
    if(!copy.bone&&copy.trailWidth)copy.bone=s.sel.bone||''
    refresh({copy,presetId:id,time:0,pendingArt})
  }
  function render(){
    active=focus=chosen=null
    grid.replaceChildren()
    let previews
    function lookup(key,set){
      const image=(ctx.previewAssets||s.assets).images.get(key)?.image
      if(image){set(image);return}
      if(!key.startsWith('particle-'))return
      previews??=artworkThumbs().catch(()=>new Map())
      previews.then(all=>{
        const url=all.get(key)
        if(!url||!grid.isConnected)return
        const img=new Image()
        img.onload=()=>set(img)
        img.src=url
      })
    }
    const records=Object.keys(presets).map(id=>({id,emitter:particlePreset(id)}))
      .concat(library.custom)
    for(const {id,emitter} of records){
      const own=!Object.hasOwn(presets,id),favorite=favorites().has(id)
      const hidden=Array.isArray(library.hidden)&&library.hidden.includes(id)
      if((section==='hidden')!==hidden)continue
      if(section==='user'&&!own||section==='favorites'&&!favorite||categories[section]&&!categories[section].includes(id))continue
      const p=normalizeEmitter(emitter),name=own?p.name:t(p.name)
      const card=el(grid,'div',null,'fx-card')
      const launch=button(card,'',()=>own?reuse(p,id):refresh({preset:id,time:0}))
      launch.dataset.preset=id;launch.textContent=name;launch.title='+ '+name
      launch.disabled=(data.particles?.length||0)>=LIMITS.emitters
      const current=!selected&&(edit.presetId===id||!edit.copy&&id===(edit.preset||'lights'))
      launch.setAttribute('aria-pressed',current)
      const draw=tile(launch,p,lookup)
      if(current)chosen=draw
      launch.onfocus=()=>focus=draw;launch.onblur=()=>focus=null
      card.onpointerenter=()=>active=draw;card.onpointerleave=()=>active=null
      const star=button(card,favorite?'★':'☆',async()=>{
        const set=favorites()
        if(set.has(id))set.delete(id);else set.add(id)
        await store({...library,favorites:[...set]})
      },'fx-star')
      star.title=t('收藏')+' · '+name
      star.setAttribute('aria-label',star.title);star.setAttribute('aria-pressed',favorite)
      if(!own){
        const toggle=button(card,hidden?'↶':'×',async()=>{
          const ids=new Set(library.hidden||[])
          if(hidden)ids.delete(id);else ids.add(id)
          await store({...library,hidden:[...ids]})
        },'fx-delete fx-hide')
        toggle.title=artText(hidden?'恢复预设':'移除预设')+' · '+name
        toggle.setAttribute('aria-label',toggle.title)
      }
      if(own){
        const del=button(card,'×',async()=>{
          if(!confirm(t('删除预设？')+' '+name))return
          await store({...library,custom:library.custom.filter(i=>i.id!==id),favorites:library.favorites.filter(k=>k!==id)})
        },'fx-delete')
        del.title=t('删除')+' · '+name;del.setAttribute('aria-label',del.title)
      }
    }
    if(!grid.childElementCount)el(grid,'small',t('暂无预设'))
  }
  render()
  if(bridge){
    save.disabled=grid.inert=true
    bridge.readUI().then(ui=>{
      if(!grid.isConnected)return
      library=load(ui?.fxLibrary||raw);render()
    }).catch(()=>{ctx.status.textContent=t('预设库读取失败')}).finally(()=>{save.disabled=grid.inert=false})
  }
  return ()=>{
    const now=performance.now()
    if(reduced.matches||now-prev<80||document.hidden)return
    prev=now
    ;(active||focus||chosen)?.(now/1000)
  }
}
