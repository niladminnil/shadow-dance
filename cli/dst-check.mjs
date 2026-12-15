import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { unzip } from '../src/core/zip.js'
import { assembleDstBundle } from '../src/core/dst-bundle.js'

// Treat each input as one independent character by default. Read one level only,
// so unrelated character directories never share atlases implicitly.
async function inspect(inputs) {
  const groups = [], errors = [], loose = new Map(), seen = new Set()
  const failed = (file, e) => errors.push({file, message:e.message})
  async function add(file) {
    const key = resolve(file)
    if (seen.has(key)) return
    seen.add(key)
    try {
      const bytes = await readFile(key)
      if (/\.(zip|dyn)$/i.test(file)) {
        const entries = await unzip(bytes)
        if (!Object.keys(entries).some(name => /\.(bin|tex)$/i.test(name))) throw new Error('No DST files in archive')
        groups.push({name:file, key, entries})
      } else if (/\.(bin|tex)$/i.test(file)) {
        const folder = resolve(key, '..')
        if (!loose.has(folder)) {
          const group = {name:folder, key:folder, entries:Object.create(null)}
          loose.set(folder, group)
          groups.push(group)
        }
        loose.get(folder).entries[basename(key)] = bytes
      } else throw new Error('Expected ZIP, unencrypted DYN, BIN or TEX')
    } catch (e) { failed(file, e) }
  }
  for (const input of inputs) {
    try {
      if ((await stat(input)).isDirectory()) {
        const files = (await readdir(input, {withFileTypes:true}))
          .filter(f => f.isFile() && /\.(zip|dyn|bin|tex)$/i.test(f.name)).map(f => f.name).sort()
        if (files.length === 0) throw new Error('No DST files in directory')
        for (const name of files) await add(join(input, name))
      } else await add(input)
    } catch (e) { failed(input, e) }
  }
  const {report} = assembleDstBundle(groups)
  const incomplete = report.builds.filter(b => b.missingTextures.length || b.coveredElements < b.totalElements)
  return {inputs, ok:report.ready && !errors.length && !report.damaged.length && !incomplete.length,
    errors, incompleteBuilds:incomplete.map(b => b.name), report}
}

export async function checkBundles(inputs, together = false) {
  const results = []
  for (const batch of together ? [inputs] : inputs.map(file => [file])) {
    try { results.push(await inspect(batch)) }
    catch (e) { results.push({inputs:batch, ok:false, errors:[{message:e.message}]}) }
  }
  const passed = results.filter(r => r.ok).length
  return {ok:passed === results.length, total:results.length, passed, results}
}
