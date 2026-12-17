// Needs the isolated test_all headless server and a matching allowed output root.
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {appRoot,makeTestOutput} from './animcli_test_env.mjs'
import {unzip} from '../src/core/zip.js'
import {parseSkel} from '../src/core/skel.js'
import {diffPng} from './pngdiff.mjs'
const target=makeTestOutput('binary-output')
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[path.join(appRoot,'cli/animcli.mjs'),...args],{encoding:'utf8',windowsHide:true}))
const name='paper-robot'
const out=file=>path.join(target,file)
const render=file=>cli('render','frame','--anim','walk','--time','0.37','--out',out(file))
cli('project','open',path.join(appRoot,'samples',name,name+'.json'))
render('before.png')
for (const version of ['4.2.0','4.3.13']) {
  cli('project','open',path.join(appRoot,'samples',name,name+'.json'))
  const raw=out('output-'+version+'.skel')
  const dry=cli('project','export-skel','--version',version.slice(0,3),'--out',raw,'--dry-run')
  assert.ok(dry.result.bytes>0 && !fs.existsSync(raw))
  assert.equal(dry.result.report.adapter,'spine-skel')
  cli('project','export-skel','--version',version.slice(0,3),'--out',raw)
  const bytes=fs.readFileSync(raw)
  assert.equal(parseSkel(bytes).version,version)
  const pack=out('output-'+version+'.zip')
  const exported=cli('project','export-skel','--version',version.slice(0,3),'--out',pack)
  assert.equal(exported.result.report.adapter,'spine-skel')
  const files=await unzip(new Uint8Array(fs.readFileSync(pack)))
  let skel
  for(const [file,content] of Object.entries(files)) {
    assert.equal(file,path.basename(file))
    if (file.endsWith('.skel')) {
      skel=out(file)
      assert.deepEqual(Buffer.from(content),bytes)
    }
    fs.writeFileSync(out(file),content)
  }
  assert.ok(skel && Object.keys(files).some(f=>f.endsWith('.atlas')))
  cli('project','open',skel)
  render('after.png')
  const diff=diffPng(out('before.png'),out('after.png'),{tolerance:2})
  assert.ok(diff.ratio<.001,JSON.stringify(diff))
  console.log('PASS SKEL',version,'CLI dry run, raw, ZIP, reload and WebGL comparison',diff.diff,'/',diff.total)
}
