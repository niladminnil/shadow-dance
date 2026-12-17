// Compare like-for-like serialization only, including validation. No rendering or disk I/O in measured span.
import {readFileSync, existsSync} from 'node:fs'
import {serializeDoc, normalizeDoc} from '../src/core/spine.js'
import {parseSkel} from '../src/core/skel.js'

const writer = new URL('../src/core/skel-write.js',import.meta.url)
const skel = existsSync(writer) ? await import(writer) : null
const runs = 201, warmup = 40
function measure(encode) {
  const elapsed = []
  let result
  for(let i=-warmup;i<runs;i++) {
    const start = performance.now()
    result = encode()
    if(i>=0) elapsed.push(performance.now()-start)
  }
  elapsed.sort((a,b)=>a-b)
  return {bytes: result.byteLength ?? Buffer.byteLength(result), p50ms:+elapsed[100].toFixed(4), p95ms:+elapsed[190].toFixed(4)}
}
const cases = []
for (const id of ['paper-robot','tide-lantern']) {
  const doc = normalizeDoc(JSON.parse(readFileSync(new URL('../samples/'+id+'/'+id+'.json',import.meta.url))))
  const json = measure(()=>JSON.stringify(serializeDoc(doc,{version:'4.2.0',strict:true})))
  let binary = null
  if(skel) {
    const encoded = skel.exportSkel(doc)
    if(parseSkel(encoded).version!=='4.2.0') throw Error('Invalid version')
    binary = measure(()=>skel.exportSkel(doc))
  }
  cases.push({id,bones:doc.bones.length,slots:doc.slots.length,json,binary})
}
console.log(JSON.stringify({node:process.version,runs,warmup,cases},null,2))
