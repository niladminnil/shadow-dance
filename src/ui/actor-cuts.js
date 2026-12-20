import {segmentIssue} from '../core/segments.js'
import {sceneLength} from '../core/composition.js'
import {el,row,field,button,values} from './studio-form.js'
import {createTranslator} from '../i18n/index.js'

export const cutText=createTranslator({
  '角色片段':['Actor clips','役者クリップ','Клипы персонажей','Figurenclips'],
  '复制镜头':['Duplicate shot','ショットを複製','Копировать план','Einstellung duplizieren'],
  '片段覆盖节点默认动作，空白处隐藏角色。两段交叠自动过渡。':['Clips override the default motion. Gaps hide the actor. Overlaps dissolve.','空白で非表示、重なるとクロスフェード。','Паузы скрывают персонажа, перекрытие даёт переход.','Lücken blenden die Figur aus, Überlappungen erzeugen Übergänge.'],
  '先移除片段再更换角色或类型':['Remove clips before changing actor or type','先にクリップを削除してください','Сначала удалите клипы','Zuerst Clips entfernen'],
  '请检查时长、嵌套或三段重叠':['Check duration, nested or triple overlap','長さ、入れ子、三重の重なりを確認','Проверьте длину, вложения и перекрытия','Länge, Verschachtelung und Überlappungen prüfen'],
  '保存片段':['Save clip','クリップを保存','Сохранить клип','Clip speichern'],
  '移除片段':['Remove clip','クリップを削除','Удалить клип','Clip entfernen'],
})

export function actorCuts(ctx,shot,index) {
  const {body,edit,data,change,refresh}=ctx
  const actors=shot.nodes.filter(n=>n.kind==='actor')
  if(!actors.length)return
  const area=el(body,'div',null,'sd-cuts')
  el(area,'h4',cutText('角色片段'))
  el(area,'p',cutText('片段覆盖节点默认动作，空白处隐藏角色。两段交叠自动过渡。'))
  const base=sceneLength(data.shots.slice(0,index))
  const focus=actors.find(n=>n.name===edit.actor)||actors[0]
  for(const n of actors){
    const lane=el(area,'div',null,'sd-cut-lane')
    const select=cut=>refresh({shot:index,actor:n.name,cut})
    const label=button(lane,n.name,()=>select(),n===focus?'sd-primary':'')
    label.title=n.name
    const strip=el(lane,'div')
    for(const [i,item] of (n.segments||[]).entries()){
      const b=button(strip,item.clip,()=>select(i),focus===n&&edit.cut===i?'sd-primary':'')
      b.title=item.clip+' · '+item.start+' – '+(item.start+item.length)+' s'
      b.style.left=100*item.start/shot.duration+'%'
      b.style.width=100*item.length/shot.duration+'%'
      b.style.top=i%2?'22px':'0'
    }
    button(lane,'＋',()=>select())
  }
  const source=focus.source?data.cast?.find(c=>c.name===focus.source):null
  if(focus.source&&!source)return
  const model=source?JSON.parse(source.json).doc:ctx.doc
  const clips=Object.keys(model.animations)
  if(!clips.length)return
  const current=focus.segments||[],item=current[edit.cut],end=current.at(-1)
  const start=item?.start??(end?Math.min(shot.duration,end.start+end.length):0)
  if(item)ctx.time=base+start
  const line=row(area)
  const fields={
    clip:field(line,'动作',item?.clip||focus.clip||clips[0],clips),
    start:field(line,'▶ s',start,{min:0,max:shot.duration}),
    length:field(line,'时长 / s',item?.length??Math.max(.01,shot.duration-start),{min:.001}),
    offset:field(line,'时间偏移 / s',item?.offset??0,{min:0}),
    speed:field(line,'播放倍率',item?.speed??1,{min:.001}),
    loop:field(line,'循环',item?.loop??true)
  }
  const commit=next=>{
    const list=current.filter(c=>c!==item)
    if(next)list.push(next)
    list.sort((a,b)=>a.start-b.start)
    const issue=segmentIssue(list,shot.duration,model)
    if(issue)throw Error(cutText('请检查时长、嵌套或三段重叠')+' · '+issue.code)
    change(cutText('角色片段'),()=>{
      if(list.length)focus.segments=list
      else delete focus.segments
    },{shot:index,actor:focus.name,cut:next?list.indexOf(next):undefined})
  }
  button(line,cutText('保存片段'),()=>commit(values(fields)),'sd-primary')
  if(item)button(line,cutText('移除片段'),()=>commit(null),'sd-remove')
}
