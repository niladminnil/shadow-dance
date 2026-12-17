// The editor's native canvas surfaces share the UI theme. Keep palette lookups
// out of the rendering engine, exported scenes and per-vertex/per-key loops.
import { parseColor } from '../core/math.js'

const classicTimeline = {
  surface:'#171c28', stripe:'#1b2130', sidebar:'#1b2231', group:'#222a3b', heading:'#273146',
  divider:'#333e55', groupRule:'rgba(0,0,0,.35)', tick:'#586586', minor:'rgba(255,255,255,.06)',
  grid:'rgba(255,255,255,.035)', link:'rgba(150,170,190,.18)', duration:'rgba(255,211,141,.65)',
  text:'#bec8db', muted:'#99a8c0', strong:'#edf0f8', activeText:'#f1eaff', active:'#301f43', accent:'#b29bff',
  marquee:'#ad99ff33', emphasis:'#d3c5ff', key:'#ad99ff', keyBorder:'rgba(0,0,0,.65)',
  selected:'#ffd38d', playhead:'#ffd38d', playheadText:'#111723', badgeRadius:0,
  curveSelection:'#343052', curveGrid:'#ffffff15', handle:'#ffe5b7', valueHalo:0,
  channels:['#8bd5ff','#ffb180','#b9ef91','#e9a6fc','#f5d96b','#82e9ce','#ffa6be'],
}

const atelierTimeline = {
  surface:'#faf9f6', stripe:'#f4f3ef', sidebar:'#f5f4f0', group:'#ebeae5', heading:'#e7e6e1',
  divider:'#c9c8c3', groupRule:'#1717171c', tick:'#807f7a', minor:'#17171730',
  grid:'#17171714', link:'#17171740', duration:'#a24639b3',
  text:'#363632', muted:'#61605c', strong:'#171717', activeText:'#ffffff', active:'#20201f', accent:'#e46154',
  marquee:'#17171717', emphasis:'#171717', key:'#30302e', keyBorder:'#17171744',
  selected:'#c63831', playhead:'#cc453e', playheadText:'#ffffff', badgeRadius:1,
  curveSelection:'#deddd7', curveGrid:'#17171720', handle:'#924035', valueHalo:3,
  channels:['#252523','#af4f2b','#267056','#754f96','#82621a','#116381','#994061'],
}

const auroraTimeline = {
  surface:'#f9fbfd', stripe:'#f0f5f9', sidebar:'#f3f7fa', group:'#e4ecf2', heading:'#dee7f0',
  divider:'#c5cedb', groupRule:'#4b45621c', tick:'#767389', minor:'#53496833',
  grid:'#53496819', link:'#5a476a4d', duration:'#984469ac',
  text:'#45455b', muted:'#5c5a70', strong:'#333047', activeText:'#45294e', active:'#e9dcef', accent:'#8e5583',
  marquee:'#95599624', emphasis:'#624c79', key:'#624c79', keyBorder:'#34264544',
  selected:'#b03060', playhead:'#b34168', playheadText:'#ffffff', badgeRadius:7,
  curveSelection:'#e9dcef', curveGrid:'#53496826', handle:'#90466c', valueHalo:3,
  channels:['#65408b','#a2502b','#146b5a','#394b99','#7d6020','#1e638a','#a4376a'],
}

// Tool colors use the actual stage brightness. A light UI can still surround
// a dark custom background, including a saved transparency checkerboard.
const classicTools = {
  slot:'rgba(77,159,224,0.9)', mesh:'rgba(232,163,61,0.55)', vertex:'rgba(232,163,61,0.9)',
  ik:'rgba(120,220,180,0.8)', gizmo:'rgba(255,212,121,0.9)', knob:'rgba(255,212,121,0.95)',
  mask:'rgba(120,220,180,0.9)', maskFill:'rgba(120,220,180,0.08)', point:'#78dcb4',
  deform:'rgba(120,220,180,0.85)', hover:'#ffd479', weightText:'rgba(255,255,255,.85)',
}
const lightTools = {
  slot:'#205990', mesh:'#91500bb3', vertex:'#864409',
  ik:'#09654fdb', gizmo:'#a53e18', knob:'#a53e18',
  mask:'#097458', maskFill:'#0974581a', point:'#097458',
  deform:'#126b58', hover:'#ad361e', weightText:'#151b27',
}

const classic = {
  timeline:classicTimeline, dark:classicTools, light:classicTools,
  label:{ fill:'#151f30', border:'#7799b5', text:'#ebf6ff' },
  selectedLabel:{ fill:'#151f30', border:'#d5a04f', text:'#ffe2a1' },
}
const atelier = {
  timeline:atelierTimeline, dark:classicTools, light:lightTools,
  label:{ fill:'#faf9f6', border:'#3b3a37', text:'#171717' },
  selectedLabel:{ fill:'#171717', border:'#faf9f6', text:'#ffffff' },
  gridColors:{
    grid:parseColor('#29282327'), axisOutline:parseColor('#5a55494a'),
    verticalAxis:parseColor('#aa443a'), horizontalAxis:parseColor('#26634f'),
  },
}
const aurora = {
  timeline:auroraTimeline, dark:classicTools,
  light:{ ...lightTools, slot:'#614486', mesh:'#834926b8', gizmo:'#aa375c', knob:'#aa375c', hover:'#aa375c' },
  label:{ fill:'#fcf9ff', border:'#624c79', text:'#443051' },
  selectedLabel:{ fill:'#51395f', border:'#ffe2de', text:'#fffafd' },
  gridColors:{
    grid:parseColor('#453d632d'), axisOutline:parseColor('#52436052'),
    verticalAxis:parseColor('#a03861'), horizontalAxis:parseColor('#176358'),
  },
}

export function editorPalette() {
  const theme = globalThis.document?.documentElement?.dataset?.theme
  return theme === 'atelier' ? atelier : theme === 'aurora' ? aurora : classic
}
