// Pack guard data only. Never turn an unknown guard into an unconditional
// edge, including when an unsupported predicate belongs to an OR group.
export function transitionPlan(doc,warnings){
  const inputs=doc.studio?.inputs||[],edges=[]
  const valid=c=>c&&typeof c.input==='string'&&c.input.length&&inputs.some(i=>i.name===c.input)
    &&['>','>=','<','<=','=','!='].includes(c.op)&&Number.isFinite(c.threshold)
  for(const edge of doc.studio?.transitions||[]){
    const extra=edge?.conditions??[]
    if(!edge||!Object.hasOwn(doc.animations,edge.from)||!Object.hasOwn(doc.animations,edge.to)||
        edge.from===edge.to||!Array.isArray(extra)||extra.length>4||!extra.every(valid)||
        (edge.input&&!valid(edge))||!['all','any'].includes(edge.match??'all')||
        ![edge.hold??0,edge.exit??0,edge.fade??0].every(x=>Number.isFinite(x)&&x>=0)||edge.hold>3600){
      warnings.add('动作转换 '+(edge?.from??'?')+' → '+(edge?.to??'?')+' 条件无效或输入缺失，已禁用。')
      continue
    }
    edges.push({...edge,input:edge.input??'',conditions:extra,match:edge.match??'all',hold:edge.hold??0,exit:edge.exit??0,fade:edge.fade??0})
  }
  return edges
}

export function unityTransitions(doc,rig,warnings){
  const edges=transitionPlan(doc,warnings)
  if(!edges.length)return
  rig.inputs=(doc.studio.inputs||[]).map(i=>{
    const channel=rig.setup.length
    rig.setup.push(i.value??0)
    return {name:i.name,channel,min:i.min,max:i.max}
  })
  rig.transitions=edges.map(e=>({
    from:e.from,to:e.to,any:e.match==='any',hold:e.hold,exit:e.exit,fade:e.fade,
    guards:(e.input?[e,...e.conditions]:e.conditions).map(c=>({
      input:rig.inputs.findIndex(i=>i.name===c.input),op:c.op,threshold:c.threshold
    }))
  }))
  warnings.add('自动动作转换默认关闭。SetInput 用于转换条件，Unity 骨骼驱动仍使用导出时的结果。')
}

export const transitionData=String.raw`
    [Serializable] public class ControlInput {
        public string name;
        public int channel;
        public double min,max;
    }
    [Serializable] public class Predicate {
        public int input;
        public string op;
        public double threshold;
    }
    [Serializable] public class Transition {
        public string from,to;
        public bool any;
        public double hold,exit,fade;
        public Predicate[] guards;
    }
`
export const transitionSource=String.raw`
        public bool AutoTransitions;
        readonly double[] held;
        readonly Dictionary<string,double> liveInputs=new Dictionary<string,double>();
        public bool SetInput(string name,double value) {
            if (rig.inputs==null || Double.IsInfinity(value) || Double.IsNaN(value)) return false;
            foreach (var input in rig.inputs) if (input.name==name) {
                liveInputs[name]=Clamp(value,input.min,input.max);
                return true;
            }
            return false;
        }
        public void ClearInputs() { liveInputs.Clear(); }
        void ClearHolds() {
            if (held!=null) Array.Clear(held,0,held.Length);
        }
        bool Test(Predicate condition) {
            if (condition.input<0 || condition.input>=rig.inputs.Length) return false;
            var input=rig.inputs[condition.input];
            double value;
            if (!liveInputs.TryGetValue(input.name,out value)) value=Clamp(pose[input.channel],input.min,input.max);
            double limit=condition.threshold;
            switch (condition.op) {
                case ">=": return value>=limit;
                case "<=": return value<=limit;
                case ">": return value>limit;
                case "<": return value<limit;
                case "=": return Math.Abs(value-limit)<1e-6;
                case "!=": return Math.Abs(value-limit)>=1e-6;
                default: return false;
            }
        }
        void CheckTransitions(double dt) {
            if (held==null) return;
            if (!AutoTransitions || elapsed<fade) {ClearHolds();return;}
            for (int i=0;i<held.Length;i++) {
                var edge=rig.transitions[i];
                if (edge.from!=Current.name || edge.to==Current.name) continue;
                bool ok=!edge.any || edge.guards.Length==0;
                foreach (var condition in edge.guards) if (Test(condition)==edge.any) {ok=edge.any;break;}
                if (!ok) {held[i]=0;continue;}
                held[i]=Math.Min(edge.hold,held[i]+dt);
                if (held[i]+1e-9<edge.hold || elapsed<edge.exit) continue;
                Play(edge.to,true,edge.fade);
                return;
            }
        }
`

export const transitionGodot=String.raw`
var _holds := {}

func _passes(condition: Dictionary) -> bool:
    var label: String = condition.get("input","")
    var value = _inputs.get(label)
    if value==null:
        for index in data.inputs.size():
            if data.inputs[index].name==label:
                value=_value(data.skins[skin_index].animations[_clip],elapsed,index)
                break
    if value==null or not condition.has("threshold"): return false
    return _test(value,condition.get("op",""),condition.threshold)

func _guard(edge: Dictionary) -> bool:
    var extra: Array = edge.get("conditions",[])
    if extra.size()>4 or not edge.get("match","all") in ["all","any"]: return false
    var any_match: bool = edge.get("match","all")=="any"
    var primary: bool = not edge.get("input","").is_empty()
    if not primary and extra.is_empty(): return true
    if primary and _passes(edge)==any_match: return any_match
    for c in extra:
        if _passes(c)==any_match: return any_match
    return not any_match

func _transition(dt: float) -> void:
    for index in data.transitions.size():
        var edge: Dictionary = data.transitions[index]
        if edge.from!=current.name or edge.to==current.name: continue
        if not _guard(edge):
            _holds.erase(index)
            continue
        var hold: float = edge.get("hold",0)
        if hold>0:
            _holds[index]=minf(hold,_holds.get(index,0.0)+dt)
            if _holds[index]+1e-9<hold: continue
        if _age<edge.get("exit",0): continue
        if play(edge.to,true,edge.get("fade",0)): return
`
