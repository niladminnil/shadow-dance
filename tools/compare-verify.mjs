// Offline consistency checks for a recorded multi-round measurement. This
// verifies evidence, not machine performance. To benchmark hardware run
// compare-webgl.mjs and compare-project-load.mjs on the reviewed checkouts.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const file=process.argv[2] || new URL('../docs/rd/compare-083.json',import.meta.url)
const {rounds,medians,engineSources,paired,large}=JSON.parse(await readFile(file,'utf8'))
const ids=['shadow','rigby','bone','openbone','spine42']
const reference=rounds[0].runs[0]
const walk=reference.scene.diffs.find(row=>row.clip==='walk').images[0]
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,'Mismatched numeric result')
function profile(run) {
  assert.equal(run.browser,reference.browser)
  assert.equal(run.scene.gpu,reference.scene.gpu)
  assert.deepEqual(run.scene.cam,{x:0,y:132,zoom:3})
  assert.equal(run.rows.length,6)
  assert.ok(run.rows.every(row=>/3D/i.test(row.busiestEngine)))
  assert.ok(run.warmup>=60 && run.timing.frames>0)
  close(run.timing.fps,1000*run.timing.frames/run.timing.ms)
}
assert.equal(rounds.length,3)
assert.equal(rounds[0].sha256,'0c3af190f97a8c099000d30b49d6cf1e4793e6b122185608d8f7a2388178021a')
let frameCount=0,imageCount=0
for(const [i,round] of rounds.entries()) {
  for(const key of ['sha256','atlas','image','node'])assert.equal(round[key],rounds[0][key])
  assert.equal(round.reverse,i===1)
  assert.deepEqual(round.runs.map(r=>r.engine),i===1?[...ids].reverse():ids)
  for(const run of round.runs) {
    profile(run)
    frameCount+=run.timing.frames
    const first=rounds[0].runs.find(r=>r.engine===run.engine)
    for(const key of ['sourceHash','captures','scene'])assert.deepEqual(run[key],first[key])
    assert.equal(run.captures.length,3)
    const {timing,summary}=run
    close(summary.fps,timing.fps)
    close(summary.p95ms,timing.p95ms)
    close(summary.solveP50us,timing.cpuMedianUs)
    close(summary.cpuMsPerFrame,run.cpuMs/timing.frames)
    close(summary.gpuActivePercent,run.rows.reduce((v,row)=>v+row.busiestPercent,0)/6)
    for(const key of ['private','workingSet','dedicated','shared'])
      close(summary[key+'PeakMiB'],Math.max(...run.rows.map(row=>row[key+'Bytes']))/1048576)
    assert.deepEqual(run.scene.diffs.map(c=>c.frames),[145,139,73])
    for(const clip of run.scene.diffs) {
      assert.ok(clip.minMarginPx>=8)
      if(run.engine==='spine42')assert.ok(clip.translation<1e-4 && clip.axis<1e-5)
      const ref=reference.scene.diffs.find(c=>c.clip===clip.clip)
      assert.deepEqual(clip.images.map(c=>c.i),[0,24,Math.floor(clip.frames/2)])
      for(const [index,img] of clip.images.entries()) {
        assert.ok(img.active>=100000)
        assert.equal(img.reference,ref.images[index].reference)
        assert.equal(img.pixels===0,img.peak<=2)
        if(run.engine==='shadow')assert.equal(img.reference,img.actual)
        imageCount++
      }
    }
  }
}
for(const id of ids) {
  const all=rounds.map(round=>{
    const {summary,timing}=round.runs.find(r=>r.engine===id)
    return {...summary,p50ms:timing.p50ms,callbackP95ms:timing.callbackP95ms,solveP95us:timing.cpuP95Us}
  })
  assert.deepEqual(medians[id],Object.fromEntries(Object.keys(all[0]).map(k=>[k,all.map(r=>r[k]).sort((a,b)=>a-b)[1]])))
}
assert.deepEqual(paired.order,['base1','latest1','latest2','base2','base3','latest3'])
for(const key of paired.order) {
  const run=paired.runs[key]
  profile(run)
  assert.deepEqual(run.sources,key.startsWith('base')?engineSources:paired.runs.latest1.sources)
  assert.equal(run.scene.rgbaSHA256,walk.reference)
  assert.equal(run.scene.activeFirstFrame,walk.active)
}
assert.deepEqual(large.map(r=>r.engine),ids)
for(const row of large) {
  assert.equal(row.sha256,'11bf4352570bcd141c6591c7e6256df89d7b10544651383bf250b29cd5439f5f')
  assert.equal(row.input.count,119119)
  assert.ok(row.input.maxAxis<.0001 && row.input.maxPosition<.0001)
  if(row.engine!=='spine42')assert.deepEqual(row.reopened,row.input)
  for(const [key,samples] of Object.entries(row.samples)) {
    assert.equal(samples.length,6)
    close(row.medians[key],samples.slice(1).sort((a,b)=>a-b)[2])
  }
}
console.log('PASS offline five-way evidence:',frameCount,'timed frames,',imageCount,'RGBA comparisons, six paired runs and five large fixture loads')
