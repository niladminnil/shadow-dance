// The editor keeps its existing controls and keyboard bindings. The two layouts
// share one set of panels, so switching never rebuilds form or canvas elements.
const rail = {
  select: 'M5 3 21 12 13 14 10 22Z',
  translate: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4',
  rotate: 'M5 7a9 9 0 1 1-1.5 8M4 2v6h6M10 12h4m-2-2v4',
  scale: 'M14 2h8v8M22 2 12 12M8 6H2v16h16v-6M6 13h5v5H6Z',
  shear: 'M8 5h14l-6 14H2ZM2 5h2m16 14h2',
  bone: 'M21.5 2.5 10.4 20A4.6 4.6 0 1 1 4 13.6ZM6.5 16.8a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0',
  deform:'M3 5 17 2l4 15-14 5Zm14-3L7 22M3 5l18 12M10 4l4 15M5 13l14-4',
  weight:'M12 3a9 9 0 1 0 .001 0ZM12 7a5 5 0 1 0 .001 0ZM12 11v2',
  paint:'m9 13 9-10q2-2 3 .5.4 1-1 2.5l-9 10ZM8 13c-5 0-3 5-6 7 7 1 10-1 9-5',
}
// The raised dock uses softer outlines and separate colored inlays.
const dock = {
  select:['M4 6Q3 2 7 4L20 11q3 2-.6 3l-5.4 1-2.5 5Q10 23 9 20Z','M6 6l11 6-5 1-2 4Z'],
  translate:['M12 2v20M2 12h20M8.5 5.5 12 2l3.5 3.5M8.5 18.5 12 22l3.5-3.5M5.5 8.5 2 12l3.5 3.5m13-7L22 12l-3.5 3.5','M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0'],
  rotate:['M4.5 8A8.5 8.5 0 1 1 4 15M3 3l1 5.5 5-.8','M8.2 12a3.8 3.8 0 1 0 7.6 0 3.8 3.8 0 1 0-7.6 0'],
  scale:['M8 4H6Q3 4 3 7v11q0 3 3 3h11q3 0 3-3v-2M13 3h8v8M21 3l-9 9','M7 9h5q2 0 2 2v6H9q-2 0-2-2Z'],
  shear:['M9 5h11q2 0 1 2l-5 11q-.5 1.5-2 1.5H4q-2 0-1-2L7.5 6q.4-1 1.5-1','M8 5h7L9 19H3Z'],
  bone:['M21 3Q19 9 11.2 19.8a4.9 4.9 0 1 1-7-7Q13 6 21 3Z','M4.7 16.4a2.6 2.6 0 1 0 5.2 0 2.6 2.6 0 1 0-5.2 0'],
  deform:['M3 6q7 1 14-3 0 7 4 14-9 0-15 4Q6 13 3 6ZM10 6l3 13M6 14l12-4','M8.5 12a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0'],
  weight:['M3.5 13c0-6 5-8 8.5-11 4 3 8.5 6 8.5 11a8.5 8.5 0 1 1-17 0Z','M7 13q5-7 10 0a5 5 0 0 1-10 0'],
  paint:['M8 13 17 3q2-2 4 0t-1 4l-9 8M8 13c-5-1-3 5-6 7 6 2 11-.5 9-5Z','M8 13c-5-1-3 5-6 7 6 2 11-.5 9-5Z'],
}
const symbols = {
  'btn-show-bones':rail.bone,
  'btn-show-images':'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 16l5-5 5 5 3-3 5 5M15 8.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  'btn-show-mesh':'M3 4h18v16H3ZM3 12h18M12 4v16M3 4l9 8 9-8M3 20l9-8 9 8',
  'btn-clean-preview':'M2 12S6 5 12 5s10 7 10 7-4 7-10 7S2 12 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  'btn-sidebars':'M3 4h18v16H3ZM8 4v16M16 4v16',
  'btn-fit':'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  'btn-focus-selection':'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 1v5m0 12v5M1 12h5m12 0h5',
  'anim-panel':'M3 6h18v15H3ZM3 10h18M5 3h2m4 0h2m4 0h2M10 13l5 2.5-5 2.5Z',
  'inspector-panel':'M3 5h3m4 0h11M3 12h12m4 0h2M3 19h5m4 0h9M6 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0m9 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M8 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  'mix-panel':'M2 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M8 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0',
  'hierarchy':'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  'assets':'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  'sheet-heading':'M5 2h9l5 5v15H5ZM14 2v6h5M9 13h6m-6 4h4',
  'btn-huowan':'M10 3Q10 12 2 13q8 1 8 9 1-8 8-9-7-1-8-10Zm8-1v6m-3-3h6',
}
function glyph(parent, path, cls='') {
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  svg.setAttribute('class','ws-glyph '+cls)
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('viewBox','0 0 24 24')
  for (const part of Array.isArray(path)?path:[path]) {
    const node=document.createElementNS(ns,'path')
    node.setAttribute('d',part)
    svg.append(node)
  }
  parent.prepend(svg)
}
export function installWorkspace(t) {
  const get=id=>document.getElementById(id)
  const root=document.documentElement
  const library=get('left')
  const tabs=Array.from(document.querySelectorAll('[data-library]'))
  const toggle=get('btn-sidebars')
  const collapsed=new Set()
  function showPage(id) {
    library.dataset.page=id
    for(const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.library===id))
  }
  for(const tab of tabs){
    glyph(tab,symbols[tab.dataset.library])
    tab.onclick=()=>showPage(tab.dataset.library)
  }
  showPage('hierarchy')
  for(const b of document.querySelectorAll('#toolbar [data-tool]')){
    glyph(b,rail[b.dataset.tool],'ws-rail-icon')
    glyph(b,dock[b.dataset.tool],'ws-dock-icon')
  }
  for (const [id,path] of Object.entries(symbols)){
    const target=get(id)
    if (target) glyph(target.matches('.panel') ? target.querySelector('.panel-head') : target,path)
  }
  // A folded ribbon mark for the two new mastheads.
  glyph(document.querySelector('.brand'),['M2 5Q10 2 15 15L23 20Q14 24 9 13Z','M1 19 8 13l3 4Q7 20 1 19ZM12 8Q17 2 23 4L16 13Z'],'ws-mark')
  function sync() {
    const off=collapsed.has(root.dataset.theme)
    get('workspace').classList.toggle('panels-away',off)
    toggle.setAttribute('aria-pressed',String(off))
    toggle.title=t(off?'展开侧栏':'收起侧栏')
    toggle.setAttribute('aria-label',toggle.title)
  }
  toggle.onclick=()=>{
    const id=root.dataset.theme
    if(collapsed.has(id))collapsed.delete(id)
    else collapsed.add(id)
    sync()
  }
  document.querySelector('.skip-links [href="#inspector-panel"]').addEventListener('click',()=>{
    collapsed.delete(root.dataset.theme)
    sync()
  })
  sync()
  return {sync}
}
