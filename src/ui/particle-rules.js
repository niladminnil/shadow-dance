import { channels, ruleLimit, waveforms } from '../core/studio-rules.js'
import { el, row, field, button, slider, moveItem } from './studio-form.js'
import { ruleText as t } from './rule-labels.js'

const outputs={size:'大小 ×',opacity:'透明度 ×',angle:'旋转 °',x:'X +',y:'Y +',r:'R ×',g:'G ×',b:'B ×'}
const shapes={linear:'线性',smooth:'缓入缓出',wave:'正弦波',pulse:'开关',triangle:'三角波'}
const defaults={size:[.5,1.5],opacity:[0,1],angle:[-45,45],x:[-20,20],y:[-20,20]}
const sourceId=r=>r.source==='input'?'i:'+r.input:r.source

export function particleRules(ctx,draft,group,fields,changed) {
  const {controller,data}=ctx
  const inputs=data.inputs||[]
  const root=group(t('粒子规则'),!!draft.rules?.length)
  root.classList.add('sd-fx-rules')
  el(root,'p',t('按规则顺序叠加。预览滑块只用于试调，不改动参数。'))
  const content=el(root,'div')
  const rules=draft.rules||[]
  const overrides=new Set()
  function commit() {
    if(rules.length)draft.rules=rules
    else delete draft.rules
    changed()
    render()
  }
  function render() {
    for(const key of Object.keys(fields))if(key.startsWith('rule:'))delete fields[key]
    for(const name of overrides)if(!rules.some(r=>r.source==='input' && r.input===name)){
      delete controller.inputs[name]
      overrides.delete(name)
    }
    content.replaceChildren()
    const preview=new Set()
    for (const [i,rule] of rules.entries()) {
      const item=el(content,'div',null,'sd-rule-item')
      const line=row(item)
      el(line,'strong','#'+(i+1),'sd-name')
      for(const [symbol,delta]of [['↑',-1],['↓',1]]) {
        button(line,symbol,()=>{moveItem(rules,i,delta);commit()}).disabled=!rules[i+delta]
      }
      button(line,t('删除'),()=>{rules.splice(i,1);commit()},'sd-remove')
      const sources=[['age',t('生命进度')],['time',t('周期时间')],['seed',t('随机常量')],
        ...inputs.map(p=>['i:'+p.name,t('参数')+' · '+p.name])]
      const missing=rule.source==='input' && !inputs.some(p=>p.name===rule.input)
      if(missing)sources.push([sourceId(rule),'⚠ '+rule.input])
      const src=field(row(item),t('来源'),sourceId(rule),sources)
      src.dataset.rule='source'
      fields['rule:'+i+':source']=src
      if(missing)src.setCustomValidity(t('缺失参数，请更换来源。'))
      src.onchange=()=>{
        delete rule.input
        delete rule.frequency
        if(src.value.startsWith('i:')){
          rule.source='input'
          rule.input=src.value.slice(2)
        }else rule.source=src.value
        if(rule.source==='time')rule.frequency=1
        commit()
      }
      if(rule.source==='input')preview.add(rule.input)
      const target=field(row(item),t('作用通道'),rule.target,Object.keys(channels).map(id=>[id,t(outputs[id])]))
      target.dataset.rule='target'
      target.onchange=()=>{
        rule.target=target.value
        const [low,high]=defaults[rule.target]||[0,1]
        Object.assign(rule,{low,high})
        commit()
      }
      const map=row(item)
      const curve=field(map,t('映射'),rule.curve,waveforms.map(id=>[id,t(shapes[id])]))
      curve.dataset.rule='curve'
      curve.onchange=()=>{rule.curve=curve.value;changed()}
      const number=(parent,key,label,[min,max])=>{
        const f=field(parent,t(label),rule[key],{min,max})
        fields['rule:'+i+':'+key]=f
        f.dataset.rule=key
        f.required=true
        f.oninput=()=>{if(f.checkValidity())rule[key]=f.valueAsNumber;changed()}
      }
      if(rule.source==='time')number(map,'frequency','频率 Hz',[.01,60])
      const limits=row(item)
      number(limits,'low','起值',channels[rule.target])
      number(limits,'high','终值',channels[rule.target])
    }
    for(const name of preview) {
      const p=inputs.find(p=>p.name===name)
      if(!p)continue
      const f=slider(content,t('仅预览')+' · '+name,p.min,p.max,controller.inputs[name]??p.value,v=>{
        controller.set(name,v)
        overrides.add(name)
      })
      f.dataset.rule='preview'
    }
    const actions=row(content)
    for(const [label,op] of [
      ['添加规则',{source:'age',target:'size',curve:'smooth',low:1,high:.2}],
      ['闪烁',{source:'time',frequency:2,target:'opacity',curve:'wave',low:.15,high:1}],
      ['浮动',{source:'time',frequency:.5,target:'y',curve:'wave',low:-16,high:16}],
    ]){
      const add=button(actions,t(label),()=>{rules.push(op);commit()})
      add.dataset.rule='add-'+op.target
      add.disabled=rules.length>=ruleLimit
    }
  }
  render()
}
