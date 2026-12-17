// Opt in only with a locally reviewed Bone-2D checkout. No third party runtime is shipped.
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {serializeDoc,normalizeDoc} from '../src/core/spine.js'
import {parseSkel} from '../src/core/skel.js'
if (!process.argv[2]) throw Error('node tools/skel-bone-compare.mjs <trusted Bone-2D checkout after npm ci>')
const root=resolve(process.argv[2])
const {createServer}=await import(pathToFileURL(join(root,'node_modules/vite/dist/node/index.js')))
const vite=await createServer({root,configFile:false,envFile:false,logLevel:'silent',
  resolve:{alias:{'@':join(root,'src')}},server:{middlewareMode:true,hmr:false,watch:null}})
try {
  const load=path=>vite.ssrLoadModule('/src/core/'+path+'.ts')
  const {importSpineJson}=await load('import/spineJson')
  const {exportSpineBinary}=await load('export/spineBinary')
  for(const id of ['paper-robot','tide-lantern']) {
    const raw=JSON.parse(readFileSync(new URL('../samples/'+id+'/'+id+'.json',import.meta.url)))
    const doc=normalizeDoc(raw)
    const data=serializeDoc(doc,{version:'4.2.0',strict:true})
    const {project,warnings}=importSpineJson(data,id)
    const times=[]
    let bytes
    for(let i=-40;i<201;i++) {
      const start=performance.now()
      bytes=exportSpineBinary(project.skeleton)
      if(i>=0) times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    const parsed=parseSkel(bytes)
    const describe=d=>[d.bones.length,d.slots.length,Object.keys(d.animations).sort()]
    console.log(JSON.stringify({id,input:describe(doc),readback:describe(parsed.doc),version:parsed.version,
      warnings,bytes:bytes.byteLength,p50ms:+times[100].toFixed(4),p95ms:+times[190].toFixed(4)}))
  }
} finally {
  await vite.close()
}
