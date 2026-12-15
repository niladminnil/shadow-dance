import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

export function isWithin(root, file) {
  const relative = path.relative(root, file)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function absolutePath(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.includes('\0')) {
    throw httpError(400, '需要绝对文件路径')
  }
  if (process.platform === 'win32' &&
    (/^\\\\[?.]\\/.test(file) || (!/^[a-z]:[\\/]/i.test(file) && !/^[\\/]{2}[^\\/]+[\\/][^\\/]+/.test(file)) ||
      file.slice(path.parse(file).root.length).includes(':'))) {
    throw httpError(400, '不支持该 Windows 路径')
  }
  return path.resolve(file)
}

export async function createScope(dir) {
  const absolute = absolutePath(dir)
  const real = await fs.realpath(absolute)
  if (!(await fs.stat(real)).isDirectory()) throw new Error('工作区不是目录：' + absolute)
  return { path: absolute, real }
}

async function missingParents(file, scope, create) {
  const result = []
  let current = file
  let real
  for (;;) {
    try {
      real = await fs.realpath(current)
      break
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const entry = await fs.lstat(current).catch((e) => {
        if (e.code !== 'ENOENT') throw e
        return null
      })
      // A sibling media writer may have created this directory between the
      // two probes. Resolve it again and run the same scope check below.
      if (create && entry?.isDirectory()) {
        real = await fs.realpath(current)
        break
      }
      if (entry || !create || current === scope.path) throw httpError(404, '文件或目录不存在')
      result.unshift(path.basename(current))
      current = path.dirname(current)
    }
  }
  if (!isWithin(scope.real, real)) throw httpError(403, '路径指向工作区之外')
  return { real, missing: result }
}

export async function resolveInScope(file, scope, { create = false } = {}) {
  const absolute = absolutePath(file)
  if (!isWithin(scope.path, absolute)) throw httpError(403, '路径不在允许的工作区')
  const { real, missing } = await missingParents(absolute, scope, create)
  return { path: absolute, realPath: path.join(real, ...missing), scope }
}

async function resolveApproved(file, scopes, options) {
  const absolute = absolutePath(file)
  const matches = scopes.filter((scope) => isWithin(scope.path, absolute))
  if (!matches.length) throw httpError(403, '路径不在允许的工作区')
  let failure
  for (const scope of matches) {
    try { return await resolveInScope(absolute, scope, options) }
    catch (error) {
      if (error.status !== 403 && error.status !== 404) throw error
      failure ||= error
    }
  }
  throw failure
}

function uniquePaths(dirs) {
  const unique = new Map()
  for (const dir of dirs) {
    const absolute = absolutePath(dir)
    const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute
    if (!unique.has(key)) unique.set(key, absolute)
  }
  return [...unique.values()]
}

export function envRoots(value) {
  return (value || '').split(path.delimiter).map((part) => part.trim()).filter(Boolean)
}

export async function createFileAccess({ appRoot, readRoots = [], writeRoots = [], defaultWorkspace = false }) {
  const app = await createScope(appRoot)
  const useDefault = !writeRoots.length && defaultWorkspace
  const output = useDefault ? [path.join(os.homedir(), 'Documents', 'OSSA Projects')] : uniquePaths(writeRoots)

  const writable = []
  for (const dir of output) {
    try {
      if (isWithin(app.path, dir)) throw new Error('写入工作区必须在应用安装目录之外：' + dir)
      await fs.mkdir(dir, { recursive: true })
      const scope = await createScope(dir)
      if (isWithin(app.real, scope.real)) throw new Error('写入工作区必须在应用安装目录之外：' + dir)
      writable.push(scope)
    } catch (error) {
      if (!useDefault) throw error
      console.warn('默认项目目录不可用：' + error.message)
    }
  }
  const scopes = await Promise.all(uniquePaths([...writable.map((scope) => scope.path), ...readRoots, app.path]).map(createScope))

  async function write(file, data) {
    const target = await resolveApproved(file, writable, { create: true })
    if (isWithin(app.real, target.realPath)) throw httpError(403, '应用安装目录为只读')
    const dir = path.dirname(target.realPath)
    await fs.mkdir(dir, { recursive: true })
    const ready = await resolveInScope(target.path, target.scope, { create: true })
    if (ready.realPath !== target.realPath || isWithin(app.real, ready.realPath)) {
      throw httpError(403, '写入路径发生变化')
    }
    const temporary = path.join(dir, '.ossa-save-' + randomBytes(12).toString('hex') + '.tmp')
    const handle = await fs.open(temporary, 'wx', 0o600)
    try {
      try { await handle.writeFile(data) } finally { await handle.close() }
      const checked = await resolveInScope(target.path, target.scope, { create: true })
      if (checked.realPath !== target.realPath) throw httpError(403, '写入路径发生变化')
      await fs.rename(temporary, target.realPath)
    } finally {
      await fs.unlink(temporary).catch(() => {})
    }
    return target.path
  }

  return {
    app,
    roots: scopes.map((scope) => scope.path),
    writeRoots: writable.map((scope) => scope.path),
    read: (file) => resolveApproved(file, scopes),
    write,
  }
}
