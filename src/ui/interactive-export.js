// Export only the runtime modules. The native document is inert JSON, never source code.
import {runtimeNotice,gpl} from '../core/runtime-license.js'
import { saveProject } from '../editor/io.js'

const modules = [
  'core/math.js', 'core/studio-rules.js', 'core/warp.js', 'core/motion.js', 'core/spine.js', 'core/spine-write.js', 'core/spine43.js',
  'core/atlas.js', 'core/assets.js', 'core/skeleton.js', 'core/controller.js',
  'core/particles.js', 'render/particle-sprites.js', 'render/renderer.js',
]

async function runtimeMap() {
  const paths = new Map(modules.map(path => [new URL('../' + path, import.meta.url).href, 'shadow/' + path]))
  const imports = Object.create(null)
  await Promise.all([...paths].map(async ([url, key]) => {
    const response = await fetch(url, { mode: 'same-origin', redirect: 'error' })
    if (!response.ok) throw new Error('无法读取播放模块 ' + key + ' (' + response.status + ')')
    // A data: module has no base URL. Rewrite static relative imports to the
    // closed set of names above, including re-exports such as spine-write.
    const code = (await response.text()).replace(/(\bfrom\s*)(["'])(\.\.?\/[^"'\r\n]+)\2/g, (_, prefix, quote, spec) => {
      const mapped = paths.get(new URL(spec, url).href)
      if (!mapped) throw new Error('未打包的本地播放模块 ' + spec)
      return prefix + quote + mapped + quote
    })
    const bytes = new TextEncoder().encode(code)
    let binary = ''
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
    imports[key] = 'data:text/javascript;base64,' + btoa(binary)
  }))
  return JSON.stringify({ imports })
}

// Serialized verbatim as a module, with no closure over the editor or the project.
async function startPlayer() {
  const el = id => document.getElementById(id)
  const fail = error => {
    el('notice').hidden = false
    el('notice').textContent = '播放失败 · ' + (error.message || error)
    el('notice').setAttribute('role', 'alert')
  }
  try {
    const [
      { MotionController }, { Skeleton, sampleMulti }, { inputValues }, { describeGuard },
      { Renderer }, { Assets }, { normalizeDoc },
    ] = await Promise.all([
      import('shadow/core/controller.js'), import('shadow/core/skeleton.js'), import('shadow/core/motion.js'), import('shadow/core/studio-rules.js'),
      import('shadow/render/renderer.js'), import('shadow/core/assets.js'), import('shadow/core/spine.js'),
    ])
    const project = JSON.parse(el('project').textContent)
    const doc = normalizeDoc(project.doc)
    const title = project.name || '未命名'
    document.title = title + ' · 影舞'
    el('title').textContent = title
    const decode = async item => {
      if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(item.image)) throw new Error('无效的内嵌图片 · ' + item.name)
      const image = new Image()
      image.src = item.image
      await image.decode()
      return { image, width: image.naturalWidth, height: image.naturalHeight }
    }
    const assets = new Assets()
    const pages = Object.create(null)
    const packed = project.assets
    await Promise.all(packed.pages.filter(p => p.image).map(async p => { pages[p.name] = await decode(p) }))
    if (packed.atlasText) assets.addAtlas(packed.atlasText, pages)
    const decoded = await Promise.all(packed.images.map(decode))
    packed.images.forEach((item, i) => assets.addImage(item.name, decoded[i]))
    const canvas = el('stage')
    const renderer = new Renderer(canvas)
    const rig = new Skeleton(doc)
    rig.setSkinLayers(project.editor.skinLayers || [project.editor.skin])
    const hidden = new Set(project.editor.hiddenSlots)
    const inputs = doc.studio?.inputs || []
    const transitions = doc.studio?.transitions || []
    const clips = Object.keys(doc.animations)
    const ctl = new MotionController(rig, project.view.animName)
    ctl.listen(canvas)
    const clip = el('clip')
    for (const name of clips) clip.add(new Option(name, name))
    if (!clips.length) {
      clip.add(new Option('初始姿态', ''))
      clip.disabled = true
    }
    const rows = inputs.map(p => {
      const row = document.createElement('label')
      const text = document.createElement('span')
      const listener = { pointerX: '水平指针', pointerY: '垂直指针', pressed: '按住' }[p.listener]
      text.textContent = p.name + (listener ? ' · ' + listener : '')
      const output = document.createElement('output')
      const slider = document.createElement('input')
      slider.type = 'range'
      slider.min = p.min
      slider.max = p.max
      slider.step = 'any'
      slider.setAttribute('aria-label', p.name)
      slider.addEventListener('input', () => { ctl.set(p.name, slider.valueAsNumber); redraw() })
      row.append(text, output, slider)
      el('inputs').append(row)
      return { p, output, slider }
    })
    const links = transitions.map(edge => {
      const li = document.createElement('li')
      const condition = edge.input || edge.conditions?.length || edge.hold ? describeGuard(edge) : '自动'
      const small = document.createElement('small')
      small.textContent = condition + ' · 停留 ' + (edge.exit || 0) + ' s · 渐变 ' + (edge.fade || 0) + ' s'
      li.append(edge.from + ' → ' + edge.to, small)
      el('edges').append(li)
      return li
    })
    el('parameters').hidden = !rows.length
    el('machine').hidden = !links.length
    el('hint').hidden = !inputs.some(p => p.listener)

    // Keep a stable camera through transitions. Fit again on demand for poses
    // driven outside the initial animation bounds.
    let bounds
    function includePose() {
      if (rig.doc.studio?.particles?.length) {
        const {x,y,w,h}=rig.computeBounds()
        if(!bounds)bounds={l:x,b:y,r:x+w,t:y+h}
        bounds.l=Math.min(bounds.l,x);bounds.b=Math.min(bounds.b,y)
        bounds.r=Math.max(bounds.r,x+w);bounds.t=Math.max(bounds.t,y+h)
        return
      }
      for (const slot of rig.slots) {
        if (hidden.has(slot.name)) continue
        const att = rig.currentAttachment(slot)
        if (!att || !['region', 'mesh', 'linkedmesh'].includes(att.type || 'region')) continue
        const vertices = rig.computeWorldVertices(slot, att, slot.deform?.data)
        for (let i = 0; i < vertices.length; i += 2) {
          const x = vertices[i], y = vertices[i + 1]
          if (!bounds) bounds = { l: x, r: x, b: y, t: y }
          bounds.l = Math.min(bounds.l, x)
          bounds.r = Math.max(bounds.r, x)
          bounds.b = Math.min(bounds.b, y)
          bounds.t = Math.max(bounds.t, y)
        }
      }
    }
    includePose()
    for (const name of [ctl.name, ...clips.filter(c => c !== ctl.name)].slice(0, 16)) {
      if (!name) continue
      const duration = rig.animDuration(name)
      for (const phase of [0, 0.5, 1]) {
        rig.applyAnimationAtTime(name, phase * duration, false)
        includePose()
      }
    }
    let playing = true, last = 0, dirty = true
    function redraw() { dirty = true }
    function paint() {
      const b = bounds || { l: -50, r: 50, b: -50, t: 50 }
      const zoom = .82 * Math.min(canvas.clientWidth / Math.max(1, b.r - b.l), canvas.clientHeight / Math.max(1, b.t - b.b))
      renderer.begin({ x: (b.l + b.r) / 2, y: (b.b + b.t) / 2, zoom }, null, [0, 0, 0, 0])
      renderer.drawSkeleton(rig, assets, { hidden, meshFlipV: project.view.meshFlipV })
      const time = ctl.localTime(ctl.name, ctl.elapsed)
      const values = inputValues(rig, rig.animations[ctl.name], time, sampleMulti)
      for (const { p, output, slider } of rows) {
        const value = values[p.name]
        if (slider.valueAsNumber !== value) slider.value = value
        const label = String(Math.round(value * 1000) / 1000)
        if (output.value !== label) output.value = label
      }
      const name = ctl.name || ''
      if (clip.value !== name) clip.value = name
      const state = (ctl.previous ? ctl.previous.name + ' → ' : '') + (name || '初始姿态')
      if (el('state').textContent !== state) el('state').textContent = state
      el('clock').textContent = time.toFixed(2) + ' s'
      for (const [i, edge] of transitions.entries()) {
        links[i].classList.toggle('active', el('auto').checked && edge.from === name)
      }
    }
    function tick(now) {
      try {
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
        last = now
        if (playing || dirty) {
          if (playing) ctl.update(dt)
          else ctl.pose()
          paint()
          dirty = false
        }
        requestAnimationFrame(tick)
      } catch (error) { fail(error) }
    }
    clip.onchange = () => { ctl.reset(clip.value); redraw() }
    el('restart').onclick = () => { ctl.reset(ctl.name); redraw() }
    el('toggle').onclick = () => {
      playing = !playing
      el('toggle').textContent = playing ? '暂停' : '播放'
      redraw()
    }
    el('auto').onchange = () => {
      const studio = doc.studio ||= {}
      studio.transitions = el('auto').checked ? transitions : []
      redraw()
    }
    el('reset').onclick = () => {
      for (const key of Object.keys(ctl.inputs)) delete ctl.inputs[key]
      redraw()
    }
    el('fit').onclick = () => { bounds = null; includePose(); redraw() }
    new ResizeObserver(redraw).observe(canvas)
    for (const event of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel']) canvas.addEventListener(event, redraw)
    el('notice').hidden = true
    requestAnimationFrame(tick)
  } catch (error) { fail(error) }
}

export async function exportInteractive(state) {
  const [{ text }, map] = await Promise.all([saveProject(state, { download: false }), runtimeMap()])
  // Keep even literal script closing tags and HTML comment delimiters inert.
  const escaped = text.replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(20))))
  const page = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' data:; style-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>影舞 · 互动播放</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
details pre{white-space:pre-wrap;overflow-wrap:anywhere}
[hidden]{display:none!important}
:root{color-scheme:dark;--paper:#e6edf5;--muted:#99a9bb;--line:#2f3a49;--mint:#8be4cb}
body{margin:0;background:#10161e;color:var(--paper);font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif}
main{display:grid;grid-template-columns:minmax(0,1fr) 304px;height:100vh;height:100dvh}
figure{margin:0;position:relative;min-width:0;min-height:0;overflow:hidden;background:radial-gradient(ellipse at center,#273443,#10161e 85%)}
canvas{display:block;width:100%;height:100%;touch-action:none}
figcaption,#hint{position:absolute;left:18px;right:18px;pointer-events:none;display:flex;justify-content:space-between;gap:12px}
figcaption{top:16px;align-items:flex-start}
#state,#clock{border:1px solid #ffffff26;border-radius:7px;background:#10161eca;padding:4px 10px;font-variant-numeric:tabular-nums}
#clock{white-space:nowrap;color:var(--mint)}
#hint{bottom:10px;justify-content:center;color:var(--muted);font-size:12px;text-shadow:0 1px 3px black}
#notice{position:absolute;inset:0;display:grid;place-content:center;background:#10161e;padding:20px}
aside{background:#171f2a;border-left:1px solid var(--line);padding:24px 22px;overflow:auto;overflow-wrap:anywhere}
header{color:var(--mint);font-size:12px;letter-spacing:2px}
h1{font-size:21px;margin:6px 0 18px;line-height:1.3}
h2{margin:0;font-size:14px;font-weight:600}
section{margin-top:21px;padding-top:18px;border-top:1px solid var(--line)}
nav,.heading,#inputs label{display:flex;align-items:center;gap:8px}
.heading,#inputs label{justify-content:space-between}
nav{margin-top:9px}
button,select{font:inherit;color:inherit;border-radius:7px;border:1px solid #3b485a;background:#253142;padding:7px;cursor:pointer}
button:hover,select:hover{border-color:var(--mint)}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--mint);outline-offset:3px}
nav button{flex:1}
#toggle{background:var(--mint);color:#0f2626;font-weight:600}
select{display:block;width:100%;margin-top:6px}
input{accent-color:var(--mint)}
input[type=range]{width:100%;margin:1px 0 4px}
#inputs label{flex-wrap:wrap;margin-top:14px}
#inputs span{max-width:80%;color:var(--muted)}
output{color:var(--mint);font-variant-numeric:tabular-nums}
#reset,.heading label{font-size:12px;white-space:nowrap}
#reset{padding:3px 8px}
ol{list-style:none;padding:0}
li{padding:7px 10px;margin:8px 0;border-left:2px solid var(--line);color:var(--muted)}
li.active{background:#8be4cb0c;border-color:var(--mint);color:var(--paper)}
small{display:block;color:var(--muted);margin-top:4px}
@media(max-width:720px){main{grid-template-columns:1fr;grid-template-rows:54dvh auto;height:auto}figure{position:sticky;top:0;z-index:1;height:54vh;height:54dvh}aside{border-left:none;border-top:1px solid var(--line);padding:16px 20px;overflow:visible}}
</style>
<script type="importmap" nonce="${nonce}">${map}</script>
</head>
<body>
<main>
<figure>
  <canvas id="stage" aria-label="互动动画"></canvas>
  <figcaption><span id="state"></span><span id="clock"></span></figcaption>
  <p id="hint" hidden>移动或按住指针以调整参数</p>
  <div id="notice">正在加载内嵌资源…</div>
</figure>
<aside>
  <header>影舞 / 互动播放</header>
  <h1 id="title"></h1>
  <label for="clip">当前动作</label><select id="clip"></select>
  <nav><button id="toggle">暂停</button><button id="restart">重播</button><button id="fit">适配</button></nav>
  <section id="parameters" hidden>
    <div class="heading"><h2>参数</h2><button id="reset">恢复默认</button></div>
    <div id="inputs"></div>
  </section>
  <section id="machine" hidden>
    <div class="heading"><h2>状态转换</h2><label><input type="checkbox" id="auto" checked> 自动转换</label></div>
    <ol id="edges"></ol>
  </section>
  <details><summary>Shadow Dance Runtime · GPL-3.0-only</summary><pre>${(runtimeNotice+'\n'+gpl).replaceAll('&','&amp;').replaceAll('<','&lt;')}</pre></details>
</aside>
</main>
<script type="application/json" id="project">${escaped}</script>
<script type="module" nonce="${nonce}">(${startPlayer.toString()})()</script>
</body>
</html>`
  return { blob: new Blob([page], { type: 'text/html;charset=utf-8' }) }
}
