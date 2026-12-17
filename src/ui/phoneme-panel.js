import {el,row,button,field,read} from './studio-form.js'
import {createTranslator} from '../i18n/index.js'
import {maxCueBytes,parseCues,suggestedMouth,timedMouthKeys} from '../core/phoneme-track.js'

const t=createTranslator({
  '圆唇':['Rounded','丸い口','Округлённые','Rund'],
  '音素与嘴型时间表':['Phoneme and mouth cues','音素と口形のタイミング','Тайминг фонем и рта','Phoneme und Mundformen'],
  '读取源文件秒数，自动扣除裁切入点。未选文件时按响度生成。':['Use original audio seconds. Trim is applied automatically. No file uses volume.','音源の秒数からトリム量を引きます。ファイルなしは音量で生成。','Время от начала файла с учётом обрезки. Без разметки используется громкость.','Sekunden ab Dateianfang, Zuschnitt wird berücksichtigt. Ohne Datei gilt die Lautstärke.'],
  '清空时间表':['Clear cues','時間表を消去','Убрать разметку','Zeitmarken löschen'],
  '逐音素修正':['Edit assignments','音素ごとの修正','Настроить фонемы','Zuordnungen anpassen'],
  '音素':['Cues','音素','Фонемы','Phoneme'],
  '切换帧':['Keys','キー','Ключи','Keys'],
  '尚未匹配全部嘴型':['Assign each mouth shape','口形をすべて割り当ててください','Назначьте все формы рта','Alle Mundformen zuordnen'],
  '请先保存改动的音轨':['Save track changes first','先にトラックを保存してください','Сначала сохраните дорожку','Spuränderungen zuerst speichern'],
  '超出 4 MiB':['Over 4 MiB','4 MiB 超過','Больше 4 МиБ','Größer als 4 MiB'],
  '超出音频裁切区间':['Outside the trimmed audio','トリム範囲外','За границами обрезки','Außerhalb des Audioausschnitts'],
  '时间表无效':['Invalid cue file','タイミングが無効です','Неверная разметка','Ungültige Zeitmarken'],
})

export function mouthPanel(ctx,box,source,attachments,controls,unchanged){
  const rounded=field(row(box),t('圆唇'),'', ['',...attachments])
  const wrap=el(box,'details')
  el(wrap,'summary',t('音素与嘴型时间表')+' · JSON / TextGrid / TSV').style.cursor='pointer'
  el(wrap,'p',t('读取源文件秒数，自动扣除裁切入点。未选文件时按响度生成。'))
  const picker=row(wrap)
  const input=el(picker,'input')
  input.type='file';input.accept='.json,.TextGrid,.txt,.tsv';input.dataset.mouth='cues'
  input.setAttribute('aria-label',t('音素与嘴型时间表'))
  input.style.maxWidth='100%'
  let cues,version=0,invalid=false,pending=false,visible=[]
  const mapped=new Map()
  const base=()=>Object.fromEntries(Object.entries({...controls,rounded}).map(([k,v])=>[k,read(v)]))
  const assignments=()=>Object.fromEntries([...mapped].filter(([,v])=>v.value).map(([k,v])=>[k,v.value]))
  const clear=button(picker,t('清空时间表'),()=>{input.value='';reset()})
  const note=el(wrap,'p')
  note.setAttribute('aria-live','polite')
  const manual=el(wrap,'details')
  el(manual,'summary',t('逐音素修正')).style.cursor='pointer'
  const labels=el(manual,'div')
  manual.hidden=true
  function reset(){
    version++;pending=invalid=false;note.textContent='';ctx.status.textContent='';cues=null;visible=[]
    mapped.clear();labels.replaceChildren();manual.hidden=true;clear.disabled=true
  }
  reset()
  function options(){
    if(!unchanged())throw Error(t('请先保存改动的音轨'))
    if(invalid||pending)throw Error(t('时间表无效'))
    if(cues&&!visible.length)throw Error(t('超出音频裁切区间'))
    const result=base()
    if(cues){
      for(const [label,v] of mapped)if(!v.value&&!suggestedMouth(cues.format,label,result))
        throw Error(t('尚未匹配全部嘴型')+' · '+label)
      result.cues=cues;result.mapping=assignments()
    }
    return result
  }
  function update(){
    if(!cues)return
    let missing=false
    const defaults=base()
    for(const [label,v] of mapped){
      const suggestion=suggestedMouth(cues.format,label,defaults)
      if(!suggestion&&!v.value)missing=true
      v.options[0].textContent=suggestion?'◇ '+suggestion:'—'
    }
    if(missing)manual.open=true
    try{
      const keys=timedMouthKeys(cues,source,options())
      note.textContent=t('音素')+' '+visible.length+' · '+t('切换帧')+' '+keys.length
      note.style.color='var(--accent2)'
    }catch(e){note.textContent=e.message;note.style.color='var(--danger)'}
  }
  for(const item of [...Object.values(controls),rounded])item.addEventListener('change',update)
  input.onchange=async()=>{
    reset()
    const file=input.files?.[0]
    if(!file)return
    const token=version
    pending=true;clear.disabled=false
    try{
      if(file.size>maxCueBytes)throw Error(t('超出 4 MiB'))
      const text=await file.text()
      if(version!==token||!input.isConnected)return
      cues=parseCues(text)
      visible=cues.phonemes.filter(cue=>cue.end>source.trim&&cue.start<source.trim+source.length)
      const unique=[...new Set(visible.map(c=>c.value))]
      let r
      unique.forEach((label,i)=>{
        if(i%3===0)r=row(labels)
        const v=field(r,'','',['',...attachments])
        v.parentElement.querySelector('span').textContent=label
        v.dataset.phone=label
        mapped.set(label,v)
        v.onchange=update
      })
      manual.hidden=!unique.length
      pending=false
      update()
    }catch(e){
      if(token!==version)return
      pending=false;invalid=true
      note.textContent=t('时间表无效')+' · '+e.message;note.style.color='var(--danger)'
    }
  }
  ctx.paintMouth=(g,y,height,scale)=>{
    if(!cues||!visible.length||height<20)return
    const h=Math.min(52,Math.max(20,height*.25)),bottom=y+height
    const shift=source.start-source.trim,local=ctx.time-shift
    g.save();g.textBaseline='middle'
    g.font='12px sans-serif'
    let label=''
    for(const [i,c] of visible.entries()){
      const start=Math.max(c.start,source.trim),end=Math.min(c.end,source.trim+source.length)
      const x=10+(start+shift)*scale,width=(end-start)*scale
      const hit=local>=start&&local<end
      g.fillStyle=hit?'#eead67':i%2?'#183438':'#385c6b'
      g.fillRect(x,bottom-h,width,h)
      g.fillStyle=hit?'#192134':'#fff'
      if(width>=14)g.fillText(c.value,x+2,bottom-h/2,width-4)
      if(hit)label=c.value+' → '+(mapped.get(c.value)?.value||suggestedMouth(cues.format,c.value,base())||'—')
    }
    if(label){g.textAlign='right';g.fillStyle='white';g.fillText(label,g.canvas.width-8,10,310)}
    g.restore()
  }
  return options
}
