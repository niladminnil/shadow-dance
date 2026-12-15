// Small DOM helpers. Project names, labels and values are always inserted as text.
import { createTranslator, locale } from '../i18n/index.js'
import { studioMessages } from '../i18n/studio.js'
import { studioFieldMessages, studioOptionLabels } from '../i18n/studio-fields.js'

const t = createTranslator({ ...studioMessages, ...studioFieldMessages })
const tableTitles = new Map([['参数','参数列表'], ['角色','角色列表'], ['事件','事件列表']])

function caption(tag,text) {
  if (tag === 'h4' && text.startsWith('合成节点 · ')) return t('合成节点') + text.slice('合成节点'.length)
  if (tag === 'h3' || tag === 'h4' || tag === 'button' || tag === 'p') return t(text)
  return text
}

function optionText(label,item) {
  if (Array.isArray(item)) {
    const [key, text] = item
    // Driver inputs carry the original name after their two-character type prefix.
    if (label === '输入' && /^(i|b):/.test(key)) return t(key.startsWith('i:') ? '参数' : '骨骼') + ' · ' + key.slice(2)
    return t(text)
  }
  const labels = studioOptionLabels.get(label)
  return labels && Object.hasOwn(labels,item) ? t(labels[item]) : item
}

export function el(parent,tag,text,cls) {
  const e=document.createElement(tag)
  if (cls) e.className=cls
  if (text!=null) e.textContent=caption(tag,text)
  parent.append(e)
  return e
}
export const row=p=>el(p,'div',null,'sd-row')
export function button(p,label,act,cls) {
  const b=el(p,'button',label,cls)
  b.type='button'
  b.onclick=async()=>{
    const note=p.closest('.sd-studio')?.querySelector('[role=status]')
    if (note) note.textContent=''
    try { await act(b) } catch(error) {
      if (note) note.textContent=error.message
      else throw error
    }
  }
  return b
}
export function field(parent,label,value,options) {
  const wrapper=el(parent,'label')
  el(wrapper,'span',t(label))
  const input=el(wrapper,Array.isArray(options)?'select':'input')
  if (Array.isArray(options)) {
    for (const item of options) {
      const key=Array.isArray(item) ? item[0] : item
      input.add(new Option(optionText(label,item) || '—',key))
    }
  } else if (typeof value==='number') {
    input.type='number'
    input.step='any'
    if (options) Object.assign(input,options)
  } else if (typeof value==='boolean') {
    input.type='checkbox'
    input.checked=value
  }
  if (value!=null && (input.tagName!=='SELECT' || Array.from(input.options).some(o=>o.value===String(value)))) input.value=value
  return input
}
export function read(input) {
  if (input.type==='checkbox') return input.checked
  if (input.type==='number') {
    if (!input.checkValidity() || !Number.isFinite(input.valueAsNumber)) throw new Error(t('请检查 {field}',{field:input.parentNode.firstChild.textContent}))
    return input.valueAsNumber
  }
  return input.value.trim()
}
export function nameOf(input) {
  const v=read(input)
  if (!v || Object.hasOwn(Object.prototype,v) || v.length>150) throw new Error(t('请使用有效的名称'))
  return v
}
export function table(parent,title,items,text,remove,edit,move) {
  if (!items.length) return
  const heading=locale==='zh-CN' ? title : tableTitles.get(title) || title
  el(parent,'h4',t(heading)+' · '+items.length)
  for (const [index,item] of items.entries()) {
    const r=row(parent)
    el(r,'span',text(item,index),'sd-name')
    if (move) {
      button(r,'↑',()=>move(index,-1)).disabled=!index
      button(r,'↓',()=>move(index,1)).disabled=index===items.length-1
    }
    if (edit) button(r,'编辑',()=>edit(item,index))
    if (remove) button(r,'删除',()=>remove(item,index),'sd-remove')
  }
}
export function slider(p,label,min,max,value,oninput) {
  // Parameter sliders in the tools panel use project-defined names, including names that match labels.
  if (!p.classList.contains('sd-tools') && (label==='预览 / s' || label==='镜头 / s')) label=t(label)
  const box=row(p)
  const out=el(box,'span',label,'sd-name')
  const input=el(box,'input')
  input.setAttribute('aria-label',label)
  Object.assign(input,{type:'range',min,max,step:'any',value})
  input.oninput=()=>{
    out.textContent=label+' · '+Number(input.value).toFixed(2)
    oninput(+input.value)
  }
  out.textContent=label+' · '+Number(input.value).toFixed(2)
  return input
}
export function moveItem(arr,index,step) {
  const [item]=arr.splice(index,1)
  arr.splice(index+step,0,item)
}
export function setItem(arr,index,item) {
  if (index>=0) arr[index]=item
  else arr.push(item)
}
export function values(fields) {
  return Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,read(v)]))
}
