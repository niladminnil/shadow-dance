import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import assert from 'node:assert/strict'

// Both WebGL workloads measure the same PID-filtered counters and GPU fence.
export async function profileGPU(page,browser) {
  const cdp=await browser.newBrowserCDPSession()
  const processes=async()=>(await cdp.send('SystemInfo.getProcessInfo')).processInfo
  await page.waitForFunction(()=>window.bench.frames>=60)
  const before=await processes()
  const gpu=before.find(x=>x.type.toLowerCase()==='gpu')
  assert.ok(gpu,'Chromium GPU process not found')
  const warmup=await page.evaluate(()=>window.startBench())
  const {stdout}=await promisify(execFile)('pwsh',['-NoProfile','-NonInteractive','-File',
    join(import.meta.dirname,'windows-gpu-counters.ps1'),'-BrowserIds',before.map(x=>x.id).join(',')],
  {windowsHide:true,timeout:30000})
  const timing=await page.evaluate(()=>window.stopBench())
  const after=await processes()
  const rows=JSON.parse(stdout)
  const processesSeen=before.filter(p=>rows.some(r=>r.measuredPids.includes(p.id)))
  assert.ok(processesSeen.some(p=>p.id===gpu.id),'Browser GPU PID absent from counters')
  for (const p of processesSeen) assert.ok(after.some(q=>q.id===p.id && q.type===p.type),'PID changed during capture')
  assert.ok(timing.frames>0)
  assert.ok(rows.every(r=>r.memoryPids.includes(gpu.id)))
  const stable=before.filter(p=>after.some(q=>q.id===p.id && q.type===p.type) && rows.every(r=>r.memoryPids.includes(p.id)))
  const cpuMs=stable.reduce((n,p)=>n+1000*(after.find(q=>q.id===p.id).cpuTime-p.cpuTime),0)
  return {warmup,timing,
    scope:'Edge CDP process group; busiest engine by adapter; per-process GPU allocations summed',
    cpuMs,cpuPids:stable.map(p=>p.id),
    targets:processesSeen.map(({id,type})=>({id,type})),rows}
}
