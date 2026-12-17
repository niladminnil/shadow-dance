// No installs or downloads. Each adapter runs in a separate child process.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {realpathSync} from 'node:fs'
import {resolve} from 'node:path'

const args=process.argv.slice(2)
if(args.length!==4) throw Error('Usage: node tools/compare-suite.mjs <rigby2d> <Bone-2D> <open-bone> <spine-core-4.2/dist>')
const roots={shadow:resolve(import.meta.dirname,'..')}
for(const [i,name] of ['rigby','bone','openbone','spine42'].entries()) roots[name]=realpathSync(args[i])
const rows={}
for(const [clip,frames] of Object.entries({idle:145,walk:73,wave:139,weighted:61})){
  const mesh=clip==='weighted'
  const script=resolve(import.meta.dirname,mesh?'compare-weighted.mjs':'compare-pose.mjs')
  const hash=mesh?'0e7bf768f57816458f07201a5f25c58453c1c02fa52e7010208eb3cf9f6263eb':'0c3af190f97a8c099000d30b49d6cf1e4793e6b122185608d8f7a2388178021a'
  rows[clip]=[]
  for(const [engine,dir] of Object.entries(roots)){
    const raw=execFileSync(process.execPath,['--expose-gc','--experimental-transform-types',script,engine,dir,clip],
      {encoding:'utf8',windowsHide:true,timeout:120000,stdio:['ignore','pipe','inherit']})
    const row=JSON.parse(raw)
    const label=engine+' / '+clip
    assert.equal(row.engine,engine,label)
    assert.equal(row.sha256,hash,label+' fixture changed')
    assert.equal(row.frames,frames,label)
    if(mesh){
      assert.equal(row.coordinates,366,label)
      assert.ok(Number.isFinite(row.maxAbsolute)&&row.maxAbsolute<1e-4,label)
    }else{
      assert.equal(row.clip,clip,label)
      assert.equal(row.bones,21,label)
      for(const key of ['maxTranslation','maxAxis','p50us','p95us','loadMedianMs','rssMiB','cpuMs'])
        assert.ok(Number.isFinite(row[key])&&row[key]>=0,label+' '+key)
      // Compare the editor to the reference runtime. Peer curve differences are measurements.
      if(engine==='spine42') assert.ok(row.maxTranslation<1e-4&&row.maxAxis<1e-5,label+' pose mismatch')
    }
    rows[clip].push(row)
  }
}
console.log(JSON.stringify(rows,null,2))
