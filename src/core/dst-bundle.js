import { parseAnimBin, parseBuildBin, parseKtexHeader } from './dst.js'

const MAGIC_KIND = { ANIM: 'anim', BILD: 'build', KTEX: 'texture' }
const INVALID_HEADER = {
  anim: '不是饥荒 anim.bin（缺少 ANIM 头）',
  build: '不是饥荒 build.bin（缺少 BILD 头）',
  texture: '不是 KTEX 纹理',
}
const MAX_MISSING_REFERENCES = 100
const MAX_REFERENCE_CLIPS = 10

const normalizedPath = (path) => path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').toLowerCase()
const basename = (path) => path.slice(path.lastIndexOf('/') + 1)
const dirname = (path) => path.slice(0, path.lastIndexOf('/') + 1)
const compareText = (a, b) => a < b ? -1 : Number(a > b)

function expectedKind(path) {
  if (basename(path) === 'anim.bin') return 'anim'
  if (basename(path) === 'build.bin') return 'build'
  return path.endsWith('.tex') ? 'texture' : null
}

function readParts(groups) {
  const parts = [], damaged = [], anims = [], builds = [], looseTextures = []
  const groupOccurrences = new Map()
  let recognized = false
  let textureFiles = 0
  for (const { name, key, entries } of groups) {
    const groupKey = String(key ?? name)
    const occurrence = groupOccurrences.get(groupKey) ?? 0
    groupOccurrences.set(groupKey, occurrence + 1)
    const part = { id: JSON.stringify([groupKey, occurrence]), name, files: [] }
    const groupBuilds = [], groupTextures = []
    for (const [filename, candidate] of Object.entries(entries)) {
      const bytes = candidate instanceof ArrayBuffer ? new Uint8Array(candidate) : candidate
      const path = normalizedPath(filename)
      const magic = bytes instanceof Uint8Array && bytes.length >= 4
        ? String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) : ''
      const kind = MAGIC_KIND[magic] ?? expectedKind(path)
      if (!kind) continue
      const file = { name: filename, kind, valid: false }
      part.files.push(file)
      try {
        if (MAGIC_KIND[magic] !== kind) throw new Error(INVALID_HEADER[kind])
        if (kind === 'anim') anims.push(parseAnimBin(bytes))
        else if (kind === 'build') {
          const build = parseBuildBin(bytes)
          const id = JSON.stringify([part.id, filename])
          const entry = { id, build, source: name, path, localTextures: groupTextures }
          groupBuilds.push(entry)
          builds.push(entry)
        } else {
          parseKtexHeader(bytes)
          groupTextures.push({ path, bytes })
          textureFiles++
        }
        file.valid = true
        recognized = true
      } catch (error) {
        file.error = error instanceof RangeError ? '饥荒分包的数据不完整' : error.message
        damaged.push({ source: name, name: filename, kind, error: file.error })
      }
    }
    const buildFileCount = part.files.filter((file) => file.kind === 'build').length
    for (const build of groupBuilds) build.sharesGroup = buildFileCount > 1
    // A damaged BILD can still own its group's atlases. Don't give those to a different skin.
    if (!buildFileCount) looseTextures.push(...groupTextures)
    parts.push(part)
  }
  return { recognized, parts, damaged, anims, builds, looseTextures, textureFiles }
}

function mergeAnimations(parts) {
  if (!parts.length) return { anim: null, duplicateAnimations: 0 }
  const anims = [], names = new Map(), seen = new Map()
  let version = 0, numelements = 0, numframes = 0, numevents = 0, duplicateAnimations = 0
  for (const part of parts) {
    version = Math.max(version, part.version)
    for (const [hash, name] of part.names) if (!names.has(hash)) names.set(hash, name)
    for (const clip of part.anims) {
      const key = JSON.stringify([clip.bankHash, clip.name, clip.facing])
      if (seen.has(key)) {
        duplicateAnimations++
        const index = seen.get(key)
        if (!anims[index].frames.length && clip.frames.length) anims[index] = clip
      } else {
        seen.set(key, anims.length)
        anims.push(clip)
      }
    }
  }
  for (const clip of anims) for (const frame of clip.frames) {
    numframes++
    numelements += frame.elements.length
    numevents += frame.events.length
  }
  return { anim: { version, numelements, numframes, numevents, anims, names }, duplicateAnimations }
}

function indexTextures(textures, keyOf) {
  const index = new Map()
  for (const texture of textures) {
    const key = keyOf(texture.path)
    const entries = index.get(key)
    if (entries) entries.push(texture)
    else index.set(key, [texture])
  }
  return index
}

function attachAtlasFiles(builds, looseTextures) {
  const groups = new Map()
  for (const entry of builds) {
    let group = groups.get(entry.localTextures)
    if (!group) {
      group = {
        paths: indexTextures(entry.localTextures, (path) => path),
        basenames: indexTextures(entry.localTextures, basename),
        owners: new Map(),
      }
      groups.set(entry.localTextures, group)
    }
    for (const name of entry.build.atlasNames) {
      const path = dirname(entry.path) + normalizedPath(name)
      if (!group.owners.has(path)) group.owners.set(path, entry)
      else if (group.owners.get(path) !== entry) group.owners.set(path, null)
    }
  }
  const pending = []
  for (const entry of builds) {
    const { paths: ownPaths, basenames: ownBasenames, owners } = groups.get(entry.localTextures)
    entry.textures = entry.build.atlasNames.map((name, slot) => {
      const declaredPath = normalizedPath(name)
      const relativePath = dirname(entry.path) + declaredPath
      const exact = ownPaths.get(relativePath)
      if (exact?.length === 1 && owners.get(relativePath) === entry) return exact[0].bytes
      if (exact) return null
      if (!entry.sharesGroup) {
        const declared = ownPaths.get(declaredPath)
        if (declared?.length === 1) return declared[0].bytes
        if (declared) return null
        const paths = ownBasenames.get(basename(declaredPath))
        if (paths?.length === 1) return paths[0].bytes
        if (paths) return null
      }
      pending.push({ entry, slot, relativePath, declaredPath })
      return null
    })
  }
  const loosePaths = indexTextures(looseTextures, (path) => path)
  const looseBasenames = indexTextures(looseTextures, basename)
  const assigned = new Set()
  function matchPending(candidatesFor) {
    const requests = new Map()
    for (const request of pending) {
      if (request.entry.textures[request.slot]) continue
      const candidates = candidatesFor(request).filter((texture) => !assigned.has(texture))
      if (candidates.length !== 1) continue
      const texture = candidates[0]
      const matches = requests.get(texture)
      if (matches) matches.push(request)
      else requests.set(texture, [request])
    }
    for (const [texture, matches] of requests) {
      if (matches.some((match) => match.entry !== matches[0].entry)) continue
      for (const { entry, slot } of matches) entry.textures[slot] = texture.bytes
      assigned.add(texture)
    }
  }
  // A qualified path has priority over a matching basename, which may be shared by skins.
  matchPending(({ relativePath }) => relativePath.includes('/') ? loosePaths.get(relativePath) ?? [] : [])
  matchPending(({ declaredPath }) => declaredPath.includes('/') ? loosePaths.get(declaredPath) ?? [] : [])
  matchPending(({ declaredPath }) => looseBasenames.get(basename(declaredPath)) ?? [])
}

function frameAtlasIndex(frame, atlasCount) {
  if (!frame.alphacount || ![frame.x, frame.y, frame.w, frame.h].every(Number.isFinite)
    || !frame.xy.every(Number.isFinite)) return -1
  const page = Math.round(frame.uv[2])
  if (!Number.isInteger(page) || page < 0 || page >= atlasCount) return -1
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity
  for (let i = 0; i < frame.uv.length; i += 3) {
    const u = frame.uv[i], v = frame.uv[i + 1]
    if (!Number.isFinite(u) || !Number.isFinite(v) || Math.round(frame.uv[i + 2]) !== page) return -1
    u0 = Math.min(u0, u); u1 = Math.max(u1, u)
    v0 = Math.min(v0, v); v1 = Math.max(v1, v)
  }
  return Math.min(u1, 1) > Math.max(u0, 0) && Math.min(v1, 1) > Math.max(v0, 0) ? page : -1
}

function indexBuildFrames(build, textures) {
  const symbols = new Map()
  let renderable = false
  for (const symbol of build.symbols) {
    const all = new Map(), visible = new Map()
    for (const frame of symbol.frames) {
      const page = frameAtlasIndex(frame, textures.length)
      if (page === -1) continue
      all.set(frame.framenum, frame.duration)
      if (textures[page]) visible.set(frame.framenum, frame.duration)
    }
    if (visible.size) renderable = true
    symbols.set(symbol.hash, { all, visible })
  }
  return { symbols, renderable }
}

function hasFrame(frames, number) {
  if (frames.has(number)) return true
  for (const [start, duration] of frames) {
    if (number >= start && number < start + duration) return true
  }
  return false
}

function animationReferences(anim) {
  const refs = new Map()
  for (const clip of anim?.anims ?? []) {
    for (const frame of clip.frames) for (const element of frame.elements) {
      const { hash, buildFrame } = element
      const key = hash + ':' + buildFrame
      let reference = refs.get(key)
      if (!reference) {
        reference = { hash, symbol: anim.names.get(hash) ?? element.name, frame: buildFrame, count: 0, animations: [] }
        refs.set(key, reference)
      }
      reference.count++
      if (reference.animations.length < MAX_REFERENCE_CLIPS && !reference.animations.includes(clip.name)) {
        reference.animations.push(clip.name)
      }
    }
  }
  return [...refs.values()]
}

function referenceIssue(symbols, { hash, frame }) {
  const symbol = symbols.get(hash)
  if (!symbol) return 'symbol'
  if (hasFrame(symbol.visible, frame)) return null
  return hasFrame(symbol.all, frame) ? 'texture' : 'frame'
}

function rankBuild(entry, references) {
  const { build, textures } = entry
  const { symbols, renderable } = indexBuildFrames(build, textures)
  let coveredElements = 0, matchedElements = 0
  for (const reference of references) {
    const issue = referenceIssue(symbols, reference)
    if (issue === null) coveredElements += reference.count
    if (issue === null || issue === 'texture') matchedElements += reference.count
  }
  const missingTextures = build.atlasNames.filter((_, index) => !textures[index])
  return { ...entry, symbols, renderable, missingTextures, coveredElements, matchedElements }
}

/**
 * Combine independently supplied ZIP contents or raw files. Entry keys are paths
 * within their source group, and a group key can distinguish sources with the same name.
 */
export function assembleDstBundle(groups, { buildId } = {}) {
  const input = readParts(groups)
  const { anim, duplicateAnimations } = mergeAnimations(input.anims)
  const references = animationReferences(anim)
  const totalElements = anim?.numelements ?? 0
  attachAtlasFiles(input.builds, input.looseTextures)
  const builds = input.builds.map((entry) => rankBuild(entry, references))
  builds.sort((a, b) => b.coveredElements - a.coveredElements || b.matchedElements - a.matchedElements
    || Number(b.renderable) - Number(a.renderable)
    || a.missingTextures.length - b.missingTextures.length)
  const selected = builds.find((entry) => entry.id === buildId) ?? builds[0]
  const { build = null, textures = [], symbols = new Map(), missingTextures = [], coveredElements = 0 } = selected ?? {}
  const missingReferences = references.flatMap((reference) => {
    const reason = referenceIssue(symbols, reference)
    return reason ? [{ ...reference, reason }] : []
  })
  missingReferences.sort((a, b) => b.count - a.count || compareText(a.symbol, b.symbol) || a.frame - b.frame)
  const missingFiles = []
  if (!anim) missingFiles.push('anim.bin')
  if (!build) missingFiles.push('build.bin')
  const playable = Boolean(anim?.anims.some((clip) => clip.frames.length))
  const renderable = Boolean(selected?.renderable)
  const report = {
    recognized: input.recognized,
    loadable: playable || renderable,
    ready: playable && renderable && !missingTextures.length && !missingReferences.length,
    selectedBuildId: selected?.id ?? null,
    builds: builds.map((entry) => ({
      id: entry.id, name: entry.build.name, source: entry.source,
      missingTextures: entry.missingTextures,
      coveredElements: entry.coveredElements, matchedElements: entry.matchedElements, totalElements,
    })),
    missingFiles, missingTextures, missingReferences: missingReferences.slice(0, MAX_MISSING_REFERENCES),
    missingReferenceTotal: missingReferences.length,
    damaged: input.damaged,
    parts: input.parts,
    counts: {
      animFiles: input.anims.length, buildFiles: builds.length, textureFiles: input.textureFiles,
      damagedFiles: input.damaged.length, animations: anim?.anims.length ?? 0, duplicateAnimations,
      totalElements, coveredElements, missingElements: totalElements - coveredElements,
      matchedTextures: textures.length - missingTextures.length, totalTextures: textures.length,
    },
  }
  return { anim, build, textures, report }
}
