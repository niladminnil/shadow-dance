// 萤火 — SecretStore（阶段 4）：环境变量优先；Windows 用 DPAPI 加密落盘
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const isWin = process.platform === 'win32'

function dpapiEncrypt(plain) {
  const b64 = Buffer.from(plain, 'utf8').toString('base64')
  const script = `$v=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); $s=ConvertTo-SecureString -String $v -AsPlainText -Force; ConvertFrom-SecureString $s`
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim().trim()
}

function dpapiDecrypt(cipher) {
  const script = `$s=ConvertTo-SecureString '${cipher.replace(/'/g, "''")}'; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)`
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim()
}

export class SecretStore {
  constructor(file = path.join(os.homedir(), '.firefly', 'secrets.json')) {
    this.file = file
    this.data = { profiles: {}, activeProfile: 'default' }
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* 首次运行 */ }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1), { mode: 0o600 })
  }

  /** 环境变量优先：name 传 OPENAI_API_KEY 形式 */
  get(name, profile = null) {
    if (process.env[name]) return process.env[name]
    const p = profile || this.data.activeProfile || 'default'
    return (this.data.profiles[p] || {})[name] || null
  }

  set(name, value, profile = null) {
    const p = profile || this.data.activeProfile || 'default'
    this.data.profiles[p] = this.data.profiles[p] || {}
    this.data.profiles[p][name] = isWin ? dpapiEncrypt(String(value)) : Buffer.from(String(value), 'utf8').toString('base64')
    this._save()
    return { profile: p, name, stored: true, encrypted: isWin ? 'dpapi' : 'base64' }
  }

  /** 读取真实值（仅内部/测试用；API 不回显） */
  reveal(name, profile = null) {
    const env = process.env[name]
    if (env) return env
    const p = profile || this.data.activeProfile || 'default'
    const v = (this.data.profiles[p] || {})[name]
    if (!v) return null
    return isWin ? dpapiDecrypt(v) : Buffer.from(v, 'base64').toString('utf8')
  }

  listProfiles() { return Object.keys(this.data.profiles) }
  useProfile(name) { this.data.activeProfile = name; this._save(); return name }
  /** 脱敏视图（API 用） */
  view() {
    const out = {}
    for (const [p, kv] of Object.entries(this.data.profiles)) {
      out[p] = Object.keys(kv)
    }
    return { activeProfile: this.data.activeProfile, profiles: out }
  }
}
