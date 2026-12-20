import {createSharedHistory} from '../headless/shared-history.js'
import {WebGLRenderService} from '../headless/page-api.js'
import {Renderer} from '../render/renderer.js'
import {row,el,button} from './studio-form.js'
import {tr,downloadJSON} from './delivery.js'
import {createTranslator} from '../i18n/index.js'

const text=createTranslator({
  '选择协作目录':['Choose folder','共有フォルダー','Выбрать папку','Ordner wählen'],
  '导出会话':['Export session','セッションを書き出す','Экспорт сеанса','Sitzung exportieren'],
  '载入提案':['Load proposal','提案を開く','Открыть предложение','Vorschlag laden'],
  '应用到历史':['Apply to history','履歴に適用','Применить','Übernehmen'],
  '拒绝':['Decline','却下','Отклонить','Ablehnen'],
  '关闭即断开。请在 Python 中打开下方的会话子目录。':['Closing disconnects. Open the session subfolder in Python.','閉じると切断します。Python で下記フォルダーを開きます。','Закрытие отключает сеанс. Откройте подпапку в Python.','Schließen trennt die Sitzung. Unterordner mit Python öffnen.'],
})

export function openShared({state:s,modal}){
  s.setPlaying(false)
  let renderer,dir,closed=false,busy=false,current,timer
  let frames=new WeakMap()
  const urls=new Set(),processed=new Set()
  const clear=()=>{for(const url of urls)URL.revokeObjectURL(url);urls.clear();frames=new WeakMap()}
  const shared=createSharedHistory(s,(...args)=>{
    renderer ||= new Renderer(document.createElement('canvas'))
    return new WebGLRenderService(renderer).verify(...args,(frame,png,before)=>frames.set(frame,[before,png]))
  })
  const {root}=modal({title:'Python · '+tr('共享操作历史'),width:810,html:'<div class="sd-delivery sd-share"></div>',onClose(){
    closed=true;clearInterval(timer);clear();shared.close()
    renderer?.dropTextures()
    renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }})
  const panel=root.querySelector('.sd-share'),bar=row(panel)
  const help=el(panel,'p',text('关闭即断开。请在 Python 中打开下方的会话子目录。'))
  const note=el(panel,'div'),log=el(panel,'div',null,'sd-report'),controls=row(panel)
  const show=msg=>note.textContent=msg
  const history=()=>{
    const info=shared.describe()
    log.textContent='↶ '+info.undo.slice(-6).join(' · ')+'\n↷ '+info.redo.slice(-6).join(' · ')
    show(info.project+' · r'+info.revision)
  }
  history()
  async function write(name,data){
    const handle=await dir.getFileHandle(name,{create:true})
    const out=await handle.createWritable()
    try{await out.write(JSON.stringify(data));await out.close()}catch(e){await out.abort().catch(()=>{});throw e}
  }
  async function reply(result){
    if(dir){
      await write('session.json',shared.describe())
      await write('reply-'+result.id+'.json',result)
    }
  }
  async function decide(allow){
    if(busy||!current)return
    busy=true
    try{
      const result=shared.decide(allow)
      current=null
      controls.replaceChildren()
      clear();history()
      await reply(result)
      show((result.ok?'✓ ':'× ')+result.id+' · r'+result.revision)
    }catch(e){show(e.message)}finally{busy=false}
  }
  async function load(file,auto=false){
    if(closed||busy||current)return
    busy=true
    let job
    try{
      if(file.size>2097152)throw Error('MAX 2 MiB')
      job=JSON.parse(await file.text())
      if(!/^[0-9a-f]{32}$/.test(job?.id))throw Error('INVALID_ID')
      if(processed.has(job.id))return
      processed.add(job.id)
      if(closed)return
      show('… '+job.id)
      const report=await shared.preview(job)
      if(closed)return
      current=job
      show(job.action+' · '+job.id)
      log.replaceChildren()
      for(const frame of report.report?.frames||[]){
        const strip=row(log)
        el(strip,'b',frame.anim+' · '+frame.time+' s')
        for(const bytes of frames.get(frame)||[])if(bytes){
          const img=el(strip,'img'),url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}))
          urls.add(url);img.src=url;img.width=144;img.alt=frame.anim
        }
      }
      el(log,'div',JSON.stringify(report,null,2))
      button(controls,text('拒绝'),()=>decide(false))
      button(controls,text('应用到历史'),()=>decide(true),'sd-primary')
    }catch(e){
      clear()
      show(e.message)
      if(auto&&/^[0-9a-f]{32}$/.test(job?.id))await reply({id:job.id,ok:false,error:e.message})
    }finally{busy=false;renderer?.dropTextures()}
  }
  const file=el(bar,'input')
  file.type='file';file.accept='.json';file.hidden=true
  file.onchange=()=>{if(file.files[0])load(file.files[0]);file.value=''}
  button(bar,text('导出会话'),()=>downloadJSON(shared.describe(),'session.json'))
  button(bar,text('载入提案'),()=>file.click())
  if(window.showDirectoryPicker)button(bar,text('选择协作目录'),async b=>{
    if(busy||current)return
    busy=true
    try{
      const folder=await window.showDirectoryPicker({mode:'readwrite'})
      if(closed)return
      const name='shadow-'+shared.describe().session
      dir=await folder.getDirectoryHandle(name,{create:true})
      await write('session.json',shared.describe())
      if(closed)return
      help.textContent+='  '+name
      b.disabled=true
      timer=setInterval(async()=>{
        if(closed||busy||current)return
        try{
          const h=await dir.getFileHandle('request.json')
          await load(await h.getFile(),true)
        }catch(e){if(e.name!=='NotFoundError')show(e.message)}
      },800)
    }catch(e){if(e.name!=='AbortError')show(e.message)}finally{busy=false}
  })
}
