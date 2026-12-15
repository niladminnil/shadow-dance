// One invocation per assistant turn. Never keep an editor edit open while the
// provider or a confirmation dialog is pending. Disk operations stay external.
export function createAssistantExecutor(state, commands) {
  let group = null
  return (name, args = {}) => {
    const command = Object.hasOwn(commands, name) && commands[name]
    if (!command) throw new Error('Unknown command: ' + name)
    if (name === 'undo' || name === 'redo') group = null
    if (!command.write || command.external || name === 'undo' || name === 'redo') {
      return command.run(args, { dryRun: false })
    }
    const before = state.undoStack.slice()
    if (before.at(-1) !== group) group = null
    try {
      return command.run(args, { dryRun: false })
    } finally {
      // A single operation (create + rename, for instance) may push several
      // snapshots and evict old history. Merge only the new synchronous ones.
      const added = state.undoStack.filter(entry => !before.includes(entry))
      if (added.length) {
        const first = group || added[0]
        if (!first.assets) first.assets = added.find(entry => entry.assets)?.assets
        if (!group) first.label = '助手 · ' + first.label
        const capacity = state.undoStack.length
        if (!group) before.push(first)
        state.undoStack.splice(0, state.undoStack.length, ...before.slice(-capacity))
        group = first
      }
    }
  }
}
