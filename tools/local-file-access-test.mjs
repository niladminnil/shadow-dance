import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { promises as fs } from 'node:fs'
import { get as httpGet } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createFileAccess } from '../src/server/file-access.mjs'

const temporaryRoot = await fs.realpath(os.tmpdir())
const fixture = await fs.mkdtemp(path.join(temporaryRoot, 'ossa-local-file-test-'))
const [app, read, write, outside] = ['app', 'read', 'write', 'outside'].map((name) => path.join(fixture, name))
let server
try {
  await Promise.all([app, read, write, outside].map((dir) => fs.mkdir(dir)))
  const access=await createFileAccess({appRoot:app,writeRoots:[write]})
  // Deterministically interleave a sibling mkdir between a failed realpath
  // and the existence probe, then exercise the real concurrent write path.
  const shared=path.join(write,'concurrent','objects')
  const realpath=fs.realpath
  let interleaved=false
  fs.realpath=async (file,...args)=>{
    if(file===shared && !interleaved){
      interleaved=true
      await fs.mkdir(shared,{recursive:true})
      throw Object.assign(new Error('missing before mkdir'),{code:'ENOENT'})
    }
    return realpath(file,...args)
  }
  try { await access.write(path.join(shared,'00','sample.bin'),'sample') }
  finally { fs.realpath=realpath }
  assert.equal(interleaved,true)
  assert.equal(await fs.readFile(path.join(shared,'00','sample.bin'),'utf8'),'sample')
  await Promise.all(Array.from({length:24},async(_,i)=>{
    const name=path.join(write,'parallel','objects',String(i%4),i+'.bin')
    await access.write(name,'bytes'+i)
    assert.equal(await fs.readFile(name,'utf8'),'bytes'+i)
  }))
  const readFile = path.join(read, 'read.ossa.json')
  const output = path.join(write, 'nested', 'output.ossa.json')
  const external = path.join(outside, 'external.ossa.json')
  await fs.writeFile(path.join(app, 'index.html'), '<!DOCTYPE html><title>OSSA</title>')
  await fs.writeFile(path.join(read, 'reference.html'), '<!DOCTYPE html><title>Reference</title>')
  await fs.writeFile(readFile, '{"name":"read"}')
  await fs.writeFile(external, '{"name":"outside"}')
  await fs.symlink(outside, path.join(write, 'external-assets'), process.platform === 'win32' ? 'junction' : 'dir')
  await fs.symlink(read, path.join(read, 'embedded-assets'), process.platform === 'win32' ? 'junction' : 'dir')

  server = spawn(process.execPath, [
    fileURLToPath(new URL('../serve.mjs', import.meta.url)), app, '0', '--headless',
    '--mount', '/references=' + read, '--write-root', write,
  ], { env: { ...process.env, OSSA_READ_ROOTS: '', OSSA_WRITE_ROOTS: '' }, stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = readline.createInterface({ input: server.stdout })
  const [ready] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) })
  const origin = new URL(ready.match(/http:\/\/127\.0\.0\.1:\d+/)[0]).origin
  const route = (endpoint, file) => endpoint + '?path=' + encodeURIComponent(file)
  const get = (endpoint, options = {}) => fetch(origin + endpoint, { ...options, signal: AbortSignal.timeout(5000) })

  assert.equal((await get('/')).headers.get('set-cookie'), null)
  assert.equal((await get('/api/ls')).status, 401)
  assert.equal((await get(route('/api/read', readFile))).status, 401)
  assert.equal((await get('/api/write', { method: 'POST', body: '{}' })).status, 401)
  assert.equal((await get('/api/convert/info')).status, 401)
  assert.equal((await get('/api/llm/chat', { method: 'POST', body: '{}' })).status, 401)

  const navigationHeaders = await new Promise((resolve, reject) => {
    const request = httpGet(origin, {
      headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      signal: AbortSignal.timeout(5000),
    }, (response) => {
      response.resume()
      resolve(response.headers)
    })
    request.on('error', reject)
  })
  const issued = navigationHeaders['set-cookie']?.[0]
  assert.match(issued, /HttpOnly; SameSite=Strict/)
  assert.equal(navigationHeaders['access-control-allow-origin'], undefined)
  const session = { cookie: issued.split(';')[0] }
  const list = await get('/api/ls', { headers: session })
  assert.deepEqual((await list.json()).writeRoots, [write])
  assert.equal((await get('/api/ls', { headers: { ...session, origin: 'https://example.invalid' } })).status, 403)
  assert.equal((await get('/api/convert/info', { headers: session })).status, 200)
  assert.equal((await get('/api/llm/chat', { method: 'POST', headers: session, body: '{}' })).status, 400)

  const query = async (endpoint, file, options = {}) => {
    return get(route(endpoint, file), { headers: session, ...options })
  }
  assert.equal(await (await query('/api/read', readFile)).text(), '{"name":"read"}')
  assert.equal(await (await query('/api/read', path.join(read, 'embedded-assets', 'read.ossa.json'))).text(), '{"name":"read"}')
  assert.equal((await query('/api/read', external)).status, 403)
  assert.equal((await query('/api/read', path.join(write, 'external-assets', 'external.ossa.json'))).status, 403)
  assert.equal((await query('/api/write', readFile, { method: 'POST', body: '{}' })).status, 403)
  assert.equal((await query('/api/write', path.join(write, 'external-assets', 'new', 'copy.ossa.json'), { method: 'POST', body: '{}' })).status, 403)
  assert.deepEqual(await fs.readdir(outside), ['external.ossa.json'])

  for (const text of ['{"name":"created"}', '{"name":"replaced"}']) {
    assert.equal((await query('/api/write', output, { method: 'POST', body: text })).status, 200)
    assert.equal(await (await query('/api/read', output)).text(), text)
  }
  assert.deepEqual(await fs.readdir(path.dirname(output)), ['output.ossa.json'])
  assert.equal((await get('/references/reference.html')).status, 401)
  const reference = await get('/references/reference.html', { headers: session })
  assert.equal(reference.status, 200)
  assert.equal(reference.headers.get('content-type'), 'application/octet-stream')
  assert.match(reference.headers.get('content-security-policy'), /^sandbox/)

  console.log('PASS 本地文件会话、同源、工作区、链接边界、原子写入及安全挂载')
} finally {
  if (server && server.exitCode === null) {
    const done = once(server, 'exit')
    server.kill()
    await done
  }
  if (path.dirname(fixture) === temporaryRoot && path.basename(fixture).startsWith('ossa-local-file-test-')) {
    await fs.rm(fixture, { recursive: true, force: true })
  }
}
