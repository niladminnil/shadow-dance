// Run against a staged Windows portable release, including redirected stdout.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
if (process.platform!=='win32') { console.log('跳过：需要 Windows x64'); process.exit(0) }
const exe=resolve(process.argv[2] || 'dist/animcli.exe')
const work=await mkdtemp(join(tmpdir(),'shadow cli-'))
const env={...process.env,TEMP:work,TMP:work,OSSA_RUNTIME_DIR:work,ANIMCLI_TOKEN_DIR:join(work,'instances')}
for (const key of ['ANIMCLI_TOKEN_FILE','ANIMCLI_APP_ROOT','ANIMCLI_START_REPLY']) delete env[key]
const out=join(work,'输出')
await mkdir(out)
let delayed=false
function run(...args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
    let timer,stdout='',stderr=''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data',s=>stdout+=s)
    child.stderr.on('data',s=>stderr+=s)
    child.once('error',reject)
    child.once('exit',()=>{
      timer=setTimeout(()=>{
        delayed=true
        child.stdout.destroy()
        child.stderr.destroy()
      },2000)
    })
    child.once('close',code=>{
      clearTimeout(timer)
      if (code) reject(new Error(args[0]+' '+code+' '+stderr.slice(0,260)))
      else resolve(stdout)
    })
  })
}
assert.ok((await run('--help','--lang','zh-CN')).includes('animcli'))
const started=JSON.parse(await run('server','start','--allow-write',out))
assert.ok(started.root.startsWith(work) && started.tokenFile.startsWith(work))
env.ANIMCLI_TOKEN_FILE=started.tokenFile
try {
  assert.equal(JSON.parse(await run('server','status')).pid,started.pid)
  assert.equal(JSON.parse(await run('health')).ok,true)
  assert.equal(delayed,false,'server inherited stdout or stderr of the launcher')
} finally {
  assert.equal(JSON.parse(await run('server','stop')).stopped,true)
}
console.log('PASS Windows CLI help, isolated start, captured stdout EOF, health and shutdown')
