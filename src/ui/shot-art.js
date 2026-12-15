import {el,row,field,read,button} from './studio-form.js'
import {generators,renderOrder,sceneAt} from '../core/composition.js'
import {drawLines,celAt} from '../core/shot-art.js'

function drag(element,start,move,end) {
  element.onpointerdown=e=>{
    if(e.button!==0)return
    e.stopPropagation()
    e.preventDefault()
    element.setPointerCapture(e.pointerId)
    start(e)
    element.onpointermove=move
    element.onpointerup=event=>{clear();end(event)}
    element.onpointercancel=()=>{clear();end(null)}
    function clear(){element.onpointermove=element.onpointerup=element.onpointercancel=null}
  }
}

export function graph(ctx,shot,index) {
  const {body:p,edit,change,status}=ctx, nodes=shot.nodes
  const head=row(p)
  el(head,'h4','节点画布')
  const next={...edit,shot:index}
  button(head,'自动排列',()=>change('节点布局',()=>nodes.forEach(n=>delete n.layout),next))
  button(head,'新增节点',()=>ctx.refresh({shot:index}))
  const tip=el(p,'p','拖动标题移动节点。把右侧圆点连到输入 A 或 B。双击标题编辑，点击 ◉ 切换输出。')
  const box=el(p,'div',null,'sd-graph'),pane=el(box,'div')
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  pane.append(svg)
  const inputs=n=>generators.includes(n.kind)?[]:n.kind==='blend'?['a','b']:['a']
  const byName=new Map(nodes.map(n=>[n.name,n]))
  const pos=new Map(),rows=[]
  function layout(n,visiting=new Set()){
    if(pos.has(n.name)) return pos.get(n.name)
    if(visiting.has(n.name)) throw new Error('节点循环引用 · '+n.name)
    visiting.add(n.name)
    const col=Math.max(0,...inputs(n).map(k=>byName.has(n[k])?layout(byName.get(n[k]),visiting).col+1:0))
    visiting.delete(n.name)
    const pt={x:n.layout?.x??18+col*161,y:n.layout?.y??18+(rows[col]||0)*85,col}
    rows[col]=(rows[col]||0)+1
    pos.set(n.name,pt)
    return pt
  }
  function wire(x1,y1,x2,y2,color='#70b59f'){
    const path=document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d','M'+x1+' '+y1+' C'+(x1+36)+' '+y1+' '+(x2-36)+' '+y2+' '+x2+' '+y2)
    path.setAttribute('stroke',color)
    svg.append(path)
  }
  function refresh(){
    svg.replaceChildren()
    let w=420,h=155
    for(const n of nodes) {
      const pt=pos.get(n.name)
      pt.el.style.transform='translate('+pt.x+'px,'+pt.y+'px)'
      w=Math.max(w,pt.x+136);h=Math.max(h,pt.y+78)
      for (const k of inputs(n)){
        const a=pos.get(n[k])
        if(a) wire(a.x+118,a.y+42,pt.x,pt.y+(k==='a'?31:51))
      }
    }
    pane.style.width=w+'px';pane.style.height=h+'px'
  }
  for (const [i,n] of nodes.entries()){
    const a=layout(n)
    const selected=n.name===(shot.output||nodes.at(-1)?.name)
    a.el=el(pane,'div',null,'sd-node'+(selected?' selected':''))
    const title=el(a.el,'div',n.name,'sd-grip')
    title.title=n.name
    title.ondblclick=()=>ctx.refresh({shot:index,node:i})
    let x,y,dx,dy
    drag(title,e=>{x=a.x;y=a.y;dx=e.clientX;dy=e.clientY},e=>{
      a.x=Math.max(10,Math.round(x+e.clientX-dx))
      a.y=Math.max(8,Math.round(y+e.clientY-dy));refresh()
    },e=>{
      if(!e) {a.x=x;a.y=y;refresh();return}
      if(a.x!==x||a.y!==y) change('移动合成节点',()=>n.layout={x:a.x,y:a.y},next)
    })
    const label=button(a.el,n.kind,()=>ctx.refresh({shot:index,node:i}),'sd-node-kind')
    label.title='编辑 '+n.name
    button(a.el,'◉',()=>change('切换输出',()=>shot.output=n.name,next),'sd-node-view').title='输出 '+n.name
    for(const k of inputs(n)) {
      const port=el(a.el,'span',k.toUpperCase(),'sd-in '+k)
      port.dataset.port=k
      port.dataset.index=i
    }
    const out=el(a.el,'span','','sd-out')
    drag(out,()=>{},e=>{
      const r=pane.getBoundingClientRect()
      refresh()
      wire(a.x+118,a.y+42,e.clientX-r.left,e.clientY-r.top,'#ffd68d')
    },e=>{
      refresh()
      const to=e && document.elementFromPoint(e.clientX,e.clientY)?.closest('.sd-in')
      if(!to || !pane.contains(to)) return
      const k=to.dataset.port,j=+to.dataset.index
      const result=nodes.map(o=>({...o}))
      result[j][k]=n.name
      try {renderOrder(result,result[j].name)}
      catch(err){status.textContent=tip.textContent=err.message;return}
      change('连接合成节点',()=>shot.nodes=result,next)
    })
  }
  refresh()
}

export function clothForm(ctx,nodes,old,fields,index) {
  const {body:p,edit,doc,data}=ctx
  const actors=nodes.filter(n=>n.kind==='actor'&&n!==old)
  let r=row(p)
  const follow=edit.follow??old?.follow??''
  fields.follow=field(r,'跟随角色',follow,[['','固定在场景'],...actors.map(n=>n.name)])
  fields.follow.onchange=()=>ctx.refresh({...edit,shot:index,kind:'cloth',follow:fields.follow.value})
  if(follow){
    const src=actors.find(n=>n.name===follow)?.source
    const model=src?JSON.parse(data.cast.find(i=>i.name===src).json).doc:doc
    fields.bone=field(r,'固定骨骼',old?.bone,model.bones.map(b=>b.name))
  }
  fields.pins=field(r,'固定边',old?.pins??'edge',[['edge','顶边'],['corners','两角']])
  r=row(p)
  fields.texture=field(r,'布料图片',old?.texture,[['','纯色'],...ctx.s.assets.images.keys()])
  fields.color=field(r,'颜色',old?.color||'#cf7553')
  fields.color.type='color'
  const specs=[['x','固定点 X',0],['y','固定点 Y',follow?0:190],['width','宽度',80,1,4096],['height','高度',100,1,4096],
    ['cols','网格列数',8,2,24],['rows','网格行数',10,2,24],['wind','风力',240],['gravity','重力',580],['damping','阻尼',.04,0,1],
    ['radius','碰撞圆半径',0,0,4096],['cx','圆心 X',0],['cy','圆心 Y',0]]
  specs.forEach(([key,name,v,min=-5000,max=5000],i)=>{
    if(i%3===0) r=row(p)
    fields[key]=field(r,name,old?.[key]??v,{min,max,step:key==='cols'||key==='rows'?1:'any'})
  })
  el(p,'p','跟随角色时固定点为骨骼的世界坐标偏移。碰撞圆使用场景坐标，半径为 0 时关闭。')
}

export function celEditor(ctx,shot,index,old,store) {
  const p=ctx.body, fps=ctx.data.fps||24
  el(p,'h4','矢量绘制')
  el(p,'p','每张画稿保持到下一张。可以复制上一张、移动控制点或绘制新线条。保存节点后合成画面生效。')
  const cels=structuredClone(old?.cels||[])
  const r=row(p)
  const last=Math.max(0,Math.ceil(shot.duration*fps)-1)
  const frame=field(r,'镜头内帧号',0,{step:1,min:0,max:last})
  const mode=field(r,'工具','brush',[['brush','画笔'],['point','移动控制点'],['erase','删除线条']])
  const smooth=field(r,'平滑',true)
  const fill=field(r,'闭合填充',false)
  const style=row(p)
  const color=field(style,'线条','#f4c071');color.type='color'
  const inside=field(style,'填充','#468990');inside.type='color'
  const width=field(style,'笔宽',3,{min:.1,max:100})
  const canvas=el(p,'canvas',null,'sd-drawing')
  canvas.width=960;canvas.height=540
  const g=canvas.getContext('2d')
  const info=el(p,'p')
  const nav=row(p)
  let cel,line,handle,history=[]
  const frameTime=()=>Math.max(0,Math.min(last,Math.round(+frame.value||0)))/fps
  const camera=()=>sceneAt([shot],frameTime()).camera
  function draw(){
    g.clearRect(0,0,960,540)
    const cam=camera()
    g.save()
    g.translate(480-cam.x*cam.zoom,270+cam.y*cam.zoom)
    g.scale(cam.zoom,-cam.zoom)
    const prev=celAt({cels},frameTime()-.0001)
    if(prev && prev!==cel){g.globalAlpha=.23;drawLines(g,prev.lines);g.globalAlpha=1}
    drawLines(g,cel.lines)
    if(mode.value!=='brush') for(const l of cel.lines) for(const [x,y] of l.points) {
      g.fillStyle='#efffff';g.fillRect(x-2,y-2,4,4)
    }
    g.restore()
    info.textContent='第 '+Math.round(frameTime()*fps)+' 帧 · '+cel.lines.length+' 条路径 · 已有画稿 '+cels.map(c=>Math.round(c.time*fps)).join(' / ')
  }
  function select(){
    const time=frameTime()
    frame.value=Math.round(time*fps)
    cel=cels.find(c=>Math.abs(c.time-time)<.00001)||{time,lines:[]}
    ctx.play=false
    ctx.time=ctx.data.shots.slice(0,index).reduce((n,s)=>n+s.duration,0)+time
    history=[]
    draw()
  }
  function checkpoint(){
    ctx.inkChanged=true
    history.push(structuredClone(cel.lines))
    if(history.length>30)history.shift()
    if(!cels.includes(cel)) {cels.push(cel);cels.sort((a,b)=>a.time-b.time)}
  }
  button(nav,'上一帧',()=>{frame.value--;select()})
  button(nav,'下一帧',()=>{frame.value++;select()})
  button(nav,'复制前稿',()=>{checkpoint();cel.lines=structuredClone(celAt({cels},cel.time-.0001)?.lines||[]);draw()})
  button(nav,'撤回一笔',()=>{if(history.length)cel.lines=history.pop();draw()})
  button(nav,'空白帧',()=>{checkpoint();cel.lines=[];draw()})
  button(nav,'移除此帧',()=>{if(cels.includes(cel)){ctx.inkChanged=true;cels.splice(cels.indexOf(cel),1)}select()})
  function point(e){
    const r=canvas.getBoundingClientRect(),cam=camera()
    return [cam.x+((e.clientX-r.x)*960/r.width-480)/cam.zoom,cam.y-((e.clientY-r.y)*540/r.height-270)/cam.zoom]
  }
  drag(canvas,e=>{
    const pt=point(e)
    if(mode.value==='brush') {
      if(!width.checkValidity() || !Number.isFinite(width.valueAsNumber)) return
      checkpoint()
      line={points:[pt],color:color.value,fill:fill.checked?inside.value:null,width:read(width),smooth:smooth.checked,closed:fill.checked}
      cel.lines.push(line)
    } else {
      let nearest=16/camera().zoom,owner
      for(const l of cel.lines) for(const q of l.points) {
        const d=Math.hypot(pt[0]-q[0],pt[1]-q[1])
        if(d<nearest){owner=l;handle=q;nearest=d}
      }
      if(handle) {
        checkpoint()
        if(mode.value==='erase'){cel.lines.splice(cel.lines.indexOf(owner),1);handle=null}
      }
    }
    draw()
  },e=>{
    const pt=point(e)
    if(handle) Object.assign(handle,pt)
    if(line){
      const q=line.points.at(-1)
      if(Math.hypot(q[0]-pt[0],q[1]-pt[1])>2/camera().zoom)line.points.push(pt)
    }
    draw()
  },()=>{line=null;handle=null;draw()})
  mode.onchange=draw;frame.onchange=select;select()
  store.cels=cels
}
