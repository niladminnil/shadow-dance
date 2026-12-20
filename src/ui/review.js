import { State } from '../editor/state.js'
import { saveProject,openProjectFile } from '../editor/io.js'
import { Skeleton } from '../core/skeleton.js'
import { Renderer } from '../render/renderer.js'
import { createTranslator } from '../i18n/index.js'
import { field,el,button,row,read } from './studio-form.js'
import { reviewPage } from './review-page.js'
import { reviewNotes,reviewVersion,reviewFingerprint,returnedNotes,validNote,frameRate,frameTime,lastFrame,diffTracks,noteLength } from '../core/review.js'

const t=createTranslator({
  '评审与版本对照':['Review & compare','レビューと比較','Рецензия и сравнение','Prüfen und vergleichen'],
  '当前帧':['Current frame','現在のフレーム','Текущий кадр','Aktueller Frame'],
  '选择旧版本':['Open previous version','旧版を選択','Открыть старую версию','Alte Version laden'],
  '批注':['Note','注釈','Заметка','Anmerkung'],
  '已处理':['Resolved','解決済み','Решено','Erledigt'],
  '待处理':['Open','未解決','Открыто','Offen'],
  '导入批注':['Import notes','注釈を読み込む','Импорт заметок','Anmerkungen laden'],
  '新建批注':['Add note','注釈を追加','Добавить заметку','Anmerkung hinzufügen'],
  '解决':['Resolve','解決','Решить','Erledigen'],
  '重新打开':['Reopen','再開','Открыть заново','Wieder öffnen'],
  '定位':['Locate','移動','Перейти','Anzeigen'],
  '骨骼':['Bone','ボーン','Кость','Knochen'],
  '动作':['Animation','アニメ','Анимация','Animation'],
  '旧版':['Previous','旧版','Ранее','Vorher'],
  '当前':['Current','現在','Сейчас','Aktuell'],
  '差异像素':['Changed pixels','差分ピクセル','Изменённые пиксели','Geänderte Pixel'],
  '轨道变化':['Changed tracks','変更トラック','Изменённые дорожки','Geänderte Spuren'],
  '无对应帧':['No matching frame','対応フレームなし','Нет соответствующего кадра','Kein passender Frame'],
  '导出离线评审 HTML':['Export offline review HTML','オフラインレビュー HTML','Экспорт HTML для рецензии','Offline-Prüfung als HTML'],
  '保存回评 JSON':['Save feedback JSON','返信 JSON を保存','Сохранить отзыв JSON','Rückmeldung als JSON'],
  '开始帧':['First frame','開始フレーム','Первый кадр','Erster Frame'],
  '结束帧':['Last frame','終了フレーム','Последний кадр','Letzter Frame'],
  '每次最多 360 帧，仅含渲染图、动作及骨名。':['Up to 360 frames per file. Rendered images, clip and bone names only.','最大 360 フレーム。描画結果とアニメ・ボーン名のみ。','До 360 кадров. Только изображения, названия анимации и костей.','Bis zu 360 Frames. Nur Bilder, Clip- und Knochennamen.'],
  '版本不匹配或批注无效，未写入。':['Revision mismatch or invalid notes. No changes.','版の不一致または無効な注釈。変更なし。','Версия не совпадает или ошибка в заметках. Без изменений.','Andere Version oder ungültige Anmerkungen. Keine Änderung.'],
  '没有新批注':['No new notes','新規注釈なし','Нет новых заметок','Keine neuen Anmerkungen'],
  '撤销':['Undo','元に戻す','Отменить','Rückgängig'],
  '重做':['Redo','やり直す','Повторить','Wiederholen'],
})
const width=512,height=320
const limitText='每次最多 360 帧，仅含渲染图、动作及骨名。'
const mismatch='版本不匹配或批注无效，未写入。'

function preview(state) {
  const rig=new Skeleton(state.doc)
  rig.setSkinLayers(state.skel.skinLayers)
  return {state,rig}
}
function pose(scene,clip,frame) {
  scene.rig.applyAnimationAtTime(clip,frameTime(scene.state.doc,clip,frame))
}
function camera(scenes) {
  const boxes=scenes.map(({rig})=>rig.computeBounds())
  const left=Math.min(...boxes.map(b=>b.x)), right=Math.max(...boxes.map(b=>b.x+b.w))
  const bottom=Math.min(...boxes.map(b=>b.y)), top=Math.max(...boxes.map(b=>b.y+b.h))
  return {x:(left+right)/2,y:(bottom+top)/2,zoom:.88*Math.min(width/(right-left),height/(top-bottom))}
}
function render(renderer,{rig,state},cam,canvas) {
  renderer.begin(cam,{w:width,h:height},[0,0,0,0])
  renderer.drawSkeleton(rig,state.assets,{meshFlipV:state.meshFlipV,hidden:state.hiddenSlots})
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  ctx.clearRect(0,0,width,height)
  ctx.drawImage(renderer.canvas,0,0)
  return ctx
}
function comparePixels(a,b) {
  const pixels=ctx=>new Uint32Array(ctx.getImageData(0,0,width,height).data.buffer)
  const x=pixels(a), y=pixels(b)
  let count=0
  for(let i=0;i<x.length;i++) if (x[i]!==y[i]) count++
  return count
}
async function fingerprint(s) {
  return reviewFingerprint((await saveProject(s,{download:false})).payload)
}

export function openReview({state:s,modal,exportFile}) {
  s.setPlaying(false)
  let output,old,current,revision,busy=false,sourceToken=0
  const dialog=modal({title:t('评审与版本对照'),width:1050,html:'<div class="sd-studio sd-review"></div>',
    closeOnBackdrop:false,onClose(){
      sourceToken++
      output?.dropTextures()
      output?.gl.getExtension('WEBGL_lose_context')?.loseContext()
    }})
  const panel=dialog.root.querySelector('.sd-review')
  const controls=el(panel,'section'), aside=el(panel,'aside')
  const status=el(aside,'p')
  status.setAttribute('role','status')
  const filters=row(controls)
  const clip=field(filters,t('动作'),s.animName,s.animNames())
  const frame=field(filters,t('当前帧'),0,{min:0,step:1})
  const bone=field(filters,t('骨骼'),s.sel.bone,['',...s.doc.bones.map(b=>b.name)])
  const slider=el(controls,'input')
  Object.assign(slider,{type:'range',min:0,step:1})
  slider.style.width='100%'
  slider.setAttribute('aria-label','Frame')
  const message=el(controls,'textarea')
  message.maxLength=noteLength
  message.placeholder=t('批注')
  message.style.cssText='width:100%;min-height:70px;padding:8px;resize:vertical;color:var(--txt);background:var(--input);border:1px solid var(--line);border-radius:var(--radius)'
  const actions=row(controls)
  const add=button(actions,t('新建批注'),()=>{
    check()
    const n={animation:clip.value,frame:read(frame),bone:bone.value||null,text:message.value.trim(),resolved:false}
    if(!validNote(s.doc,n)) throw Error(t(mismatch))
    commit(notes=>notes.push(n))
    message.value=''
  },'sd-primary')
  const locating=button(actions,t('定位'),()=>locate({animation:clip.value,frame:read(frame),bone:bone.value||null,text:'·'}))
  const undo=button(actions,t('撤销'),()=>{check();s.undo();reset(true)})
  const redo=button(actions,t('重做'),()=>{check();s.redo();reset(true)})
  const list=el(controls,'div')
  list.style.cssText='max-height:245px;overflow:auto;overflow-wrap:anywhere'
  const exchange=row(controls)
  const start=field(exchange,t('开始帧'),0,{min:0,step:1})
  const end=field(exchange,t('结束帧'),0,{min:0,step:1})
  const exportButton=button(exchange,t('导出离线评审 HTML'),publish)
  el(controls,'small',t(limitText))
  const files=row(controls)
  picker(t('选择旧版本'),'.json',async file=>{
    const token=++sourceToken
    const other=new State()
    await openProjectFile(other,file)
    if (token!==sourceToken) return
    check()
    old=preview(other)
    refreshDiff()
    draw()
  })
  picker(t('导入批注'),'.json',async file=>{
    check()
    if (file.size>4*1024*1024) throw Error(t(mismatch))
    const stamp=revision
    const reply=JSON.parse(await file.text())
    const notes=returnedNotes(s.doc,reply,await fingerprint(s))
    check(stamp)
    if (!notes) throw Error(t(mismatch))
    if (!notes.length) {status.textContent=t('没有新批注');return}
    commit(items=>items.push(...notes))
  })
  const labelA=el(aside,'strong','A · '+t('当前'))
  const a=makeCanvas()
  const labelB=el(aside,'strong','B · '+t('旧版'))
  const b=makeCanvas()
  const pixels=el(aside,'div','','sd-readout')
  const diff=el(aside,'details')
  diff.style.cssText='max-height:120px;overflow:auto;overflow-wrap:anywhere'
  const caption=el(diff,'summary')
  const rows=el(diff,'div')
  function makeCanvas() {
    const canvas=el(aside,'canvas')
    canvas.width=width
    canvas.height=height
    canvas.style.maxHeight='27vh'
    canvas.style.objectFit='contain'
    return canvas
  }
  function picker(label,accept,load) {
    const input=el(files,'input')
    Object.assign(input,{type:'file',accept,hidden:true})
    input.onchange=async()=>{
      const file=input.files[0]
      input.value=''
      if (!file) return
      status.textContent=''
      try { await load(file) } catch(error) {status.textContent=error.message}
    }
    return button(files,label,()=>input.click())
  }
  function check(stamp=revision) {
    if (!panel.isConnected || s.revision!==stamp || busy) throw Error(t(mismatch))
  }
  function commit(fn) {
    check()
    s.commit('评审批注',()=>{
      const notes=reviewNotes(s.doc).slice()
      fn(notes)
      s.doc.__editor.review={version:reviewVersion,notes}
    })
    revision=s.revision
    refreshNotes()
  }
  function locate(n) {
    check()
    if (!validNote(s.doc,n)) throw Error(t('无对应帧'))
    dialog.close()
    s.setAnim(n.animation,{time:frameTime(s.doc,n.animation,n.frame)})
    s.selectBone(n.bone)
  }
  function refreshNotes() {
    undo.disabled=s.undoStack.at(-1)?.label!=='评审批注'
    redo.disabled=s.redoStack.at(-1)?.label!=='评审批注'
    list.replaceChildren()
    for (const [index,n] of reviewNotes(s.doc).entries()) {
      const line=row(list)
      const link=button(line,n.animation+' #'+n.frame+(n.bone?' · '+n.bone:''),()=>locate(n))
      link.disabled=!validNote(s.doc,n)
      el(line,'span',n.text,'sd-name')
      el(line,'small',t(n.resolved?'已处理':'待处理'))
      button(line,t(n.resolved?'重新打开':'解决'),()=>commit(items=>{
        items[index]={...n,resolved:!n.resolved}
      }))
    }
  }
  function refreshDiff() {
    rows.replaceChildren()
    diff.hidden=!old || !clip.value || !Object.hasOwn(old.state.doc.animations,clip.value)
    if (diff.hidden) return
    const tracks=diffTracks(old.state,s,clip.value)
    caption.textContent=t('轨道变化')+' · '+tracks.length
    for(const r of tracks) el(rows,'div',r.name+' · '+r.before+' → '+r.after)
  }
  function draw() {
    status.textContent=''
    pixels.textContent=''
    b.style.display='none'
    labelB.hidden=!old
    if(!clip.value) {status.textContent=t('无对应帧');return}
    try {
      const name=clip.value,index=read(frame)
      const compare=old && Object.hasOwn(old.state.doc.animations,name) && index<=lastFrame(old.state.doc,name)
      pose(current,name,index)
      if (compare) pose(old,name,index)
      const cam=camera(compare?[current,old]:[current])
      output ||= new Renderer(document.createElement('canvas'))
      const ctx=render(output,current,cam,a)
      const info=state=>' · #'+index+' · '+frameTime(state.doc,name,index).toFixed(3)+' s'
      labelA.textContent='A · '+t('当前')+info(s)
      if (compare) {
        labelB.textContent='B · '+t('旧版')+info(old.state)
        b.style.display='block'
        const other=render(output,old,cam,b)
        pixels.textContent=t('差异像素')+' · '+comparePixels(ctx,other)+' / '+(width*height)
      } else if (old) labelB.textContent='B · '+t('无对应帧')
    } catch(error) {status.textContent=error.message}
  }
  function reset(preserve=false) {
    revision=s.revision
    current=preview(s)
    const name=clip.value
    const last=name?lastFrame(s.doc,name):0
    add.disabled=exportButton.disabled=locating.disabled=!name
    frame.max=slider.max=start.max=end.max=last
    const value=preserve===true ? Number(frame.value) : s.animName===name && name ? Math.round(s.time*frameRate(s.doc,name)) : 0
    frame.value=slider.value=Math.min(last,value)
    if (preserve!==true) {start.value=0;end.value=last}
    refreshNotes()
    refreshDiff()
    draw()
  }
  async function publish() {
    check()
    const first=read(start),last=read(end),name=clip.value
    if(first>last || last-first>=360) throw Error(t(limitText))
    const stamp=revision
    const makePage=async()=>{
      busy=true
      controls.inert=true
      try {
        const guard=()=>{if(!panel.isConnected || s.revision!==stamp) throw Error(t(mismatch))}
        const id=await fingerprint(s)
        guard()
        const scene=preview(s), canvas=document.createElement('canvas')
        canvas.width=width;canvas.height=height
        const frames=[]
        // Keep a fixed camera for the whole strip so translation stays visible.
        let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity
        for (let i=first;i<=last;i++) {
          pose(scene,name,i)
          const box=scene.rig.computeBounds()
          left=Math.min(left,box.x);bottom=Math.min(bottom,box.y)
          right=Math.max(right,box.x+box.w);top=Math.max(top,box.y+box.h)
        }
        const cam={x:(left+right)/2,y:(bottom+top)/2,zoom:.88*Math.min(width/(right-left),height/(top-bottom))}
        const strip=preview(s)
        for(let i=first;i<=last;i++){
          guard()
          pose(strip,name,i)
          render(output,strip,cam,canvas)
          frames.push(canvas.toDataURL('image/png'))
          if ((i-first)%6===0) {
            status.textContent=frames.length+' / '+(last-first+1)
            await new Promise(resolve=>requestAnimationFrame(resolve))
          }
        }
        guard()
        return {blob:reviewPage({animation:name,fps:frameRate(s.doc,name),fingerprint:id,start:first,frames,
          bones:s.doc.bones.map(b=>b.name),labels:{add:t('新建批注'),save:t('保存回评 JSON'),note:t('批注'),bone:t('骨骼')}})}
      } finally {busy=false;controls.inert=false;status.textContent=''}
    }
    const result=await makePage()
    check(stamp)
    dialog.close()
    await exportFile('导出失败：',(s.projectName||'animation')+'-review.html','text/html','.html',async()=>result)
  }
  frame.oninput=()=>{slider.value=frame.value;draw()}
  slider.oninput=()=>{frame.value=slider.value;draw()}
  clip.onchange=()=>reset()
  reset()
  return dialog
}
