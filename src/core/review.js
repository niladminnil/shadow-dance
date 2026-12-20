import { animationDuration } from './spine.js'

export const reviewFormat = 'shadow-dance-review'
export const reviewVersion = 1
export const reviewLimit = 500
export const noteLength = 1000

export function reviewNotes(doc) {
  const review = doc.__editor?.review
  if (!review) return []
  if (review.version !== reviewVersion || !Array.isArray(review.notes)) throw Error('Review version')
  return review.notes
}

export function frameRate(doc,animation) {
  const fps = doc.animations[animation]?.dst?.fps ?? doc.skeleton?.fps ?? 30
  return Number.isFinite(fps) && fps > 0 ? fps : 30
}

export function lastFrame(doc,animation) {
  return Math.ceil(animationDuration(doc.animations[animation],true)*frameRate(doc,animation)-1e-8)
}

export function frameTime(doc,animation,frame) {
  return Math.min(animationDuration(doc.animations[animation],true),frame/frameRate(doc,animation))
}

export function validNote(doc,{animation,frame,bone,text,detached}) {
  return !detached && typeof animation==='string' && Object.hasOwn(doc.animations,animation) &&
    Number.isInteger(frame) && frame>=0 && frame<=lastFrame(doc,animation) &&
    (bone===null || typeof bone==='string' && doc.bones.some(b=>b.name===bone)) &&
    typeof text==='string' && text.trim().length>0 && text.length<=noteLength
}

// A content fingerprint binds the reply to a saved revision, not an identity.
// Exclude notes, timestamps, the playhead and the user's camera. Include artwork.
export async function reviewFingerprint(payload) {
  const {doc,assets,editor,name,view} = payload
  const clean={...doc,__editor:{...doc.__editor}}
  delete clean.__editor.review
  const bytes=new TextEncoder().encode(JSON.stringify([name,clean,assets,editor,view.meshFlipV]))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}

// Import is append-only. Validate the whole batch before creating any history.
export function returnedNotes(doc,response,fingerprint) {
  if (response?.format!==reviewFormat || response.version!==reviewVersion ||
    !fingerprint || fingerprint!==response.fingerprint || !Array.isArray(response.notes) ||
    !response.notes.length || response.notes.length>reviewLimit) return null
  const signature = n => JSON.stringify([n.animation,n.frame,n.bone,n.text.trim()])
  const known = new Set(reviewNotes(doc).map(signature))
  const results=[]
  for (const n of response.notes) {
    if (!n || !validNote(doc,n)) return null
    const id=signature(n)
    if (!known.has(id)) {
      const {animation,frame,bone,text}=n
      results.push({animation,frame,bone,text:text.trim(),resolved:false})
      known.add(id)
    }
  }
  return results
}

export function diffTracks(before,after,animation) {
  function tracks(s) {
    return new Map(s.timelineRows({allBones:true,animation}).filter(r=>r.keys).map(r=>
      [JSON.stringify([r.kind,r.name,r.track,r.skinName]),r.keys]))
  }
  const a=tracks(before), b=tracks(after), diff=[]
  for (const id of new Set([...a.keys(),...b.keys()])) {
    if (JSON.stringify(a.get(id))===JSON.stringify(b.get(id))) continue
    diff.push({name:JSON.parse(id).filter(Boolean).join(' / '),before:a.get(id)?.length || 0,after:b.get(id)?.length || 0})
  }
  return diff
}
