// Small arithmetic grammar for parameter fields. No script execution or property access.
export function expression(text, current=0) {
  const input=String(text).trim().replace(/^=/,'')
  if(!input || input.length>128) throw Error('expression')
  let at=0
  const take=c=>{while(/\s/.test(input[at]||''))at++;if(input[at]===c){at++;return true}return false}
  function value(){
    if(take('+'))return value()
    if(take('-'))return -value()
    if(take('(')){const n=sum();if(!take(')'))throw Error(')');return n}
    if(take('x'))return current
    const m=/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(input.slice(at))
    if(!m)throw Error('number')
    at+=m[0].length
    return Number(m[0])
  }
  function product(){
    let v=value()
    for(;;){if(take('*'))v*=value();else if(take('/'))v/=value();else return v}
  }
  function sum(){
    let v=product()
    for(;;){if(take('+'))v+=product();else if(take('-'))v-=product();else return v}
  }
  const result=sum()
  if(at!==input.length||!Number.isFinite(result))throw Error('expression')
  return result
}

export function installExpressions(t){
  const match='input[type=number]:not(:disabled):not([readonly])'
  function show(field){
    if(document.querySelector('.desk-math'))return
    const d=document.createElement('dialog')
    d.className='desk-math'
    const label=document.createElement('label'),input=document.createElement('input'),output=document.createElement('output')
    const original=field.value
    label.textContent=t('计算参数')+'  ·  x = '+(original||0)
    input.value='x'
    label.append(input)
    const submit=document.createElement('button')
    submit.textContent=t('应用')
    d.append(label,output,submit)
    document.body.append(d)
    const calc=()=>{
      try{
        const n=expression(input.value,Number(original))
        if((field.min!==''&&n<+field.min)||(field.max!==''&&n>+field.max))throw Error('range')
        submit.disabled=false
        output.textContent='= '+n
        return n
      }catch{submit.disabled=true;output.textContent=t('请检查公式与范围')}
    }
    input.oninput=calc
    d.onclose=()=>d.remove()
    submit.onclick=()=>{
      const n=calc()
      if(n==null)return
      d.close()
      if(!field.isConnected || field.value!==original || field.disabled || field.readOnly)return
      field.value=String(n)
      for(const type of ['input','change'])field.dispatchEvent(new Event(type,{bubbles:true}))
    }
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}}
    d.onkeydown=e=>e.stopPropagation()
    calc();d.showModal();input.select()
  }
  document.addEventListener('keydown',e=>{
    if(e.target.matches?.(match)&&e.key==='='&&!e.isComposing&&!e.ctrlKey&&!e.metaKey){
      e.stopImmediatePropagation();e.preventDefault();show(e.target)
    }
  },true)
  document.addEventListener('dblclick',e=>{
    if(e.altKey&&e.target.matches?.(match)){e.preventDefault();show(e.target)}
  },true)
  document.addEventListener('pointerover',e=>{
    if(e.target.matches?.(match)&&!e.target.title)e.target.title=t('按 = 计算，x 为当前值')
  })
}

const curves=[
  ['线性','M2 20 26 4',null],['阶梯','M2 20H25V4','stepped'],
  ['缓入','M2 20Q20 20 26 4',[.42,0,1,1]],['缓出','M2 20Q8 4 26 4',[0,0,.58,1]],
  ['缓入缓出','M2 20C19 20 9 4 26 4',[.42,0,.58,1]],
]
export function applyCurve(s,curve){
  const keys=new Set()
  for(const ref of s.sel.keys){
    if(!['bone','deform','physics','ik','transform','path','slot','studioInputs','slider'].includes(ref.group)||
       ['attachment','reset','sequence','inherit'].includes(ref.track))continue
    const list=s.trackKeys(ref)
    const k=list?.find(x=>Math.abs((x.time||0)-ref.time)<1e-4)
    if(k && list.at(-1)!==k)keys.add(k)
  }
  if(!keys.size)return 0
  s.commit('修改曲线',()=>{
    for(const key of keys){
      delete key.curveAbsolute
      if(curve==null)delete key.curve
      else key.curve=Array.isArray(curve)?curve.slice():curve
    }
  })
  s.applyPose();s.emit('keys')
  return keys.size
}

export function curveButtons(parent,s,t,timeline){
  for(const [label,path,curve] of curves){
    const b=document.createElement('button')
    b.type='button';b.className='desk-curve'
    b.title=t(label);b.setAttribute('aria-label',b.title)
    b.innerHTML='<svg viewBox="0 0 28 24" aria-hidden="true"><path d="'+path+'"/><path d="M2 3V20H26" opacity=".22"/></svg>'
    b.onclick=()=>{
      if(!applyCurve(s,curve))s.emit('toast',{text:t('请选中有后续帧的关键帧')})
      else timeline.draw()
    }
    parent.append(b)
  }
}
