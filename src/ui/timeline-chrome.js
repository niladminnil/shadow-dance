// Decorative symbols sit alongside the original localised text, controls and
// event listeners. The play button is drawn in CSS as its text changes on play.
const tools = {
  'tl-prev-anim': ['m14 5-7 7 7 7'],
  'tl-next-anim': ['m10 5 7 7-7 7'],
  'btn-mode-dope': ['M3 5h18M3 12h18M3 19h18', 'm8 2 3 3-3 3-3-3zm8 7 3 3-3 3-3-3zm-8 7 3 3-3 3-3-3z'],
  'btn-mode-graph': ['M3 17c8 0 7-10 18-10','M.5 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M18.5 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0'],
  'btn-key': ['M12 2 2 12l10 10 10-10Z M8 12h8m-4-4v8'],
  'btn-del-key': ['M12 2 2 12l10 10 10-10Z M8 12h8'],
  'btn-autokey': ['M7.5 18 12 6l4.5 12M9 14h6','M18 4a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
  'btn-tl-fit': ['M3 4v16M21 4v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3'],
  'btn-first': ['M5 4v16','M18 5 8 12l10 7Z'],
  'btn-prev': ['M6 5v14m12-13-8 6 8 6'],
  'btn-next': ['M18 5v14M6 6l8 6-8 6'],
  'btn-last': ['M19 4v16','M6 5l10 7-10 7Z'],
  'btn-prev-key': ['M8 6 2 12l6 6','m16 6 6 6-6 6-6-6Z'],
  'btn-next-key': ['m16 6 6 6-6 6','m8 6 6 6-6 6-6-6Z'],
}

// Soft arcs and contrasting inlays keep the transport distinct from Atelier's
// straight shuttles, even without colour.
const aurora = {
  'btn-key': ['M9 4q3-3 6 0l5 5q3 3 0 6l-5 5q-3 3-6 0l-5-5q-3-3 0-6ZM8 12h8m-4-4v8'],
  'btn-del-key': ['M9 4q3-3 6 0l5 5q3 3 0 6l-5 5q-3 3-6 0l-5-5q-3-3 0-6ZM8 12h8'],
  'btn-prev': ['m13 5-6 5q-2 2 0 4l6 5', 'M16 6a1.5 1.5 0 0 1 3 0v12a1.5 1.5 0 0 1-3 0Z'],
  'btn-next': ['m11 5 6 5q2 2 0 4l-6 5', 'M8 6a1.5 1.5 0 0 0-3 0v12a1.5 1.5 0 0 0 3 0Z'],
  'btn-first': ['M5 6v12', 'M17 5Q20 3 20 7v10q0 4-3 2l-8-5q-3-2 0-4Z'],
  'btn-last': ['M19 6v12', 'M7 5Q4 3 4 7v10q0 4 3 2l8-5q3-2 0-4Z'],
}
function makeIcon([line, solid], variant='') {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'tlc-icon'+variant)
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const path of [line, solid]) {
    if (!path) continue
    const shape = document.createElementNS(ns, 'path')
    shape.setAttribute('d', path)
    svg.append(shape)
  }
  return svg
}

export function installTimelineChrome() {
  const timeline = document.getElementById('timeline')
  if (!timeline || timeline.querySelector('.tlc-deck')) return
  const head = document.getElementById('tl-head')
  const deck = document.createElement('div')
  deck.className = 'tlc-deck'
  head.before(deck)
  deck.append(head, timeline.querySelector('.tl-transport'))
  for (const [id, paths] of Object.entries(tools)) {
    const button = document.getElementById(id)
    button.prepend(makeIcon(paths, aurora[id] ? ' tlc-sharp' : ''))
    if (aurora[id]) button.prepend(makeIcon(aurora[id], ' tlc-soft'))
  }
}
