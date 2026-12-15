// Pick one coherent authored appearance for a newly imported Spine project.
export function recommendSkinLayers(doc) {
  const skins = doc.skins || []
  const score = (skin) => (doc.slots || []).reduce((total, { name, attachment }) => {
    const entry = attachment && skin?.attachments?.[name]?.[attachment]
    return total + Number(entry?.type === 'mesh' || entry?.type === 'linkedmesh' || entry?.type === 'region' ||
      (entry && !entry.type) || false)
  }, 0)
  const authoredDefault = score(skins.find((skin) => skin.name === 'default'))
  const complete = skins.filter((skin) => /^full[_ -]?skins?\//i.test(skin.name))
  const original = complete.find((skin) => /\/(?:0[_ -])?(?:original|normal|default)$/i.test(skin.name))
    || complete[0]
  if (original && score(original) > authoredDefault) return [original.name]
  if (authoredDefault) return ['default']

  const base = skins.find((skin) => /^(?:skin[_ -]base|base[_ -]skin)$/i.test(skin.name))
  if (base && score(base)) {
    const parts = new Map()
    for (const skin of skins) {
      const match = /^(.+)\/(?:normal|default)$/i.exec(skin.name)
      if (match && !/^(?:full[_ -]?skins?|decoration)$/i.test(match[1]) && score(skin)) parts.set(match[1], skin.name)
    }
    return [base.name, ...parts.values()]
  }
  return [skins.find((skin) => skin.name !== 'default' && score(skin))?.name || 'default']
}
