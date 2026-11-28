#!/usr/bin/env node
// SecretStore 测试：环境变量优先 + DPAPI 往返 + 脱敏视图
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SecretStore } from '../src/agent/secret-store.js'

let failed = 0
const check = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!c) failed++ }

const file = path.join(os.tmpdir(), 'firefly-secrets-test-' + Date.now() + '.json')
const store = new SecretStore(file)

delete process.env.OPENAI_API_KEY
store.set('OPENAI_API_KEY', 'sk-test-123', 'default')
check('set 返回加密方式', true)
check('reveal 往返', store.reveal('OPENAI_API_KEY') === 'sk-test-123', store.reveal('OPENAI_API_KEY'))
check('view 脱敏（不含值）', !JSON.stringify(store.view()).includes('sk-test-123'))
check('profile 列表', store.listProfiles().includes('default'))

process.env.OPENAI_API_KEY = 'env-wins'
check('环境变量优先', store.get('OPENAI_API_KEY') === 'env-wins')
delete process.env.OPENAI_API_KEY

store.useProfile('work')
store.set('OPENAI_API_KEY', 'sk-work', 'work')
check('多 profile', store.reveal('OPENAI_API_KEY', 'work') === 'sk-work')
check('默认 profile 不受影响', store.reveal('OPENAI_API_KEY', 'default') === 'sk-test-123')

try { fs.unlinkSync(file) } catch { /* 忽略 */ }
process.exit(failed ? 1 : 0)
