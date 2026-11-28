import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const appRoot = path.resolve(import.meta.dirname, '..')

export function findBarnacleSample() {
  const explicit = process.env.ANIMCLI_TEST_DST_SAMPLE
  const candidates = explicit ? [path.resolve(explicit)] : [
    path.join(appRoot, '.audit', 'barnacle_src.zip'),
  ]
  const sample = candidates.find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
  if (explicit && !sample) throw new Error('找不到 ANIMCLI_TEST_DST_SAMPLE 指定的藤壶动画包')
  return sample
}

export function findTestToken() {
  if (process.env.ANIMCLI_TOKEN_FILE) return process.env.ANIMCLI_TOKEN_FILE
  const dirs = [process.env.ANIMCLI_TOKEN_DIR, os.tmpdir(), path.join(appRoot, '.tmp')].filter(Boolean)
  let latest = null
  for (const dir of dirs) {
    let files
    try { files = fs.readdirSync(dir) } catch { continue }
    for (const file of files) {
      if (!/^animcli-\d+\.json$/.test(file)) continue
      const token = path.join(dir, file)
      const stat = fs.statSync(token, { throwIfNoEntry: false })
      if (stat?.isFile() && (!latest || latest.time < stat.mtimeMs)) latest = { token, time: stat.mtimeMs }
    }
  }
  return latest?.token
}

export function makeTestOutput(prefix) {
  const base = path.resolve(process.env.ANIMCLI_TEST_OUTPUT_DIR || path.join(appRoot, '.audit'))
  fs.mkdirSync(base, { recursive: true })
  return fs.mkdtempSync(path.join(base, `${prefix}-`))
}
