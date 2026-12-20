import { propertyTracks } from './curves.js'
// 骨匠 OSSA — 面板：层级 / 属性 / 资源 / 动画 / 菜单 / 对话框
import { parseColor, formatColor, colorCss, colorToHexInput, fmtNum, escapeHtml, clamp } from '../core/math.js'
import { docStats, animationDuration } from '../core/spine.js'
import { createTranslator, formatDecimal, formatShortcut } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { skinComposeMessages } from '../i18n/skin-compose.js'
import { hierarchyMessages } from '../i18n/hierarchy.js'

const t = createTranslator({ ...editorMessages, ...skinComposeMessages })
const tHierarchy = createTranslator(hierarchyMessages)
const h = (key, vars) => escapeHtml(t(key, vars))

export const TRACK_LABEL = { rotate: '旋转', translate: '平移', scale: '缩放', shear: '剪切' }

export class Panels {
  constructor(state, app) {
    this.state = state
    this.app = app
    this.hierTab = 'bones'
    this.hierFilter = ''
    this.hierDoc = state.doc
    this.assetFilter = ''
    this.thumbCache = new Map()
    this.assetSel = null
    this._bind()
  }

  _bind() {
    const $ = (id) => document.getElementById(id)
    const tabs = $('hier-tabs')
    tabs.addEventListener('click', (e) => {
      const tab = e.target.closest('button[data-tab]')
      if (!tab) return
      this.hierTab = tab.dataset.tab
      for (const button of tabs.querySelectorAll('button')) {
        const active = button === tab
        button.classList.toggle('active', active)
        button.setAttribute('aria-selected', String(active))
        button.tabIndex = active ? 0 : -1
      }
      $('hierarchy-body').setAttribute('aria-labelledby', tab.id)
      this.renderHierarchy()
    })
    tabs.addEventListener('keydown', (e) => {
      const tab = e.target.closest('button[data-tab]')
      const buttons = [...tabs.querySelectorAll('button')]
      if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const index = buttons.indexOf(tab)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
        : (index + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
      buttons[next].focus()
      buttons[next].click()
    })
    for (const id of ['hierarchy-body', 'assets-body', 'anim-body']) {
      $(id).addEventListener('keydown', (e) => this.onListKey(e, $(id)))
    }
    this.hierarchySearch = {
      bar: $('hierarchy-search'),
      field: $('hier-search-input'),
      label: $('hier-search-label'),
      clear: $('hier-search-clear'),
      status: $('hier-search-status'),
      body: $('hierarchy-body'),
    }
    const { field, clear } = this.hierarchySearch
    field.addEventListener('input', () => this.setHierarchyFilter(field.value))
    field.addEventListener('keydown', (event) => this.onHierarchySearchKey(event))
    clear.addEventListener('click', () => {
      field.focus()
      this.setHierarchyFilter('')
    })
    $('hier-add').addEventListener('click', () => this.onHierAdd())
    $('anim-add').addEventListener('click', () => {
      const name = this.state.addAnimation()
      this.renderAll()
      this.state.emit('toast', { text: t("已新建动画 {name}", { name }), type: 'ok' })
    })
    $('assets-import').addEventListener('click', () => this.app.importImages())
    const skinSel = $('skin-select')
    if (skinSel) {
      skinSel.addEventListener('change', () => {
        this.state.setSkin(skinSel.value)
      })
    }
    const mixBody = $('mix-body')
    if (mixBody) {
      mixBody.addEventListener('change', (e) => this.onMixChange(e))
      mixBody.addEventListener('input', (e) => this.onMixChange(e))
      mixBody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-act="del"]')
        if (!btn) return
        const row = btn.closest('[data-i]')
        if (row) { this.state.removeMixLayer(+row.dataset.i); this.renderMix() }
      })
    }
    const mixEnable = $('mix-enable')
    if (mixEnable) mixEnable.addEventListener('change', (e) => this.state.setMixEnabled(e.target.checked))
    $('hierarchy-body').addEventListener('click', (e) => this.onHierClick(e))
    $('hierarchy-body').addEventListener('dblclick', (e) => this.onHierDblClick(e))
    $('hierarchy-body').addEventListener('contextmenu', (e) => this.onHierContext(e))
    $('anim-body').addEventListener('click', (e) => this.onAnimClick(e))
    $('anim-body').addEventListener('dblclick', (e) => this.onAnimDblClick(e))
    $('anim-body').addEventListener('contextmenu', (e) => this.onAnimContext(e))
    $('assets-body').addEventListener('click', (e) => this.onAssetClick(e))
    $('assets-body').addEventListener('dblclick', (e) => this.onAssetDblClick(e))
    $('assets-body').addEventListener('input', (e) => {
      if (e.target.id === 'asset-search') { this.assetFilter = e.target.value; this.renderAssets() }
    })
    $('inspector-body').addEventListener('mousedown', (e) => this.onNumDown(e))
    $('inspector-body').addEventListener('change', (e) => this.onInspChange(e))
    $('inspector-body').addEventListener('click', (e) => this.onInspAction(e))
    this.state.on('sel', () => { this.renderHierarchy(); this.renderInspector() })
    this.state.on('rebuild', () => this.renderAll())
    this.state.on('anim', () => { this.renderAnimList(); this.renderInspector() })
    this.state.on('doc', () => this.renderInspector())
  }

  onListKey(event, panel) {
    if (!event.target.matches('.row-select, .asset-item')) return
    if (event.target.matches('.asset-item') && event.key === 'Enter' && (event.altKey || event.ctrlKey)) {
      event.preventDefault()
      this.onAssetDblClick(event)
      return
    }
    const items = [...panel.querySelectorAll('.row-select, .asset-item')]
    const index = items.indexOf(event.target)
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0
    if (!step && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : clamp(index + step, 0, items.length - 1)
    setListTabStop(panel, items[next])
    items[next].focus()
  }

  renderAll() {
    this.renderHierarchy()
    this.renderInspector()
    this.renderAssets()
    this.renderAnimList()
    this.renderMix()
  }

  // ---------------------------------------------------------------- 动画混合
  renderMix() {
    const el = document.getElementById('mix-body')
    if (!el) return
    const s = this.state
    const names = Object.keys(s.doc.animations || {})
    const enable = document.getElementById('mix-enable')
    if (enable) enable.checked = s.mixEnabled
    if (!names.length) { el.innerHTML = `<div class="insp-empty">${h("没有动画可混合")}</div>`; return }
    let html = ''
    s.mixLayers.forEach((l, i) => {
      html += `<div class="mix-row" data-i="${i}">
        <select data-prop="name">${names.map((n) => `<option ${n === l.name ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select>
        <input type="range" data-prop="alpha" min="0" max="1" step="0.05" value="${l.alpha}" title="${h("混合权重")}">
        <span class="mix-val">${Math.round((l.alpha || 0) * 100)}%</span>
        <input type="number" data-prop="offset" value="${l.offset || 0}" step="0.1" style="width:50px" title="${h("时间偏移（秒）")}">
        <button class="icon" data-act="del" title="${h("移除")}">×</button>
      </div>`
    })
    html += `<div class="insp-empty" style="padding:6px 8px">${h("每层用「播放头 + 偏移」取自己的时间，按 alpha 从上到下混合。")}<br>${h("适合预览 idle → attack 的过渡。")}</div>`
    el.innerHTML = html
  }

  onMixChange(e) {
    const t = e.target
    if (!t.dataset || !t.dataset.prop) return
    const row = t.closest('[data-i]')
    if (!row) return
    const i = +row.dataset.i
    const s = this.state
    if (t.dataset.prop === 'alpha') {
      const v = parseFloat(t.value)
      const label = row.querySelector('.mix-val')
      if (label) label.textContent = Math.round(v * 100) + '%'
      s.setMixLayer(i, { alpha: v })
    } else if (t.dataset.prop === 'name') {
      s.setMixLayer(i, { name: t.value })
    } else if (t.dataset.prop === 'offset') {
      s.setMixLayer(i, { offset: parseFloat(t.value) || 0 })
    }
  }

  // ---------------------------------------------------------------- 层级
  onHierAdd() {
    const s = this.state
    if (this.hierTab === 'slots') {
      if (!s.sel.bone) { s.emit('toast', { text: t("先选择一根骨骼"), type: 'err' }); return }
      s.addSlot(s.sel.bone, null)
      this.renderAll()
    } else {
      s.addBone(s.sel.bone)
      this.renderAll()
    }
  }

  setHierarchyFilter(value) {
    const { body, field } = this.hierarchySearch
    this.hierFilter = value
    if (field.value !== value) field.value = value
    this.renderHierarchy()
    body.scrollTop = 0
    if (!value) {
      const selected = body.querySelector('.row-select[aria-pressed="true"]')
      if (selected) body.scrollTop = Math.max(0, selected.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom)
    }
  }

  onHierarchySearchKey(event) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape' && this.hierFilter) {
      event.preventDefault()
      this.setHierarchyFilter('')
      return
    }
    const query = hierarchySearchTerm(this.hierFilter)
    if (event.key !== 'ArrowDown' && !(event.key === 'Enter' && query)) return
    const { body } = this.hierarchySearch
    const first = body.querySelector(query ? '[data-hier-match] .row-select' : '.row-select[tabindex="0"]')
    if (!first) return
    event.preventDefault()
    setListTabStop(body, first)
    first.focus()
    if (event.key === 'Enter') first.click()
  }

  renderHierarchySearch(query, matches) {
    const { bar, field, label, clear, status } = this.hierarchySearch
    bar.hidden = this.hierTab === 'constraints'
    if (bar.hidden) return
    const slots = this.hierTab === 'slots'
    field.placeholder = tHierarchy(slots ? '筛选插槽' : '筛选骨骼')
    label.textContent = tHierarchy(slots ? '按名称筛选插槽' : '按名称筛选骨骼')
    const clearLabel = tHierarchy('清除筛选')
    clear.title = clearLabel
    clear.setAttribute('aria-label', clearLabel)
    clear.disabled = !this.hierFilter
    const message = query
      ? (matches ? tHierarchy('匹配 {count} 项', { count: formatDecimal(matches, 0) }) : tHierarchy('没有匹配的名称'))
      : ''
    if (status.textContent !== message) status.textContent = message
  }

  skinOptions() {
    const { skinLayers, skinOrder, activeSkin } = this.state.skel
    const combined = skinLayers.length > 1
    const options = skinOrder.map((name) => {
      const label = escapeHtml(name)
      return `<option value="${label}" ${!combined && name === activeSkin ? 'selected' : ''}>${label}</option>`
    })
    if (combined) options.unshift(`<option value="" disabled selected>${h('组合外观（{count} 层）', { count: skinLayers.length })}</option>`)
    return options.join('')
  }

  renderHierarchy() {
    const s = this.state
    const { body: el, field } = this.hierarchySearch
    if (!s.skel) return
    if (this.hierDoc !== s.doc) {
      this.hierDoc = s.doc
      if (!s.dirty) this.hierFilter = field.value = ''
    }
    const query = this.hierTab === 'constraints' ? '' : hierarchySearchTerm(this.hierFilter)
    let matchCount = 0
    const skinSel = document.getElementById('skin-select')
    if (skinSel) {
      skinSel.innerHTML = this.skinOptions()
      skinSel.title = t("皮肤（{count}）", { count: s.skel.skinOrder.length })
    }
    const compose = document.getElementById('btn-skin-compose')
    if (compose) compose.hidden = s.skel.skinOrder.length < 2
    let html = '<div class="tree" role="list">'
    if (this.hierTab === 'bones') {
      const bones = s.skel.bones
      const roots = bones.filter((bone) => !bone.parent)
      const matches = new Set(query ? bones.filter((bone) => hierarchySearchTerm(bone.name).includes(query)) : [])
      const context = new Set()
      for (const match of matches) {
        for (let bone = match; bone && !context.has(bone); bone = bone.parent) context.add(bone)
      }
      matchCount = matches.size
      const walk = (b) => {
        if (query && !context.has(b)) return
        const sel = s.sel.bone === b.name
        const matched = matches.has(b)
        const name = escapeHtml(b.name)
        const title = query && matched ? escapeHtml(hierarchyBonePath(b)) : name
        const hasChildren = query ? b.children.some((index) => context.has(bones[index])) : b.children.length
        const badge = b.length ? '' : `<span class="row-badge">${h("点")}</span>`
        html += `<div class="tree-row ${sel ? 'sel' : ''}${query && !matched ? ' hier-context' : ''}" data-bone="${name}" ${matched ? 'data-hier-match' : ''} style="--depth:${Math.min(6, b.depth || 0)}" role="listitem">
          <button type="button" class="row-select" aria-pressed="${sel}" title="${title}"><span class="twist" aria-hidden="true">${hasChildren ? '▾' : ''}</span>
          <span class="row-name">${name}</span>${badge}</button>
          <span class="row-tools">
            <button data-act="addchild" aria-label="${h("新建子骨骼")}" title="${h("新建子骨骼")}">＋</button>
            <button data-act="del" aria-label="${h("删除骨骼")}" title="${h("删除骨骼")}">×</button>
          </span></div>`
        for (const ci of b.children) walk(s.skel.bones[ci])
      }
      for (const r of roots) walk(r)
      if (!query && !roots.length) html += `<div class="insp-empty">${h("还没有骨骼。用工具栏「骨骼」工具在视口里拖一下即可创建。")}</div>`
    } else if (this.hierTab === 'slots') {
      for (const slot of s.skel.slots) {
        if (query && !hierarchySearchTerm(slot.name).includes(query)) continue
        matchCount++
        const sel = s.sel.slot === slot.name
        const c = slot.setupColor
        const hid = s.isSlotHidden(slot.name)
        const name = escapeHtml(slot.name)
        const title = query && slot.bone ? escapeHtml(hierarchyBonePath(slot.bone) + ' › ' + slot.name) : name
        html += `<div class="tree-row ${sel ? 'sel' : ''} ${hid ? 'slot-hidden' : ''}" data-slot="${name}" ${query ? 'data-hier-match' : ''} role="listitem">
          <button type="button" class="row-select" aria-pressed="${sel}" title="${title}"><span class="swatch" aria-hidden="true" style="background:${colorCss(c)}"></span>
          <span class="row-name">${name}</span>
          <span class="row-badge" aria-hidden="true">${escapeHtml(slot.bone ? slot.bone.name : '')}</span></button>
          <button type="button" class="eye ${hid ? 'off' : ''}" data-act="hide" aria-pressed="${!hid}" aria-label="${h("{name}图层可见性", { name: slot.name })}" title="${hid ? t("显示图层") : t("隐藏图层")}">${hid ? '○' : '◉'}</button>
          <span class="row-tools">
            <button data-act="up" aria-label="${h("上移（更晚绘制）")}" title="${h("上移（更晚绘制）")}">↑</button>
            <button data-act="down" aria-label="${h("下移（更早绘制）")}" title="${h("下移（更早绘制）")}">↓</button>
            <button data-act="del" aria-label="${h("删除插槽")}" title="${h("删除插槽")}">×</button>
          </span></div>`
      }
      if (!query && !s.skel.slots.length) html += `<div class="insp-empty">${h("没有插槽。选中骨骼后点右上角 ＋ 新建。")}</div>`
    } else {
      const items = [
        ...s.skel.iks.map((c) => ({ kind: 'IK', c })),
        ...s.skel.transforms.map((c) => ({ kind: t("变换"), c })),
        ...s.skel.paths.map((c) => ({ kind: t("路径"), c })),
      ]
      for (const { kind, c } of items) {
        html += `<div class="tree-row" data-constraint="${escapeHtml(c.name)}" role="listitem">
          <span class="row-badge">${kind}</span>
          <span class="row-name">${escapeHtml(c.name)}</span>
          <span class="spacer"></span>
          <span class="row-badge">${escapeHtml(c.target ? (c.target.name || '') : '')}</span>
        </div>`
      }
      if (!items.length) html += `<div class="insp-empty">${h("没有约束。IK / 变换约束会在导入 Spine 数据时自动识别。")}</div>`
    }
    html += '</div>'
    if (query && !matchCount) html += `<div class="insp-empty">${escapeHtml(tHierarchy('没有匹配的名称'))}</div>`
    renderPanel(el, html)
    this.renderHierarchySearch(query, matchCount)
  }

  onHierClick(e) {
    const row = e.target.closest('.tree-row')
    if (!row) return
    const act = e.target.closest('button[data-act]')
    const s = this.state
    if (row.dataset.bone != null) {
      const name = row.dataset.bone
      if (act) {
        const a = act.dataset.act
        if (a === 'addchild') { s.addBone(name); this.renderAll(); return }
        if (a === 'del') { s.deleteBone(name); this.renderAll(); return }
      }
      s.selectBone(name, e.shiftKey)
    } else if (row.dataset.slot != null) {
      const name = row.dataset.slot
      if (act) {
        const a = act.dataset.act
        if (a === 'hide') { s.toggleSlotHidden(name); this.renderHierarchy(); return }
        if (a === 'del') { s.deleteSlot(name); this.renderAll(); return }
        if (a === 'up') { s.moveSlot(name, 1); this.renderAll(); return }
        if (a === 'down') { s.moveSlot(name, -1); this.renderAll(); return }
      }
      s.selectSlot(name)
    }
  }

  onHierDblClick(e) {
    const row = e.target.closest('.tree-row')
    if (!row) return
    const s = this.state
    if (row.dataset.bone != null) {
      const name = row.dataset.bone
      const nn = prompt(t("重命名骨骼"), name)
      if (nn) { s.renameBone(name, nn); this.renderAll() }
    }
  }

  onHierContext(e) {
    const row = e.target.closest('.tree-row')
    if (!row) return
    e.preventDefault()
    const s = this.state
    const items = []
    if (row.dataset.bone != null) {
      const name = row.dataset.bone
      s.selectBone(name)
      items.push({ label: t("新建子骨骼"), action: () => { s.addBone(name); this.renderAll() } })
      items.push({ label: t("重命名…"), action: () => { const nn = prompt(t("重命名骨骼"), name); if (nn) { s.renameBone(name, nn); this.renderAll() } } })
      if (s.sel.bone && s.sel.bone !== name) items.push({ label: t("挂到 {value} 下", { value: s.sel.bone }), action: () => { s.reparentBone(name, s.sel.bone); this.renderAll() } })
      items.push({ sep: true })
      items.push({ label: t("在此骨骼打关键帧"), action: () => s.keySelection(s.time) })
      items.push({ label: t("删除骨骼"), danger: true, action: () => { s.deleteBone(name); this.renderAll() } })
    } else if (row.dataset.slot != null) {
      const name = row.dataset.slot
      s.selectSlot(name)
      items.push({ label: t("上移一层"), action: () => { s.moveSlot(name, 1); this.renderAll() } })
      items.push({ label: t("下移一层"), action: () => { s.moveSlot(name, -1); this.renderAll() } })
      items.push({ label: t("重命名…"), action: () => { const nn = prompt(t("重命名插槽"), name); if (nn) { s.renameSlot(name, nn); this.renderAll() } } })
      items.push({ sep: true })
      items.push({ label: t("删除插槽"), danger: true, action: () => { s.deleteSlot(name); this.renderAll() } })
    }
    this.state.emit('menu', { items, x: e.clientX, y: e.clientY })
  }

  // ---------------------------------------------------------------- 属性
  renderInspector() {
    const s = this.state
    const el = document.getElementById('inspector-body')
    const title = document.getElementById('inspector-title')
    const note = document.getElementById('inspector-note')
    note.textContent = ''
    let html = ''
    if (s.sel.bone && (!s.sel.slot || s.sel.activeObject !== 'slot')) {
      const b = s.skel.boneByName.get(s.sel.bone)
      if (!b) { el.innerHTML = ''; return }
      title.textContent = t("骨骼 · ") + b.name
      note.textContent = t("深度 {depth}", { depth: b.depth })
      html += group(t("身份"), `
        ${rowText(t("名称"), `<input type="text" data-prop="name" data-scope="bone" value="${escapeHtml(b.name)}">`)}
        ${rowText(t("父级"), `<select data-prop="parent" data-scope="bone">${[`<option value="">${h("（根）")}</option>`, ...s.skel.bones.filter((x) => x !== b && !isDescendant(s.skel, x, b)).map((x) => `<option value="${escapeHtml(x.name)}" ${x.name === (b.parent ? b.parent.name : '') ? 'selected' : ''}>${escapeHtml(x.name)}</option>`)].join('')}</select>`)}
        ${rowNums(t("长度"), [num('length', b.data.length || 0, 0.5)])}
        ${rowText(t('变换模式'), `<select data-prop="transform" data-scope="bone">${[['normal', '正常'], ['onlyTranslation', '仅平移'], ['noRotationOrReflection', '无旋转/反射'], ['noScale', '无缩放'], ['noScaleOrReflection', '无缩放/反射']].map(([value, label]) => `<option value="${value}" ${(b.data.transform || 'normal') === value ? 'selected' : ''}>${h(label)}</option>`).join('')}</select>`)}
      `)
      html += group(t("局部变换"), `
        ${rowNums(t("位置"), [num('x', b.pose.x, 0.1), num('y', b.pose.y, 0.1)])}
        ${rowNums(t("旋转"), [num('rotation', b.pose.rotation, 0.1), `<span class="insp-label" style="text-align:right">${h("世界 {value}°", { value: fmtNum(b.world.rot, 1) })}</span>`])}
        ${rowNums(t("缩放"), [num('scaleX', b.pose.scaleX, 0.01), num('scaleY', b.pose.scaleY, 0.01)])}
        ${rowNums(t("剪切"), [num('shearX', b.pose.shearX, 0.1), num('shearY', b.pose.shearY, 0.1)])}
        ${rowText(t("世界坐标"), `<span class="insp-label" style="font-family:var(--mono)">${fmtNum(b.world.x, 1)}, ${fmtNum(b.world.y, 1)}</span>`)}
      `)
      html += group(t("关键帧"), `
        <div class="insp-rows one"><span class="insp-label"></span><div class="insp-row-full">
          <button data-act="key-all">${h("打帧（全部通道）")}</button>
          <button data-act="key-rot">${h("打旋转帧")}</button>
        </div></div>
        <div class="insp-rows one"><span class="insp-label"></span><div class="insp-row-full">
          <span class="insp-label">${s.animName ? h('动画：{value} @ {time}s', { value: s.animName, time: fmtTime(s.time) }) : h('当前为 setup 姿态（没有动画）')}</span>
        </div></div>
      `)
    } else if (s.sel.slot) {
      const slot = s.skel.slotByName.get(s.sel.slot)
      if (!slot) { el.innerHTML = ''; return }
      const att = s.skel.currentAttachment(slot)
      title.textContent = t("插槽 · ") + slot.name
      const c = slot.data.color ? parseColor(slot.data.color) : parseColor('ffffffff')
      const attNames = new Set()
      for (const skin of s.doc.skins) {
        const m = (skin.attachments || {})[slot.name]
        if (m) for (const n of Object.keys(m)) attNames.add(n)
      }
      html += group(t("插槽"), `
        ${rowText(t("骨骼"), `<span class="insp-label">${escapeHtml(slot.bone ? slot.bone.name : '')}</span>`)}
        ${rowText(t('混合模式'), `<select data-prop="blend" data-scope="slot">${[['normal', '正常'], ['additive', '相加'], ['multiply', '正片叠底'], ['screen', '滤色']].map(([value, label]) => `<option value="${value}" ${(slot.blend || 'normal') === value ? 'selected' : ''}>${h(label)}</option>`).join('')}</select>`)}
        ${rowText(t("颜色"), `<input type="color" data-prop="colorrgb" data-scope="slot" value="${colorToHexInput(c)}">`)}
        ${rowNums(t("透明度"), [num('coloralpha', c.a, 0.01)])}
        ${rowText(t("附件"), `<select data-prop="attachment" data-scope="slot"><option value="">${h("（无）")}</option>${[...attNames].map((n) => `<option value="${escapeHtml(n)}" ${n === slot.attachmentName ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select>`)}
      `)
      if (att) {
        html += group(t("附件 · ") + (att.type || 'region'), this.attachmentForm(att, slot))
      } else {
        html += `<div class="insp-empty">${h("这个插槽没有附件。把「资源」里的图片拖到骨骼上，或双击资源即可挂上。")}</div>`
      }
    } else {
      const sk = s.doc.skeleton || {}
      title.textContent = t("属性")
      const st = docStats(s.doc)
      html += group(t("骨架"), `
        ${rowNums(t("画布尺寸"), [numDoc('skelwidth', sk.width || 0, 1), numDoc('skelheight', sk.height || 0, 1)])}
        ${rowText(t("帧率"), `<input type="number" data-prop="fps" data-scope="doc" value="${sk.fps || 30}" step="1" min="1">`)}
        ${rowText(t("皮肤"), `<select data-prop="skin" data-scope="doc">${this.skinOptions()}</select>`)}
        ${rowText(t("Spine 版本"), `<span class="insp-label">${escapeHtml(sk.spine || '3.8.75')}</span>`)}
      `)
      html += group(t("统计"), `
        <div class="insp-rows one"><span class="insp-label">${h("骨骼")}</span><span>${st.bones}</span></div>
        <div class="insp-rows one"><span class="insp-label">${h("插槽")}</span><span>${st.slots}</span></div>
        <div class="insp-rows one"><span class="insp-label">${h("皮肤")}</span><span>${st.skins}</span></div>
        <div class="insp-rows one"><span class="insp-label">${h("附件")}</span><span>${st.attachments}</span></div>
        <div class="insp-rows one"><span class="insp-label">${h("动画")}</span><span>${st.animations}</span></div>
      `)
      html += `<div class="insp-empty">${h("选中骨骼或插槽以编辑属性。")}</div>`
    }
    renderPanel(el, html)
    if (s.sel.activeObject === 'bone' && s.animName) {
      const fields = propertyTracks(s.doc.animations[s.animName]?.bones?.[s.sel.bone])
      for (const input of el.querySelectorAll('input.num[data-scope="bone"]')) {
        const prop = input.dataset.prop
        if (!fields.has(prop)) continue
        const link = document.createElement('button')
        link.className = 'channel-link'
        link.dataset.act = 'curve-' + prop
        link.textContent = '∿'
        link.title = linkText('查看最近关键帧的曲线 · {label}',{label:t(NUM_LABELS[prop])})
        link.setAttribute('aria-label',link.title)
        const f = s.channelFocus
        if (f?.anim === s.animName && f.name === s.sel.bone && f.prop === prop) link.setAttribute('aria-current','true')
        input.after(link)
      }
    }
  }

  editableAttachment() {
    const { skel, sel } = this.state
    const slot = skel.slotByName.get(sel.slot)
    return slot && skel.getAttachment(slot.index, slot.attachmentName)
  }

  attachmentForm(att, slot) {
    const s = this.state
    const regions = s.assets.regionList
    const type = att.type || 'region'
    const source = s.skel.attachmentSource.get(s.skel.getAttachment(slot.index, slot.attachmentName))
    let html = source && s.skel.skinOrder.length > 1
      ? rowText(t('来源皮肤'), `<span class="insp-label" title="${escapeHtml(source.skin)}">${escapeHtml(source.skin)}</span>`)
      : ''
    if (type === 'region' || type === 'mesh' || type === 'linkedmesh') {
      html += rowText(t("贴图区域"), `<select data-prop="attpath" data-scope="att">${[`<option value="">${h("（无 / 白色）")}</option>`, ...regions.map((r) => `<option value="${escapeHtml(r.name)}" ${((att.path || att.__name) === r.name) ? 'selected' : ''}>${escapeHtml(r.name)}</option>`)].join('')}</select>`)
    }
    if (type === 'region') {
      html += rowNums(t("位置"), [numAtt('x', att.x || 0, 0.1), numAtt('y', att.y || 0, 0.1)])
      html += rowNums(t("旋转"), [numAtt('rotation', att.rotation || 0, 0.1)])
      html += rowNums(t("尺寸"), [numAtt('width', att.width || 0, 0.5), numAtt('height', att.height || 0, 0.5)])
      html += rowNums(t("缩放"), [numAtt('scaleX', att.scaleX == null ? 1 : att.scaleX, 0.01), numAtt('scaleY', att.scaleY == null ? 1 : att.scaleY, 0.01)])
      html += rowText('', `<button data-act="edit-slice">${h("编辑切片")}</button><button data-act="fit-region">${h("按贴图尺寸重置")}</button><button data-act="to-mesh">${h("转成可变形网格")}</button>`)
      html += rowText('', `<button data-act="del-att" style="color:var(--danger)">${h("删除附件")}</button>`)
    } else if (type === 'mesh') {
      html += `<div class="insp-rows one"><span class="insp-label">${h("顶点")}</span><span>${(att.uvs || []).length / 2}</span></div>`
      html += `<div class="insp-rows one"><span class="insp-label">${h("三角面")}</span><span>${(att.triangles || []).length / 3}</span></div>`
      html += `<div class="insp-rows one"><span class="insp-label">${h("加权")}</span><span>${att.bones ? t("是 · ") + uniqueBones(att) + t(" 根骨骼") : t("否（单骨）")}</span></div>`
      html += rowText('', `<button data-act="edit-slice">${h("编辑切片")}</button><button data-act="bind-mesh">${h("整块绑到选中骨骼")}</button><button data-act="auto-bind">${h("自动权重（2 骨）")}</button><button data-act="smooth-weights">${h("平滑权重")}</button><button data-act="mirror-weights">${h("镜像权重")}</button><button data-act="del-att" style="color:var(--danger)">${h("删除附件")}</button>`)
      html += rowText('', `<button data-act="alpha-mesh">${h("按轮廓重建网格")}</button>`)
      html += `<div class="insp-empty" style="padding:6px 8px"><kbd>G</kbd> · ${h("Shift + 单击网格内部，预览连通赋权。")}</div>`
      html += `<div class="insp-empty" style="padding:6px 8px">${h("权重工具")} <kbd>G</kbd>${h("：选一根骨骼后，在网格上按住左键刷（")}<kbd>Alt</kbd> ${h("减权重）。变形工具")} <kbd>M</kbd>${h("：拖顶点做 FFD。")}</div>`
    } else if (type === 'clipping') {
      html += `<div class="insp-rows one"><span class="insp-label">${h("蒙版点")}</span><span>${(att.vertices || []).length / 2}</span></div>`
      html += rowText(t("裁剪结束于"), `<select data-prop="attclip" data-scope="att">${[`<option value="">${h("（到帧尾）")}</option>`, ...s.doc.slots.map((x) => `<option value="${escapeHtml(x.name)}" ${att.end === x.name ? 'selected' : ''}>${escapeHtml(x.name)}</option>`)].join('')}</select>`)
      html += rowText('', `<button data-act="mask-add">${h("加一个点")}</button><button data-act="mask-del">${h("删除末点")}</button><button data-act="del-att" style="color:var(--danger)">${h("删除附件")}</button>`)
      html += `<div class="insp-empty" style="padding:6px 8px">${h("选中该插槽后，视口里可直接拖蒙版点（")}<kbd>${escapeHtml(formatShortcut('Ctrl'))}</kbd>${h("+点击删除）。虚线多边形 = 裁剪范围。")}</div>`
    } else {
      html += `<div class="insp-rows one"><span class="insp-label">${h("顶点")}</span><span>${(att.vertices || []).length / 2}</span></div>`
      html += rowText('', `<button data-act="del-att" style="color:var(--danger)">${h("删除附件")}</button>`)
    }
    return html
  }

  onInspAction(e) {
    const btn = e.target.closest('button[data-act]')
    if (!btn) return
    const s = this.state
    const act = btn.dataset.act
    if (act.startsWith('curve-')) { s.emit('inspect-channel',act.slice(6)); return }
    if (act === 'key-all') { s.keySelection(s.time); return }
    if (act === 'key-rot') { if (s.animName && s.sel.bone) { s.beginEdit("打帧"); s.keyBoneField(s.sel.bone, 'rotation'); s.endEdit(); s.emit('keys') } return }
    if (!s.sel.slot) return
    const slot = s.doc.slots.find((x) => x.name === s.sel.slot)
    if (!slot) return
    const attName = s.skel.slotByName.get(slot.name)?.attachmentName
    if (act === 'edit-slice') {
      this.app.editSlice()
      return
    }
    if (act === 'del-att' && attName) {
      s.deleteAttachment(slot.name, attName)
      this.renderAll()
      s.emit('toast', { text: t("已删除附件"), type: 'ok' })
      return
    }
    if (act === 'to-mesh' && attName) {
      const mesh = s.convertRegionToMesh(slot.name, attName, 4, 4)
      this.renderAll()
      if (mesh) s.emit('toast', { text: t("已转成 4×4 网格：切到「变形」工具 (M) 拖顶点"), type: 'ok' })
      s.tool = 'deform'
      return
    }
    if (act === 'bind-mesh' && attName) {
      if (!s.sel.bone) { s.emit('toast', { text: t("先在层级里选一根骨骼"), type: 'err' }); return }
      s.beginEdit("绑定网格权重")
      s.bindMeshToBone(slot.name, attName, s.sel.bone)
      s.endEdit()
      this.renderAll()
      s.emit('toast', { text: t("已把整块网格绑到 {value}", { value: s.sel.bone }), type: 'ok' })
      return
    }
    if (act === 'auto-bind' && attName) {
      const n = s.autoBindMesh(slot.name, attName, { maxInfluences: 2 })
      this.renderAll()
      s.emit('toast', { text: n ? t("已自动绑定 {count} 个顶点（最近 2 根骨骼）", { count: n }) : t("自动绑定失败"), type: n ? 'ok' : 'err' })
      return
    }
    if (act === 'smooth-weights' && attName) {
      const r = s.smoothWeights(slot.name, attName, { iterations: 2, strength: 0.5 })
      this.renderAll()
      s.emit('toast', { text: r && r.changed ? t("已平滑 {value} 个顶点（2 次迭代）", { value: r.changed }) : (r && r.note) || t("平滑失败"), type: r && r.changed ? 'ok' : 'err' })
      return
    }
    if (act === 'mirror-weights' && attName) {
      const axisX = s.sel.bone ? s.setupWorldX(s.sel.bone) : 0
      const r = s.mirrorWeights(slot.name, attName, { axisX })
      this.renderAll()
      s.emit('toast', { text: r && r.changed ? t("已镜像 {value} 个顶点（轴 x={value2}）", { value: r.changed, value2: axisX.toFixed(1) }) : (r && r.note) || t("镜像失败"), type: r && r.changed ? 'ok' : 'err' })
      return
    }
    if (act === 'mask-add') {
      s.beginEdit("蒙版加点")
      const ok = s.addMaskPoint(slot.name)
      s.endEdit()
      this.renderAll()
      s.emit('toast', { text: ok ? t("已在最长边中点插入一个蒙版点") : t("没有可用的蒙版"), type: ok ? 'ok' : 'err' })
      return
    }
    if (act === 'mask-del') {
      const c = s.clippingOf(slot.name)
      if (c) {
        s.beginEdit("删除蒙版点")
        const ok = s.deleteMaskPoint(slot.name, c.att.vertices.length / 2 - 1)
        s.endEdit()
        this.renderAll()
        s.emit('toast', { text: ok ? t("已删除最后一个蒙版点") : t("最少保留 3 个点"), type: ok ? 'ok' : 'err' })
      }
      return
    }
    if (act === 'alpha-mesh' && attName) {
      const att = this.editableAttachment()
      const region = s.assets.findRegion((att && (att.path || attName)) || attName)
      if (!region) { s.emit('toast', { text: t("找不到这张图的图集区域"), type: 'err' }); return }
      // 区域附件可直接按轮廓转网格；已是网格则先按原区域重建
      const res = s.convertRegionToContourMesh(slot.name, attName, { maxSide: 128 })
      this.renderAll()
      if (res) s.emit('toast', { text: t("轮廓网格：{value} 顶点 / {value2} 面，覆盖率 {value3}%", { value: res.vertices, value2: res.triangles, value3: (res.coverage * 100).toFixed(1) }), type: 'ok' })
      else s.emit('toast', { text: t("这张图的 alpha 轮廓为空（全透明？）"), type: 'err' })
      return
    }
    if (act === 'fit-region') {
      const att = this.editableAttachment()
      if (!att || (att.type && att.type !== 'region')) return
      const runtime = s.skel.slotByName.get(slot.name)
      const shown = s.skel.currentAttachment(runtime)
      if (!shown) return
      const path = shown.path || runtime.attachmentName
      const region = s.assets.findRegion(path)
      const image = region ? null : s.assets.findImage(path)
      const width = region?.originalWidth || region?.width || image?.width
      const height = region?.originalHeight || region?.height || image?.height
      if (!width || !height) return
      s.commit('重置区域尺寸', () => {
        att.width = width
        att.height = height
      })
      s.applyPose()
      s.emit('view')
      s.emit('sel')
    }
  }

  onNumDown(event) {
    const input = event.target.closest('input.num')
    if (!input || event.button !== 0) return
    const { scope, prop } = input.dataset
    const step = Number(input.dataset.step)
    const startX = event.clientX
    const start = input.valueAsNumber
    if (!Number.isFinite(start)) return
    const preview = scope === 'bone' && prop !== 'length' && this.state.animName && !this.state.autoKey
    let dragging = false
    const move = (e) => {
      const dx = e.clientX - startX
      if (!dragging) {
        if (Math.abs(dx) < 4) return
        if (!preview) this.state.beginEdit("调整数值")
        dragging = true
      }
      const next = Math.round((start + dx * step * (e.shiftKey ? 0.1 : 1)) * 10000) / 10000
      this.applyNum(scope, prop, next)
    }
    const release = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', release)
      window.removeEventListener('blur', release)
      if (dragging && !preview) this.state.endEdit()
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', release)
    window.addEventListener('blur', release)
  }

  applyNum(scope, prop, v) {
    const s = this.state
    if (scope === 'bone' && s.sel.bone) {
      s.setBonePose(s.sel.bone, prop, v)
      s.emit('sel')
    } else if (scope === 'slot' && s.sel.slot) {
      const slot = s.doc.slots.find((x) => x.name === s.sel.slot)
      if (!slot) return
      if (prop === 'coloralpha') {
        const c = parseColor(slot.color || 'ffffffff')
        c.a = clamp(v, 0, 1)
        slot.color = formatColor(c)
        s.applyPose()
        s.emit('sel')
      }
    } else if (scope === 'att' && s.sel.slot) {
      const att = this.editableAttachment()
      if (!att) return
      att[prop] = v
      s.applyPose()
      s.emit('view')
      s.emit('sel')
    } else if (scope === 'doc') {
      const sk = s.doc.skeleton
      if (prop === 'skelwidth') sk.width = v
      if (prop === 'skelheight') sk.height = v
      s.emit('doc')
    }
  }

  onInspChange(e) {
    const el = e.target
    const prop = el.dataset.prop
    const scope = el.dataset.scope
    if (!prop) return
    const s = this.state
    if (el.classList.contains('num')) {
      const value = el.valueAsNumber
      if (!Number.isFinite(value)) { this.renderInspector(); return }
      const preview = scope === 'bone' && prop !== 'length' && s.animName && !s.autoKey
      if (!preview) s.beginEdit("调整数值")
      this.applyNum(scope, prop, value)
      if (!preview) s.endEdit()
      return
    }
    if (scope === 'bone' && s.sel.bone) {
      const b = s.skel.boneByName.get(s.sel.bone)
      if (prop === 'name') { s.renameBone(s.sel.bone, el.value); this.renderAll(); return }
      if (prop === 'parent') { s.reparentBone(s.sel.bone, el.value); this.renderAll(); return }
      if (prop === 'transform') {
        s.beginEdit("修改变换模式")
        b.data.transform = el.value
        s.endEdit()
        s.rebuild()
        return
      }
    } else if (scope === 'slot' && s.sel.slot) {
      const slot = s.doc.slots.find((x) => x.name === s.sel.slot)
      if (!slot) return
      s.beginEdit("修改插槽")
      if (prop === 'blend') slot.blend = el.value
      if (prop === 'attachment') slot.attachment = el.value || null
      if (prop === 'colorrgb') {
        const c = parseColor(slot.color || 'ffffffff')
        const nc = parseColor(el.value.replace('#', '') + 'ff')
        slot.color = formatColor({ ...nc, a: c.a })
      }
      s.endEdit()
      s.rebuild()
      this.renderHierarchy()
    } else if (scope === 'att' && s.sel.slot) {
      const att = this.editableAttachment()
      if (!att) return
      s.beginEdit("修改附件")
      if (prop === 'attpath') att.path = el.value
      if (prop === 'attclip') att.end = el.value || undefined
      s.endEdit()
      s.applyPose()
      s.emit('view')
      if (prop === 'attclip') { s.emit('keys'); this.renderInspector(); return }
      s.emit('sel')
    } else if (scope === 'doc') {
      const sk = s.doc.skeleton
      if (prop === 'fps') sk.fps = Math.max(1, parseInt(el.value, 10) || 30)
      if (prop === 'skin') { s.setSkin(el.value); return }
      s.emit('doc')
    }
    if (el.tagName === 'SELECT' || el.type === 'color') this.renderInspector()
  }

  // ---------------------------------------------------------------- 资源
  renderAssets() {
    const el = document.getElementById('assets-body')
    const s = this.state
    const filter = this.assetFilter.toLowerCase()
    const regions = s.assets.regionList.filter((r) => !filter || r.name.toLowerCase().includes(filter))
    const images = s.assets.imageList.filter((r) => !filter || r.name.toLowerCase().includes(filter))
    let html = `<div class="asset-search"><input id="asset-search" type="search" aria-label="${h("搜索区域或图片")}" placeholder="${h("搜索区域或图片")}" value="${escapeHtml(this.assetFilter)}"><span class="muted" style="align-self:center">${regions.length + images.length}</span></div>`
    if (!regions.length && !images.length) {
      html += `<div class="insp-empty">${filter ? t("没有匹配的资源。") : t("拖入图片，或点「导入」添加资源。")}</div>`
    } else {
      html += '<div class="asset-grid">'
      for (const r of regions.slice(0, 400)) {
        html += `<button type="button" class="asset-item ${this.assetSel === r.name ? 'sel' : ''}" aria-pressed="${this.assetSel === r.name}" aria-keyshortcuts="Alt+Enter Control+Enter" data-asset="${escapeHtml(r.name)}" title="${escapeHtml(r.name)} · ${r.width}×${r.height}">
          ${this.thumbHTML('r:' + r.name)}
          <span class="an">${escapeHtml(r.name)}</span></button>`
      }
      for (const im of images.slice(0, 200)) {
        html += `<button type="button" class="asset-item ${this.assetSel === im.name ? 'sel' : ''}" aria-pressed="${this.assetSel === im.name}" aria-keyshortcuts="Alt+Enter Control+Enter" data-asset="${escapeHtml(im.name)}" title="${escapeHtml(im.name)} · ${im.width}×${im.height}">
          ${this.thumbHTML('i:' + im.name)}
          <span class="an">${escapeHtml(im.name)}</span></button>`
      }
      html += '</div>'
    }
    renderPanel(el, html)
    this.paintThumbs(el)
  }

  thumbHTML(key) {
    return `<canvas class="thumb" aria-hidden="true" data-thumb="${escapeHtml(key)}" width="62" height="52"></canvas>`
  }

  paintThumbs(root) {
    const s = this.state
    this.thumbObserver?.disconnect()
    const paint = cv => {
      const key = cv.dataset.thumb
      const [kind, ...rest] = key.split(':')
      const name = rest.join(':')
      const ctx = cv.getContext('2d')
      ctx.clearRect(0, 0, cv.width, cv.height)
      let src = null, sx = 0, sy = 0, sw = 0, sh = 0
      if (kind === 'r') {
        const r = s.assets.regions.get(name)
        const page = r && s.assets.pages.get(r.page)
        if (r && page && page.image) { src = page.image; sx = r.x; sy = r.y; sw = r.width; sh = r.height }
      } else {
        const im = s.assets.images.get(name)
        if (im && im.image) { src = im.image; sx = 0; sy = 0; sw = im.width; sh = im.height }
      }
      if (!src) return
      const scale = Math.min(cv.width / sw, cv.height / sh, 1)
      const w = sw * scale, h = sh * scale
      try { ctx.drawImage(src, sx, sy, sw, sh, (cv.width - w) / 2, (cv.height - h) / 2, w, h) } catch { /* 跨域或未就绪 */ }
    }
    const thumbs = root.querySelectorAll('canvas.thumb')
    if (typeof IntersectionObserver === 'undefined') return thumbs.forEach(paint)
    // The panel can list hundreds of full-size images. Draw each only when visible.
    this.thumbObserver = new IntersectionObserver((entries, observer) => {
      if (this.thumbObserver !== observer) return
      for (const { target, isIntersecting } of entries) if (isIntersecting) {
        observer.unobserve(target)
        if (root.contains(target)) paint(target)
      }
    })
    for (const cv of thumbs) this.thumbObserver.observe(cv)
  }

  onAssetClick(e) {
    const item = e.target.closest('.asset-item')
    if (!item) return
    this.assetSel = item.dataset.asset
    const panel = item.closest('#assets-body')
    for (const button of panel.querySelectorAll('.asset-item')) {
      button.classList.toggle('sel', button === item)
      button.setAttribute('aria-pressed', String(button === item))
    }
    setListTabStop(panel, item)
  }

  onAssetDblClick(e) {
    const item = e.target.closest('.asset-item')
    if (!item) return
    const name = item.dataset.asset
    const s = this.state
    if (e.altKey) {
      this.assetSel = name
      this.app.editSlice(name)
      return
    }
    if (!s.sel.bone) { s.emit('toast', { text: t("先在层级里选一根骨骼，再双击资源挂附件；Alt+双击可直接编辑切片"), type: 'err' }); return }
    const region = s.assets.regions.get(name) || s.assets.findRegion(name)
    if (!region) { s.emit('toast', { text: t("这张图不是图集里的区域，暂不能直接做成区域附件"), type: 'err' }); return }
    s.attachRegion(s.sel.bone, region)
    this.renderAll()
    s.emit('toast', { text: t("已把 {name} 挂到 {value}", { name, value: s.sel.bone }), type: 'ok' })
  }

  // ---------------------------------------------------------------- 动画列表
  renderAnimList() {
    const s = this.state
    const el = document.getElementById('anim-body')
    const names = Object.keys(s.doc.animations || {})
    let html = ''
    for (const n of names) {
      const d = animationDuration(s.doc.animations[n])
      html += `<div class="anim-item ${n === s.animName ? 'sel' : ''}" data-anim="${escapeHtml(n)}" role="listitem">
        <button type="button" class="row-select" aria-pressed="${n === s.animName}"><span class="nm">${escapeHtml(n)}</span><span class="dur">${formatDecimal(d)} s</span></button>
        <span class="tools"><button data-act="dup" aria-label="${h("复制")}" title="${h("复制")}">⧉</button><button data-act="del" aria-label="${h("删除")}" title="${h("删除")}">×</button></span>
      </div>`
    }
    renderPanel(el, names.length ? '<div role="list">' + html + '</div>' : `<div class="insp-empty">${h("点击 ＋ 新建动画。")}</div>`)
  }

  onAnimClick(e) {
    const item = e.target.closest('.anim-item')
    if (!item) return
    const s = this.state
    const name = item.dataset.anim
    const act = e.target.closest('button[data-act]')
    if (act && act.dataset.act === 'dup') { s.duplicateAnimation(name); this.renderAll(); return }
    if (act && act.dataset.act === 'del') { s.deleteAnimation(name); this.renderAll(); return }
    s.setAnim(name)
    this.renderAnimList()
  }

  onAnimDblClick(e) {
    const item = e.target.closest('.anim-item')
    if (!item) return
    const name = item.dataset.anim
    const nn = prompt(t("重命名动画"), name)
    if (nn) { this.state.renameAnimation(name, nn); this.renderAll() }
  }

  onAnimContext(e) {
    const item = e.target.closest('.anim-item')
    if (!item) return
    e.preventDefault()
    const name = item.dataset.anim
    const s = this.state
    this.state.emit('menu', {
      items: [
        { label: t("播放"), action: () => { s.setAnim(name); s.setPlaying(true) } },
        { label: t("复制动画"), action: () => { s.duplicateAnimation(name); this.renderAll() } },
        { label: t("重命名…"), action: () => { const nn = prompt(t("重命名动画"), name); if (nn) { s.renameAnimation(name, nn); this.renderAll() } } },
        { sep: true },
        { label: t("删除动画"), danger: true, action: () => { s.deleteAnimation(name); this.renderAll() } },
      ],
      x: e.clientX, y: e.clientY,
    })
  }
}

function hierarchySearchTerm(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase()
}

function hierarchyBonePath(bone) {
  const names = []
  for (let node = bone; node; node = node.parent) names.push(node.name)
  return names.reverse().join(' › ')
}

function setListTabStop(panel, active) {
  for (const control of panel.querySelectorAll('.row-select, .asset-item')) {
    const tabIndex = control === active ? 0 : -1
    control.tabIndex = tabIndex
    const row = control.closest('.tree-row, .anim-item')
    if (row) for (const action of row.querySelectorAll('[data-act]')) action.tabIndex = tabIndex
  }
}

function renderPanel(panel, markup) {
  const current = document.activeElement
  const restore = panel.contains(current)
  const row = restore && current.closest('[data-bone], [data-slot], [data-asset], [data-anim]')
  const data = row && ['bone', 'slot', 'asset', 'anim'].find((key) => row.dataset[key] !== undefined)
  const caret = restore && current.id === 'asset-search' ? [current.selectionStart, current.selectionEnd] : null
  panel.innerHTML = markup
  let next
  if (data) {
    const item = panel.querySelector('[data-' + data + '="' + CSS.escape(row.dataset[data]) + '"]')
    next = item?.matches('button') ? item : item?.querySelector(
      current.dataset.act ? '[data-act="' + CSS.escape(current.dataset.act) + '"]' : '.row-select',
    )
  } else if (caret) {
    next = panel.querySelector('#asset-search')
    if (next) next.setSelectionRange(...caret)
  } else if (restore && current.dataset.prop) {
    next = panel.querySelector('[data-scope="' + CSS.escape(current.dataset.scope) + '"][data-prop="' + CSS.escape(current.dataset.prop) + '"]')
  } else if (restore && current.dataset.act) {
    next = panel.querySelector('[data-act="' + CSS.escape(current.dataset.act) + '"]')
  }
  const active = next?.closest('.asset-item, .row-select') || next?.closest('.tree-row, .anim-item')?.querySelector('.row-select')
  setListTabStop(panel, active || panel.querySelector('.row-select[aria-pressed="true"], .asset-item[aria-pressed="true"]')
    || panel.querySelector('[data-hier-match] .row-select') || panel.querySelector('.row-select, .asset-item'))
  if (restore) (next || panel.querySelector('.row-select[tabindex="0"], .asset-item[tabindex="0"]'))?.focus({ preventScroll: true })
}

// ---------------------------------------------------------------- helpers
function group(title, inner) {
  return `<div class="insp-group"><div class="insp-title">${escapeHtml(title)}</div>${inner}</div>`
}
function rowText(label, control) {
  const safeLabel = escapeHtml(label)
  const field = label ? control.replace(/^<(input|select)\b/, '<$1 aria-label="' + safeLabel + '"') : control
  return `<div class="insp-rows one"><span class="insp-label">${safeLabel}</span><div class="insp-row-full">${field}</div></div>`
}
function rowNums(label, controls) {
  return `<div class="insp-rows ${controls.length === 1 ? 'one' : ''}"><span class="insp-label">${escapeHtml(label)}</span>${controls.map((control) => `<div class="insp-value">${control}</div>`).join('')}</div>`
}
const linkText = createTranslator({
  '查看最近关键帧的曲线 · {label}': ['Show nearest key on curve · {label}','最寄りのキーをカーブで表示 · {label}','Ближайший ключ на кривой · {label}','Nächsten Schlüssel in Kurve anzeigen · {label}'],
})
const NUM_LABELS = {
  x: '位置 X', y: '位置 Y', rotation: '旋转角度', scaleX: '缩放 X', scaleY: '缩放 Y',
  shearX: '剪切 X', shearY: '剪切 Y', length: '骨骼长度', coloralpha: '插槽透明度',
  width: '附件宽度', height: '附件高度', skelwidth: '画布宽度', skelheight: '画布高度',
}
function numericField(scope, prop, value, step) {
  return `<input type="number" class="num" data-scope="${scope}" data-prop="${prop}" data-step="${step}" aria-label="${h(NUM_LABELS[prop] || prop)}" inputmode="decimal" step="${step}" value="${Number.isFinite(value) ? Number(value.toFixed(4)) : 0}">`
}
function num(prop, value, step) { return numericField(prop === 'coloralpha' ? 'slot' : 'bone', prop, value, step) }
function numAtt(prop, value, step) { return numericField('att', prop, value, step) }
function numDoc(prop, value, step) { return numericField('doc', prop, value, step) }
function fmtTime(t) { return formatDecimal(Math.round(t * 1000) / 1000) }
function uniqueBones(att) {
  const set = new Set()
  const bones = att.bones || []
  let i = 0
  while (i < bones.length) {
    const n = bones[i++]
    for (let k = 0; k < n; k++) { set.add(bones[i]); i++ }
  }
  return set.size
}

function isDescendant(skel, candidate, parent) {  let b = candidate
  while (b) {
    if (b.name === parent.name) return true
    b = b.parent
  }
  return false
}

export { group as inspGroup, rowText as inspRow, num as numField }
