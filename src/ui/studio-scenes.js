import {actorCuts,cutText} from './actor-cuts.js'
import { el,row,field,read,button,table,values,nameOf,setItem,moveItem } from './studio-form.js'
import { Compositor,renderOrder,sceneLength,renderSceneSequence,blends,effects } from '../core/composition.js'
import { State } from '../editor/state.js'
import { graph,clothForm,celEditor } from './shot-art.js'
import { attachMix } from './studio-audio.js'
import { mix,wav } from '../core/mixer.js'
import { openProjectFile } from '../editor/io.js'

async function loadCast(data) {
  const cast=new Map()
  for (const item of data.cast || []) {
    const tmp=new State()
    await openProjectFile(tmp,new Blob([item.json]))
    cast.set(item.name,tmp)
  }
  return cast
}
export async function sceneExport(s,output,movie=false,progress) {
  const data=s.doc.studio
  const cast=await loadCast(data)
  if(movie) {
    const {exportMovie}=await import('../core/webm.js')
    return exportMovie(data,new Compositor(s,output,cast),progress)
  }
  const track=data.audioTracks?.length ? wav((await mix(data,sceneLength(data.shots))).buffer) : null
  return renderSceneSequence(new Compositor(s,output,cast),data.shots,data.fps||24,data.width||960,progress,track)
}
const sourceKinds=['actor','image']
const opacityLimits={min:0,max:1}
export function scenes(ctx) {
  const {body:p,s,doc,edit,data,change,output,status,tools}=ctx
  const shots=data.shots || [], cast=data.cast || []
  const index=edit.shot ?? 0, shot=shots[index]
  ctx.length=sceneLength(shots)
  if(ctx.length)attachMix(ctx)
  ctx.time=sceneLength(shots.slice(0,index))
  loadCast(data).then(c=>ctx.compositor=new Compositor(s,output,c)).catch(e=>status.textContent=e.message)
  const bounds=s.skel.computeBounds()
  const center={x:bounds.x+bounds.w/2,y:bounds.y+bounds.h/2,zoom:Math.min(840/bounds.w,460/bounds.h)}
  const select=i=>ctx.refresh({shot:i})
  el(p,'h3','镜头时间线')
  const nav=row(p)
  shots.forEach((v,i)=>button(nav,(i+1)+' · '+v.name+'  '+v.duration+' s',()=>select(i),index===i?'sd-primary':''))
  button(nav,'＋ 镜头',()=>select(shots.length))
  let r=row(p)
  const title=field(r,'镜头名',shot?.name||'shot'+(shots.length+1))
  const duration=field(r,'时长 / s',shot?.duration ?? Math.max(s.duration(),1),{min:.01})
  const camera={}
  for (const [key,label] of [['start','起点'],['end','终点']]) {
    r=row(p)
    camera[key]={}
    for (const v of ['x','y','zoom']) camera[key][v]=field(r,label+' '+v,shot?.[key]?.[v] ?? +center[v].toFixed(4),v==='zoom'?{min:.0001}:undefined)
  }
  const nodes=shot?.nodes || []
  const names=nodes.map(n=>n.name)
  const out=field(row(p),'输出节点',shot?.output || '',[['','最后一个节点'],...names])
  r=row(p)
  button(r,'保存镜头',()=>{
    const next={name:nameOf(title),duration:read(duration),start:values(camera.start),end:values(camera.end),output:read(out),
      nodes:shot ? nodes : [{kind:'actor',name:'A',clip:s.animName||'',opacity:1,x:0,y:0,scale:1,speed:1}]}
    if(nodes.some(n=>n.segments?.some(seg=>seg.start+seg.length>next.duration+1e-8)))throw Error(cutText('请检查时长、嵌套或三段重叠'))
    change('镜头',d=>setItem(d.shots ||= [],shot?index:-1,next),{shot:index})
  },'sd-primary')
  if (shot) {
    for (const [label,step] of [['提前',-1],['推后',1]]) button(r,label,()=>change('调整镜头',()=>moveItem(shots,index,step),{shot:index+step})).disabled=!shots[index+step]
    button(r,cutText('复制镜头'),()=>change(cutText('复制镜头'),()=>{
      const copy=structuredClone(shot)
      let i=2
      while(shots.some(s=>s.name===shot.name+' '+i))i++
      copy.name=shot.name+' '+i
      shots.splice(index+1,0,copy)
    },{shot:index+1}))
    button(r,'删除镜头',()=>{if(confirm('删除该镜头和所有节点？'))change('移除镜头',()=>shots.splice(index,1))},'sd-remove')
  }
  el(tools,'h4','角色库 · 另一个影舞工程')
  const file=el(tools,'input')
  file.type='file';file.accept='.json,.ossa'
  file.onchange=async()=>{
    if (!file.files.length) return
    try {
      const json=await file.files[0].text()
      const tmp=new State()
      await openProjectFile(tmp,new Blob([json]))
      const name=tmp.projectName||file.files[0].name
      if (cast.some(c=>c.name===name)) throw new Error('角色名重复')
      const payload=JSON.parse(json)
      if (payload.doc.studio) {delete payload.doc.studio.cast;delete payload.doc.studio.shots}
      change('加入角色',d=>(d.cast ||= []).push({name,json:JSON.stringify(payload)}),{shot:index})
    } catch(e) {status.textContent=e.message}
  }
  table(tools,'角色',cast,c=>c.name,(c,i)=>{
    if (shots.some(sh=>sh.nodes.some(n=>n.source===c.name))) throw new Error('角色仍在镜头中使用')
    change('删除角色',()=>cast.splice(i,1),{shot:index})
  })
  el(tools,'h4','透明 PNG 序列 · 16∶9')
  r=row(tools)
  const fps=field(r,'FPS',data.fps || 24,{min:1,max:120,step:1})
  const width=field(r,'宽度',data.width || 960,[480,960,1280,1920])
  button(r,'应用',()=>{
    const f=read(fps)
    change('镜头输出',d=>{d.fps=f;d.width=+read(width)},{shot:index})
  })
  button(r,'导出 ZIP',()=>ctx.exportScenes()).disabled=!shots.length
  button(r,'WebM',()=>ctx.exportScenes(true),'sd-primary').disabled=!shots.length
  if (!shot) return
  actorCuts(ctx,shot,index)
  const old=nodes[edit.node]
  el(p,'h4','合成节点 · '+shot.name)
  el(p,'p','角色和图片提供画面。效果处理一路输入，混合节点把 B 合成到 A 上。选择输出节点可单独查看其中一层。')
  graph(ctx,shot,index)
  r=row(p)
  const kind=edit.kind || old?.kind || 'actor'
  const inputNames=names.filter(n=>n!==old?.name)
  const mode=field(r,'节点类型',kind,[['actor','角色'],['image','绘制层 / 图片'],['vector','矢量绘制'],['cloth','布料'],['blend','混合'],...effects])
  const extra={}
  const name=field(r,'节点名',old?.name || 'node'+(nodes.length+1))
  const fields={opacity:field(r,'不透明度',old?.opacity ?? 1,opacityLimits)}
  mode.onchange=()=>ctx.refresh({shot:index,node:edit.node,kind:mode.value})
  r=row(p)
  if(kind==='vector') celEditor(ctx,shot,index,old,extra)
  else if(kind==='cloth') clothForm(ctx,nodes,old,fields,index)
  else if (sourceKinds.includes(kind)) {
    if (kind==='actor') {
      const source=edit.source ?? old?.source ?? ''
      fields.source=field(r,'角色',source,[['','本工程'],...cast.map(c=>c.name)])
      fields.source.onchange=()=>ctx.refresh({shot:index,node:edit.node,kind,source:fields.source.value})
      const model=source ? JSON.parse(cast.find(i=>i.name===source).json).doc : doc
      const clips=Object.keys(model.animations)
      fields.clip=field(r,'动作',old?.clip || (source?clips[0]:s.animName),[['','初始姿态'],...clips])
      fields.skin=field(r,'皮肤',old?.skin,[['','当前组合'],...model.skins.map(i=>i.name)])
      r=row(p)
      fields.speed=field(r,'播放倍率',old?.speed ?? 1)
      fields.offset=field(r,'时间偏移 / s',old?.offset ?? 0)
    } else fields.image=field(r,'图片',old?.image,[...s.assets.images.keys()])
    r=row(p)
    fields.x=field(r,'X',old?.x ?? 0)
    fields.y=field(r,'Y',old?.y ?? 0)
    fields.scale=field(r,'缩放',old?.scale ?? 1,{min:.001,max:100})
  } else {
    fields.a=field(r,'输入 A',old?.a||inputNames.at(kind==='blend'?-2:-1),inputNames)
    if (kind==='blend') {
      fields.b=field(r,'输入 B',old?.b||inputNames.at(-1),inputNames)
      fields.blend=field(r,'混合模式',old?.blend,blends)
    } else fields.value=field(r,'强度',old?.value ?? (kind==='blur'?4:1),{min:0,max:360})
  }
  button(row(p),'保存节点',()=>{
    const next={kind,name:nameOf(name),...values(fields),...extra,layout:old?.layout}
    if(old?.segments?.length){
      if(kind!=='actor'||(old.source||'')!==next.source)throw Error(cutText('先移除片段再更换角色或类型'))
      next.segments=old.segments
    }
    if(old && old.kind==='actor' && kind!=='actor' && nodes.some(n=>n.follow===old.name)) throw new Error('请先解除布料绑定')
    if (kind==='image' && !next.image) throw new Error('请先从导入菜单加入图片')
    const result=nodes.map(n=>({...n}))
    setItem(result,edit.node,next)
    if (old) for (const n of result) for (const k of ['a','b','follow']) if (n[k]===old.name) n[k]=next.name
    for (const n of result) renderOrder(result,n.name)
    change('合成节点',()=>{
      shot.nodes=result
      if (old && shot.output===old.name) shot.output=next.name
    },{shot:index})
  },'sd-primary')
  table(p,'节点',nodes,n=>n.name+' · '+n.kind,(n,i)=>{
    if (nodes.some(other=>other.a===n.name || other.b===n.name || other.follow===n.name)) throw new Error('请先解除下游节点引用')
    change('移除节点',()=>{nodes.splice(i,1);if (shot.output===n.name) shot.output=''}, {shot:index})
  },(_,i)=>ctx.refresh({shot:index,node:i}))
}
