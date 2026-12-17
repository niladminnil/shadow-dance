import { boneSkin } from './bone-display.js'

const format='shadow-dance.bone-skin'
export const maxBoneSkins=48
export const maxSkinName=32

export function skinName(value) {
  if(typeof value!=='string')return ''
  const clean=value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim()
  return Array.from(clean).slice(0,maxSkinName).join('')
}

// Never silently overwrite an existing skin on import or duplication.
export function freeSkinName(items,name) {
  const base=skinName(name)
  let candidate=base
  for(let i=2;items.some(p=>p.name===candidate);i++){
    const suffix=' ('+i+')'
    candidate=Array.from(base).slice(0,maxSkinName-suffix.length).join('')+suffix
  }
  return candidate
}

function entry(item) {
  const name=skinName(item?.name)
  if(!name || !item.skin || typeof item.skin!=='object')return null
  const skin=boneSkin(item.skin)
  // Reject corrupt or incompatible files instead of silently loading defaults.
  for(const [key,value] of Object.entries(skin)){
    if(key==='outline' && !Object.hasOwn(item.skin,key))continue
    const input=item.skin[key]
    if((typeof input==='string'?input.toLowerCase():input)!==value)return null
  }
  return {name,skin}
}

export function readBoneSkins(raw) {
  const items=[]
  if(typeof raw!=='string' || raw.length>32768)return items
  try {
    const parsed=JSON.parse(raw)
    if(!Array.isArray(parsed))return items
    for(const item of parsed.slice(0,maxBoneSkins)){
      const valid=entry(item)
      if(valid && !items.some(other=>other.name===valid.name))items.push(valid)
    }
  }catch{ /* Unreadable local preferences do not prevent editor startup. */ }
  return items
}

export function readBoneSkinFile(raw) {
  if(typeof raw!=='string' || raw.length>8192)return null
  try{
    const parsed=JSON.parse(raw)
    return parsed?.format===format && parsed.version===1?entry(parsed):null
  }catch{return null}
}

export function boneSkinFile(name,display) {
  return JSON.stringify({format,version:1,name:skinName(name),skin:boneSkin(display)},null,2)
}
