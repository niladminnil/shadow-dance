import { boneDisplay, boneSkin, boneTones, paintBone } from '../editor/bone-display.js'
import { boneSkinFile, freeSkinName, maxBoneSkins, maxSkinName, readBoneSkinFile, readBoneSkins, skinName } from '../editor/bone-skins.js'
import { downloadText, pickFiles } from '../editor/io.js'
import { createTranslator, onLocaleChange } from '../i18n/index.js'
import { boneSkinMessages } from '../i18n/bone-skins.js'

const tr=createTranslator(boneSkinMessages)
const presetNames={sky:'晴蓝',mint:'薄荷',lilac:'藤紫',ink:'墨序',peach:'雾屿'}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)

function add(parent,tag,text='',cls='') {
  const el=document.createElement(tag)
  el.textContent=text
  if(cls)el.className=cls
  parent.append(el)
  return el
}

function button(parent,action,label,fn,icon) {
  const b=add(parent,'button',icon || label)
  b.type='button'
  b.dataset.action=action
  b.onclick=fn
  if(icon) {
    b.setAttribute('aria-label',label)
    b.title=label
    b.classList.add('bs-icon')
  }
  return b
}

function canvas(parent,w,h) {
  const c=add(parent,'canvas')
  c.width=w*2
  c.height=h*2
  c.setAttribute('aria-hidden','true')
  const g=c.getContext('2d')
  g.scale(2,2)
  return g
}

function preview(g,prefs) {
  g.clearRect(0,0,360,43)
  for(const [i,role] of ['passive','hover','selected'].entries()) {
    const x=i*120
    g.globalAlpha=i===0?prefs.alpha:1
    paintBone(g,{head:{x:x+25,y:23},tail:{x:x+108,y:19},length:Math.hypot(83,4)},role,prefs)
  }
}

function parseDisplay(raw) {
  try{
    if(typeof raw!=='string' || raw.length>2048)return
    const parsed=JSON.parse(raw)
    if(parsed && typeof parsed==='object' && !Array.isArray(parsed))return boneDisplay(parsed)
  }catch{ /* Fall back to the local store or defaults. */ }
}

export function installBoneDisplay(anchor,state,viewport,t,desktop) {
  const label=key=>Object.hasOwn(boneSkinMessages,key)?tr(key):t(key)
  const title=()=>{
    anchor.title=t('骨骼外观')
    anchor.setAttribute('aria-label',anchor.title)
  }
  title()
  const panel=add(document.body,'div','','sd-bone-panel')
  panel.id='sd-bone-panel'
  panel.hidden=true
  panel.setAttribute('role','dialog')
  panel.setAttribute('aria-labelledby','bone-skin-title')
  anchor.setAttribute('aria-controls',panel.id)
  anchor.setAttribute('aria-haspopup','dialog')

  function local(field){
    try{return localStorage.getItem('yingwu.'+field)}catch{return null}
  }
  state.view.boneDisplay=parseDisplay(local('boneDisplay')) || boneDisplay()
  let items=readBoneSkins(local('boneSkins'))
  let active='', pending={}, timer, writing=0, deferred={}
  const initialFields=new Set(['boneDisplay','boneSkins'])
  let refresh, cancelEdit, warn
  const current=()=>state.view.boneDisplay
  const matching=()=>items.find(i=>same(i.skin,boneSkin(current())))?.name || ''
  active=matching()

  function external(ui) {
    if(!ui)return
    if(!panel.hidden || writing || timer) {
      for(const field of ['boneDisplay','boneSkins']){
        if(typeof ui[field]==='string' && !(field in pending))deferred[field]=ui[field]
      }
      return
    }
    const display=parseDisplay(ui.boneDisplay)
    if(display){state.view.boneDisplay=display;viewport.draw()}
    if(typeof ui.boneSkins==='string')items=readBoneSkins(ui.boneSkins)
    if(display || typeof ui.boneSkins==='string')active=matching()
  }
  function sync() {
    if(panel.hidden && !writing && !timer){
      const patch=deferred
      deferred={}
      external(patch)
    }
  }
  desktop?.readUI().then(ui=>{
    const initial={}
    for(const field of initialFields)initial[field]=ui?.[field]
    external(initial)
  }).catch(()=>{})
  desktop?.watchUI?.(external)
  window.addEventListener('storage',e=>{
    if(!desktop && ['yingwu.boneDisplay','yingwu.boneSkins'].includes(e.key))external({[e.key.slice(7)]:e.newValue})
  })

  function flush() {
    clearTimeout(timer)
    timer=null
    if(!desktop || !Object.keys(pending).length)return sync()
    const ui=pending
    pending={}
    writing++
    desktop.write({ui}).catch(()=>{
      const key='设置未能持久保存，请先导出皮肤。'
      if(panel.hidden)state.emit('toast',{text:tr(key),type:'err'})
      else warn(key)
    }).finally(()=>{writing--;sync()})
  }
  function save(field,value) {
    initialFields.delete(field)
    const raw=JSON.stringify(value)
    delete deferred[field]
    try{localStorage.setItem('yingwu.'+field,raw)}catch{if(!desktop)warn?.('设置未能持久保存，请先导出皮肤。')}
    if(desktop){
      pending[field]=raw
      clearTimeout(timer)
      timer=setTimeout(flush,180)
    }
  }
  window.addEventListener('pagehide',flush)

  // Each change replaces the immutable item list or display object. Holding
  // references here lets drag gestures undo in one step without copying the
  // library for each slider event or using the project's undo stack.
  const history=[], future=[]
  let gesture
  function snapshot(){return {prefs:current(),items,active}}
  function apply(next) {
    const displayChanged=!same(next.prefs,current())
    const libraryChanged=items!==next.items
    state.view.boneDisplay=next.prefs
    items=next.items
    active=next.active
    warn('')
    if(libraryChanged)save('boneSkins',items)
    if(displayChanged){save('boneDisplay',current());viewport.draw()}
    refresh()
  }
  function edit(patch,group=null) {
    const before=snapshot(), next={...before,...patch}
    if(same(before.prefs,next.prefs) && before.items===next.items && before.active===next.active)return
    if(!group || gesture!==group){
      history.push(before)
      if(history.length>60)history.shift()
    }
    gesture=group
    future.length=0
    apply(next)
  }
  function travel(from,to) {
    if(!from.length)return
    cancelEdit()
    gesture=null
    to.push(snapshot())
    apply(from.pop())
  }

  function close() {
    if(panel.hidden)return
    panel.hidden=true
    anchor.setAttribute('aria-expanded','false')
    flush()
  }
  onLocaleChange(()=>{close();title()})
  const dismiss=e=>{if(!panel.contains(e.target)&&!anchor.contains(e.target))close()}
  document.addEventListener('pointerdown',dismiss,true)
  document.addEventListener('focusin',dismiss,true)
  window.addEventListener('resize',close)
  window.addEventListener('keydown',e=>{
    if(panel.hidden || e.isComposing)return
    if(e.key==='Escape'){
      if(!cancelEdit()){close();anchor.focus()}
      e.stopPropagation()
    }else if((e.ctrlKey || e.metaKey) && (panel.contains(e.target) || e.target===document.body) && e.target.type!=='text' && ['KeyZ','KeyY'].includes(e.code)){
      e.preventDefault()
      e.stopPropagation()
      if(e.shiftKey || e.code==='KeyY')travel(future,history)
      else travel(history,future)
    }
  },true)

  anchor.onclick=()=>{
    if(!panel.hidden)return close()
    history.length=future.length=0
    gesture=null
    build()
    panel.hidden=false
    panel.scrollTop=0
    anchor.setAttribute('aria-expanded','true')
    const bounds=anchor.getBoundingClientRect()
    // The floating display controls sit at the foot of the Aurora stage.
    // Open toward its outside edge so adjusting a skin leaves the rig visible.
    const dock=document.documentElement.dataset.theme==='aurora' && window.innerWidth>880
    const start=dock?12:Math.max(6,bounds.bottom+5)
    panel.style.maxHeight=Math.max(Math.min(340,window.innerHeight-12),window.innerHeight-start-8)+'px'
    panel.style.left=dock?'12px':Math.max(6,Math.min(window.innerWidth-panel.offsetWidth-6,bounds.right-58))+'px'
    const preferredTop=dock ? bounds.top-panel.offsetHeight-7 : start
    panel.style.top=Math.max(6,Math.min(preferredTop,window.innerHeight-panel.offsetHeight-6))+'px'
    panel.querySelector('[data-action=close]').focus({preventScroll:true})
  }

  function build() {
    panel.replaceChildren()
    const fields=[]
    const set=(key,value,group)=>edit({prefs:{...current(),[key]:value}},group)
    const bar=add(panel,'header')
    add(bar,'strong',anchor.title).id='bone-skin-title'
    const undo=button(bar,'undo',tr('撤销外观修改'),()=>travel(history,future),'↶')
    const redo=button(bar,'redo',tr('重做外观修改'),()=>travel(future,history),'↷')
    button(bar,'reset',t('还原默认外观'),()=>edit({prefs:boneDisplay(),active:''}))
    button(bar,'close',tr('关闭'),()=>{close();anchor.focus()},'×')

    const sample=add(panel,'section','','bs-sample')
    const g=canvas(sample,360,43)
    const roles=add(sample,'section')
    for(const key of ['常态','悬停','选中'])add(roles,'span',tr(key))

    const shape=add(panel,'section','','bs-finish bs-shape')
    add(shape,'span',tr('轮廓'))
    for(const [key,text] of [['ring','环菱'],['cone','圆底锥']]){
      const b=button(shape,'outline',tr(text),()=>set('outline',key))
      b.dataset.outline=key
      fields.push(()=>b.setAttribute('aria-pressed',current().outline===key))
    }
    const tones=add(panel,'section','','bs-tones')
    for(const tone of Object.keys(boneTones)){
      const b=button(tones,'preset','',()=>{
        const {scale,alpha,outline}=current()
        edit({prefs:{...current(),...boneSkin({tone,scale,alpha,outline})},active:''})
      })
      b.dataset.tone=tone
      const ctx=canvas(b,64,29)
      let last
      fields.push(()=>{
        if(last===current().outline)return
        last=current().outline
        ctx.clearRect(0,0,64,29)
        paintBone(ctx,{head:{x:12,y:15},tail:{x:57,y:15},length:45},'passive',boneSkin({tone,scale:1.4,outline:last}))
      })
      const name=label(presetNames[tone])
      add(b,'span',name)
      b.title=name
    }

    const colors=add(panel,'section','','bs-colors')
    for(const [key,text] of [['body','骨身'],['hover','悬停'],['selected','选中'],['ink','描边']]){
      const l=add(colors,'label')
      const input=add(l,'input')
      input.name=key
      input.type='color'
      add(l,'span',tr(text))
      input.oninput=()=>set(key,input.value,input)
      input.onchange=()=>{gesture=null}
      fields.push(()=>{if(input.value!==current()[key])input.value=current()[key]})
    }

    const finish=add(panel,'section','','bs-finish')
    add(finish,'span',tr('材质'))
    for(const [key,text] of [['satin','柔光'],['flat','纯色'],['facet','折面']]){
      const b=button(finish,'finish',tr(text),()=>set('surface',key))
      b.dataset.surface=key
      fields.push(()=>b.setAttribute('aria-pressed',current().surface===key))
    }
    const sliders=add(panel,'section','','bs-sliders')
    for(const [key,text,min,max] of [
      ['scale','粗细',60,180],['alpha','不透明度',20,100],['taper','锥度',-75,75],
      ['edge','描边宽度',25,180],['pivot','关节圆心',20,60]
    ]){
      const l=add(sliders,'label')
      const title=add(l,'span',label(text))
      const ringLabel=key==='taper'?'菱角位置':key==='pivot'?'环半径':null
      if(ringLabel)fields.push(()=>{title.textContent=current().outline==='ring'?tr(ringLabel):label(text)})
      const input=add(l,'input')
      Object.assign(input,{type:'range',name:key,min,max,step:1})
      const output=add(l,'output')
      input.oninput=()=>set(key,+input.value/100,input)
      input.onchange=()=>{gesture=null}
      fields.push(()=>{
        const value=Math.round(current()[key]*100)
        if(+input.value!==value)input.value=value
        input.style.setProperty('--progress',100*(value-min)/(max-min)+'%')
        output.textContent=value+'%'
      })
    }

    const library=add(panel,'section','','bs-library')
    const picker=add(library,'section')
    const choose=add(picker,'select')
    choose.name='boneSkin'
    choose.setAttribute('aria-label',tr('我的皮肤'))
    choose.onchange=()=>{
      const item=items.find(item=>item.name===choose.value)
      if(item)edit({prefs:{...current(),...item.skin},active:item.name})
    }
    button(picker,'save-as',tr('另存为'),()=>begin('save-as')).className='bs-save'
    const update=button(picker,'update',tr('更新'),()=>{
      const skin=boneSkin(current())
      edit({items:items.map(i=>i.name===active?{name:active,skin}:i)})
    })
    const actions=add(library,'section','','bs-actions')
    const rename=button(actions,'rename',tr('重命名'),()=>begin('rename'))
    const remove=button(actions,'remove',tr('删除'),()=>begin('remove'))
    button(actions,'import',tr('导入'),async()=>{
      if(full())return
      try{
        const [file]=await pickFiles({accept:'.json,application/json',multiple:false})
        if(!file || panel.hidden || !panel.contains(library))return
        const item=file.size<=8192 && readBoneSkinFile(await file.text())
        if(panel.hidden || !panel.contains(library))return
        if(!item)throw Error('Invalid bone skin')
        item.name=freeSkinName(items,item.name)
        edit({prefs:{...current(),...item.skin},items:[...items,item],active:item.name})
      }catch{warn('无法读取，请选择影舞导出的骨骼皮肤 JSON。')}
    })
    button(actions,'export',tr('导出'),()=>{
      const name=active || label(presetNames[current().tone])
      const filename=name.replace(/[<>:"/\\|?*]/g,'_')
      downloadText('Shadow-Dance-'+filename+'.bone-skin.json',boneSkinFile(name,current()))
    })
    const form=add(library,'form')
    const prompt=add(form,'span',tr('删除这个皮肤？'))
    const name=add(form,'input')
    Object.assign(name,{type:'text',name:'skinName',maxLength:maxSkinName,placeholder:tr('皮肤名称')})
    name.setAttribute('aria-label',name.placeholder)
    const ok=button(form,'confirm',tr('确定'))
    ok.type='submit'
    button(form,'cancel',tr('取消'),()=>cancelEdit())
    const status=add(library,'p')
    status.setAttribute('role','status')
    warn=key=>{status.textContent=key?tr(key):''}
    function full(){
      if(items.length<maxBoneSkins)return false
      warn('最多可保存 48 套骨骼皮肤。')
      return true
    }
    let mode=''
    form.hidden=true
    cancelEdit=()=>{
      if(!mode)return false
      mode=''
      picker.hidden=actions.hidden=false
      form.hidden=true
      warn('')
      choose.focus({preventScroll:true})
      return true
    }
    function begin(action) {
      if(action==='save-as' && full())return
      warn('')
      mode=action
      picker.hidden=actions.hidden=true
      form.hidden=false
      name.hidden=mode==='remove'
      prompt.hidden=!name.hidden
      ok.textContent=tr(name.hidden?'删除':'确定')
      if(name.hidden)ok.focus()
      else {
        name.value=mode==='rename'?active:freeSkinName(items,active || label(presetNames[current().tone]))
        name.focus()
        name.select()
      }
    }
    form.onsubmit=e=>{
      e.preventDefault()
      if(!mode)return
      const value=skinName(name.value)
      if(mode!=='remove' && (!value || items.some(i=>i.name===value && !(mode==='rename' && i.name===active)))){
        warn('名称不能为空或重复')
        name.focus()
        return
      }
      const action=mode
      cancelEdit()
      if(action==='remove')edit({items:items.filter(i=>i.name!==active),active:''})
      if(action==='rename')edit({items:items.map(i=>i.name===active?{...i,name:value}:i),active:value})
      if(action==='save-as')edit({items:[...items,{name:value,skin:boneSkin(current())}],active:value})
    }

    const flags=add(panel,'section','','bs-flags')
    for(const [key,text] of [['links','沿唯一子关节显示'],['focus','淡化无关骨骼'],['labels','显示骨骼名']]){
      const l=add(flags,'label')
      const input=add(l,'input')
      input.name=key
      input.type='checkbox'
      input.onchange=()=>set(key,input.checked)
      add(l,'span',t(text))
      fields.push(()=>{input.checked=current()[key]})
    }
    add(panel,'small',tr('在本机生效，不会改变工程与导出画面。')+' '+t('选择工具下按 Ctrl 单击可轮选重叠骨骼。'))

    let lastList, lastActive
    refresh=()=>{
      const prefs=current()
      preview(g,prefs)
      for(const updateField of fields)updateField()
      undo.disabled=!history.length
      redo.disabled=!future.length
      const skin=boneSkin(prefs)
      for(const b of tones.children){
        const tone=b.dataset.tone
        const preset=boneSkin({tone,scale:prefs.scale,alpha:prefs.alpha,outline:prefs.outline})
        b.setAttribute('aria-pressed',same(skin,preset))
      }
      if((lastList!==items || lastActive!==active) && mode)cancelEdit()
      if(lastList!==items){
        choose.replaceChildren()
        add(choose,'option').value=''
        choose.firstChild.disabled=true
        for(const item of items)add(choose,'option',item.name).value=item.name
        lastList=items
      }
      lastActive=active
      const selected=items.find(i=>i.name===active)
      const modified=selected && !same(skin,selected.skin)
      choose.firstChild.textContent=modified?'* '+active:tr('我的皮肤')+' · '+items.length
      choose.value=modified?'':active
      choose.disabled=!items.length
      update.disabled=!modified
      rename.disabled=remove.disabled=!selected
    }
    refresh()
  }
}
