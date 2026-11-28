import assert from 'node:assert/strict'
import { findInstance } from '../cli/instance.mjs'

const connection = await findInstance(import.meta.dirname + '/..')
assert(connection, 'start the test host first')
const base = 'http://127.0.0.1:' + connection.port + '/v1/'
async function request(route, body) {
  const response = await fetch(base + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-anim-token': connection.token },
    body: JSON.stringify(body),
  })
  return { status: response.status, ...await response.json() }
}
const send = (name, args = {}, extra = {}) => request('command', { name, args, ...extra })
async function command(name, args = {}, extra = {}) {
  const response = await send(name, args, extra)
  assert.equal(response.ok, true, JSON.stringify(response.error))
  return response.result
}
async function packagedFiles(extra) {
  const { result } = await command('project.exportPackage', {}, extra)
  return result.fileNames
}

await command('openProject', { path: 'samples/paper-robot/paper-robot.json' })
const initial = await command('projectInfo')
const sampleBone = (await command('sceneQuery', { select: 'bones' })).bones[0].name

const dry = await command('image.slime', { name: 'dry-preview', bone: sampleBone, width: 32, height: 32 }, { dryRun: true })
assert.equal(dry.result.image, 'dry-preview.png')
assert(!(await packagedFiles()).includes('dry-preview.png'), 'dry-run texture must not leak into exports')
assert.equal((await command('projectInfo')).contentHash, initial.contentHash)

const added = await command('bone.create', { parent: sampleBone })
await command('bone.create', { parent: sampleBone }, { dryRun: true })
await command('undo')
assert(!(await command('sceneQuery', { select: 'bones' })).bones.some((bone) => bone.name === added.result.name),
  'dry-run must leave the actual undo target in place')

const { token } = await command('txnBegin')
assert.equal((await send('txnCommit')).status, 409)
const blocked = await request('batch', { commands: [{ name: 'bone.create' }] })
assert.equal(blocked.result[0].error.code, 'CONFLICT')
const applied = await request('batch', {
  txn: token,
  commands: [{ name: 'image.slime', args: { name: 'rolled-back', bone: sampleBone, width: 32, height: 32 } }],
})
assert.equal(applied.ok, true)
assert((await packagedFiles({ txn: token })).includes('rolled-back.png'))
await command('txnRollback', { token })
assert(!(await packagedFiles()).includes('rolled-back.png'), 'rollback must discard project and asset changes')

const older = await command('bone.create', { parent: sampleBone })
const newer = await command('bone.create', { parent: sampleBone })
const historyTxn = await command('txnBegin')
await command('undo', {}, { txn: historyTxn.token })
await command('bone.update', { name: older.result.name, x: 81 }, { txn: historyTxn.token })
await command('txnRollback', { token: historyTxn.token })
await command('undo')
const historyBones = (await command('sceneQuery', { depth: 9, select: 'bones' })).bones
assert.equal(historyBones.find((bone) => bone.name === older.result.name).x, 0)
assert(!historyBones.some((bone) => bone.name === newer.result.name), 'rollback must retain the committed undo history')

const committed = await command('txnBegin')
await command('image.slime', { name: 'committed-image', bone: sampleBone, width: 32, height: 32 }, { txn: committed.token })
const { result: opened } = await command('slice.open', { region: 'committed-image.png' }, { txn: committed.token })
await command('slice.stroke', { points: [[opened.used.x + 8, opened.used.y + 8]], color: '#ff0000', size: 5 }, { txn: committed.token })
await command('slice.apply', {}, { txn: committed.token, dryRun: true })
assert((await command('slice.info', {}, { txn: committed.token })).result, 'dry-run must retain the live pending slice')
await command('slice.apply', {}, { txn: committed.token })
await command('txnCommit', { token: committed.token })
assert((await packagedFiles()).includes('committed-image.png'), 'commit must retain asset changes')
assert.equal((await command('slice.info')).result, null)

console.log('无头事务测试通过，覆盖素材/撤销隔离、事务令牌、批处理、切片预演与提交')
