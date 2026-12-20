// Data-only extensions. A parameter can replace a value but cannot introduce
// executable code. Expanded steps are checked by the same workflow allowlist.
export function expandRecipe({extension,params={},expectedHash}) {
  if (extension?.format!=='shadow-dance-recipe' || extension.version!==1 ||
      !extension.name || !Array.isArray(extension.commands)) throw Error('Unsupported recipe')
  const definitions=extension.parameters??{}
  const values=new Map()
  for(const name of Object.keys(params)) if (!Object.hasOwn(definitions,name)) throw Error('Unknown parameter '+name)
  for(const [key,def] of Object.entries(definitions)) {
    const v=Object.hasOwn(params,key)?params[key]:def.default
    if(!['number','boolean','string'].includes(def.type) || typeof v!==def.type ||
        (def.type==='number' && (!Number.isFinite(v) || v<def.min || v>def.max)) ||
        (def.type==='string' && !v.trim())) throw Error('Invalid recipe parameter '+key)
    values.set(key,v)
  }
  function fill(value) {
    if(Array.isArray(value)) return value.map(fill)
    if(!value || typeof value!=='object') return value
    if(Object.hasOwn(value,'$param')) {
      if(!values.has(value.$param)) throw Error('Missing parameter '+value.$param)
      return values.get(value.$param)
    }
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,fill(v)]))
  }
  return {expectedHash,adjust:fill(extension.adjust),commands:fill(extension.commands),checks:fill(extension.checks),alternatives:fill(extension.alternatives)}
}
