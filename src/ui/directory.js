import {localList} from '../editor/io.js'
import {saveSnapshot} from '../editor/directory.js'
import {el,row,field,button} from './studio-form.js'
export function directoryDialog({modal,state,app,t}) {
  let busy=false
  const controller=new AbortController()
  const m=modal({title:t('增量保存到工程目录…'),html:'<div class="sd-studio" style="display:block"></div>',width:680,
    canClose:()=>!busy,closeOnBackdrop:false})
  const p=m.root.querySelector('.sd-studio')
  const dir=field(row(p),'工程目录','')
  el(p,'p','每次保存新增一个版本。原有版本继续可用。迁移时请一起复制 objects 资源目录。')
  const actions=row(p)
  const info=el(p,'div')
  info.setAttribute('role','status')
  const show=el(p,'p')
  show.style.overflowWrap='anywhere'
  const save=button(actions,'保存新版本',async()=>{
    const folder=dir.value.trim().replace(/[\\/]+$/,'')
    if(!folder) throw new Error('请填写本地工程目录')
    busy=true
    show.textContent='正在检查文件…'
    browse.disabled=dir.disabled=save.disabled=true
    cancel.disabled=false
    try {
      const result=await saveSnapshot(state,folder,{signal:controller.signal,progress:stats=>{
        show.textContent='已写入 '+stats.written+' 块，复用 '+stats.reused+' 块'
      }})
      show.textContent='已保存 '+result.file+'　新增 '+(result.bytes/1048576).toFixed(2)+' MiB，复用 '+result.reused+' 块'
    } finally {
      busy=false
      browse.disabled=dir.disabled=save.disabled=false
      cancel.disabled=true
      if(controller.signal.aborted) m.close()
    }
  },'sd-primary')
  const browse=button(actions,'浏览版本',()=>{m.close();app.browseLocal(dir.value.trim())})
  const cancel=button(actions,'取消保存',()=>controller.abort())
  cancel.disabled=save.disabled=browse.disabled=true
  localList('').then(list=>{
    if(!list.writeRoots?.length) throw new Error('未设置可写工程目录')
    const name=(state.projectName||'untitled').replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,64)
    dir.value=state.snapshotDir || list.writeRoots[0]+'/SD-'+name
    save.disabled=browse.disabled=false
  }).catch(e=>info.textContent=e.message)
}
