// Bone channels are read from an unconstrained clip. A slider never seeks the
// playing clip, recurses into another solver, or fires the source's events.
const axes=['x','y','rotation','scaleX','scaleY','shearX','shearY']
const channels={translate:[0,1],translatex:[0],translatey:[1],rotate:[2],
  scale:[3,4],scalex:[3],scaley:[4],shear:[5,6],shearx:[5],sheary:[6]}
const properties={x:0,y:1,rotate:2,scaleX:3,scaleY:4,shearY:6}
const keyed=x=>Array.isArray(x)?x.length>0:x&&typeof x==='object'&&Object.values(x).some(keyed)

export function sliderIssue(sk){
  for(const c of sk.sliders){
    const d=c.data,source=sk.animations[d.animation]
    if(d.skin||!source||!sk.animNames.includes(d.animation))return '皮肤限定或无源动作的滑块'
    if(d.bone&&(!c.target||!Object.hasOwn(properties,d.property)))return '滑块目标或驱动属性无效'
    if(['slots','drawOrder','drawOrderFolder','deform','attachments'].some(k=>keyed(source[k])))
      return '滑块源动作包含插槽、变形或绘制顺序'
    if(sk.doc.studio?.drivers?.length)return '带输入驱动的滑块源动作'
    for(const tracks of Object.values(source.bones||{})){
      const seen=new Set()
      for(const [track,keys] of Object.entries(tracks)){
        if(!keys?.length)continue
        if(!Object.hasOwn(channels,track))return '非标准滑块通道'
        for(const i of channels[track]){
          if(seen.has(i))return '滑块同一通道存在多条轨道'
          seen.add(i)
        }
      }
    }
  }
}

export function sliderRecord(sk,c,godot=false){
  const d=c.data,clip=sk.animNames.indexOf(d.animation)
  const record={name:c.name,clip,target:c.target?.index??-1,field:properties[d.property]??0,
    local:!!d.local,additive:!!d.additive,loop:!!d.loop,from:d.from??0,to:d.to??0,scale:d.scale??1}
  if(godot){
    // Godot stores all seven channels together. Gate each axis separately until
    // its first key, preserving unrelated channels and additive setup values.
    record.driven=[]
    for(const [name,tracks] of Object.entries(sk.animations[d.animation].bones||{})){
      const bone=sk.boneByName.get(name)
      if(!bone)continue
      const fields=[]
      for(const [kind,keys] of Object.entries(tracks))if(keys?.length)
        for(const axis of channels[kind])fields.push([axis,keys[0].time??0,bone.setup[axes[axis]]])
      if(fields.length)record.driven.push({bone:bone.index,fields})
    }
  }
  return record
}

export const sliderData=String.raw`
    [Serializable] public class Slider {
        public string name;
        public int clip,target,field,channel;
        public bool local,additive,loop;
        public double from,to,scale;
    }
`
export const sliderSource=String.raw`
        double SliderInput(Slider s) {
            if (s.target<0) return pose[s.channel];
            if (s.local) return local[s.target*7+s.field];
            var w=world[s.target];
            switch (s.field) {
                case 0: return w.x;
                case 1: return w.y;
                case 2: return Heading(s.target);
                case 3: return Hypot(w.a,w.c);
                case 4: return Hypot(w.b,w.d);
                default: return Short(Math.Atan2(w.d,w.b)/Rad-Heading(s.target)-90);
            }
        }
        void SolveSlider(Slider s) {
            double alpha=Clamp(pose[s.channel+1],0,1);
            if (alpha<=0) return;
            var source=rig.clips[s.clip];
            double time=SliderInput(s);
            if (s.target>=0) time=(time-s.from)*s.scale+s.to;
            if (s.loop && source.duration>0) {
                time%=source.duration;
                if (time<0) time+=source.duration;
            } else time=Clamp(time,0,source.duration);
            int last=-1;
            foreach (var track in source.tracks) {
                int id=track.index;
                if (id>=local.Length) continue;
                var keys=track.keys;
                int i=Locate(keys,time);
                if (i<0) continue;
                double end=i+1<keys.Length ? Sample(keys[i],keys[i+1].time,keys[i+1].value,time) : keys[i].value;
                local[id]+=alpha*(end-(s.additive ? rig.setup[id] : local[id]));
                if (id/7!=last) {
                    if (last>=0) UpdateBranch(last);
                    last=id/7;
                }
            }
            if (last>=0) UpdateBranch(last);
        }
`
export const godotSlider=String.raw`
func _slider_input(rec: Dictionary) -> float:
    var id := int(rec.target)
    var field := int(rec.field)
    if rec.local: return _local[id][field]
    var m := _frames[id]
    match field:
        0: return m.origin.x
        1: return m.origin.y
        2: return _rotation(id)
        3: return m.x.length()
        4: return m.y.length()
    return _short(rad_to_deg(m.y.angle())-_rotation(id)-90)

func _slide(rec: Dictionary, params: Array) -> void:
    var alpha := clampf(params[1],0,1)
    if alpha<=0: return
    var clip := int(rec.clip)
    var source: Dictionary = data.skins[skin_index].animations[clip]
    var duration: float = data.clips[clip].duration
    var moment: float = params[0] if rec.target<0 else (_slider_input(rec)-rec.from)*rec.scale+rec.to
    moment=fposmod(moment,duration) if rec.loop and duration>0 else clampf(moment,0,duration)
    for channel in rec.driven:
        var id := int(channel.bone)
        var sample := _values(data.tracks[int(source.bones[id])],moment,7)
        var changed := false
        for field in channel.fields:
            if moment<field[1]: continue
            var axis := int(field[0])
            var start: float = _local[id][axis]
            _local[id][axis]=start+alpha*(sample[axis]-(field[2] if rec.additive else start))
            changed=true
        if changed: _branch(id)
`
