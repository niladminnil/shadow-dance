import {createTranslator} from '../i18n/index.js'
import {previewRolePlan,roleParent,applyRolePlan,roles,sided,suggestAxis} from '../editor/role-rig.js'

const tr=createTranslator({
  '部位与轮廓绑骨':['Role and contour rig','部位と輪郭でバインド','Привязка по частям и контуру','Bindung nach Körperteil und Umriss'],
  '识别图层中':['Analyzing layers','レイヤーを解析中','Анализ слоёв','Ebenen analysieren'],
  '按名称与分组推测部位，左右缺失时参考横向位置。请检查带点的图层。':['Parts use names and groups. Missing sides use horizontal position. Check marked layers.','名前とグループから部位を推定し、左右がなければ位置を使います。印付きのレイヤーを確認してください。','Части определяются по именам и группам, сторона по положению. Проверьте помеченные слои.','Namen und Gruppen bestimmen Körperteile, bei fehlenden Seiten gilt die X-Position. Markierte Ebenen prüfen.'],
  '选择图层':['Choose layers','レイヤーを選択','Выбор слоёв','Ebenen wählen'],
  '全选':['All','すべて','Все','Alle'],
  '全不选':['None','なし','Снять','Keine'],
  '搜索图层':['Find layer','レイヤー検索','Поиск слоя','Ebene suchen'],
  '组内连接关节':['Link within groups','グループ内で関節を連結','Связи внутри групп','Gelenke je Gruppe verbinden'],
  '拖动圆点修正骨轴':['Drag the dots to adjust the axis','点をドラッグして軸を調整','Перетащите точки для настройки оси','Punkte zum Ausrichten ziehen'],
  '网格':['Mesh','メッシュ','Сетка','Gitter'],
  '角色部位':['Part','部位','Часть','Körperteil'],
  '方向':['Side','左右','Сторона','Seite'],
  '左':['Left','左','Слева','Links'],
  '右':['Right','右','Справа','Rechts'],
  '双骨弯曲':['Bend with two bones','2本で曲げる','Сгиб на двух костях','Mit zwei Knochen biegen'],
  '交换两端':['Reverse','反転','Обратить','Umkehren'],
  '重置骨轴':['Reset axis','軸をリセット','Сбросить ось','Achse zurücksetzen'],
  '父级':['Parent','親','Родитель','Elternteil'],
  '岛':['Islands','島','Острова','Inseln'],
  '顶点':['Vertices','頂点','Вершины','Scheitelpunkte'],
  '图层':['Layers','レイヤー','Слоёв','Ebenen'],
  '骨骼':['Bones','ボーン','Костей','Knochen'],
  '已跳过全透明图层':['Transparent layers skipped','透明レイヤーを除外','Прозрачные слои пропущены','Transparente Ebenen übersprungen'],
  '需要非透明的可绑定图层':['No eligible opaque layers','有効な不透明レイヤーがありません','Нет подходящих непрозрачных слоёв','Keine geeigneten sichtbaren Ebenen'],
  '图层超过 16777216 像素或缺失图片':['Layer exceeds 16,777,216 pixels or image missing','レイヤーが 16,777,216 画素を超えるか画像がありません','Слой больше 16 777 216 пикселей или нет изображения','Ebene über 16.777.216 Pixel oder fehlendes Bild'],
  '预览失效，请重新打开':['Preview expired. Reopen.','再度開いてください','Предпросмотр устарел. Откройте заново.','Vorschau veraltet. Erneut öffnen.'],
  '骨轴两端不能重合':['Axis endpoints must differ','軸の両端を離してください','Концы оси не должны совпадать','Achsenenden müssen sich unterscheiden'],
  '躯干':['Torso','胴','Корпус','Rumpf'],'骨盆':['Pelvis','骨盤','Таз','Becken'],'头部':['Head','頭','Голова','Kopf'],
  '手臂':['Arm','腕','Рука','Arm'],'上臂':['Upper arm','上腕','Плечо','Oberarm'],'前臂':['Forearm','前腕','Предплечье','Unterarm'],
  '手掌':['Hand','手','Кисть','Hand'],'整腿':['Leg','脚','Нога','Bein'],'大腿':['Thigh','太もも','Бедро','Oberschenkel'],
  '小腿':['Shin','すね','Голень','Unterschenkel'],'脚掌':['Foot','足','Стопа','Fuß'],'发束或飘带':['Hair or ribbon','髪・リボン','Прядь или лента','Haar oder Band'],
  '其他':['Other','その他','Другое','Sonstiges'],
})
const labels=['躯干','骨盆','头部','手臂','上臂','前臂','手掌','整腿','大腿','小腿','脚掌','发束或飘带','其他']
const roleText=role=>tr(labels[roles.indexOf(role)])
function add(parent,tag,cls,text){
  const e=document.createElement(tag)
  if(cls)e.className=cls
  if(text!=null)e.textContent=text
  parent.append(e);return e
}
function action(parent,key,fn){
  const el=add(parent,'button','',tr(key));el.type='button';el.onclick=fn
  return el
}
function checkbox(parent,key,checked,fn){
  const label=add(parent,'label','rr-check')
  const input=add(label,'input')
  input.type='checkbox';input.checked=checked;input.onchange=()=>fn(input.checked)
  add(label,'span','',tr(key));return input
}

function mount(root,plan,apply,note){
  let current=plan.layers[0],preview,point=null
  const shelf=add(root,'div','rr-layers'),head=add(shelf,'div','rr-row')
  add(head,'strong','',tr('选择图层'))
  const rows=new Map()
  const selectAll=enabled=>{for(const item of plan.layers)item.enabled=enabled;refresh()}
  action(head,'全选',()=>selectAll(true))
  action(head,'全不选',()=>selectAll(false))
  const search=add(shelf,'input')
  search.type='search';search.placeholder=tr('搜索图层');search.setAttribute('aria-label',search.placeholder)
  search.oninput=()=>{for(const [item,r] of rows)r.row.hidden=!item.slot.toLowerCase().includes(search.value.trim().toLowerCase())}
  const list=add(shelf,'div','rr-list')
  for(const item of plan.layers){
    const row=add(list,'div','rr-layer')
    const check=add(row,'input');check.type='checkbox';check.setAttribute('aria-label',item.slot)
    check.onchange=()=>{item.enabled=check.checked;refresh()}
    const choose=add(row,'button')
    choose.type='button';choose.dataset.roleLayer=item.slot
    choose.onclick=()=>{current=item;refresh()}
    add(choose,'span','',item.slot)
    const summary=add(choose,'small')
    rows.set(item,{row,check,summary,choose})
  }
  checkbox(shelf,'组内连接关节',true,v=>{plan.link=v;refresh()})
  const panel=add(root,'div','rr-inspector')
  const titleRow=add(panel,'div','rr-row')
  const name=add(titleRow,'strong')
  const grid=checkbox(titleRow,'网格',true,draw)
  const canvas=add(panel,'canvas')
  canvas.width=880;canvas.height=540
  const stats=add(panel,'div','rr-row')
  add(stats,'span','',tr('拖动圆点修正骨轴'))
  const geometry=add(stats,'small')
  const settings=add(panel,'div','rr-row')
  const makeSelect=(key,values)=>{
    const l=add(settings,'label')
    add(l,'span','',tr(key))
    const select=add(l,'select')
    for(const [id,text] of values)select.add(new Option(text,id))
    return select
  }
  const role=makeSelect('角色部位',roles.map(n=>[n,roleText(n)]))
  const side=makeSelect('方向',[['L',tr('左')],['R',tr('右')]])
  role.dataset.roleControl='part';side.dataset.roleControl='side'
  role.onchange=side.onchange=()=>{
    current.role=role.value;current.side=side.value;current.inferred=false
    suggestAxis(current);refresh()
  }
  const bend=checkbox(settings,'双骨弯曲',false,v=>{current.bend=v;refresh()})
  const options=add(panel,'div','rr-row')
  const parent=add(options,'span')
  action(options,'交换两端',()=>{[current.start,current.end]=[current.end,current.start];draw()})
  action(options,'重置骨轴',()=>{const b=current.bend;suggestAxis(current);current.bend=b;draw()})
  add(panel,'p','',tr('按名称与分组推测部位，左右缺失时参考横向位置。请检查带点的图层。'))
  const statsLine=add(root,'div','rr-summary')
  function refresh(){
    let count=0,joints=0
    for(const [item,r] of rows){
      r.check.checked=item.enabled
      r.choose.setAttribute('aria-pressed',item===current)
      r.summary.textContent=[item.inferred?'●':'',roleText(item.role),sided(item.role)?tr(item.side==='L'?'左':'右'):''].filter(Boolean).join(' ')
      r.summary.classList.toggle('rr-unconfirmed',item.inferred)
      if(item.enabled){count++;joints+=item.bend?2:1}
    }
    apply.disabled=!count
    name.textContent=current.slot
    geometry.textContent=tr('岛')+' '+current.mask.islands+' · '+tr('顶点')+' '+current.mask.vertices.length
    role.value=current.role;side.value=current.side;side.disabled=!sided(current.role)
    bend.checked=current.bend
    parent.textContent=tr('父级')+' · '+(roleParent(plan,current)?.slot||current.group)
    statsLine.textContent=tr('图层')+' '+count+' / '+rows.size+'    ·    '+tr('骨骼')+' +'+joints+
      (plan.skipped.length?'    ·    '+tr('已跳过全透明图层')+' '+plan.skipped.length:'')
    note.textContent=''
    draw()
  }
  function draw(){
    const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height
    const {mask:m,att:a}=current
    const scale=Math.min((w-80)/a.width,(h-80)/a.height)
    const width=a.width*scale,height=a.height*scale,x=(w-width)/2,y=(h-height)/2
    const screen=([u,v])=>[x+u*width/m.w,y+v*height/m.h]
    preview={screen,x,y,width,height}
    g.clearRect(0,0,w,h)
    g.drawImage(current.image.image,x,y,width,height)
    if(grid.checked){
      g.strokeStyle='#9ce8ff80';g.lineWidth=1.3;g.beginPath()
      for(let i=0;i<m.triangles.length;i+=3){
        for(let j=0;j<3;j++)g[j?'lineTo':'moveTo'](...screen(m.vertices[m.triangles[i+j]]))
        g.closePath()
      }
      g.stroke()
      g.beginPath()
      for(let i=0;i<m.hull;i++)g[i?'lineTo':'moveTo'](...screen(m.vertices[i]))
      g.closePath();g.strokeStyle='#69e1f5';g.lineWidth=3;g.stroke()
    }
    const start=screen(current.start),end=screen(current.end)
    const middle=[(start[0]+end[0])/2,(start[1]+end[1])/2]
    function segment(a,b){
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]),length=Math.hypot(b[0]-a[0],b[1]-a[1])
      g.save();g.translate(...a);g.rotate(angle)
      g.beginPath();g.arc(0,0,15,Math.PI/2,Math.PI*1.5)
      g.lineTo(length,0);g.closePath()
      g.fillStyle='#ffce70ed';g.strokeStyle='#241d33';g.lineWidth=3;g.fill();g.stroke()
      g.restore()
    }
    if(current.bend){segment(start,middle);segment(middle,end)}else segment(start,end)
    for(const p of [start,end]){
      g.beginPath();g.arc(...p,11,0,Math.PI*2)
      g.lineWidth=4;g.strokeStyle='#241d33';g.fillStyle=p===start?'#fff8cb':'#ff985d';g.fill();g.stroke()
    }
  }
  const position=e=>{
    const r=canvas.getBoundingClientRect()
    return [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height]
  }
  canvas.onpointerdown=e=>{
    if(e.button)return
    const [x,y]=position(e)
    let best=32
    for(const pt of [current.start,current.end]){
      const [a,b]=preview.screen(pt),d=Math.hypot(a-x,b-y)
      if(d<best){best=d;point=pt}
    }
    if(point)canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove=e=>{
    if(!point||!canvas.hasPointerCapture(e.pointerId))return
    const [x,y]=position(e),m=current.mask
    point[0]=Math.max(0,Math.min(m.w,(x-preview.x)/preview.width*m.w))
    point[1]=Math.max(0,Math.min(m.h,(y-preview.y)/preview.height*m.h))
    draw()
  }
  canvas.onlostpointercapture=()=>point=null
  refresh()
}

export async function showRoleRig({state,modal,t,panels}){
  let plan,closed=false
  const dlg=modal({title:tr('部位与轮廓绑骨'),width:890,closeOnBackdrop:false,onClose:()=>closed=true,
    html:'<div class="rr-root"></div><div role="status" class="rr-status"></div>',
    actions:[{label:t('取消')},{label:t('生成骨骼与权重'),keep:true,action:()=>{
      if(!plan||closed)return
      try{
        const result=applyRolePlan(state,plan)
        dlg.close()
        panels.renderAll()
        state.emit('toast',{text:t('已绑定 {n} 个图层，生成 {b} 根骨骼',{n:result.layers,b:result.bones})})
      }catch(e){
        note.textContent=e.message.includes('Axis too short')?tr('骨轴两端不能重合'):e.message==='Stale preview'?tr('预览失效，请重新打开'):e.message
      }
    }}]})
  const root=dlg.root.querySelector('.rr-root')
  const apply=dlg.root.querySelector('.modal-foot button:last-child')
  apply.disabled=true;apply.classList.add('primary')
  const note=dlg.root.querySelector('.rr-status')
  note.textContent=tr('识别图层中')+'…'
  try{
    await new Promise(resolve=>setTimeout(resolve,0))
    plan=await previewRolePlan(state,{cancelled:()=>closed||!root.isConnected,
      onProgress:n=>note.textContent=tr('识别图层中')+' '+n})
    if(closed||!root.isConnected)return
    if(!plan.layers.length){
      note.textContent=plan.skipped.length?tr('需要非透明的可绑定图层'):t('请先导入分层 PSD 或独立图片，关闭网格纵向翻转。')
      return
    }
    mount(root,plan,apply,note)
  }catch(e){note.textContent=e.message.startsWith('Layer exceeds')?tr('图层超过 16777216 像素或缺失图片'):e.message}
}
