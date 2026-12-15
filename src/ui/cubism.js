import { el,row,button,field } from './studio-form.js'
import { loadCubismFiles,readModelClip,modelInputs,importCubismClips,keyCubismPose,cubismSampler } from '../core/cubism-model.js'
import { exportParameters } from '../core/parameter-exchange.js'
import { startCubismPreview } from './cubism-preview.js'
import { bakeCubismLayer } from '../core/cubism-bake.js'
import { downloadBlob } from '../editor/io.js'

const dialogHTML=`
<style>
  .sd-cubism h3{margin:0 0 6px}
  .sd-cubism p,.sd-cubism summary{line-height:1.5;color:var(--txt-dim);margin:5px 0}
  .sd-cubism .model-stage{position:relative;aspect-ratio:1;max-width:min(48vh,100%);margin:auto;background:repeating-conic-gradient(#8882 0% 25%,transparent 0% 50%) 0 0 / 18px 18px;border:1px solid var(--line);border-radius:6px;overflow:hidden;touch-action:none;cursor:grab}
  .sd-cubism .model-stage:active{cursor:grabbing}
  .sd-cubism .model-stage:empty:before{content:'Cubism · WebGL2';color:var(--txt-dim);position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);white-space:nowrap}
  .sd-cubism .parameter-list{max-height:26vh;overflow:auto;min-height:4.5em}
  .sd-cubism .parameter-list>div{display:grid;grid-template-columns:minmax(105px,1.3fr) minmax(65px,1fr) 75px;align-items:center;gap:5px;padding:4px;border-bottom:1px solid var(--line)}
  .sd-cubism .parameter-list input{width:100%;min-width:0}
  .sd-cubism .parameter-list span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sd-cubism .parameter-list [data-change]{color:var(--accent2);background:var(--accent-soft)}
  .sd-cubism .sd-row select{max-width:100%;flex:1 1 auto;min-width:0}
  .sd-cubism summary{cursor:pointer}
  .sd-cubism .warnings{white-space:pre-wrap;max-height:10vh;overflow:auto;word-break:break-word}
  .sd-cubism .sd-row .position{width:84px;min-width:64px}
  .sd-cubism input[type=search]{flex:1 1 100px;min-width:0}
</style><div class="sd-studio sd-cubism"></div>`

export function openCubism(api) {
  const {state:s,modal,exportFile}=api
  s.setPlaying(false)
  let bundle,core,preview,expression,sample,defs=[],overrides=Object.create(null),controls=[]
  let running=false,animationId,version=0,overlayVersion=0,fileVersion=0,time=s.time,active=true,baking,launching
  let view={zoom:1,x:0,y:0}
  function close() {
    if (!active) return
    active=false
    baking?.abort()
    launching?.abort()
    version++
    overlayVersion++
    cancelAnimationFrame(animationId)
    preview?.stop()
    watch.disconnect()
  }
  const dialog=modal({title:'Live2D · 模型与动作',width:1030,html:dialogHTML,closeOnBackdrop:false,onClose:close})
  const root=dialog.root.querySelector('.sd-cubism')
  const watch=new MutationObserver(()=>{if (!root.isConnected) close()})
  watch.observe(dialog.root,{childList:true})
  const left=el(root,'section'),right=el(root,'aside')
  el(left,'h3','模型资源')
  const files=row(left)
  function pick(title,id,accept,directory,onChoose) {
    const input=el(files,'input')
    Object.assign(input,{type:'file',id:'sd-cubism-'+id,hidden:true,multiple:id!=='core',accept})
    if (directory) input.webkitdirectory=true
    input.onchange=async()=>{
      const batch=Array.from(input.files)
      input.value=''
      if (!batch.length) return
      status.textContent=''
      try {await onChoose(batch)}
      catch(error) {status.textContent=error.message}
    }
    const b=button(files,title,()=>input.click())
    return b
  }
  pick('选择文件夹','folder','',true,select)
  pick('选择多个文件','files','.json,.moc3,.png',false,select)
  pick('选择 Core…','core','.js',false,items=>{
    if (!/^live2dcubismcore(?:\.min)?\.js$/i.test(items[0].name)) throw new Error('请指定可信的官方 live2dcubismcore.min.js')
    stopPreview()
    core=items[0]
    describe()
    refresh(true)
  })
  const start=button(files,'运行预览',launch,'sd-primary')
  const summary=el(left,'div','','sd-readout')
  const info=el(left,'details')
  const caption=el(info,'summary')
  const warnings=el(info,'p','','warnings')
  el(left,'p','选择单个 model3.json 及其配套文件。仅在运行预览时执行手动选择的官方 Core 脚本。模型和脚本不会写入工程。')
  const choices=row(left)
  const library=el(choices,'select')
  library.setAttribute('aria-label','资源动作与表情')
  const single=button(choices,'加入所选',()=>bring([bundle.clips[+library.value]]))
  const all=button(choices,'全部加入',()=>bring(bundle.clips))
  const overlay=row(left)
  const face=field(overlay,'叠加表情','',[['','无']])
  const weight=el(overlay,'input')
  Object.assign(weight,{type:'range',min:'0',max:'1',step:'.01',value:'1'})
  weight.setAttribute('aria-label','表情权重')
  weight.oninput=paint
  face.onchange=async()=>{
    const token=++overlayVersion
    const value=face.value
    try {
      const next=value?await readModelClip(bundle.clips[+value]):null
      if (token!==overlayVersion) return
      const prepared=cubismSampler(s,bundle,defs,next)
      expression=next
      sample=prepared
      weight.disabled=!next
      paint()
    } catch(e) {
      if (token!==overlayVersion) return
      face.value=''
      expression=null
      weight.disabled=true
      status.textContent=e.message
      refresh()
    }
  }
  const commands=row(left)
  const search=el(commands,'input')
  Object.assign(search,{type:'search',placeholder:'查找 ID、分组或显示名'})
  search.oninput=()=>{filter();paint()}
  const register=button(commands,'加入模型参数',()=>bring([]))
  const reset=button(commands,'清除试摆',()=>{overrides=Object.create(null);paint()})
  const params=el(left,'div',null,'parameter-list')
  const keys=row(left)
  const write=button(keys,'写入试摆',()=>record(overrides),'sd-primary')
  const pose=button(keys,'写入当前姿态',()=>record(current().values))
  const undo=button(keys,'撤销',()=>{s.undo();refresh(true)})
  el(left,'p','滑块仅用于试摆。写帧前可输入秒数。导入动作会追加到当前工程，参数按 ID 复用。')
  const stage=el(right,'div',null,'model-stage')
  const controlsRow=row(right)
  const anim=el(controlsRow,'select')
  anim.setAttribute('aria-label','工程动作')
  anim.onchange=()=>{s.setAnim(anim.value);refresh(true)}
  const play=button(controlsRow,'播放',()=>{setPlay(!running)})
  button(controlsRow,'居中',()=>{view={zoom:1,x:0,y:0};paint()})
  const capture=button(controlsRow,'保存 PNG',async()=>{
    setPlay(false)
    const source=preview,frame=current()
    const name=bundle.base+'-'+time.toFixed(3)+'.png'
    const blob=await source.capture(frame)
    if (active) return deliver(name,blob,'.png')
  })
  const scrub=row(right)
  const timebar=el(scrub,'input')
  Object.assign(timebar,{type:'range',min:'0',step:'any'})
  timebar.setAttribute('aria-label','模型预览时间')
  const position=el(scrub,'input',null,'position')
  Object.assign(position,{type:'number',min:'0',step:'any',max:'86400'})
  position.setAttribute('aria-label','定位时间')
  el(scrub,'span','秒')
  timebar.oninput=()=>{setPlay(false);time=+timebar.value;paint()}
  position.onchange=()=>{
    setPlay(false)
    if (position.checkValidity() && Number.isFinite(position.valueAsNumber)) time=position.valueAsNumber
    paint()
  }
  const exports=row(right)
  button(exports,'导出动作',()=>save(false))
  button(exports,'导出表情',()=>save(true))
  const bake=el(left,'details')
  el(bake,'summary','烘焙到当前动作')
  el(bake,'p','按当前取景、叠加表情与试摆值采样。给所选父骨骼新增可移动的子骨骼和帧图层。相同帧共用图片。')
  const location=row(bake)
  const parent=field(location,'父骨骼',s.doc.bones[0]?.name,s.doc.bones.map(b=>b.name))
  const x=field(location,'X',0),y=field(location,'Y',0)
  const interval=row(bake)
  const startAt=field(interval,'开始 / s',0,{min:0})
  const endAt=field(interval,'结束 / s',s.duration()||1,{min:0})
  const fps=field(interval,'帧率',24,{min:1,max:120})
  const size=field(interval,'尺寸','512',['256','512','1024'])
  const process=row(bake)
  const bakeGo=button(process,'新增帧图层',addLayer,'sd-primary')
  const cancel=button(process,'取消烘焙',()=>baking?.abort())
  cancel.hidden=true
  const meter=el(process,'span')
  const bakeInfo=()=>{
    const n=Math.ceil(Math.max(0,+endAt.value-Number(startAt.value))*fps.value-1e-8)+(+endAt.value<s.duration()-1e-6?0:1)
    const bytes=n*size.value**2*4
    meter.textContent=n+' 帧 · 预计像素内存 '+(bytes/1048576).toFixed(1)+' MiB'
  }
  interval.oninput=bakeInfo
  const out=el(right,'div','','sd-readout')
  const status=el(right,'div')
  status.setAttribute('role','status')
  async function addLayer() {
    setPlay(false)
    if (!preview || !bundle || baking) return
    const controls=[...root.querySelectorAll('input,select,button')].filter(e=>e!==cancel && !e.disabled)
    for (const field of controls) field.disabled=true
    baking=new AbortController()
    cancel.hidden=false
    try {
      const rig=preview,pose=sample,weightAtStart=+weight.value
      const result=await bakeCubismLayer(s,{
        name:bundle.base,parent:parent.value,x:x.valueAsNumber,y:y.valueAsNumber,
        start:startAt.valueAsNumber,end:endAt.valueAsNumber,fps:fps.valueAsNumber,size:+size.value,
        signal:baking.signal,
        capture:(t,pixels)=>rig.capture({...pose(t,overrides,weightAtStart),view},pixels),
        progress:(n,total)=>{meter.textContent='烘焙中 · '+n+' / '+total},
      })
      if (active) {
        time=s.time
        out.textContent='已加入 '+result.slot+' · '+result.count+' 帧，共 '+result.unique+' 张图片。关闭窗口后可移动新骨骼。'
        s.renderer?.dropTextures?.()
      }
    } catch(e) {
      if (e.name!=='AbortError') throw e
      out.textContent='已取消，工程保持原样'
    } finally {
      baking=null
      if (active) {
        for (const field of controls) field.disabled=false
        cancel.hidden=true
        describe()
        refresh()
      }
    }
  }
  function deliver(name,blob,ext) {
    if (typeof window.showSaveFilePicker==='function') return exportFile('导出失败：',name,blob.type,ext,async()=>({blob}))
    // The global browser fallback would replace this modal and unload Core.
    downloadBlob(name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_'),blob)
    out.textContent='已交给浏览器下载 '+name
  }
  function save(asExpression) {
    setPlay(false)
    const suffix=asExpression?'.exp3.json':'.motion3.json'
    const result=exportParameters({doc:s.doc,time,animName:s.animName,fps:()=>s.fps(),loop:s.loop},asExpression,{preserveBlend:true})
    const blob=new Blob([JSON.stringify(result,null,2)],{type:'application/json'})
    return deliver((s.animName||'expression')+suffix,blob,'.json')
  }
  function stopPreview() {
    version++
    launching?.abort()
    launching=null
    setPlay(false)
    preview?.stop()
    preview=null
    stage.replaceChildren()
  }
  function describe() {
    const details=[]
    if (bundle) details.push(bundle.base+' · '+bundle.textures.filter(Boolean).length+'/'+bundle.textures.length+' 纹理 · '+bundle.clips.length+' 项动作及表情')
    details.push(core?.name || '未选 Core')
    if (preview) details.push(preview.drawables+' 个网格 · '+preview.params.length+' 个模型参数')
    summary.textContent=details.join(' · ')
    const lines=[...(bundle?.warnings || [])]
    if (preview?.offscreens) lines.push('模型含离屏分组。预览只使用网格绘制顺序，高级混合可能不同。')
    if (bundle?.labels.size) lines.push('显示名索引 · '+bundle.labels.size+' 个参数')
    info.hidden=!lines.length
    caption.textContent='资源检查 · '+lines.length+' 条'
    warnings.textContent=lines.join('\n')
    start.disabled=!(core && bundle?.renderable) || !!preview
    register.disabled=!preview
    capture.disabled=!preview
    single.disabled=library.value===''
    all.disabled=!bundle?.clips.length
    face.disabled=face.options.length<2
    weight.disabled=!expression
  }
  async function select(batch) {
    const token=++fileVersion
    const next=await loadCubismFiles(batch)
    if (token!==fileVersion || !active || baking) return
    stopPreview()
    bundle=next
    expression=null
    overlayVersion++
    view={zoom:1,x:0,y:0}
    library.replaceChildren()
    face.replaceChildren(new Option('无',''))
    for (const [i,c] of bundle.clips.entries()) {
      const label=(c.file?'':'[缺少] ')+c.group+' · '+c.label
      library.add(new Option(label,String(i)))
      if (c.type==='expression' && c.file) face.add(new Option(c.label,String(i)))
    }
    if (!bundle.clips.length) library.add(new Option('无动作引用',''))
    out.textContent='可以先加入动作，再载入 Core 预览模型。'
    describe()
    refresh(true)
  }
  async function launch() {
    stopPreview()
    const token=version
    launching=new AbortController()
    start.disabled=true
    out.textContent='正在初始化 WebGL 和 Cubism Core…'
    let result
    try {
      result=await startCubismPreview(stage,bundle,core,error=>{
        if (!active || token!==version) return
        status.textContent=error.message
        stopPreview()
        describe()
        refresh()
      },launching.signal)
      if (token!==version || !active) {result.stop();return}
      launching=null
      result.params=modelInputs(result.params)
      preview=result
      describe()
      refresh(true)
      out.textContent='拖动平移 · 滚轮缩放 · 按原始参数范围预览'
    } catch(e) {
      result?.stop()
      if (token===version && active) {
        preview=null
        describe()
        out.textContent=''
        throw e
      }
    }
  }
  async function bring(clips) {
    setPlay(false)
    const token=version,doc=s.doc,rev=s.revision
    const items=[]
    for (const c of clips) items.push({title:c.label,raw:await readModelClip(c)})
    if (!active || token!==version || s.doc!==doc || s.revision!==rev) throw new Error('工程或模型已改变，请重试')
    const result=importCubismClips(s,preview?.params||[],items)
    out.textContent='已追加 '+result.names.length+' 个动作 · 新增 '+result.added+' 个参数'
    if (result.warnings.length) status.textContent=result.warnings.slice(0,3).join(' / ')
    face.value=''
    overlayVersion++
    expression=null
    weight.disabled=true
    refresh(true)
  }
  function record(values) {
    setPlay(false)
    const keys=Object.fromEntries(defs.filter(p=>p.min<p.max && Object.hasOwn(values,p.name)).map(p=>[p.name,values[p.name]]))
    const count=keyCubismPose(s,defs,keys,time,bundle)
    out.textContent='在 '+time.toFixed(3)+' 秒写入 '+count+' 个参数'
    face.value=''
    overlayVersion++
    expression=null
    weight.disabled=true
    refresh(true)
  }
  function filter() {
    const term=search.value.trim().toLowerCase()
    for (const c of controls) c.line.style.display=c.label.includes(term)?'':'none'
  }
  function refresh(sync=false) {
    setPlay(false)
    if (sync) {
      time=s.time
      startAt.value=0
      endAt.value=s.duration()||1
      overrides=Object.create(null)
    }
    const bone=parent.value
    parent.replaceChildren()
    for (const b of s.doc.bones) parent.add(new Option(b.name,b.name))
    if (s.skel.boneByName.has(bone)) parent.value=bone
    bakeGo.disabled=!preview || !s.animName || !s.doc.bones.length
    bakeInfo()
    anim.replaceChildren()
    for (const name of s.animNames()) anim.add(new Option(name,name))
    if (!s.animName) anim.add(new Option('初始姿态',''))
    anim.value=s.animName||''
    undo.disabled=!s.undoStack.length
    timebar.max=String(Math.max(.001,s.duration()||1))
    defs=preview?.params || s.doc.studio?.inputs || []
    sample=cubismSampler(s,bundle,defs,expression)
    controls=[]
    params.replaceChildren()
    if (!defs.length) el(params,'p','在模型预览中提取真实参数范围，或先加入动作以编辑其参数。')
    for (const {name,min,max} of defs) {
      const line=el(params,'div')
      const label=bundle?.labels.get(name)
      const title=[label?.group,label?.label,name].filter(Boolean).join(' · ')
      const text=el(line,'span',title)
      text.title=title+' ['+min+' … '+max+']'
      const slider=el(line,'input')
      const value=el(line,'input')
      Object.assign(slider,{type:'range',min,max,step:'any',disabled:min===max})
      Object.assign(value,{type:'number',min,max,step:'any',disabled:min===max})
      slider.setAttribute('aria-label',name)
      value.setAttribute('aria-label',name+' 数值')
      const update=v=>{
        setPlay(false)
        if (Number.isFinite(v)) overrides[name]=Math.max(min,Math.min(max,v))
        paint()
      }
      slider.oninput=()=>update(slider.valueAsNumber)
      value.onchange=()=>{update(value.valueAsNumber);value.value=slider.value}
      controls.push({line,name,label:title.toLowerCase(),slider,value})
    }
    filter()
    paint()
  }
  function current() {return {...sample(time,overrides,+weight.value),view:{...view}}}
  function paint() {
    const frame=current()
    position.value=String(+time.toFixed(5))
    timebar.value=time
    preview?.draw(frame)
    for (const c of controls) {
      const v=frame.values[c.name]
      if (c.line.style.display==='none') continue
      c.slider.value=v
      if (document.activeElement!==c.value) c.value.value=String(+v.toFixed(5))
      c.line.toggleAttribute('data-change',Object.hasOwn(overrides,c.name))
    }
    const changes=Object.keys(overrides).length
    reset.disabled=!changes
    write.disabled=!changes || !s.animName
    pose.disabled=!s.animName || !defs.length
  }
  let last=0
  function setPlay(value) {
    running=value
    play.textContent=value?'暂停':'播放'
    cancelAnimationFrame(animationId)
    if (value) {last=performance.now();animationId=requestAnimationFrame(tick)}
  }
  function tick(now) {
    if (!running || !active) return
    time=(time+(now-last)/1000)%(+timebar.max)
    last=now
    paint()
    animationId=requestAnimationFrame(tick)
  }
  stage.onwheel=e=>{
    if (!preview || baking) return
    e.preventDefault()
    view.zoom=Math.min(12,Math.max(.25,view.zoom*Math.exp(-.001*e.deltaY)))
    paint()
  }
  stage.onpointerdown=e=>{if (preview && !baking) stage.setPointerCapture(e.pointerId)}
  stage.onpointermove=e=>{
    if (!stage.hasPointerCapture(e.pointerId)) return
    view.x+=2*e.movementX/stage.clientWidth
    view.y-=2*e.movementY/stage.clientHeight
    paint()
  }
  library.add(new Option('未载入模型目录',''))
  describe()
  refresh()
  return dialog
}
