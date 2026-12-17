// A theme is a local preference, separate from the character's skins and project history.
const key = 'yingwu.ui.theme'
const presets = [
  ['classic', '经典深色', '午夜蓝与藤紫'],
  ['atelier', '墨序', '竖向工具栏 · 右侧双面板'],
  ['aurora', '雾屿', '悬浮工具栏 · 双侧分组'],
]
const valid = value => presets.some(([id])=>id === value)
export const themeMessages = {
  '展开侧栏': ['Show side panels','サイドパネルを表示','Показать боковые панели','Seitenleisten einblenden'],
  '收起侧栏': ['Hide side panels','サイドパネルを隠す','Скрыть боковые панели','Seitenleisten ausblenden'],
  '主题': ['Theme','テーマ','Тема','Design'],
  '界面主题': ['Interface theme','画面テーマ','Тема интерфейса','Oberflächendesign'],
  '经典深色': ['Classic dark','ダーク','Классическая тёмная','Klassisch dunkel'],
  '墨序': ['Atelier','アトリエ','Ателье','Atelier'],
  '雾屿': ['Aurora','オーロラ','Аврора','Aurora'],
  '午夜蓝与藤紫': ['Midnight blue and lilac','ミッドナイトブルーと藤色','Тёмно-синий и сиреневый','Nachtblau und Flieder'],
  '竖向工具栏 · 右侧双面板': ['Tool rail, stacked panels on the right','縦ツールバーと右側のパネル','Инструменты слева, панели справа','Werkzeugleiste links, Panels rechts'],
  '悬浮工具栏 · 双侧分组': ['Floating tools, split panels','フローティングツールと左右のパネル','Плавающая палитра, панели по бокам','Schwebende Werkzeuge, geteilte Panels'],
  '主题仅在这台设备上使用。': ['Themes are saved on this device.','テーマはこの端末に保存されます。','Тема сохраняется на этом устройстве.','Das Design wird auf diesem Gerät gespeichert.'],
  '无法保存主题，本次切换仍然有效。': ['This theme will apply for this session only.','テーマは今回のセッションのみ有効です。','Тема применена только для текущего сеанса.','Dieses Design gilt nur für diese Sitzung.'],
}

export async function initializeTheme(desktop) {
  let value
  try { value = localStorage.getItem(key) } catch {}
  const remote = await desktop?.readUI().catch(()=>null)
  document.documentElement.dataset.theme = valid(remote?.theme) ? remote.theme : valid(value) ? value : 'classic'
}

export function installThemePicker(anchor, t, desktop, actions) {
  const root = document.documentElement
  const panel = document.createElement('section')
  panel.id = 'theme-picker'
  panel.setAttribute('role','dialog')
  panel.setAttribute('aria-labelledby','theme-title')
  anchor.setAttribute('aria-controls',panel.id)
  panel.hidden = true
  document.body.append(panel)

  function add(parent, tag, text, cls) {
    const node = document.createElement(tag)
    if (tag === 'button') node.type='button'
    if (cls) node.className=cls
    if (text) node.textContent=text
    parent.append(node)
    return node
  }
  function position() {
    if (panel.hidden) return
    const rect = anchor.getBoundingClientRect()
    panel.style.right = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, innerWidth - rect.right))+'px'
    panel.style.top = Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, rect.bottom + 8))+'px'
  }
  function close(focus) {
    panel.hidden = true
    anchor.setAttribute('aria-expanded','false')
    if (focus) anchor.focus({preventScroll:true})
  }
  function reflect() {
    for (const button of panel.querySelectorAll('[data-theme-option]')) {
      button.setAttribute('aria-pressed',String(button.dataset.themeOption === root.dataset.theme))
    }
  }
  function apply(value) {
    if (!valid(value) || root.dataset.theme === value) return
    root.dataset.theme = value
    reflect()
    position()
    actions.redraw()
  }
  async function choose(value) {
    apply(value)
    let saved=false
    try { localStorage.setItem(key,value); saved=true } catch {}
    if (desktop) {
      try { await desktop.write({ui:{theme:value}}); saved=true } catch { saved=false }
    }
    if (!saved && value===root.dataset.theme) actions.warn(t('无法保存主题，本次切换仍然有效。'))
  }
  function open() {
    panel.replaceChildren()
    const heading = add(panel,'header')
    add(heading,'h2',t('界面主题')).id='theme-title'
    const dismiss = add(heading,'button','×','ghost')
    dismiss.setAttribute('aria-label',t('关闭'))
    dismiss.onclick=()=>close(true)
    const list=add(panel,'div',null,'theme-options')
    for (const [id,name,description] of presets) {
      const b=add(list,'button')
      b.dataset.themeOption=id
      const sample=add(b,'span',null,'theme-sample')
      sample.setAttribute('aria-hidden','true')
      for (let part=0; part<5; part++) add(sample,'i')
      const copy=add(b,'span')
      add(copy,'strong',t(name))
      add(copy,'small',t(description))
      const tick=add(b,'span','✓','theme-tick')
      tick.setAttribute('aria-hidden','true')
      b.onclick=()=>choose(id)
    }
    const links=add(panel,'footer')
    for (const [text,action] of [['骨骼外观',actions.bones],['画布背景',actions.background]]) {
      const b=add(links,'button',t(text))
      add(b,'span','↗').setAttribute('aria-hidden','true')
      b.onclick=()=>{ close(true); action() }
    }
    add(panel,'small',t('主题仅在这台设备上使用。'))
    panel.hidden=false
    anchor.setAttribute('aria-expanded','true')
    reflect()
    position()
    list.querySelector('[aria-pressed=true]').focus({preventScroll:true})
  }
  anchor.onclick=()=>panel.hidden ? open() : close(true)
  const dismissOutside=e=>{
    if (!panel.hidden && !panel.contains(e.target) && !anchor.contains(e.target)) close(false)
  }
  document.addEventListener('pointerdown', dismissOutside, true)
  document.addEventListener('focusin', dismissOutside, true)
  panel.addEventListener('keydown',e=>{
    e.stopPropagation()
    if (e.key==='Escape') { e.preventDefault(); close(true); return }
    if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      const items=[...panel.querySelectorAll('[data-theme-option]')]
      const i=items.indexOf(e.target)
      if (i<0) return
      e.preventDefault()
      const next = e.key==='Home' ? 0 : e.key==='End' ? items.length-1 : i + (e.key==='ArrowUp' ? -1 : 1)
      items[(next+items.length)%items.length].focus()
    }
  })
  window.addEventListener('resize',position)
  if (desktop) desktop.watchUI?.(patch=>apply(patch.theme))
  else window.addEventListener('storage',e=>{ if(e.key===key) apply(e.newValue || 'classic') })
}
