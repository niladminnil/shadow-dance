import { boneDisplay,paintBone } from '../editor/bone-display.js'

export function installBoneDisplay(anchor,state,viewport,t,desktop) {
  const key='yingwu.boneDisplay', panel=document.createElement('div')
  let changed=false
  let pending
  const persist=()=>{
    clearTimeout(pending)
    desktop?.write({ui:{boneDisplay:JSON.stringify(state.view.boneDisplay)}}).catch(()=>{})
  }
  anchor.title=t('骨骼外观')
  anchor.setAttribute('aria-label',anchor.title)
  panel.className='sd-bone-panel'
  panel.id='sd-bone-panel'
  anchor.setAttribute('aria-controls',panel.id)
  panel.hidden=true
  document.body.append(panel)
  const parse=value=>{try{return boneDisplay(JSON.parse(value))}catch{return boneDisplay()}}
  try{state.view.boneDisplay=parse(localStorage.getItem(key))}catch{state.view.boneDisplay=boneDisplay()}
  desktop?.readUI().then(ui=>{
    if(!changed && ui?.boneDisplay) {state.view.boneDisplay=parse(ui.boneDisplay);viewport.draw()}
  }).catch(()=>{})
  const close=()=>{
    if(panel.hidden)return
    panel.hidden=true
    anchor.setAttribute('aria-expanded','false')
    if(changed)persist()
  }
  document.addEventListener('pointerdown',e=>{if(!panel.contains(e.target)&&!anchor.contains(e.target))close()},true)
  window.addEventListener('resize',close)
  window.addEventListener('keydown',e=>{
    if(!panel.hidden && e.key==='Escape'){close();anchor.focus();e.stopPropagation()}
  },true)
  anchor.onclick=()=>{
    if(!panel.hidden)return close()
    changed=true
    panel.hidden=false
    anchor.setAttribute('aria-expanded','true')
    const bounds=anchor.getBoundingClientRect()
    panel.style.left=Math.max(6,Math.min(window.innerWidth-panel.offsetWidth-6,bounds.right-58))+'px'
    panel.style.top=Math.max(6,bounds.bottom+5)+'px'
    const add=(parent,tag,text='')=>{const node=document.createElement(tag);node.textContent=text;parent.append(node);return node}
    function build(){
      panel.replaceChildren()
      const prefs=state.view.boneDisplay
      const save=()=>{
        try{localStorage.setItem(key,JSON.stringify(prefs))}catch{}
        clearTimeout(pending)
        pending=setTimeout(persist,180)
        viewport.draw()
      }
      const title=add(panel,'div')
      add(title,'strong',anchor.title)
      add(title,'button',t('还原默认外观')).onclick=()=>{Object.assign(prefs,boneDisplay());save();build()}
      const tones=add(panel,'div')
      for(const [tone,label] of [['sky','晴蓝'],['mint','薄荷'],['lilac','藤紫']]){
        const b=add(tones,'button')
        b.setAttribute('aria-pressed',prefs.tone===tone)
        b.dataset.tone=tone
        const c=add(b,'canvas');c.width=144;c.height=56
        const g=c.getContext('2d')
        g.scale(2,2)
        paintBone(g,{head:{x:11,y:14},tail:{x:65,y:14},length:54},'passive',{tone,scale:1.34})
        add(b,'span',t(label))
        b.onclick=()=>{prefs.tone=tone;save();for(const el of tones.children)el.setAttribute('aria-pressed',el===b)}
      }
      for(const [prop,label,min,max] of [['scale','粗细',60,180],['alpha','不透明度',20,100],['links','沿唯一子关节显示'],['focus','淡化无关骨骼'],['labels','显示骨骼名']]){
        const l=add(panel,'label')
        add(l,'span',t(label))
        const input=add(l,'input');input.name=prop
        if(min) {
          const out=add(l,'output',Math.round(prefs[prop]*100)+'%')
          Object.assign(input,{type:'range',min,max,step:1,value:Math.round(prefs[prop]*100)})
          input.oninput=()=>{out.textContent=input.value+'%';prefs[prop]=+input.value/100;save()}
        }else {
          input.type='checkbox';input.checked=prefs[prop]
          input.onchange=()=>{prefs[prop]=input.checked;save()}
        }
      }
      add(panel,'small',t('选择工具下按 Ctrl 单击可轮选重叠骨骼。'))
    }
    build()
    panel.style.top=Math.max(6,Math.min(bounds.bottom+5,window.innerHeight-panel.offsetHeight-6))+'px'
  }
}
