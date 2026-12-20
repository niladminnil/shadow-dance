import { conditionLimit, operators, describeGuard } from '../core/studio-rules.js'
import { el, row, button, field, read, values } from './studio-form.js'
import { ruleText as t } from './rule-labels.js'

export function guardEditor(parent,old,inputs) {
  const bar=row(parent)
  const hold=field(bar,t('持续满足 / s'),old?.hold??0,{min:0,max:3600})
  hold.dataset.guard='hold'
  const match=field(bar,t('组合条件'),old?.match||'all',[['all',t('全部满足')],['any',t('任一满足')]])
  match.dataset.guard='match'
  const box=el(parent,'div')
  const add=button(row(parent),t('添加条件'),()=>insert({input:inputs[0].name,op:'>=',threshold:.5}))
  add.dataset.guard='add'
  if(!inputs.length)add.title=t('先在「参数与纠形」创建输入。')
  const extras=[]
  const sync=()=>{
    match.disabled=!extras.length
    add.disabled=!inputs.length || extras.length>=conditionLimit
  }
  function insert(c){
    const line=row(box)
    line.classList.add('sd-extra-condition')
    const part={
      input:field(line,'条件',c.input,inputs.map(p=>p.name)),
      op:field(line,'比较',c.op,operators),
      threshold:field(line,'阈值',c.threshold),
    }
    button(line,'−',()=>{line.remove();extras.splice(extras.indexOf(part),1);sync()},'sd-remove').title=t('删除')
    extras.push(part)
    sync()
  }
  if(Array.isArray(old?.conditions))for(const c of old.conditions)insert(c)
  sync()
  return ()=>{
    const result={}
    if(extras.length){result.conditions=extras.map(values);result.match=match.value}
    if(read(hold)>0)result.hold=read(hold)
    return result
  }
}

function svg(parent,tag,attrs={},text) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [key,v] of Object.entries(attrs))node.setAttribute(key,v)
  if(text)node.textContent=text
  parent.append(node)
  return node
}
function action(node,label,fn) {
  node.setAttribute('aria-label',label)
  node.setAttribute('role','button')
  node.setAttribute('tabindex','0')
  node.setAttribute('cursor','pointer')
  node.onclick=fn
  node.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();fn()}
  }
  svg(node,'title',{},label)
}

// Nodes appear once, with independent selectable lanes for parallel edges.
export function stateGraph(ctx,edges,fields) {
  const {body,controller,clips:states}=ctx
  if(states.length<2)return ()=>{}
  el(body,'h4',t('状态关系图'))
  el(body,'p',t('点击动作试播，点击连线编号编辑转换。'))
  const bar=row(body)
  let connecting=false,from=null,last
  const connect=button(bar,t('连接状态'),()=>{
    connecting=!connecting
    from=null
    connect.textContent=t(connecting?'取消连线':'连接状态')
    tip.textContent=connecting?t('点击起点动作'):''
    last=null
    update()
  })
  connect.dataset.guard='connect'
  const tip=el(bar,'span',null,'sd-name')
  tip.setAttribute('aria-live','polite')
  const graph=el(body,'div',null,'sd-state-graph')
  graph.style.maxHeight='250px'
  graph.style.overflow='auto'
  const height=states.length*45+6,width=Math.max(320,225+edges.length*36)
  const root=svg(graph,'svg',{height,width,style:'display:block;min-width:100%'})
  const byName=new Map(),nodes=[],links=[]
  for(const [i,name]of states.entries()) {
    const y=25+45*i
    byName.set(name,y)
    const node=svg(root,'g',{'data-state':name})
    const box=svg(node,'rect',{x:3,y:y-17,width:161,height:34,rx:7,'stroke-width':1.5})
    svg(node,'text',{x:14,y:y+4,fill:'var(--txt)','font-size':13},
      name.length>17?name.slice(0,16)+'…':name)
    action(node,name,()=>{
      if (!connecting){controller.reset(name);ctx.play=true;return}
      if (from===null) {
        from=name
        tip.textContent=name+' → '+t('点击终点动作')
      } else if (from!==name) {
        fields.from.value=from
        fields.to.value=name
        tip.textContent=from+' → '+name+' · '+t('设置条件后保存转换')
        connecting=false
        from=null
        connect.textContent=t('连接状态')
        fields.input.focus()
      }
      last=null
      update()
    })
    nodes.push({box,name})
  }
  for(const [i,edge]of edges.entries()) {
    const x=198+36*i,a=byName.get(edge.from)-7,b=byName.get(edge.to)+7
    if(!Number.isFinite(a+b))continue
    const link=svg(root,'g',{'data-edge':i})
    const d='M165 '+a+' H'+x+' V'+b+' H166 m7 -4 l-7 4 7 4'
    svg(link,'path',{d,fill:'none','stroke-width':1.8,'stroke-linejoin':'round'})
    const y=(a+b)/2
    svg(link,'circle',{cx:x,cy:y,r:12,fill:'var(--input)','stroke-width':1.8})
    svg(link,'text',{x,y:y+4,fill:'var(--txt)',stroke:'none','font-size':11,'text-anchor':'middle'},String(i+1))
    action(link,edge.from+' → '+edge.to+' · '+describeGuard(edge),()=>{
      const panel=body.closest('.modal-body')
      ctx.refresh({edge:i})
      if(panel)panel.scrollTop=0
    })
    links.push({link,edge})
  }
  function update() {
    if(last===controller.name)return
    last=controller.name
    for(const {box,name}of nodes){
      const active=connecting?name===from:name===last
      box.setAttribute('fill',active?'var(--accent-soft)':'var(--bg2)')
      box.setAttribute('stroke',active?'var(--accent)':'var(--line)')
    }
    for(const {link,edge}of links)link.setAttribute('stroke',edge.from===last?'var(--accent)':'var(--txt-mute)')
  }
  update()
  return update
}
