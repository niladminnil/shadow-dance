import {deliveryIssues,repairIssue,repairPlan} from '../core/delivery.js'
import {el,button,row,field} from './studio-form.js'
import {createTranslator} from '../i18n/index.js'

export const tr=createTranslator({
  '交付诊断':['Delivery checks','出力チェック','Проверка экспорта','Exportprüfung'],
  '仅骨架数据与纹理':['Rig data and textures only','リグデータとテクスチャのみ','Только данные и текстуры','Nur Rig-Daten und Texturen'],
  '目标':['Target','対象','Цель','Ziel'],
  '工程':['Project','プロジェクト','Проект','Projekt'],
  '限幅':['Clamp','範囲に収める','Ограничить','Begrenzen'],
  '重新链接':['Relink','再リンク','Перепривязать','Neu verknüpfen'],
  '迁移轨道':['Move track','トラックを移動','Перенести дорожку','Spur verschieben'],
  '仅可修复':['Fixable only','修復のみ','Устранимые','Nur reparierbare'],
  '导出清单':['Save report','一覧を保存','Сохранить отчёт','Bericht speichern'],
  '当前帧':['Current frame','現在のフレーム','Текущий кадр','Aktueller Frame'],
  '评审与版本对照':['Review & compare','レビューと比較','Рецензия и сравнение','Prüfen und vergleichen'],
  '选择旧版本':['Open previous version','旧版を選択','Открыть старую версию','Alte Version laden'],
  '批注':['Note','注釈','Заметка','Anmerkung'],
  '已处理':['Resolved','解決済み','Решено','Erledigt'],
  '待处理':['Open','未解決','Открыто','Offen'],
  '导入批注':['Import notes','注釈を読み込む','Импорт заметок','Anmerkungen laden'],
  '新建批注':['Add note','注釈を追加','Добавить заметку','Anmerkung hinzufügen'],
  '共享操作历史':['Shared editing history','共有編集履歴','Общая история правок','Gemeinsame Historie'],
})

export function downloadJSON(data,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
export function openDelivery({state:s,modal,t}) {
  const {root,close}=modal({title:tr('交付诊断'),width:820,html:'<div class="sd-delivery"></div>'})
  const panel=root.querySelector('.sd-delivery'),bar=row(panel)
  const target=field(bar,tr('目标'),'4.2.0',[['',tr('工程')],...['3.8','4.0','4.1','4.2','4.3'].map(n=>[n+'.0','Spine '+n])])
  const q=field(bar,'⌕',''),fixable=field(bar,tr('仅可修复'),false)
  q.type='search'
  const info=el(panel,'p'),list=el(panel,'div',null,'sd-report')
  let issues,revision
  button(bar,tr('导出清单'),()=>downloadJSON({version:target.value,revision,issues},'delivery.json'))
  const update=()=>{
    revision=s.revision
    issues=deliveryIssues(s.doc,s.assets,target.value)
    render()
  }
  function render(){
    list.replaceChildren()
    for (const x of issues){
      if(!JSON.stringify(x).toLowerCase().includes(q.value.trim().toLowerCase()))continue
      const plan=repairPlan(s,x)
      const can=plan&&(!plan.choices||plan.choices.length)
      if(fixable.checked&&!can)continue
      const block=el(list,'div'),line=row(block)
      el(line,'strong',({error:'✕ ',warning:'⚠ ',loss:'− ',conversion:'≈ '})[x.level]+x.code)
      const slot=x.slot??(x.group==='slots'?x.name:null),bone=x.bone??(x.group==='bones'?x.name:null)
      if(s.skel.slotByName.has(slot)||s.skel.boneByName.has(bone)||Object.hasOwn(s.doc.animations,x.animation)){
        button(line,t('定位到对象'),()=>{
          close()
          if(Object.hasOwn(s.doc.animations,x.animation))s.setAnim(x.animation)
          if(Number.isFinite(x.time))s.setTime(x.time)
          if(s.skel.slotByName.has(slot))s.selectSlot(slot)
          else if(s.skel.boneByName.has(bone))s.selectBone(bone)
        })
      }
      if(can){
        const choice=plan.choices?field(line,'→','',[['','—'],...plan.choices]):null
        const apply=button(line,tr(plan.label),()=>{
          try{repairIssue(s,x,choice?.value,revision);update()}catch(e){info.textContent=e.message}
        },'sd-primary')
        if(choice){apply.disabled=true;choice.onchange=()=>apply.disabled=!choice.value}
      }
      const {level,code,message,...detail}=x
      el(block,'div',[...Object.entries(detail).map(([k,v])=>k+' = '+v),message].filter(Boolean).join(' · '))
    }
    info.textContent=list.childElementCount+' / '+issues.length+'     ✕ '+issues.filter(x=>x.level==='error').length+'     − '+issues.filter(x=>x.level==='loss').length
  }
  target.onchange=update
  fixable.onchange=q.oninput=render
  update()
}
