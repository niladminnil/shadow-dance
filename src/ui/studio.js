import {openDelivery,tr} from './delivery.js'
import { Skeleton } from '../core/skeleton.js'
import { Renderer } from '../render/renderer.js'
import { MotionController } from '../core/controller.js'
import { validateDoc } from '../core/validate.js'
import { exportDragonBones } from '../core/dragonbones.js'
import { exportGamePack } from '../core/game-export.js'
import { exportParameters } from '../core/parameter-exchange.js'
import { createRecovery } from './recovery.js'
import { directoryDialog } from './directory.js'
import { el,row,button,field,slider } from './studio-form.js'
import { parameters,constraints,transitions } from './studio-rig.js'
import { audioStep,events,silence } from './studio-events.js'
import { scenes,sceneExport } from './studio-scenes.js'
import { mixer } from './studio-audio.js'
import { mix,wav } from '../core/mixer.js'
import { particles } from './studio-particles.js'
import { mocap } from './studio-mocap.js'
import { direct } from './studio-direct.js'
import { poses } from './studio-poses.js'
import { clearParticleCache } from '../core/particles.js'

const tabs = new Map([['粒子特效',particles],['姿势库',poses],['动作捕捉',mocap],['参数与纠形',parameters],['约束与物理',constraints],['交互状态机',transitions],['事件与音频',events],['多轨混音',mixer],['镜头与合成',scenes],['动作编排',direct]])
export function createStudio(api) {
  const {state:s,viewport,timeline,renderer,t,app,modal,escapeHtml,exportFile,exportFolder}=api
  const recovery=createRecovery(api)
  let ghost,source,preview
  const offscreen=()=>preview ||= new Renderer(document.createElement('canvas'))
  viewport.onionPass=()=>{
    if (!s.animName || s.mixEnabled) return
    if (s.skel!==source) {
      ghost=new Skeleton(s.doc)
      source=s.skel
    }
    ghost.setSkinLayers(s.skel.skinLayers)
    for (const sign of [-1,1]) {
      const time=s.time+sign/timeline.frameRate
      if (time<0 || time>s.duration()) continue
      ghost.applyAnimationAtTime(s.animName,time)
      for (const {color:c} of ghost.slots) {
        c.a*=.26
        if (sign<0) c.r*=.32
        else c.b*=.32
      }
      renderer.drawSkeleton(ghost,s.assets,{hidden:s.hiddenSlots,meshFlipV:s.meshFlipV,particles:[]})
    }
  }
  s.on('doc',()=>{source=null;silence();preview?.dropTextures()})
  s.on('keys',()=>{source=null;clearParticleCache(s.skel)})
  s.on('anim',silence)
  s.on('play',()=>{if (!s.playing) silence()})

  function open(title) {
    const render=tabs.get(title)
    if (!render) return
    s.setPlaying(false)
    let active, raf
    const stop=()=>{cancelAnimationFrame(raf);active?.cleanup?.();active=null}
    const discard=()=>active?.draftChanged ? confirm(t('放弃未保存的粒子修改？')) : !active?.inkChanged || confirm('矢量画稿尚未保存到节点。要丢弃本次画稿修改吗？')
    const m=modal({title:t(title),width:1000,html:'<div class="sd-studio"></div>',onClose:stop,canClose:discard,closeOnBackdrop:false})
    const root=m.root.querySelector('.sd-studio')
    const output=offscreen()
    function refresh(edit={},force=false) {
      if(!force && !discard()) return
      const scroll=root.closest('.modal-body')
      const scrollTop=scroll.scrollTop
      const graph=root.querySelector('.sd-graph')
      stop()
      if (!root.isConnected) return
      root.replaceChildren()
      const body=el(root,'section')
      const side=el(root,'aside')
      const canvas=el(side,'canvas')
      canvas.width=640
      canvas.height=360
      const readout=el(side,'div','','sd-readout')
      const nav=row(side)
      const scrub=el(side,'div')
      const tools=el(side,'div',null,'sd-tools')
      const status=el(side,'div')
      status.setAttribute('role','status')
      const doc=s.doc, clips=s.animNames(), data=doc.studio||{}
      const rig=new Skeleton(doc)
      rig.setSkinLayers(s.skel.skinLayers)
      const controller=new MotionController(rig,s.animName)
      controller.elapsed=s.time
      controller.pose()
      const ctx=active={s,doc,body,data,tools,edit,refresh,controller,canvas,output,clips,modal:m,play:false,time:s.time,
        bones:doc.bones.map(b=>b.name), status,
        change(label,mutate,next={},artwork) {
          if (ctx!==active || s.doc!==doc) return
          if(label!=='合成节点' && label!=='保存粒子' && !discard())return
          const previousUndo=s.undoStack.slice(),previousRedo=s.redoStack.slice(),dirty=s.dirty
          const previousAssets=s.assets
          s.beginEdit(label,{assets:!!artwork})
          const before=s.undoStack.at(-1)
          try {
            if(artwork)s.assets=artwork
            mutate(data)
            if (Object.keys(data).length) doc.studio=data
            s.rebuild()
          } catch(e) {
            s.assets=previousAssets
            s.doc=before.doc
            s.undoStack=previousUndo;s.redoStack=previousRedo
            s.pendingEdit=null;s.editDepth=0
            s.dirty=dirty
            s.rebuild()
            refresh(edit,true)
            active.status.textContent=e.message
            return
          }
          s.endEdit()
          if(artwork)s.emit('assets')
          refresh(next,true)
        },
        exportScenes(movie=false){ m.close(); if(!root.isConnected) exportShots(movie===true) },
        exportAudio(){ m.close(); exportAudio() },
        savePose(pose){ m.close(); return exportFile('导出失败：','pose.json','application/json','.json',async()=>({blob:new Blob([JSON.stringify(pose,null,2)],{type:'application/json'})})) },
      }
      const bounds=rig.computeBounds()
      const cam={x:bounds.x+bounds.w/2,y:bounds.y+bounds.h/2,zoom:.85*Math.min(canvas.width/bounds.w,canvas.height/bounds.h)}
      ctx.cam=cam
      const live=render===transitions
      const play=button(nav,'▶',async()=>{ctx.play=!ctx.play; if(!ctx.play) silence();await ctx.playMix?.()})
      button(nav,'↺',()=>{ctx.time=0;controller.reset(ctx.previewName || (render===particles?controller.name:s.animName));silence()})
      const back=button(nav,'撤销',()=>{if(discard()){s.undo();refresh({},true)}})
      const forward=button(nav,'重做',()=>{if(discard()){s.redo();refresh({},true)}})
      back.disabled=!s.undoStack.length
      forward.disabled=!s.redoStack.length
      if (Object.keys(edit).length) button(nav,'取消编辑',()=>refresh())
      const view=canvas.getContext('2d')
      try { render(ctx) } catch(e) {status.textContent=e.message;console.error(e);return}
      let length=ctx.length ?? (rig.animDuration(controller.name)||1)
      scroll.scrollTop=scrollTop
      const nextGraph=root.querySelector('.sd-graph')
      if(graph && nextGraph) {nextGraph.scrollLeft=graph.scrollLeft;nextGraph.scrollTop=graph.scrollTop}
      play.title='空格播放或暂停，方向键逐帧预览'
      root.closest('.modal').onkeydown=e=>{
        if(e.target.closest('input,textarea,select,[contenteditable]')||e.isComposing)return
        if(e.code==='Space' && !e.target.closest('button')) play.click()
        else if((e.ctrlKey||e.metaKey) && e.code==='KeyZ') (e.shiftKey?forward:back).click()
        else if(!live && ['ArrowLeft','ArrowRight'].includes(e.code)) {
          const fps=render===scenes||render===mixer?(data.fps||24):timeline.frameRate
          ctx.play=false;silence()
          ctx.time=Math.min(length,Math.max(0,(Math.round(ctx.time*fps)+(e.code==='ArrowLeft'?-1:1))/fps))
        } else return
        e.preventDefault()
      }
      const position=live ? null : slider(scrub,render===scenes?'镜头 / s':'预览 / s',0,length,ctx.time,v=>{ctx.play=false;ctx.time=v;silence()})
      ctx.updateLength=()=>{length=ctx.length;position.max=length}
      if (!live && render!==scenes && render!==mocap && render!==direct && s.animName) button(scrub,'定位到此帧',()=>{
        if(!discard())return
        if(render===particles && s.animName!==controller.name)s.setAnim(controller.name)
        s.setTime(ctx.time)
        refresh({...edit,time:s.time,play:false},true)
      })
      let previous=performance.now(), lastTime=-1
      function frame(now) {
        if (active!==ctx || !root.isConnected) return
        const dt=ctx.play ? Math.max(0,Math.min(.1,(now-previous)/1000)) : 0
        previous=now
        play.textContent=ctx.play?'Ⅱ':'▶'
        try {
          if (live) {
            controller.update(dt)
            ctx.time=controller.elapsed
          } else if (dt>0 && length>0) {
            if (render===events) audioStep(s,ctx.time,dt,controller.name,true,1)
            ctx.time=(ctx.time+dt)%length
          }
          if (position) position.value=ctx.time
          if (position) position.previousElementSibling.textContent=ctx.time.toFixed(3)+' / '+length.toFixed(2)+' s'
          if(ctx.customFrame){
            ctx.customFrame()
            readout.textContent=ctx.time.toFixed(3)+' s'
          } else if (render===scenes) {
            if (ctx.compositor && ctx.time!==lastTime) {
              const f=ctx.compositor.frame(data.shots||[],ctx.time,canvas)
              readout.textContent=f ? (f.index+1)+' · '+f.shot.name : '—'
              lastTime=ctx.time
            }
          } else {
            if (!live) rig.applyAnimationAtTime(controller.name,ctx.time,true,ctx.editPose)
            readout.textContent=(controller.previous?controller.previous.name+' → ':'')+(controller.name||'—')+'   '+ctx.time.toFixed(3)+' s'
            output.begin(cam,{w:canvas.width,h:canvas.height},[0,0,0,0])
            ctx.prepareFrame?.(rig)
            output.drawSkeleton(rig,ctx.previewAssets||s.assets,{hidden:s.hiddenSlots,meshFlipV:s.meshFlipV,particles:ctx.previewParticles})
            view.clearRect(0,0,canvas.width,canvas.height)
            view.drawImage(output.canvas,0,0)
          }
          ctx.onFrame?.()
        } catch(e) {status.textContent=e.message;ctx.play=false;ctx.cleanup?.();return}
        raf=requestAnimationFrame(frame)
      }
      raf=requestAnimationFrame(frame)
    }
    refresh()
  }

  function confirmReport(name,report) {
    return new Promise(resolve=>{
      const sections=[['丢失',report.dropped],['转换',report.converted],['提示',report.dropped || report.converted ? [] : report.warnings]]
      const html=sections.filter(([,lines])=>lines?.length).map(([label,lines])=>'<h4>'+label+' · '+lines.length+'</h4><div class="sd-report">'+escapeHtml(lines.join('\n'))+'</div>').join('')
      const dialog=modal({title:name,width:660,html:'<p>'+escapeHtml(t('以下内容将在导出时丢失或转换。请另存原生工程以保留完整数据。'))+'</p>'+html,
        onClose:()=>resolve(false),actions:[{label:t('取消')},
          {label:t('保存工程（.ossa.json）'),action:()=>app.saveProject()},
          ...(s.animNames().length?[{label:'PNG × FPS · ZIP',action:()=>game(false)}]:[]),
          {label:t('继续导出'),keep:true,action:()=>{resolve(true);dialog.close()}}]})
    })
  }
  function chooseEntity(title,choices) {
    return new Promise(resolve=>{
      const m=modal({title:title+' · '+t('角色'),html:'<select style="width:100%"></select>',onClose:()=>resolve(null),
        actions:[{label:t('取消')},{label:t('导入'),keep:true,action:()=>{resolve(select.value);m.close()}}]})
      const select=m.root.querySelector('select')
      choices.forEach(n=>select.add(new Option(n || '默认外观',n)))
    })
  }
  function check() {
    const r=validateDoc(s.doc,{assets:s.assets})
    const count=t('错误 {n}',{n:r.errors.length})+' · '+t('警告 {n}',{n:r.warnings.length})
    const issues=[...r.errors,...r.warnings]
    const hint=escapeHtml(t('搜索问题代码或对象名'))
    const {root,close}=modal({title:t('检查工程')+' · '+count,width:700,
      html:issues.length?'<input id="issue-query" type="search" aria-label="'+hint+'" placeholder="'+hint+'"><div class="sd-report sd-issues"></div>':'<div class="sd-report">✓</div>'})
    if(!issues.length)return
    const query=root.querySelector('#issue-query'),list=root.querySelector('.sd-issues')
    const rows=issues.map((issue,index)=>{
      const {code, ...detail}=issue
      const slot=issue.slot ?? (issue.group==='slots'?issue.name:null)
      const bone=issue.bone ?? (issue.group==='bones'?issue.name:null)
      const jump=s.skel?.slotByName.has(slot)?()=>s.selectSlot(slot)
        :s.skel?.boneByName.has(bone)?()=>s.selectBone(bone)
        :issue.animation && Object.hasOwn(s.doc.animations||{},issue.animation)?()=>s.setAnim(issue.animation):null
      const line=document.createElement(jump?'button':'div')
      const label=document.createElement('strong')
      label.textContent=(index<r.errors.length?'✕ ':'⚠ ')+code
      line.append(label,document.createTextNode(Object.entries(detail).map(([k,v])=>k+' = '+JSON.stringify(v)).join('  ·  ')))
      if(jump){
        line.title=t('定位到对象')
        line.onclick=()=>{close();jump()}
      }
      return {line,text:line.textContent.toLowerCase()}
    })
    query.oninput=()=>{
      const find=query.value.toLowerCase().trim()
      const matches=rows.filter(x=>x.text.includes(find))
      list.replaceChildren(...(matches.length?matches.map(x=>x.line):[t('没有匹配项')]))
    }
    query.oninput()
  }
  async function dragonBones() {
    const name=s.projectName||'character'
    const pack=exportDragonBones(s.doc,s.assets,{name,armature:name,skinLayers:s.skel.skinLayers})
    if (pack.warnings.length && !await confirmReport('DragonBones',pack)) return
    return exportFolder('导出失败：',name+'-db.zip',async()=>{
      const files=[{name:'character_ske.json',data:JSON.stringify(pack.skeleton,null,2)}]
      pack.atlas.forEach((a,i)=>files.push({name:'character_tex_'+i+'.json',data:JSON.stringify(a,null,2)}))
      for (const {name,image} of pack.images) {
        const canvas=document.createElement('canvas')
        canvas.width=image.width;canvas.height=image.height
        canvas.getContext('2d').drawImage(image,0,0)
        const b=await new Promise(r=>canvas.toBlob(r))
        files.push({name,data:new Uint8Array(await b.arrayBuffer())})
      }
      return files
    })
  }
  const game=(allSkins,diffFrames=false)=>exportFile('导出失败：',(s.projectName||'character')+(diffFrames?'-diff':allSkins?'-skins':'-game')+'.zip',
    'application/zip','.zip',()=>exportGamePack(s,offscreen(),{allSkins,diffFrames}))
  const native=async(engine,dataOnly=false)=>{
    const revision=s.revision
    try{
      const build=engine==='Godot'?(await import('../core/godot-rig.js')).exportGodotRig:(await import('../core/unity-rig.js')).exportUnityRig
      const result=await build(s,{dataOnly})
      const warnings=result.warnings.filter(x=>!x.startsWith('实时求解 '))
      if(warnings.length&&!await confirmReport(engine,{warnings}))return
      if(s.revision!==revision)throw Error('STALE_REVISION')
      const suffix=dataOnly?'-data.zip':'-rig.zip'
      return exportFile('导出失败：',(s.projectName||'character')+'-'+engine+suffix,'application/zip','.zip',async()=>result)
    }catch(e){s.emit('toast',{type:'err',text:e.message})}
  }
  const interactive=()=>exportFile('导出失败：',(s.projectName||'character')+'-interactive.html','text/html','.html',async()=>{
    const {exportInteractive}=await import('./interactive-export.js')
    return exportInteractive(s)
  })
  const cubism=expression=>exportFile('导出失败：',(s.animName||'expression')+(expression?'.exp3.json':'.motion3.json'),
    'application/json','.json',async()=>({blob:new Blob([JSON.stringify(exportParameters(s,expression),null,2)],{type:'application/json'})}))
  const exportShots=(movie=false)=>exportFile('导出失败：',(s.projectName||'studio')+(movie?'.webm':'-shots.zip'),movie?'video/webm':'application/zip',movie?'.webm':'.zip',async()=>{
    let cancelled=false
    const revision=s.revision
    const m=modal({title:movie?'WebM':'PNG + WAV',html:'<progress style="width:100%" value="0"></progress><p></p>',actions:[{label:t('取消')}],onClose:()=>{cancelled=true},closeOnBackdrop:false})
    const bar=m.root.querySelector('progress'),label=m.root.querySelector('.modal-body p')
    try{return await sceneExport(s,offscreen(),movie,(i,n)=>{
      if(revision!==s.revision) throw new Error('工程发生变化，已取消本次导出')
      bar.max=n;bar.value=i;label.textContent=(i+1)+' / '+n
      return !cancelled
    })}finally{m.close()}
  })
  const exportAudio=()=>exportFile('导出失败：',(s.projectName||'studio')+'-mix.wav','audio/wav','.wav',async()=>({blob:new Blob([wav((await mix(s.doc.studio)).buffer)],{type:'audio/wav'})}))
  const baked=()=>exportFolder('SCML 导出失败：',(s.projectName||'character')+'-frames.zip',async()=>{
    const {exportBakedScml}=await import('../core/scml.js')
    const {text,files}=await exportBakedScml(s,offscreen(),{entityName:s.projectName})
    return [{name:'character.scml',data:text},...files]
  })
  return {open,check,recovery,directory:()=>directoryDialog(api),confirmReport,chooseEntity,audioStep:(previous,dt)=>audioStep(s,previous,dt),
    menu:()=>[...[...tabs.keys()].map(title=>({label:t(title)+'…',action:()=>open(title)})),
      {label:t('Live2D 模型与动作…'),action:async()=>{try{const {openCubism}=await import('./cubism.js');await openCubism(api)}catch(e){s.emit('toast',{type:'err',text:e.message})}}},
      {sep:true},{label:(s.onion?'✓ ':'')+t('洋葱皮'),action:()=>{s.onion=!s.onion}},
      {label:t('检查工程'),action:check},
      {label:'Python · '+tr('共享操作历史')+'…',action:async()=>{const {openShared}=await import('./shared-history.js');openShared(api)}},
      {label:tr('评审与版本对照')+'…',action:async()=>{const {openReview}=await import('./review.js');openReview(api)}},
      {label:tr('交付诊断')+'…',action:()=>openDelivery(api)}],
    exports:()=>[
      {label:'DragonBones JSON + PNG',action:dragonBones},
      {label:'Spriter SCML · PNG × FPS',action:baked},
      {label:'Godot 4 · '+t('实时骨骼'),action:()=>native('Godot')},
      {label:'Unity · '+t('实时骨骼'),action:()=>native('Unity')},
      {label:'Unity / Godot · '+t('游戏播放包'),action:()=>game(false)},
      {label:'Unity / Godot · '+t('游戏播放包')+' × '+s.doc.skins.length,action:()=>game(true),disabled:s.doc.skins.length<2},
      {label:'Unity / Godot · 皮肤逐帧差异图',action:()=>game(true,true),disabled:s.doc.skins.length<2},
      {label:'Godot 4 · '+tr('仅骨架数据与纹理'),action:()=>native('Godot',true)},
      {label:'Unity · '+tr('仅骨架数据与纹理'),action:()=>native('Unity',true)},
      {label:t('交互状态机')+'（含源工程） · HTML',action:interactive},
      {label:'Cubism · motion3.json',action:()=>cubism(false),disabled:!s.animName||!s.doc.studio?.inputs?.length},
      {label:'Cubism · exp3.json',action:()=>cubism(true),disabled:!s.doc.studio?.inputs?.length},
      {label:t('镜头序列')+' · PNG + WAV',action:()=>exportShots(),disabled:!s.doc.studio?.shots?.length},
      {label:t('镜头序列')+' · WebM',action:()=>exportShots(true),disabled:!s.doc.studio?.shots?.length},
      {label:t('多轨混音')+' · WAV',action:exportAudio,disabled:!s.doc.studio?.audioTracks?.length},
    ]}
}
