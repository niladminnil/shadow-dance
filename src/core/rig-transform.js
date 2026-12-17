// The normalized editor stores maps keyed by source/destination names. JSON
// utility in Unity needs homogeneous records, so flatten while retaining order.
const names=['rotate','x','y','scaleX','scaleY','shearY']
const setupNames=['rotateMix','translateMix','translateMixY','scaleMix','scaleMixY','shearMix']
export const transformMix=c=>setupNames.map(k=>c[k])

export function liveTransform(c) {
  const d=c.data
  if (d.skin || !c.target || !c.bones.length || c.bones.length!==d.bones?.length) return false
  if (!d.properties) return !d.local && !d.relative
  // The editor retains the authored rotation reference on unmapped root bones.
  // A world-space root map requires a separate applied-rotation cache.
  if (!d.localTarget && c.bones.some(b=>!b.parent)) return false
  return Object.entries(d.properties).every(([source,rule])=>names.includes(source) &&
    Object.keys(rule?.to||{}).every(dest=>names.includes(dest)))
}

export function transformRecord(c) {
  const d=c.data, rules=[]
  for (const [input,r] of Object.entries(d.properties||{})) {
    for (const [field,dest] of Object.entries(r?.to||{})) if (dest) {
      rules.push({source:names.indexOf(input),dest:names.indexOf(field),zero:r.offset??0,
        offset:dest.offset??0,scale:dest.scale??1,max:dest.max??1})
    }
  }
  return {name:c.name,bones:c.bones.map(b=>b.index),target:c.target.index,mapped:!!d.properties,
    localSource:!!d.localSource,localTarget:!!d.localTarget,additive:!!d.additive,clamp:!!d.clamp,rules,
    bias:[c.offsetRotation,c.offsetX,c.offsetY,c.offsetScaleX,c.offsetScaleY,c.offsetShearY]}
}

export function transformTracks(anim,transforms,add) {
  for (const c of transforms) {
    const keys=anim.transform?.[c.name]
    if (!Array.isArray(keys) || !keys.length) continue
    const modern=keys.some(k=>k.curveAbsolute || k.mixX!=null || k.mixRotate!=null || k.mixScaleX!=null)
    const slots=modern?[0,1,2,3,4,5]:[0,1,1,2,2,3]
    const fields=modern ? [
      k=>k.mixRotate??k.rotateMix??1,k=>k.mixX??k.translateMix??1,k=>k.mixY??k.mixX??k.translateMix??1,
      k=>k.mixScaleX??k.scaleMix??1,k=>k.mixScaleY??k.mixScaleX??k.scaleMix??1,k=>k.mixShearY??k.shearMix??1,
    ] : [k=>k.rotateMix??1,k=>k.translateMix??1,k=>k.scaleMix??1,k=>k.shearMix??1]
    slots.forEach((slot,i)=>add(c.channel+i,keys,slot,fields[slot]))
  }
}
