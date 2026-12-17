import {createTranslator} from '../i18n/index.js'

// These editors own no project state. Every mutation replaces one sorted track in
// the private emitter draft. The studio commits that draft in one history entry.
const tr=createTranslator({
  '寿命曲线':['Lifetime curves','寿命カーブ','Кривые жизни','Lebenskurven'],
  '渐变与颜色键':['Gradient and color keys','グラデーションと色キー','Градиент и ключи цвета','Verlauf und Farbschlüssel'],
  '大小':['Size','サイズ','Размер','Größe'],
  '速度':['Speed','速度','Скорость','Tempo'],
  '自转':['Spin','回転','Вращение','Drehung'],
  '透明度':['Opacity','不透明度','Альфа','Deckkraft'],
  '寿命渐变':['Life gradient','寿命グラデーション','По возрасту','Lebensverlauf'],
  '动画颜色':['Clip color','時間軸の色','По времени','Clipfarbe'],
  '寿命 %':['Age %','経過 %','Возраст %','Alter %'],
  '倍率':['Factor','倍率','Множитель','Faktor'],
  '颜色':['Color','色','Цвет','Farbe'],
  '在此刻加键':['Key here','現在に追加','Ключ здесь','Hier setzen'],
  '增加节点':['Add point','点を追加','Добавить точку','Punkt setzen'],
  '删除节点':['Remove point','点を削除','Удалить точку','Punkt löschen'],
  '重置':['Reset','リセット','Сброс','Zurücksetzen'],
  '线性上升':['Rise','上昇','Подъём','Anstieg'],
  '先强后弱':['Pulse','パルス','Импульс','Impuls'],
  '线性下降':['Fall','下降','Спад','Abfall'],
  '重复脉动':['Ripple','繰り返し','Пульсация','Welle'],
  '上一节点':['Previous point','前の点','Предыдущая точка','Voriger Punkt'],
  '下一节点':['Next point','次の点','Следующая точка','Nächster Punkt'],
  '单击加点，拖动调节，右键删除':['Click to add, drag to edit, right-click to delete','クリックで追加、ドラッグで調整、右クリックで削除','Щелчок — добавить, перетаскивание — изменить, ПКМ — удалить','Klick zum Setzen, Ziehen zum Ändern, Rechtsklick zum Löschen'],
  '已达到节点上限':['Point limit reached','点の上限に達しました','Достигнут предел точек','Punktlimit erreicht'],
  '每个粒子由出生到消失的颜色':['Color from birth to expiry','発生から消滅までの色','Цвет от рождения до исчезновения','Farbe von Geburt bis Ende'],
  '沿动作时间调色，白色保留原色':['Clip tint. White keeps the original colors.','時間軸で着色。白で原色を維持','Тонировка по времени. Белый сохраняет цвет','Clip-Tönung. Weiß erhält die Farben.'],
})
const channels={size:'大小',speed:'速度',spin:'自转',opacity:'透明度'}
const shapes=[
  ['线性上升',[0,1]],['先强后弱',[0,1,0]],['线性下降',[1,0]],['重复脉动',[.15,1,.35,1,.15]],
]
const palettes=[['#fffadc','#ffad50','#f05947','#702363'],['#e5fffd','#4ee9d2','#5978e7','#973fe7'],['#fff8da','#ff9eb4','#e085da','#625891']]
const clip=(v,a,b)=>Math.max(a,Math.min(b,v))
const round=v=>Math.round(v*10000)/10000
function make(parent,tag,cls,label){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(label!=null)node.textContent=label
  parent.append(node)
  return node
}
function press(parent,text,title,click){
  const b=make(parent,'button',null,text)
  b.type='button'
  b.title=title
  b.setAttribute('aria-label',title)
  b.onclick=click
  return b
}
function shape(parent){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 100 100')
  svg.setAttribute('preserveAspectRatio','none')
  svg.setAttribute('aria-hidden','true')
  parent.append(svg)
  const line=document.createElementNS(svg.namespaceURI,'polyline')
  line.setAttribute('vector-effect','non-scaling-stroke')
  svg.append(line)
  return line
}
function mix(track,time,colors){
  if(!track.length)return '#ffffff'
  const key=colors?'color':'value'
  const i=track.findIndex(k=>k.time>=time)
  if(i<=0)return track[i===0?0:track.length-1][key]
  const a=track[i-1],b=track[i],f=(time-a.time)/(b.time-a.time)
  const lerp=(l,r)=>l+(r-l)*f
  if(!colors)return lerp(a.value,b.value)
  const channel=(point,n)=>parseInt(point.color.slice(n,n+2),16)
  return '#'+[1,3,5].map(n=>Math.round(lerp(channel(a,n),channel(b,n))+1e-10).toString(16).padStart(2,'0')).join('')
}

export function fxLife({ctx,inspector,draft,changed,fields,t}){
  const options=inspector.querySelector('.sd-fx-options')
  function panel(label,open){
    const d=make(options,'details','sd-life')
    d.open=open
    make(d,'summary',null,tr(label))
    return make(d,'div','sd-life-body')
  }
  const curves=panel('寿命曲线',true)
  const colors=panel('渐变与颜色键',true)
  fields.life.closest('details').after(curves.parentNode,colors.parentNode)
  create(curves,false)
  const sync=create(colors,true)
  return {sync}

  function create(box,isColor){
    const labels=isColor?{gradient:'寿命渐变',colorKeys:'动画颜色'}:channels
    let key=Object.keys(labels)[0],index=0,grabbing,span=1,low=0,high=1
    const timeline=()=>key==='colorKeys'
    const stored=()=>isColor?draft[key]:draft.lifeCurves?.[key]
    const points=()=>stored()||(timeline()?[]:isColor?
      [{time:0,color:draft.color},{time:1,color:draft.endColor}]:
      [{time:0,value:1},{time:1,value:1}])
    const bar=make(box,'div','sd-life-tabs')
    for(const [id,caption] of Object.entries(labels)){
      const b=press(bar,tr(caption),tr(caption),()=>{key=id;index=0;draw()})
      b.dataset.lifeTab=id
      if(!isColor)b.style.setProperty('--ink',id==='spin'?'var(--fx-trailWidth)':'var(--fx-'+id+')')
    }
    const display=make(box,'div','sd-life-screen')
    const upper=make(display,'span','sd-life-top')
    const lower=make(display,'span','sd-life-bottom')
    const rail=make(display,'div','sd-life-rail')
    const graph=make(rail,'div','sd-life-graph')
    const line=isColor?null:shape(graph)
    const playhead=make(graph,'i','sd-life-playhead')
    const left=make(rail,'span','sd-life-start')
    const right=make(rail,'span','sd-life-end')
    graph.title=tr('单击加点，拖动调节，右键删除')
    graph.setAttribute('role','group')
    const nav=make(box,'div','sd-life-nav')
    const prev=press(nav,'‹',tr('上一节点'),()=>select(index-1))
    const ordinal=make(nav,'span')
    const next=press(nav,'›',tr('下一节点'),()=>select(index+1))
    const add=press(nav,'+',tr('增加节点'),addBetween)
    const remove=press(nav,'−',tr('删除节点'),erase)
    const reset=press(nav,tr('重置'),tr('重置'),()=>put([],0))
    add.dataset.lifeAction='add';remove.dataset.lifeAction='remove';reset.dataset.lifeAction='reset'
    const params=make(box,'div','sd-life-params')
    const numeric=id=>{
      const label=make(params,'label')
      make(label,'span')
      const input=make(label,'input')
      Object.assign(input,{type:'number',step:'any',required:true})
      input.dataset.lifeField=id
      input.onfocus=()=>{if(timeline())ctx.play=false}
      input.onchange=()=>{
        if(input.checkValidity())edit(id==='time'?{time:input.valueAsNumber/(timeline()?1:100)}:{value:input.valueAsNumber})
        else draw()
      }
      input.onkeydown=e=>{if(e.key==='Enter')input.blur()}
      return input
    }
    const time=numeric('time')
    const value=isColor?null:numeric('value')
    let rgb,hex
    if(isColor){
      rgb=make(params,'input')
      rgb.type='color'
      rgb.dataset.lifeField='color'
      rgb.setAttribute('aria-label',tr('颜色'))
      rgb.oninput=()=>edit({color:rgb.value})
      hex=make(params,'input')
      Object.assign(hex,{type:'text',pattern:'#?[a-fA-F0-9]{6}',maxLength:7})
      hex.dataset.lifeField='hex'
      hex.setAttribute('aria-label',tr('颜色')+' HEX')
      hex.onchange=()=>{
        if(hex.value&&hex.checkValidity())edit({color:'#'+hex.value.replace('#','').toLowerCase()})
        else draw()
      }
      hex.onkeydown=e=>{if(e.key==='Enter')hex.blur()}
    }
    const patterns=make(box,'div','sd-life-patterns')
    if(isColor){
      for(const colors of palettes){
        const b=press(patterns,'',tr('寿命渐变')+' '+(patterns.childElementCount+1),()=>
          put(colors.map((color,i)=>({time:round(i/(colors.length-1)),color})),0))
        b.style.background='linear-gradient(90deg,'+colors.join(',')+')'
      }
    }else for(const [name,values] of shapes){
      const b=press(patterns,'',tr(name),()=>put(values.map((value,i)=>({time:round(i/(values.length-1)),value})),0))
      shape(b).setAttribute('points',values.map((v,i)=>i*100/(values.length-1)+','+(94-v*88)).join(' '))
    }
    const note=make(box,'small')

    function put(track,i){
      if(track.length>32){ctx.status.textContent=tr('已达到节点上限');return}
      if(isColor){
        if(track.length)draft[key]=track
        else delete draft[key]
      }else if(track.length){
        draft.lifeCurves={...draft.lifeCurves,[key]:track}
      }else if(draft.lifeCurves){
        delete draft.lifeCurves[key]
        if(!Object.keys(draft.lifeCurves).length)delete draft.lifeCurves
      }
      changed()
      select(i)
    }
    function select(i){
      const track=points()
      index=clip(i,0,Math.max(0,track.length-1))
      if(timeline()&&track[index]){
        ctx.play=false
        ctx.time=Math.min(track[index].time,ctx.length)
      }
      draw()
    }
    function erase(){
      const track=points().slice()
      if(!stored())return
      track.splice(index,1)
      put(track,index)
    }
    function edit(delta){
      const track=points().slice()
      const node=track[index]
      if(!node)return
      if(delta.time!=null){
        const lo=track[index-1]?track[index-1].time+.0001:0
        const hi=track[index+1]?track[index+1].time-.0001:span
        if(lo>hi){draw();return}
        delta.time=clip(round(delta.time),lo,hi)
      }
      if(delta.value!=null)delta.value=clip(round(delta.value),low,high)
      track[index]={...node,...delta}
      put(track,index)
    }
    function insert(t,v){
      const track=points().slice()
      const at=clip(round(t),0,span)
      const exists=track.findIndex(p=>Math.abs(p.time-at)<.00005)
      if(exists!==-1){select(exists);return}
      const prop=isColor?'color':'value'
      const node={time:at,[prop]:v??mix(track,at,isColor)}
      track.push(node)
      track.sort((a,b)=>a.time-b.time)
      put(track,track.indexOf(node))
    }
    function addBetween(){
      if(timeline()){insert(ctx.time);return}
      const list=[0,...points().map(p=>p.time),1]
      let gap=0,mid=0
      for(let i=1;i<list.length;i++){
        const dt=list[i]-list[i-1]
        if(dt>gap){gap=dt;mid=list[i]-dt/2}
      }
      insert(mid)
    }
    function position(e){
      const rect=graph.getBoundingClientRect()
      const relative=clip((e.clientX-rect.left)/rect.width,0,1)
      const height=clip((e.clientY-rect.top)/rect.height,0,1)
      return {time:relative*span,...(isColor?{}:{value:round(high-height*(high-low))})}
    }
    graph.onpointerdown=e=>{
      if(e.button!==0||grabbing)return
      e.preventDefault()
      const point=e.target.closest('[data-life-node]')
      if(point)select(+point.dataset.lifeNode)
      else{
        const p=position(e),n=points().length
        insert(p.time,p.value)
        if(n===32&&!points().some(k=>Math.abs(k.time-p.time)<.00005))return
      }
      graph.querySelector('[data-life-node="'+index+'"]')?.focus({preventScroll:true})
      grabbing={id:e.pointerId,x:e.clientX,y:e.clientY}
      graph.setPointerCapture(e.pointerId)
    }
    graph.onpointermove=e=>{
      if(e.pointerId!==grabbing?.id||!graph.hasPointerCapture(e.pointerId))return
      if(!grabbing.moved&&Math.hypot(e.clientX-grabbing.x,e.clientY-grabbing.y)<2)return
      grabbing.moved=true
      edit(position(e))
    }
    graph.onlostpointercapture=()=>{grabbing=null}
    graph.oncontextmenu=e=>{
      e.preventDefault()
      const point=e.target.closest('[data-life-node]')
      if(!point)return
      select(+point.dataset.lifeNode)
      erase()
    }
    graph.onkeydown=e=>{
      const marker=e.target.closest('[data-life-node]')
      if(!marker)return
      const a=e.key
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Delete','Backspace'].includes(a))return
      e.stopPropagation()
      e.preventDefault()
      index=+marker.dataset.lifeNode
      const p=points()[index]
      if(a==='Delete'||a==='Backspace'){erase();return}
      const step=e.shiftKey?.1:.01
      if(a==='ArrowLeft'||a==='ArrowRight')edit({time:p.time+(a==='ArrowLeft'?-step:step)})
      else if(!isColor)edit({value:p.value+(a==='ArrowDown'?-step:step)})
    }
    function draw(){
      const track=points()
      const item=track[index]
      const bound=timeline()?clip(ctx.length,.0001,36000):1
      span=timeline()?Math.max(bound,track.at(-1)?.time||0):1
      low=key==='spin'?-4:0
      high=key==='opacity'?1:4
      box.dataset.life=key
      for(const b of bar.children){
        const k=b.dataset.lifeTab
        b.setAttribute('aria-pressed',key===k)
        b.classList.toggle('keyed',!!(isColor?draft[k]:draft.lifeCurves?.[k]))
      }
      if(!isColor)box.style.setProperty('--ink',bar.querySelector('[aria-pressed=true]').style.getPropertyValue('--ink'))
      graph.setAttribute('aria-label',tr(labels[key]))
      upper.textContent=high+'×'
      lower.textContent=low+'×'
      left.textContent=timeline()?'0 s':'0%'
      right.textContent=timeline()?round(span)+' s':'100%'
      if(isColor){
        graph.style.background=track.length>1?'linear-gradient(90deg,'+track.map(p=>p.color+' '+(p.time/span*100)+'%').join(',')+')':track[0]?.color||'#fff'
        patterns.hidden=timeline()
        for(const [k,node] of [['color',draft.gradient?.[0]],['endColor',draft.gradient?.at(-1)]]){
          fields[k].disabled=!!node
          fields[k].value=node?.color||draft[k]
          fields[k].parentElement.classList.toggle('sd-fx-linked',!!node)
          fields[k].parentElement.title=node?tr('寿命渐变'):''
        }
      }else{
        const path=[{time:0,value:track[0].value},...track,{time:1,value:track.at(-1).value}]
        line.setAttribute('points',path.map(p=>p.time*100+','+(high-p.value)/(high-low)*100).join(' '))
      }
      for(const m of graph.querySelectorAll('[data-life-node]'))if(+m.dataset.lifeNode>=track.length)m.remove()
      track.forEach((p,i)=>{
        let m=graph.querySelector('[data-life-node="'+i+'"]')
        if(!m){
          m=press(graph,'','',()=>select(i))
          m.dataset.lifeNode=i
        }
        m.style.left=p.time/span*100+'%'
        m.style.top=isColor?'100%':(high-p.value)/(high-low)*100+'%'
        if(isColor)m.style.setProperty('--stop',p.color)
        m.title=tr(labels[key])+' '+(timeline()?round(p.time)+' s':round(p.time*100)+'%')+' · '+(isColor?p.color:p.value+'×')
        m.setAttribute('aria-label',m.title)
        m.setAttribute('aria-pressed',i===index)
      })
      prev.disabled=index<=0
      next.disabled=index>=track.length-1
      ordinal.textContent=track.length?(index+1)+' / '+track.length:'—'
      const plus=tr(timeline()?'在此刻加键':'增加节点')
      add.title=plus;add.setAttribute('aria-label',plus)
      add.textContent=timeline()?'+ ◆':'+'
      reset.disabled=remove.disabled=!stored()
      add.disabled=track.length>=32
      params.hidden=!item
      playhead.hidden=!timeline()
      if(item){
        time.parentElement.firstChild.textContent=timeline()?t('时刻 / s'):tr('寿命 %')
        time.min=0;time.max=timeline()?span:100
        time.value=round(item.time*(timeline()?1:100))
        if(value){
          value.parentElement.firstChild.textContent=tr('倍率')
          value.min=low;value.max=high
          value.value=round(item.value)
        }else{
          rgb.value=item.color
          hex.value=item.color
        }
      }
      note.textContent=tr(isColor?timeline()?'沿动作时间调色，白色保留原色':'每个粒子由出生到消失的颜色':'单击加点，拖动调节，右键删除')
      sync()
    }
    function sync(){
      if(timeline())playhead.style.left=clip(ctx.time/span*100,0,100)+'%'
    }
    if(isColor){
      for(const input of [fields.color,fields.endColor,fields.clip])input.addEventListener('input',draw)
    }
    draw()
    return sync
  }
}
