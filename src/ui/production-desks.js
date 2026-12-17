import {previewWindow} from './monitor.js'
import {installLayout,deskSettings} from './desk-layout.js'
import {curveButtons,installExpressions} from './desk-controls.js'
import {onLocaleChange} from '../i18n/index.js'

const get=id=>document.getElementById(id)
const modes=[
  ['rig','绑定','M8 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm-3 3v8h5M18 9a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm-2 0-3 5m4 3a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
  ['anim','动画','M3 10h18v10H3Zm0 0L2 6l18-3 1 4Zm4-5 4 3m2-4 4 3m-7 6 4 2-4 2Z'],
  ['paint','绘画','M8 14 18 3c2-2 5 1 3 3L11 16ZM8 14c-6 0-2 5-6 7 6 0 10-1 9-5'],
  ['fx','特效','M11 4C10 10 9 11 3 12q7 1 8 9 1-8 8-9-7-1-8-8Zm8-3v6m-3-3h6m-2 13v4m-2-2h4'],
  ['comp','合成','M2 7l10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5']
]
function button(label,run,icon){
  const b=document.createElement('button')
  b.type='button';b.title=label;b.setAttribute('aria-label',label)
  if(icon)b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icon+'"/></svg>'
  const span=document.createElement('span')
  span.textContent=label
  b.append(span)
  b.onclick=run
  return b
}

export async function installDesks(api){
  const {state:s,t,modal,app,studio,panels,sliceEditor,timeline,menus,bridge,selectTool}=api
  const settings=await deskSettings(bridge)
  const save=()=>settings.save().catch(()=>s.emit('toast',{text:t('保存布局失败'),type:'err'}))
  const bar=get('desks')
  let current='anim', memory=null,overlay=null
  const layout=installLayout({t,modal,settings,save,current:()=>current})
  let stopMonitor
  const monitor=()=>{stopMonitor?.();stopMonitor=previewWindow(api.viewport,s,t)}
  const commands=[
    {id:'monitor',label:'独立预览窗口',run:monitor},
    ...modes.map(([id,label])=>({id,label,run:()=>go(id)})),
    {id:'layout',label:'布局',run:layout.controls},
    {id:'check',label:'诊断',run:studio.check},
    {id:'capture',label:'动作捕捉',run:()=>studio.open('动作捕捉')},
    {id:'direct',label:'动作编排',run:()=>studio.open('动作编排')},
    {id:'pose',label:'姿势库',run:()=>studio.open('姿势库')},
    {id:'auto',label:'图层自动绑骨…',run:api.bind},
    {id:'audio',label:'多轨混音',run:()=>studio.open('多轨混音')},
    {id:'graph',label:'曲线图',run:()=>{go('anim');get('btn-mode-graph').click()}},
    {id:'dope',label:'摄影表',run:()=>{go('anim');get('btn-mode-dope').click()}},
    {id:'help',label:'入门指引',run:tour},
    {id:'keys',label:'自定义快捷键',run:bindings}
  ]
  const chord=id=>{
    const value=settings.keys[id]??(['rig','anim','paint','fx','comp'].includes(id)?String(modes.findIndex(m=>m[0]===id)+1):'')
    return /^[A-Z0-9]$/.test(value)?value:''
  }
  function tabs(selected){
    const nav=document.createElement('nav')
    nav.className='desk-tabs'
    nav.setAttribute('aria-label',t('工作区'))
    for(const [id,label,icon] of modes){
      const b=button(t(label),()=>go(id),icon)
      b.dataset.desk=id
      b.setAttribute('aria-pressed',String(selected===id))
      if(chord(id)){b.title+='  ·  Alt+'+chord(id);b.setAttribute('aria-keyshortcuts','Alt+'+chord(id))}
      nav.append(b)
    }
    return nav
  }
  function chrome(){
    bar.replaceChildren(tabs(current))
    const tools=document.createElement('div')
    tools.className='desk-actions'
    const actions=current==='rig'?
      [['部位与轮廓绑骨…',app.showRoleRig],['图层自动绑骨…',api.bind],['约束与物理',()=>studio.open('约束与物理')],['参数与纠形',()=>studio.open('参数与纠形')]]:
      [['动作编排',()=>studio.open('动作编排')],['姿势库',()=>studio.open('姿势库')],['动作捕捉',()=>studio.open('动作捕捉')]]
    const symbols=current==='rig'?[
      'M4 7 12 3 20 7 17 19 7 21 4 7 17 19M4 7h16l-8-4-5 18',
      'M3 8 12 3 21 8 12 13ZM3 12l9 5 9-5M3 16l9 5 9-5',
      'M8 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM22 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 7h5L9 17h7',
      'M5 3v8m0 4v6M12 3v3m0 4v11M19 3v11m0 4v3M2 13h6M9 8h6M16 16h6',
    ]:[
      'M3 6h13M3 12h7M3 18h7M14 10l7 5-7 5Z',
      'M15 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM4 9l8 3 8-3M12 12v3l-6 6M12 15l6 6',
      'M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4M8 12a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z'
    ]
    actions.forEach(([name,run],i)=>tools.append(button(t(name),run,symbols[i])))
    bar.append(tools)
    if(current==='anim'){
      const curves=document.createElement('div');curves.className='desk-curves'
      curveButtons(curves,s,t,timeline);bar.append(curves)
    }
    const more=document.createElement('div')
    more.className='desk-more'
    const find=button(t('命令'),()=>search(),'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0')
    find.id='desk-search';find.setAttribute('aria-keyshortcuts','Control+K')
    find.title+='  ·  Ctrl+K'
    const kbd=document.createElement('kbd');kbd.textContent='Ctrl K';find.append(kbd)
    const manage=button(t('布局'),layout.controls,'M3 4h18v16H3Zm6 0v16m0-6h12')
    manage.id='desk-layout'
    const inspect=button(t('诊断'),commands.find(x=>x.id==='check').run,'M12 2l8 3v6q0 6-8 11-8-5-8-11V5Zm-4 9 3 3 5-6')
    inspect.id='desk-check'
    const screen=button(t('独立预览窗口'),monitor,'M10 4H3v16h17v-7M12 3h9v9M21 3 10 14')
    screen.id='desk-monitor'
    more.append(screen,inspect,manage,find)
    bar.append(more)
    for(const el of document.querySelectorAll('.desk-grip'))el.title=t('拖动标题以浮动，双击标题停靠')
    get('workspace').querySelector('.desk-split').title=t('时间轴高度')
    layout.sync()
  }
  const reset=()=>{
    if(overlay?.isConnected&&overlay.matches('.modal,dialog[open]'))return
    overlay=null;document.body.dataset.workspace=current
  }
  new MutationObserver(reset).observe(get('modal-root'),{childList:true})
  function go(id){
    if(s.editDepth||api.viewport.drag||timeline.drag)return
    if(overlay){
      if(document.body.dataset.workspace===id)return
      if(sliceEditor.isOpen()){
        if(!sliceEditor.cancel())return
      }else{
        overlay.querySelector('[data-close]')?.click()
        if(overlay.isConnected)return
      }
      overlay=null
    }
    if(id==='paint'){
      if(s.sel.slot||panels.assetSel)app.editSlice()
      if(!sliceEditor.isOpen())chooseSlice()
      return
    }
    if(id==='fx'||id==='comp'){
      document.body.dataset.workspace=id
      studio.open(id==='fx'?'粒子特效':'镜头与合成')
      overlay=get('modal-root').querySelector('.modal')
      if(!overlay){reset();return}
      overlay.classList.add('sd-desk-window')
      const header=overlay.querySelector('.modal-head')
      header.querySelector('.spacer').before(tabs(id))
      if(id==='comp'){
        const mix=button(t('多轨混音'),()=>{
          const active=overlay
          active.querySelector('[data-close]').click()
          if(!active.isConnected){reset();studio.open('多轨混音')}
        })
        mix.className='desk-mixer';header.querySelector('[data-close]').before(mix)
      }
      return
    }
    if(current!==id){
      s.setPlaying(false)
      if(id==='rig'){
        memory={name:s.animName,time:s.time,tool:s.tool,mix:s.mixEnabled,assets:s.assets,sel:s.sel.keys.slice(),rev:s.revision}
        current=id;s.setAnim(null);selectTool('select')
      }else{
        current=id
        if(memory?.assets===s.assets){
          if(!s.animName&&memory.name&&Object.hasOwn(s.doc.animations,memory.name)){
            s.setAnim(memory.name,{time:Math.min(memory.time,s.skel.animDuration(memory.name))})
            if(memory.mix)s.setMixEnabled(true)
            if(s.revision===memory.rev)s.sel.keys=memory.sel
          }
          selectTool(memory.tool)
        }
        memory=null
      }
      chrome()
    }
    reset()
    get('viewport').focus({preventScroll:true})
  }
  // A clip selected by another control (or undo) always re-enables the timeline.
  s.on('anim',()=>{
    if(s.animName && current==='rig'){current='anim';memory=null;reset();chrome()}
  })
  app.onPaintOpen=()=>{
    if(!sliceEditor.isOpen())return
    const d=sliceEditor.root
    document.body.dataset.workspace='paint';overlay=d
    d.querySelector('.desk-tabs')?.remove()
    d.querySelector('.slice-title').after(tabs('paint'))
    d.addEventListener('close',reset,{once:true})
  }
  function chooseSlice(){
    const slots=s.skel.slots.map(slot=>[slot.name,s.skel.currentAttachment(slot)])
      .filter(([,att])=>att&&['region','mesh'].includes(att.type||'region'))
    const m=modal({title:t('选择切片'),width:660,html:'<input class="desk-query" type="search"><div class="desk-slices"></div>'})
    const field=m.root.querySelector('input'),list=m.root.querySelector('.desk-slices')
    field.placeholder=t('搜索切片');field.setAttribute('aria-label',field.placeholder)
    const render=()=>{
      list.replaceChildren()
      for(const [slot,att] of slots.filter(([name])=>name.toLowerCase().includes(field.value.toLowerCase())).slice(0,120)){
        const b=button(slot,()=>{m.close();s.selectSlot(slot);app.editSlice()})
        const cv=document.createElement('canvas')
        cv.width=100;cv.height=66;b.prepend(cv)
        const key=att.path||s.skel.slotByName.get(slot).attachmentName
        const region=s.assets.findRegion(key)
        const source=region?s.assets.pages.get(region.page):s.assets.findImage(key)
        if(source?.image){
          const w=region?.width||source.width,h=region?.height||source.height
          const ratio=Math.min(96/w,62/h)
          cv.getContext('2d').drawImage(source.image,region?.x||0,region?.y||0,w,h,(100-w*ratio)/2,(66-h*ratio)/2,w*ratio,h*ratio)
        }
        list.append(b)
      }
      if(!slots.length)list.append(button(t('导入'),()=>{m.close();get('assets-import').click()}))
    }
    field.oninput=render;render()
  }
  function bindings(){
    const m=modal({title:t('自定义快捷键'),width:500,html:'<p></p><div class="desk-layout"></div>',
      actions:[{label:t('取消')},{label:t('应用'),keep:true,action:()=>{
        const set=new Set()
        for(const input of form.querySelectorAll('select')){
          if(input.value&&set.has(input.value)){info.textContent=t('快捷键重复');input.focus();return}
          set.add(input.value)
        }
        for(const input of form.querySelectorAll('select'))settings.keys[input.dataset.id]=input.value
        m.close();chrome();save()
      }}]})
    const form=m.root.querySelector('.desk-layout'),info=m.root.querySelector('p')
    info.textContent=t('使用 Alt 加字母或数字')
    for(const {id,label} of commands){
      const row=document.createElement('label'),input=document.createElement('select')
      input.dataset.id=id;input.add(new Option('—',''))
      for(const char of '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ')input.add(new Option('Alt + '+char,char))
      input.value=chord(id);row.append(t(label),input);form.append(row)
    }
  }
  function search(){
    const m=modal({title:t('命令')+'   /   Ctrl K',width:570,html:'<input type="search" class="desk-query"><div class="desk-results"></div>',
      actions:[{label:t('入门指引'),action:tour},{label:t('自定义快捷键'),action:bindings}]})
    const query=m.root.querySelector('input'),list=m.root.querySelector('.desk-results')
    query.placeholder=t('搜索命令或骨骼');query.setAttribute('aria-label',query.placeholder)
    const items=commands.map(({id,label,run})=>({name:t(label),group:t('工作区'),run,hint:chord(id)?'Alt+'+chord(id):''}))
    for(const [key,rows] of Object.entries(menus)){
      const group=document.querySelector('[data-menu="'+key+'"]').textContent
      for(const entry of rows())if(entry.action&&!entry.disabled&&entry.label)
        items.push({name:entry.label,group,run:entry.action,hint:entry.shortcut})
    }
    for(const {name} of s.doc.bones)items.push({name,group:t('骨骼'),run:()=>{s.selectBone(name);api.focusSelection()}})
    let cursor=0
    function pick(step){
      if(!list.children.length)return
      cursor=(cursor+step+list.children.length)%list.children.length
      for(const [n,b] of [...list.children].entries())b.classList.toggle('selected',n===cursor)
      list.children[cursor].scrollIntoView({block:'nearest'})
    }
    function filter(){
      list.replaceChildren();cursor=0
      const needle=query.value.trim().toLowerCase().split(/\s+/)
      for(const item of items.filter(row=>needle.every(s=>(row.group+' '+row.name).toLowerCase().includes(s))).slice(0,90)){
        const b=button(item.name,()=>{m.close();item.run()})
        const group=document.createElement('small'),kbd=document.createElement('kbd')
        group.textContent=item.group;b.prepend(group)
        if(item.hint){kbd.textContent=item.hint;b.append(kbd)}
        list.append(b)
      }
      pick(0)
    }
    query.onkeydown=e=>{
      if(e.isComposing)return
      if(e.key==='Enter')list.children[cursor]?.click()
      else if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();pick(e.key==='ArrowUp'?-1:1)}
    }
    query.oninput=filter;filter()
  }
  function tour(){
    const steps=[['desks','在此切换工作区，绑定使用设置姿势。'],['left','图层和骨骼在这里，拖动标题可浮动。'],
      ['timeline','选择关键帧后，用上方曲线按钮批量调整。'],['desk-search','搜索命令、骨骼，或为常用功能分配快捷键。']]
    document.querySelector('.desk-tour')?.querySelector('button')?.click()
    const panel=document.createElement('aside');panel.className='desk-tour'
    document.body.append(panel)
    let i=0,target
    const close=()=>{target?.classList.remove('desk-lit');panel.remove()}
    function draw(){
      target?.classList.remove('desk-lit')
      if(i===steps.length){close();return}
      const [id,label]=steps[i++]
      target=get(id)
      if(!target.offsetWidth)return draw()
      target.classList.add('desk-lit')
      const r=target.getBoundingClientRect()
      panel.replaceChildren(button('×',close),i+' / '+steps.length+'   '+t(label),button(i===steps.length?t('关闭'):t('下一步'),draw))
      panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,r.left+30))+'px'
      panel.style.top=Math.max(8,r.bottom+panel.offsetHeight<innerHeight?r.bottom+6:r.top-panel.offsetHeight-6)+'px'
    }
    draw()
  }
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.repeat||e.shiftKey||e.target.closest('input,textarea,select,[contenteditable],#yingwu-ai-panel')||
      get('modal-root').classList.contains('open')||document.querySelector('dialog[open],#ctxmenu.open'))return
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.code==='KeyK'){e.preventDefault();search();return}
    if(e.key==='Escape')document.querySelector('.desk-tour button')?.click()
    if(e.altKey&&!e.ctrlKey&&!e.metaKey){
      const cmd=commands.find(c=>chord(c.id)&&chord(c.id)===e.code.replace(/^(Digit|Key)/,''))
      if(cmd){e.preventDefault();cmd.run()}
    }
  },true)
  installExpressions(t)
  onLocaleChange(chrome)
  reset();chrome()
  return {go,search,tour,bindings}
}
