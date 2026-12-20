import { el,row,field,read,button,table,slider,values,nameOf,setItem,moveItem } from './studio-form.js'
import { guardEditor, stateGraph } from './state-rules.js'
import { describeGuard } from '../core/studio-rules.js'
import { retargetStudio,setValueKey } from '../core/controller.js'
import { sampleMulti } from '../core/skeleton.js'

function writeKey(tracks,name,time,value) {
  if (!Number.isFinite(value)) throw new Error('请检查数值')
  setValueKey(tracks,name,time,value)
}
const limits={min:0,max:1}
export function parameters(ctx) {
  const {doc,body:p,bones,clips,data,s,change,edit,controller,tools}=ctx
  const inputs=data.inputs||[], drivers=data.drivers||[], anim=doc.animations[s.animName]
  const input=inputs[edit.input], driver=drivers[edit.driver]
  el(p,'h3',input?'修改参数':'新建参数')
  let box=row(p)
  const name=field(box,'名称',input?.name || 'control'+(inputs.length+1))
  const min=field(box,'最小',input?.min ?? 0), max=field(box,'最大',input?.max ?? 1)
  const value=field(box,'默认值',input?.value ?? 0)
  const listener=field(row(p),'交互监听',input?.listener || '',[['','无'],['pointerX','指针 X'],['pointerY','指针 Y'],['pressed','按下 / 松开']])
  button(row(p),'保存参数',()=>{
    const entry={name:nameOf(name),min:read(min),max:read(max),value:read(value),listener:read(listener)}
    if (entry.min>=entry.max || entry.value<entry.min || entry.value>entry.max) throw new Error('默认值需在有效区间内')
    if (inputs.some(i=>i!==input && i.name===entry.name)) throw new Error('参数名重复')
    change('参数',d=>{
      if (input && input.name!==entry.name) retargetStudio(doc,'input',input.name,entry.name)
      setItem(d.inputs ||= [],edit.input,entry)
    })
  },'sd-primary')
  table(p,'参数',inputs,i=>i.name+'   ['+i.min+', '+i.max+'] · '+i.value,(i,k)=>{
    if (confirm('删除参数、关联驱动、关键帧和状态转换？')) change('删除参数',()=>{
      retargetStudio(doc,'input',i.name,null)
      inputs.splice(k,1)
    })
  },(_,k)=>ctx.refresh({input:k}))
  if (inputs.length) {
    el(tools,'h4','预览输入 · 写帧后保存到当前动作')
    for (const i of inputs) {
      const v=sampleMulti(anim?.studioInputs?.[i.name],s.time,['value'],[i.value])[0]
      const control=slider(tools,i.name,i.min,i.max,v,v=>controller.set(i.name,v))
      if (anim) button(control.parentNode,'写帧',()=>change('参数关键帧',()=>{
        writeKey(anim.studioInputs ||= {},i.name,s.time,+control.value)
      }))
    }
  }
  el(p,'h4',driver?'编辑驱动':'新建驱动')
  el(p,'p','输入可以是参数或源骨骼的局部旋转角。纠形动作会叠加其末帧相对初始姿态的骨骼和网格偏移。')
  box=row(p)
  const source=field(box,'输入',driver?.source?'b:'+driver.source:driver?.input?'i:'+driver.input:undefined,[
    ...inputs.map(i=>['i:'+i.name,'参数 · '+i.name]), ...bones.map(n=>['b:'+n,'骨骼 · '+n])])
  const from=field(box,'起点',driver?.from ?? 0), to=field(box,'终点',driver?.to ?? 1)
  function sync() {
    const input=inputs.find(i=>'i:'+i.name===source.value)
    from.value=input?.min ?? 0
    to.value=input?.max ?? 90
  }
  if (!driver) sync()
  source.onchange=sync
  box=row(p)
  const type=field(box,'输出',driver?.clip?'clip':driver?.field||'rotation',['rotation','x','y','scaleX','scaleY','shearX','shearY',['clip','纠形动作']])
  const target=field(box,'骨骼',driver?.target||s.sel.bone,bones)
  const clip=field(box,'动作',driver?.clip,clips)
  const toggle=()=>{target.parentNode.style.display=type.value==='clip'?'none':''; clip.parentNode.style.display=type.value==='clip'?'':'none'}
  type.onchange=()=>{toggle();high.value=type.value==='clip'?1:30}
  toggle()
  box=row(p)
  const low=field(box,'起始偏移 / 权重',driver?.low ?? 0), high=field(box,'结束偏移 / 权重',driver?.high ?? 30)
  button(row(p),'保存驱动',()=>{
    const entry={from:read(from),to:read(to),low:read(low),high:read(high)}
    if (!source.value || entry.from===entry.to) throw new Error('请输入非零区间')
    entry[source.value.startsWith('i:')?'input':'source']=source.value.slice(2)
    if (type.value==='clip') entry.clip=nameOf(clip)
    else {entry.target=nameOf(target);entry.field=read(type)}
    change('驱动',d=>setItem(d.drivers ||= [],edit.driver,entry))
  },'sd-primary')
  table(p,'驱动',drivers,d=>(d.input||d.source)+' → '+(d.clip||d.target+'.'+d.field)+' · '+d.low+' … '+d.high,(_,k)=>change('删除驱动',()=>drivers.splice(k,1)),(_,k)=>ctx.refresh({driver:k}))
}

export function transitions(ctx) {
  const {body:p,data,clips,edit,controller,tools,change}=ctx
  const inputs=data.inputs||[], edges=data.transitions||[], old=edges[edit.edge]
  el(p,'h3',old?'编辑转换':'新建转换')
  el(p,'p','动作作为状态。按列表顺序检查条件，满足第一条后切换。拖动右侧滑块或在预览画面移动指针测试。')
  let r=row(p)
  const fields={from:field(r,'从',old?.from||controller.name,clips),to:field(r,'到',old?.to||clips.find(n=>n!==controller.name),clips)}
  r=row(p)
  fields.input=field(r,'条件',old?.input,[...inputs.map(i=>i.name),['','只看时间']])
  fields.op=field(r,'比较',old?.op,['>=','>','<=','<','=','!='])
  fields.threshold=field(r,'阈值',old?.threshold ?? .5)
  r=row(p)
  fields.exit=field(r,'最短停留 / s',old?.exit ?? 0,{min:0})
  fields.fade=field(r,'渐变 / s',old?.fade ?? .2,{min:0})
  const extra=guardEditor(p,old,inputs)
  button(row(p),'保存转换',()=>{
    const e={...values(fields),...extra()}
    if (!e.from || !e.to || e.from===e.to) throw new Error('请选择两个不同动作')
    change('状态转换',d=>setItem(d.transitions ||= [],edit.edge,e))
  },'sd-primary')
  const update=stateGraph(ctx,edges,fields)
  table(p,'转换优先级',edges,(e,i)=>(i+1)+' · '+e.from+' → '+e.to+'  ·  '+describeGuard(e)+'  ·  '+(e.exit||0)+' / '+(e.fade||0)+' s',
    (_,i)=>change('移除转换',()=>edges.splice(i,1)),(_,i)=>ctx.refresh({edge:i}),(i,d)=>change('调整优先级',()=>moveItem(edges,i,d)))
  const links=edges.map(e=>{
    const item=el(p,'div',e.from+'  ──  '+describeGuard(e)+'  ──▶  '+e.to,'sd-link')
    const progress=e.hold?el(item,'progress'):null
    if(progress){progress.max=e.hold;progress.value=0}
    return {item,progress}
  })
  ctx.onFrame=()=>{
    update()
    links.forEach(({item,progress},i)=>{
      item.classList.toggle('on',edges[i].from===controller.name)
      if(progress)progress.value=controller.held.get(edges[i])||0
    })
  }
  for (const input of inputs) slider(tools,input.name,input.min,input.max,input.value,v=>controller.set(input.name,v))
  ctx.cleanup=controller.listen(ctx.canvas)
  ctx.play=true
}

const kinds=['ik','transform','path','physics','slider']
const channels43=['rotate','x','y','scaleX','scaleY','shearY']
export function constraints(ctx) {
  const {body:p,doc,s,bones,change,edit}=ctx
  const all=kinds.flatMap(kind=>(doc[kind]||[]).map(item=>({kind,item}))).sort((a,b)=>(a.item.order||0)-(b.item.order||0))
  const old=all[edit.constraint]?.item, kind=all[edit.constraint]?.kind || edit.kind || 'physics'
  el(p,'h3',old?'编辑约束':'创建约束')
  let r=row(p)
  const mode=field(r,'类型',kind,[['physics','弹簧随动'],['ik','IK'],['transform','变换'],['path','路径'],['slider','Slider · 4.3']])
  mode.disabled=!!old
  mode.onchange=()=>ctx.refresh({kind:mode.value})
  const name=field(r,'名称',old?.name || kind+(all.length+1))
  name.disabled=!!old
  const fields={}
  r=row(p)
  const mappings=[]
  if (kind==='slider') {
    fields.animation=field(r,'驱动动作',old?.animation??ctx.clips.find(n=>n!==s.animName),ctx.clips)
    fields.mix=field(r,'混合',old?.mix??1,limits)
    fields.time=field(r,'时间 / s',old?.time??0)
    r=row(p)
    fields.loop=field(r,'循环',old?.loop??false)
    fields.additive=field(r,'叠加',old?.additive??false)
    fields.local=field(r,'局部坐标',old?.local??true)
    r=row(p)
    fields.bone=field(r,'骨骼',old?.bone??'',[['','手动时间'],...bones])
    fields.property=field(r,'驱动通道',old?.property??'rotate',channels43)
    r=row(p)
    for(const [key,title,value] of [['from','输入偏移',0],['to','输出偏移',0],['scale','倍率',.01]])fields[key]=field(r,title,old?.[key]??value)
    el(p,'p','无骨骼时按时间采样。绑定骨骼后，由通道数值减去输入偏移，再乘倍率、加输出偏移，得到采样时间。')
  } else if (kind==='physics') {
    fields.bone=field(r,'作用骨骼',old?.bone || s.sel.bone,bones)
    el(p,'p','先求解 IK、路径和变换，再按顺序施加随动。播放动作可预览效果。')
    const controls=[
      ['x','位移 X',0],['y','位移 Y',0],['rotate','旋转',1],['scaleX','拉伸',0],['shearX','斜切',0],
      ['inertia','惯性',1,limits],['strength','强度',100,{min:0}],['damping','速度保留',.92,limits],
      ['gravity','重力',2],['wind','风力',0],['mass','质量',1,{min:.01}],['limit','速度上限',5000,{min:0}],
      ['fps','步频',60,{min:1,max:240,step:1}],['mix','混合',1,limits]]
    controls.forEach(([key,label,v,opts],i)=>{
      if (i%3===0) r=row(p)
      fields[key]=field(r,label,old?.[key] ?? v,opts)
    })
  } else {
    const slots=doc.slots.map(i=>i.name)
    fields.target=field(r,kind==='path'?'路径插槽':'目标骨骼',old?.target,kind==='path'?slots:bones)
    const list=el(p,'div')
    const chain=[]
    function appendBone(n) {
      const box=row(list), b=field(box,'受控骨骼',n,bones)
      chain.push(b)
      button(box,'移除',()=>{chain.splice(chain.indexOf(b),1);box.remove()})
    }
    for (const n of old?.bones||[s.sel.bone||bones.at(-1)]) appendBone(n)
    button(row(p),'添加骨骼',()=>appendBone())
    fields.chain=chain
    r=row(p)
    if (kind==='ik') {
      fields.mix=field(r,'混合',old?.mix ?? 1,limits)
      fields.bendPositive=field(r,'正向弯曲',old?.bendPositive!==false)
      fields.softness=field(r,'柔度',old?.softness ?? 0,{min:0})
    } else {
      const blendLimits=kind==='path'?limits:undefined
      fields.mixRotate=field(r,'旋转',old?.mixRotate ?? old?.rotateMix ?? 1,blendLimits)
      fields.mixX=field(r,'平移 X',old?.mixX ?? old?.translateMix ?? 1,blendLimits)
      fields.mixY=field(r,'平移 Y',old?.mixY ?? old?.mixX ?? old?.translateMix ?? 1,blendLimits)
      r=row(p)
      if (kind==='path') {
        fields.position=field(r,'位置',old?.position ?? 0)
        fields.spacing=field(r,'间隔',old?.spacing ?? 0)
        fields.rotateMode=field(r,'旋转模式',old?.rotateMode,['tangent','chain','chainScale'])
      } else {
        fields.mixScaleX=field(r,'缩放 X',old?.mixScaleX ?? old?.scaleMix ?? 0)
        fields.mixScaleY=field(r,'缩放 Y',old?.mixScaleY ?? old?.mixScaleX ?? old?.scaleMix ?? 0)
        fields.mixShearY=field(r,'斜切',old?.mixShearY ?? old?.shearMix ?? 0)
        el(p,'h4','4.3 · 属性映射')
        const opts=row(p)
        for(const [k,title] of [['localSource','局部源'],['localTarget','局部目标'],['clamp','限幅'],['additive','叠加']]) fields[k]=field(opts,title,!!old?.[k])
        const box=el(p,'div')
        function append(source='x',dest='rotate',v={}) {
          const line=row(box)
          const inputs={source:field(line,'源通道',source,channels43),dest:field(line,'目标通道',dest,channels43),
            factor:field(line,'倍率',v.scale??1),bias:field(line,'源偏移',old?.properties?.[source]?.offset??0),
            offset:field(line,'目标偏移',v.offset??0),max:field(line,'目标限值',v.max??1),original:v}
          mappings.push(inputs)
          button(line,'×',()=>{mappings.splice(mappings.indexOf(inputs),1);line.remove()})
        }
        for(const [source,v] of Object.entries(old?.properties||{})) for(const [dest,o] of Object.entries(v.to||{})) append(source,dest,o)
        button(row(p),'＋ 属性映射',()=>append())
      }
    }
  }
  r=row(p)
  const entry=()=>{
    const {chain,...rest}=fields
    const v={...old,...values(rest),name:nameOf(name),order:old?.order ?? all.length}
    if (chain) {
      v.bones=chain.map(read)
      if (!v.target || !v.bones.length || new Set(v.bones).size!==v.bones.length || (kind!=='path' && v.bones.includes(v.target))) throw new Error('请检查目标与受控骨骼')
      if (kind==='ik' && (chain.length>2 || (chain.length===2 && s.skel.boneByName.get(v.bones[1]).parent?.name!==v.bones[0]))) throw new Error('IK 支持单骨或顺序相邻的父子骨')
      if (kind==='path' && !doc.skins.some(skin=>Object.values(skin.attachments?.[v.target]||{}).some(a=>a.type==='path'))) throw new Error('目标插槽没有路径附件')
    }
    if (kind==='physics') delete v.massInverse
    if (kind==='slider') {
      if(!v.animation) throw new Error('请先创建动作')
      if(!v.bone) delete v.bone
    }
    if(kind==='transform' && (mappings.length||old?.properties)){
      v.properties={}
      for(const f of mappings){
        const key=read(f.source),dest=read(f.dest)
        const item=v.properties[key] ||= {...old?.properties?.[key],to:{}}
        if(Object.keys(item.to).length && item.offset!==read(f.bias))throw new Error('同一源通道需使用相同的源偏移')
        item.offset=read(f.bias)
        if(item.to[dest]) throw new Error('通道映射重复')
        item.to[dest]={...f.original,scale:read(f.factor),offset:read(f.offset),max:read(f.max)}
      }
      if(!mappings.length)delete v.properties
    }
    if (!old && all.some(a=>a.item.name===v.name)) throw new Error('约束名重复')
    return v
  }
  button(r,'保存约束',()=>{
    const next=entry()
    change('约束',()=>{
      if (old) {
        if (kind==='physics') delete old.massInverse
        if (kind==='slider') delete old.bone
        if (kind==='transform') delete old.properties
        Object.assign(old,next)
      } else (doc[kind] ||= []).push(next)
    })
  },'sd-primary')
  if (old && ['physics','slider'].includes(kind) && s.animName) {
    const key=field(r,'通道','mix',kind==='slider'?['mix','time']:['mix','wind','gravity','strength','damping','inertia','mass'])
    button(r,'当前帧写帧',()=>{
      const value=read(fields[key.value])
      change('约束关键帧',()=>{
        const dict=doc.animations[s.animName][kind] ||= {}
        if (!Object.hasOwn(dict,old.name)) dict[old.name]={}
        writeKey(dict[old.name],key.value,s.time,value)
      })
    })
  }
  table(p,'求解顺序',all,({kind,item})=>kind+' · '+item.name+' → '+(item.bone||item.animation||item.bones?.join(', ')||''),({kind,item})=>change('删除约束',()=>{
    doc[kind].splice(doc[kind].indexOf(item),1)
    for (const anim of Object.values(doc.animations)) {
      if (anim[kind]) delete anim[kind][item.name]
      if (kind==='path' && anim.paths) delete anim.paths[item.name]
    }
    for (const skin of doc.skins) if (skin[kind]) skin[kind]=skin[kind].filter(n=>n!==item.name)
  }),(_,i)=>ctx.refresh({constraint:i}),(i,d)=>change('调整约束顺序',()=>{
    moveItem(all,i,d)
    all.forEach(({item},k)=>item.order=k)
  }))
}
