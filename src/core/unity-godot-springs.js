import {configureSprings,physicsSupported} from './rig-springs.js'

// Preserve the existing validator for unsupported channels and orphaned skin
// constraints. Compile a runtime activation bit for each exported skin stack.
export function nativePhysicsSupported(sk,doc){
  if(!doc.physics?.some(c=>c.skin))return physicsSupported(sk,doc)
  const scopes=[...sk.skinMembership.values()]
  const physics=doc.physics.map(c=>c.skin&&scopes.some(s=>s.physics.has(c.name))?{...c,skin:false}:c)
  return physicsSupported(sk,{...doc,physics})
}

export function nativeSprings(sk,doc,rig,layers){
  configureSprings(sk,doc,rig)
  if(!rig.physics)return
  const scoped=new Set(doc.physics.filter(c=>c.skin).map(c=>c.name))
  for(const rec of rig.physics)if(scoped.has(rec.name)){
    rec.scoped=true
    rec.enabled=layers.map(names=>names.some(n=>sk.skinMembership.get(n)?.physics.has(rec.name)))
  }
}
