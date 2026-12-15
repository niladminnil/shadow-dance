import { saveProject, openProjectFile, localWrite, localList, localRead,loadLocalBundle } from '../editor/io.js'
import { saveSnapshot } from '../editor/directory.js'

// The desktop server picks a fresh origin on launch. Keep recovery files in its
// approved project folder, using the same atomic write as an explicit local save.
export function createRecovery({state:s,renderer,modal,t,canReplaceProject,afterImport}) {
  let enabled=true
  try { enabled=localStorage.getItem('studio.autosave')!=='off' } catch { /* storage disabled */ }
  let timer, saved=-1, busy=null, pending=false, failed=-1
  const notify=(text,type='ok')=>s.emit('toast',{text,type})
  const folder=async()=>{
    const root=(await localList('')).writeRoots?.[0]
    if (!root) throw new Error('服务未提供可写工程目录')
    return root+'/Shadow Dance Recovery'
  }
  async function entries(path) {
    const root=path.slice(0,path.lastIndexOf('/'))
    if (!(await localList(root)).dirs.some(d=>d.name==='Shadow Dance Recovery')) return []
    return (await localList(path)).files.filter(f=>/-[a-f0-9]{12}-[012]\.ossa(dir)?\.json$/.test(f.name)).sort((a,b)=>b.modified-a.modified)
  }
  async function write() {
    const revision=s.revision
    const name=s.projectName || 'untitled'
    let estimate=0
    for(const collection of [s.assets.pages,s.assets.images]) for(const img of collection.values()) estimate+=img.width*img.height*4
    for(const item of s.doc.studio?.cast||[]) estimate+=item.json.length
    for(const item of s.doc.studio?.audioTracks||[]) estimate+=item.asset.url.length
    for(const item of Object.values(s.doc.studio?.sounds||{})) estimate+=item.url.length
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name)))
    const id=Array.from(hash.slice(0,6),b=>b.toString(16).padStart(2,'0')).join('')
    const prefix=Array.from(name.replace(/[^\p{L}\p{N}_-]/gu,'_')).slice(0,40).join('')+'-'+id+'-'
    const dir=await folder()
    const previous=(await entries(dir)).filter(f=>f.name.startsWith(prefix))
    if(s.revision!==revision || s.editDepth) return
    let text
    if(!s.snapshotDir && estimate<=32*1024*1024) text=(await saveProject(s,{download:false})).text
    const split=!text || new TextEncoder().encode(text).length>64*1024*1024
    const suffix=split?'.ossadir.json':'.ossa.json'
    const pool=previous.filter(f=>f.name.endsWith(suffix))
    const next=[0,1,2].map(i=>prefix+i+suffix).find(n=>!pool.some(f=>f.name===n)) || pool.at(-1).name
    if(split) await saveSnapshot(s,dir,{automatic:next})
    else await localWrite(dir+'/'+next,text)
    saved=revision
    return next
  }
  async function snapshot() {
    if (busy) await busy
    busy=write()
    try { return await busy } finally { busy=null }
  }
  function schedule() {
    if (!enabled || !s.dirty || pending || saved===s.revision || failed===s.revision) return
    pending=true
    timer=setTimeout(async()=>{
      pending=false
      if (!enabled || !s.dirty || saved===s.revision) return
      if (s.editDepth || busy) return schedule()
      const started=s.revision
      try { await snapshot() }
      catch (e) {
        if(started===s.revision){failed=started;notify('自动保存失败 · '+e.message,'err')}
      } finally {
        if(started!==s.revision) schedule()
      }
    },8000)
  }
  for (const evt of ['doc','hidden','keys','rebuild']) s.on(evt,schedule)
  async function open() {
    const m=modal({title:t('自动保存与恢复…'),width:640,html:'<div class="sd-recovery"><label><input type="checkbox"> </label><button></button><p></p><section></section></div>'})
    const root=m.root.querySelector('.sd-recovery'), label=root.querySelector('label')
    const check=label.querySelector('input'), save=root.querySelector('button'), status=root.querySelector('p'), list=root.querySelector('section')
    check.checked=enabled
    label.append(t('自动保存')+' · 8 s  ')
    check.onchange=()=>{
      enabled=check.checked
      try { localStorage.setItem('studio.autosave',enabled?'on':'off') } catch { /* session only */ }
      clearTimeout(timer)
      pending=false
      if (enabled) schedule()
    }
    save.textContent=t('立即备份')
    save.onclick=async()=>{
      save.disabled=true
      try { await snapshot(); await refresh() } catch(e) { status.textContent=e.message }
      finally {save.disabled=false}
    }
    async function refresh() {
      try {
        const path=await folder()
        status.textContent=path+' · 每个工程名每种保存方式保留 3 份。大工程自动分块，保留共享资源。'
        list.replaceChildren()
        for (const entry of await entries(path)) {
          const line=document.createElement('p'), btn=document.createElement('button')
          const split=entry.name.endsWith('.ossadir.json')
          line.append(btn,'  '+new Date(entry.modified).toLocaleString()+'  '+entry.name.replace(/-[a-f0-9]{12}-[012]\.ossa(dir)?\.json$/,'')+(split?' · 分块':''))
          btn.textContent=t('恢复')
          btn.onclick=async()=>{
            try {
              if (!root.isConnected || !canReplaceProject()) return
              if(split) {
                await loadLocalBundle(s,entry.path,renderer)
                s.snapshotDir=null
              } else await openProjectFile(s,new Blob([await localRead(entry.path)]),renderer)
              s.dirty=true
              afterImport({keepCamera:true})
              m.close()
            } catch(e) {status.textContent=e.message}
          }
          list.append(line)
        }
      } catch(e){status.textContent=e.message}
    }
    await refresh()
  }
  return {snapshot,open}
}
