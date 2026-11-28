import { State } from '../editor/state.js'
import { cloneDoc } from '../core/spine.js'
import { Skeleton } from '../core/skeleton.js'
import { copyCanvas } from '../core/sliceedit.js'
import { makeCommands } from './commands.js'

export function createWorkspace(state = new State(), context = {}) {
  return { state, context, commands: makeCommands(state, context) }
}

function copyHistory(stack) {
  return stack.map((entry) => ({
    ...entry,
    doc: cloneDoc(entry.doc),
    sel: { ...entry.sel, keys: [] },
  }))
}

export function forkWorkspace({ state, context }) {
  const fork = Object.assign(new State(), state, {
    doc: cloneDoc(state.doc),
    assets: state.assets.clone(),
    cam: { ...state.cam },
    view: { ...state.view },
    sel: { ...state.sel, keys: state.sel.keys.map((key) => ({ ...key })) },
    hiddenSlots: new Set(state.hiddenSlots),
    mixLayers: state.mixLayers.map((layer) => ({ ...layer })),
    undoStack: copyHistory(state.undoStack),
    redoStack: copyHistory(state.redoStack),
    listeners: new Map(),
  })
  fork.skel = new Skeleton(fork.doc)
  fork.skel.activeSkin = state.skel.activeSkin
  fork.applyPose()

  const session = context.sliceSession
  if (!session || session.assets !== state.assets || (session.doc && session.doc !== state.doc)) {
    return createWorkspace(fork)
  }
  const sourcePage = session.sourcePage && fork.assets.pages.get(session.sourcePage.name)
  const sourceRegion = session.sourceRegion && fork.assets.regions.get(session.sourceRegion.name)
  const sourceImage = session.sourceImage && fork.assets.images.get(session.sourceImage.name)
  const sliceSession = {
    ...session,
    doc: fork.doc,
    assets: fork.assets,
    canvas: copyCanvas(session.canvas),
    sourcePage,
    sourceRegion,
    sourceImage,
    sourceSurface: sourcePage?.image || sourceImage?.image,
    original: { ...session.original },
    pivot: { ...session.pivot },
    used: { ...session.used },
    history: [...session.history],
    redo: [...session.redo],
  }
  return createWorkspace(fork, { sliceSession })
}
