import { decodeMesh, vertexSetupWorld, worldToBoneLocal } from '../core/mesh.js'
import { sharedOrAnimated } from './weight-island.js'
import { createTranslator } from '../i18n/index.js'

export const brushText = createTranslator({
  '联合笔刷': ['Joint brush','複数メッシュブラシ','Общая кисть','Gemeinsamer Pinsel'],
  '加权 · Alt 减权': ['Paint · Alt subtract','追加 · Alt で減算','Вес · Alt вычесть','Malen · Alt abziehen'],
  '平滑': ['Smooth','平滑化','Сгладить','Glätten'],
  '锁定顶点': ['Lock vertices','頂点をロック','Закрепить вершины','Punkte sperren'],
  '解锁顶点': ['Unlock vertices','頂点ロック解除','Открепить вершины','Punkte entsperren'],
  '半径': ['Radius','半径','Радиус','Radius'],
  '未勾选时只刷当前网格。隐藏、共享和含变形帧的网格除外。': [
    'Clear all to use the active mesh. Hidden, shared and deform-keyed meshes are excluded.',
    '未選択時は現在のメッシュのみ。非表示・共有・変形キー付きは対象外。',
    'Без отметок выбрана текущая сетка. Скрытые, общие и с ключами деформации исключены.',
    'Ohne Häkchen gilt das aktive Mesh. Verborgene, geteilte und verformte Meshes sind ausgenommen.'],
  '没有可刷的网格，请检查笔刷范围': ['No editable meshes. Review the brush selection.','編集可能なメッシュがありません。範囲を確認してください。','Нет доступных сеток. Проверьте выбор кисти.','Keine bearbeitbaren Meshes. Pinselauswahl prüfen.'],
})
const t = brushText
const modes = { paint:'加权 · Alt 减权', smooth:'平滑', lock:'锁定顶点', unlock:'解锁顶点' }
const key = m => JSON.stringify([m.skinName,m.slot.name,m.name])

function candidate(s, slot) {
  if (!slot?.attachmentName || !slot.bone || s.isSlotHidden(slot.name)) return null
  const a = s.attachmentTarget(slot.name)
  if (!a || a.att.type !== 'mesh') return null
  return { ...a, slot }
}
const editable = (s,m) => !sharedOrAnimated(s.doc, m.skinName, m.slot.name, m.name)

export function brushMeshes(s, brush, validate = false) {
  const slots = brush?.scope.size ? [...brush.scope.values()] : [s.sel.slot]
  const targets = []
  for (const name of slots) {
    const m = candidate(s, s.skel.slotByName.get(name))
    if (m && (!brush?.scope.size || brush.scope.has(key(m))) && (!validate || editable(s,m))) targets.push(m)
  }
  return targets
}

export function createWeightBrush(view) {
  const s = view.state
  const box = document.createElement('details')
  box.className = 'weight-brush'
  view.overlay.parentElement.append(box)
  const make = (tag, parent = box) => parent.appendChild(document.createElement(tag))
  const summary = make('summary')
  const mode = make('select')
  mode.setAttribute('aria-label', t('联合笔刷'))
  for (const [id,name] of Object.entries(modes)) mode.add(new Option(t(name),id))
  const label = make('label')
  label.append(t('半径'))
  const radius = make('input',label)
  Object.assign(radius,{ type:'range', min:3, max:140, value:22 })
  const size = make('output',label)
  radius.oninput = () => { size.textContent = radius.value + 'px' }
  radius.oninput()
  make('small').textContent = t('未勾选时只刷当前网格。隐藏、共享和含变形帧的网格除外。')
  const list = make('section')
  const scope = new Map()
  const update = () => {
    summary.textContent = t('联合笔刷') + (scope.size ? ' ×' + scope.size : '') + (mode.value === 'paint' ? '' : ' · ' + t(modes[mode.value]))
  }
  function refresh() {
    list.replaceChildren()
    if (!box.open || !s.skel) return
    const seen = new Set()
    const add = (id, text, disabled) => {
      const row = make('label',list)
      const input = make('input',row)
      Object.assign(input,{type:'checkbox',checked:scope.has(id),disabled})
      input.onchange = () => {
        if (input.checked) scope.set(id, JSON.parse(id)[1])
        else scope.delete(id)
        update()
      }
      row.append(text)
      seen.add(id)
    }
    for (const slot of s.skel.slots) {
      const m = candidate(s,slot)
      if (m) add(key(m), slot.name + ' / ' + m.name, !editable(s,m) && !scope.has(key(m)))
    }
    // Keep an unavailable target removable. Never silently retarget another skin.
    for (const id of scope.keys()) if (!seen.has(id)) add(id, '— ' + JSON.parse(id).join(' / '), false)
  }
  mode.onchange = update
  box.ontoggle = refresh
  s.on('doc',refresh)
  s.on('rebuild',refresh)
  s.on('project-opened', () => { scope.clear(); mode.value='paint'; update() })
  update()
  return { box, scope, get radius(){return +radius.value}, get mode(){return mode.value} }
}

// Do not quantize locked or unpainted influences when writing changed vertices.
export function weightGeometry(mesh) {
  const bones = [], vertices = []
  for (const v of mesh.verts) {
    bones.push(v.infl.length)
    for (const f of v.infl) {
      bones.push(f.boneIndex)
      vertices.push(f.x,f.y,f.w)
    }
  }
  return {bones,vertices}
}

// Compute every replacement before opening history. All affected meshes share
// one pose update and one undo entry, including a drag with many pointer moves.
export function brushPatch(att, targets, mode, delta, world, base, bone) {
  const locks = new Set(att.locks || [])
  if (mode === 'lock' || mode === 'unlock') {
    const n = locks.size
    for (const {vi} of targets) {
      if (mode === 'lock') locks.add(vi)
      else locks.delete(vi)
    }
    return locks.size === n ? null : {count:Math.abs(n-locks.size),data:{locks:[...locks].sort((a,b)=>a-b)}}
  }
  const mesh = decodeMesh(att)
  if (!mesh.weighted) {
    if (mode === 'smooth') return null
    for (const v of mesh.verts) v.infl = [{boneIndex:base,x:v.x,y:v.y,w:1}]
    mesh.weighted = true
  }
  const neighbors = new Map()
  if (mode === 'smooth') {
    for (const {vi} of targets) neighbors.set(vi,new Set())
    const tri = att.triangles || []
    for (let i=0; i+2<tri.length; i+=3) {
      for (let j=0; j<3; j++) {
        const set = neighbors.get(tri[i+j])
        if (set) set.add(tri[i+(j+1)%3]).add(tri[i+(j+2)%3])
      }
    }
  }
  const changed = new Map()
  for (const {vi,strength=1} of targets) {
    const v = mesh.verts[vi]
    if (!v || locks.has(vi) || strength <= 0) continue
    const w = new Map(v.infl.map(f=>[f.boneIndex,f.w]))
    if (mode === 'smooth') {
      const adj = neighbors.get(vi)
      if (!adj.size) continue
      const mix = Math.min(1,Math.abs(delta)*strength)
      for (const [b,value] of w) w.set(b,value*(1-mix))
      for (const j of adj) for (const f of mesh.verts[j]?.infl || [])
        w.set(f.boneIndex, (w.get(f.boneIndex)||0)+f.w*mix/adj.size)
    } else {
      if (bone < 0) return null
      w.set(bone,Math.min(1,Math.max(0,(w.get(bone)||0)+delta*strength)))
    }
    const entries = [...w].filter(([,value])=>value>0)
    const sum = entries.reduce((acc,[,value])=>acc+value,0)
    if (!(sum > 0)) continue
    if (v.infl.length === entries.length && v.infl.every(f=>Math.abs(f.w-(w.get(f.boneIndex)||0)/sum)<1e-12)) continue
    const p = vertexSetupWorld(mesh,vi,world,base)
    const out = []
    for (const [boneIndex,value] of entries) {
      const m = world.get(boneIndex)
      if (!m || !(Math.abs(m.a*m.d-m.b*m.c)>1e-10)) return null
      const {x,y} = worldToBoneLocal(world,boneIndex,p)
      if (![x,y,value/sum].every(Number.isFinite)) return null
      out.push({boneIndex,x,y,w:value/sum})
    }
    changed.set(vi,out)
  }
  if (!changed.size) return null
  for (const [i,infl] of changed) mesh.verts[i].infl = infl
  return {count:changed.size,data:weightGeometry(mesh)}
}
