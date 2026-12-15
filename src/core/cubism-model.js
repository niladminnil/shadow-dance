// Model manifests and motion metadata are data only. A user-selected Cubism Core
// runs separately in a sandbox. Never resolve paths against the host filesystem.
import { clamp } from './math.js'
import { sampleMulti } from './skeleton.js'
import { setValueKey } from './controller.js'
import { prepareParameters, parseCurve } from './parameter-exchange.js'

const ensure=(ok,message)=>{ if (!ok) throw new Error('Cubism · '+message) }
const validId=id=>typeof id==='string' && id.length>0 && id.length<=256 && !Object.hasOwn(Object.prototype,id)
const pathOf=f=>f.webkitRelativePath || f.name
function relative(value) {
  ensure(typeof value==='string' && value.length && !/^(?:[\\/]|[a-z]+:)/i.test(value),'无效文件引用')
  const out=[]
  for (const part of value.replaceAll('\\','/').split('/')) {
    if (part==='.' || !part) continue
    ensure(!part.includes(':') && !part.includes('\0'),'无效文件名')
    if (part==='..') {ensure(out.length,'引用超出所选目录');out.pop()}
    else out.push(part)
  }
  ensure(out.length,'空文件名')
  return out.join('/')
}
async function readJSON(file) {
  ensure(file && file.size<32*1024*1024,'JSON 文件缺失或超过 32 MiB')
  try {return JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
  catch {throw new Error('Cubism · JSON 无效 · '+file.name)}
}

export async function loadCubismFiles(files) {
  const sources=Array.from(files)
  const manifests=sources.filter(f=>/\.model3\.json$/i.test(f.name))
  const mocFiles=sources.filter(f=>/\.moc3$/i.test(f.name))
  ensure(manifests.length===1 || (!manifests.length && mocFiles.length===1),'请选择单个含 model3.json 或 moc3 的模型目录')
  const manifest=manifests[0]
  const warnings=[], paths=new Map(), flat=new Map()
  for (const file of sources) {
    if (!/\.(?:json|png|moc3)$/i.test(file.name)) continue
    const key=relative(pathOf(file))
    ensure(!paths.has(key),'存在重复文件 '+key+'，请改为选择文件夹')
    paths.set(key,file)
    flat.set(file.name,flat.has(file.name)?null:file)
  }
  const anchor=manifest || mocFiles[0]
  const prefix=relative(pathOf(anchor)).split('/').slice(0,-1)
  const base=anchor.name.replace(/\.(model3\.json|moc3)$/i,'')
  const ref=(raw)=>{
    ensure(typeof raw==='string' && !/^(?:[\\/]|[a-z]+:)/i.test(raw),'模型只能引用所选目录内的本地文件')
    const key=relative([...prefix,raw].join('/'))
    const f=paths.get(key) || (!prefix.length && flat.get(key.split('/').at(-1)))
    if (!f) warnings.push('缺少 '+raw)
    return f || null
  }
  let model
  if (manifest) model=await readJSON(manifest)
  else {
    const sorted=pattern=>sources.filter(f=>pattern.test(f.name)).map(pathOf).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
      .map(k=>k.split('/').slice(prefix.length).join('/'))
    model={Version:3,FileReferences:{Moc:anchor.name,Textures:sorted(/\.png$/i),DisplayInfo:sorted(/\.cdi3\.json$/i)[0],
      Motions:{Motion:sorted(/\.motion3\.json$/i).map(File=>({File}))},Expressions:sorted(/\.exp3\.json$/i).map(File=>({File}))}}
    warnings.push('没有 model3.json，已按文件名自然顺序排列纹理，请核对顺序')
  }
  const r=model?.FileReferences
  ensure(model?.Version===3 && r && typeof r.Moc==='string' && Array.isArray(r.Textures),'无效的 model3.json 或文件引用')
  const moc=ref(r.Moc), textures=r.Textures.map(ref), clips=[],labels=new Map()
  if (!textures.length) warnings.push('未提供模型纹理')
  if (r.DisplayInfo) {
    const file=ref(r.DisplayInfo)
    if (file) {
      try {
        const cdi=await readJSON(file)
        const groups=new Map((cdi.ParameterGroups || []).map(g=>[g.Id,g.Name]))
        for (const p of cdi.Parameters || []) if (validId(p.Id)) labels.set(p.Id,{label:String(p.Name||p.Id),group:String(groups.get(p.GroupId)||'')})
      } catch(e) {warnings.push(e.message)}
    }
  }
  function add(type,group,item) {
    ensure(typeof item?.File==='string','无效动作或表情引用')
    const file=ref(item.File)
    clips.push({type,group,label:item.Name || item.File.split(/[\\/]/).at(-1).replace(/\.(motion3|exp3)\.json$/i,''),path:item.File,file})
  }
  for (const [group,items] of Object.entries(r.Motions||{})) {
    ensure(Array.isArray(items),'无效动作组 '+group)
    for (const item of items) add('motion',group,item)
  }
  for (const item of r.Expressions || []) add('expression','表情',item)
  const groups={EyeBlink:new Set(),LipSync:new Set()}
  for (const g of model.Groups || []) {
    if (g?.Target!=='Parameter' || !Object.hasOwn(groups,g.Name)) continue
    for (const id of g.Ids || []) if (validId(id)) groups[g.Name].add(id)
  }
  const parts=Object.entries({Physics:'物理',Pose:'姿势',UserData:'用户数据'}).filter(([key])=>r[key]).map(([key,label])=>{ref(r[key]);return label})
  if (parts.length) warnings.push(parts.join('、')+'文件未参与求值')
  return {base,moc,textures,clips,labels,groups,warnings,renderable:!!moc && textures.length>0 && textures.every(Boolean)}
}

// Store only user-confirmed parameter definitions and animation data, never Core,
// moc bytes, the original texture files, or script URLs.
export function modelInputs(raw) {
  ensure(Array.isArray(raw) && raw.length<10000,'模型参数表异常')
  const names=new Set()
  return raw.map(({name,min,max,value})=>{
    ensure(validId(name) && !names.has(name) && [min,max,value].every(Number.isFinite) && min<=value && value<=max,'参数名、范围或默认值无效 · '+name)
    names.add(name)
    return {name,min,max,value}
  })
}
function mergeInputs(state,definitions) {
  const inputs=(state.doc.studio?.inputs || []).map(p=>({...p}))
  const existing=new Set(inputs.map(p=>p.name))
  for (const p of modelInputs(definitions)) if (p.max>p.min && !existing.has(p.name)) inputs.push(p)
  return inputs
}
export async function readModelClip(clip) {
  ensure(clip?.file,'找不到引用的动作或表情文件')
  const raw=await readJSON(clip.file)
  ensure(clip.type==='expression'?raw?.Type==='Live2D Expression':raw?.Version===3,'文件与引用的类型不匹配')
  return raw
}
export function importCubismClips(state,definitions,items) {
  let inputs=mergeInputs(state,definitions)
  const animations={...state.doc.animations}
  const names=[],warnings=[]
  // Validate the entire selection before opening an undo transaction.
  for (const {raw,title} of items) {
    const prepared=prepareParameters({animations,studio:{inputs}},raw,title)
    inputs=prepared.inputs
    animations[prepared.name]=prepared.anim
    names.push(prepared.name)
    warnings.push(...prepared.warnings)
  }
  const added=inputs.length-(state.doc.studio?.inputs?.length || 0)
  ensure(added || names.length,'没有需要新增的参数或动作')
  state.commit('Cubism · 导入参数与动作',()=>{
    ;(state.doc.studio ||= {}).inputs=inputs
    state.doc.animations=animations
    state.setMixEnabled(false)
    state.rebuild()
    if (names.length) state.setAnim(names[0])
  })
  return {names,added,warnings}
}
export function keyCubismPose(state,definitions,values,time,bundle) {
  const anim=state.doc.animations[state.animName]
  ensure(anim && Number.isFinite(time) && time>=0,'请选择动作与有效时间')
  const inputs=mergeInputs(state,definitions)
  const index=new Map(inputs.map(p=>[p.name,p]))
  // Invert the model-wide blink and lip-sync factors. Writing the displayed
  // value directly would apply these controls a second time on the next frame.
  const changes=[]
  const {eye,lip}=modelControls(auxiliaryTracks(anim),time)
  for (const [id,display] of Object.entries(values)) {
    let value=display
    if (bundle?.groups.LipSync.has(id) && lip!=null) value-=lip
    if (bundle?.groups.EyeBlink.has(id) && eye!=null) {
      if (Math.abs(eye)<1e-6) {
        ensure(Math.abs(value)<1e-6,id+' 当前被 EyeBlink 锁定为零，请先移动到睁眼时刻')
        continue
      }
      value/=eye
    }
    ensure(index.has(id) && Number.isFinite(value),'无效关键帧 '+id)
    changes.push([id,value])
  }
  ensure(changes.length,'请先移动可用的参数滑块')
  state.commit('Cubism · 参数写帧',()=>{
    ;(state.doc.studio ||= {}).inputs=inputs
    for (const [id,value] of changes) {
      const p=index.get(id)
      p.min=Math.min(value,p.min)
      p.max=Math.max(value,p.max)
      setValueKey(anim.studioInputs ||= {},id,time,value)
    }
    state.setMixEnabled(false)
    state.rebuild()
    state.setTime(time)
    state.emit('keys')
  })
  return changes.length
}

const auxiliaryTracks=anim=>(anim?.cubism?.extras || []).map(c=>({...c,keys:parseCurve(c)}))
const sample=(keys,time,def)=>sampleMulti(keys,time,['value'],[def])[0]
function modelControls(extra,time) {
  const parts=Object.create(null)
  let eye,lip,opacity=1
  for (const track of extra) {
    if (track.Target==='PartOpacity') parts[track.Id]=sample(track.keys,time,1)
    else if (track.Target==='Model') {
      if (track.Id==='EyeBlink') eye=sample(track.keys,time,1)
      if (track.Id==='LipSync') lip=sample(track.keys,time,0)
      if (track.Id==='Opacity') opacity=sample(track.keys,time,1)
    }
  }
  return {parts,eye,lip,opacity}
}

// Compile auxiliary tracks once for scrubbing. Use native studio curves after
// any edit; a separately selected expression can be previewed at partial weight.
export function cubismSampler(state,bundle,definitions,expression) {
  const anim=state.doc.animations[state.animName]
  const groups=bundle?.groups
  const extra=auxiliaryTracks(anim)
  const params=new Map((state.doc.studio?.inputs || []).map(p=>[p.name,p]))
  const overlay=new Map()
  if (expression) {
    prepareParameters(state.doc,expression,'validation')
    expression.Parameters.forEach(e=>overlay.set(e.Id,e))
  }
  return (time,overrides={},weight=1)=>{
    const values=Object.create(null)
    const {eye,lip,parts,opacity}=modelControls(extra,time)
    for (const {name,min,max,value} of definitions) {
      const keys=anim?.studioInputs?.[name]
      let v=sample(keys,time,params.get(name)?.value ?? value)
      // Cubism applies a model control directly to untargeted parameters.
      if (groups?.EyeBlink.has(name) && eye!=null) v=keys?.length?v*eye:eye
      if (groups?.LipSync.has(name) && lip!=null) v=keys?.length?v+lip:lip
      const item=overlay.get(name)
      if (item) {
        const target=item.Blend==='Multiply'?v*item.Value:item.Blend==='Overwrite'?item.Value:v+item.Value
        v+=weight*(target-v)
      }
      values[name]=clamp(Object.hasOwn(overrides,name)?overrides[name]:v,min,max)
    }
    return {values,parts,opacity:clamp(opacity,0,1)}
  }
}
