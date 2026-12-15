// History snapshots are private. A checked-out document must always be mutable
// and independent of all other entries, including headless transaction forks.
import { cloneDoc } from '../core/spine.js'

const snapshots = new WeakMap()
const nonTree = Symbol('non-tree document')

function capture(doc, previous) {
  const visited = new WeakSet()
  function copy(value, prior) {
    if (!value || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol') throw nonTree
      return value
    }
    // Leave aliasing, cycles and special types to the normal structured clone.
    if (visited.has(value)) throw nonTree
    visited.add(value)
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    if (!array && proto !== null && proto !== Object.prototype) throw nonTree
    const keys = Object.keys(value)
    const old = prior && typeof prior === 'object' && Array.isArray(prior) === array ? prior : null
    const oldKeys = old && Object.keys(old)
    let same = old && keys.length === oldKeys.length && (!array || value.length === old.length)
    let out
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      const prev = old && Object.hasOwn(old, key) ? old[key] : undefined
      const next = copy(value[key], prev)
      if (same && oldKeys[i] === key && Object.is(prev, next)) continue
      // Allocate a branch only when we encounter the first difference.
      if (!out) {
        out = array ? new Array(value.length) : {}
        for (let j = 0; j < i; j++) assign(out, keys[j], old[keys[j]])
      }
      same = false
      assign(out, key, next)
    }
    return same ? old : out || (array ? new Array(value.length) : {})
  }
  try {
    return { tree: copy(doc, previous?.tree) }
  } catch (e) {
    if (e !== nonTree) throw e
    return { other: cloneDoc(doc) }
  }
}

function assign(target, key, value) {
  if (key === '__proto__') Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
  else target[key] = value
}

function attach(entry, snapshot) {
  snapshots.set(entry, snapshot)
  Object.defineProperty(entry, 'doc', {
    enumerable: true,
    get() { return cloneDoc(snapshot.tree ?? snapshot.other) },
  })
  return entry
}

export function historyEntry(doc, previous, metadata) {
  return attach(metadata, capture(doc, snapshots.get(previous)))
}

export function copyHistoryEntry(entry) {
  const snapshot = snapshots.get(entry)
  const metadata = {}
  for (const key of Object.keys(entry)) if (key !== 'doc') metadata[key] = entry[key]
  metadata.sel = { ...entry.sel, keys: [] }
  if (entry.skinLayers) metadata.skinLayers = [...entry.skinLayers]
  return snapshot ? attach(metadata, snapshot) : { ...metadata, doc: cloneDoc(entry.doc) }
}
