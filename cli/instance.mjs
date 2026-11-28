import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

function rootKey(root) {
  let resolved = path.resolve(root)
  try { resolved = fs.realpathSync.native(resolved) } catch { /* app root may not exist yet */ }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function tokenDirs(root) {
  return [...new Set([process.env.ANIMCLI_TOKEN_DIR, os.tmpdir(), path.join(root, '.tmp')].filter(Boolean))]
}

async function connectFile(file, { pid, appRoot } = {}) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!Number.isInteger(raw.port) || raw.port <= 0 || raw.port > 65535 ||
      !Number.isInteger(raw.pid) || raw.pid <= 0 || typeof raw.token !== 'string' || !raw.token) return null
    if (pid && pid !== raw.pid) return null
    if (appRoot && (!raw.root || !raw.instanceId || rootKey(raw.root) !== rootKey(appRoot))) return null
    const response = await fetch('http://127.0.0.1:' + raw.port + '/v1/health', {
      headers: { 'x-anim-token': raw.token }, signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return null
    const health = await response.json()
    if (!health.ok || health.pid !== raw.pid || (raw.instanceId && health.instanceId !== raw.instanceId)) return null
    return { ...raw, tokenFile: file, health }
  } catch { return null }
}

export async function findInstance(appRoot, explicitFile = process.env.ANIMCLI_TOKEN_FILE) {
  if (explicitFile) {
    const connection = await connectFile(path.resolve(explicitFile))
    if (!connection) throw Object.assign(new Error('指定的实例文件无效或实例已退出'), { code: 'INVALID_INSTANCE' })
    return connection
  }
  const files = tokenDirs(appRoot).flatMap((dir) => {
    try {
      return fs.readdirSync(dir)
        .filter((name) => /^animcli-\d+\.json$/.test(name))
        .map((name) => path.join(dir, name))
    } catch { return [] }
  })
  const live = (await Promise.all(files.map((file) => connectFile(file, { appRoot })))).filter(Boolean)
  const instances = [...new Map(live.map((item) => [item.instanceId, item])).values()]
  if (instances.length > 1) {
    throw Object.assign(new Error('当前应用有多个无头实例，请指定 --token-file 或 ANIMCLI_TOKEN_FILE'), {
      code: 'AMBIGUOUS_INSTANCE', details: { instances: instances.map(({ pid, tokenFile }) => ({ pid, tokenFile })) },
    })
  }
  return instances[0] || null
}

export async function startInstance(appRoot, { allow, allowWrite, desktop } = {}) {
  const hostFile = path.join(appRoot, 'host', 'animsrv.mjs')
  if (!fs.existsSync(hostFile)) throw Object.assign(new Error('找不到 host/animsrv.mjs，请指定应用目录'), { code: 'NO_APP' })
  const args = [hostFile, appRoot]
  if (allow) args.push('--allow', String(allow))
  if (allowWrite) args.push('--allow-write', String(allowWrite))
  if (desktop) args.push('--desktop')
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: appRoot })
  let spawnError
  child.once('error', (error) => { spawnError = error })
  child.unref()
  for (let i = 0; i < 300; i++) {
    if (spawnError || child.exitCode != null || child.signalCode != null) break
    if (child.pid) {
      for (const dir of tokenDirs(appRoot)) {
        const file = path.join(dir, 'animcli-' + child.pid + '.json')
        if (!fs.existsSync(file)) continue
        const connection = await connectFile(file, { pid: child.pid, appRoot })
        if (connection) return connection
      }
    }
    await sleep(200)
  }
  if (child.exitCode == null && child.signalCode == null) child.kill()
  throw Object.assign(new Error(spawnError?.message || '无头宿主未就绪，请检查 Edge 和工作区配置'), { code: 'START_FAILED' })
}

export async function stopInstance(connection) {
  const response = await fetch('http://127.0.0.1:' + connection.port + '/v1/shutdown', {
    method: 'POST', headers: { 'x-anim-token': connection.token }, signal: AbortSignal.timeout(5000),
  })
  const stopped = await response.json()
  if (!response.ok || !stopped.ok || stopped.pid !== connection.pid || stopped.instanceId !== connection.instanceId) {
    throw Object.assign(new Error('实例未确认关闭'), { code: 'STOP_FAILED' })
  }
  return { pid: stopped.pid, instanceId: stopped.instanceId, stopped: true }
}
