// 将活动外观的每个动作烘焙到同一世界坐标系。独立采样，不移动编辑器时间线。
import {licenseFiles} from './runtime-license.js'
import { Skeleton } from './skeleton.js'
import { animationDuration, cloneDoc } from './spine.js'
import { zip } from './zip.js'
import { godotFiles } from './game-godot.js'
import { unityFiles } from './game-unity.js'

const root = 'Resources/ShadowDance/'
const safe = name => String(name || 'ShadowDance').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
const frameName = (clip, i) => clip.prefix + i + '.png'

function eventData(doc, event) {
  const def = doc.events?.[event.name] || {}
  return {
    time: event.time || 0, name: event.name,
    intValue: event.intValue ?? event.int ?? def.int ?? 0,
    floatValue: event.floatValue ?? event.float ?? def.float ?? 0,
    stringValue: event.stringValue ?? event.string ?? def.string ?? '',
    audio: def.audio || '', volume: event.volume ?? def.volume ?? 1, balance: event.balance ?? def.balance ?? 0,
  }
}

export async function exportBakedFrames(state, renderer, opts = {}) {
  const plan = prepareBake(state, renderer, opts, [opts.skinLayers ?? state.skel.skinLayers])
  return bake(plan, renderer, 0)
}

function prepareBake(state, renderer, opts, groups) {
  const sk = new Skeleton(cloneDoc(state.doc))
  for (const names of groups) for (const name of names) {
    if (name !== 'default' && !sk.skins.has(name)) throw new Error('没有该皮肤: ' + name)
  }
  const hidden = new Set(state.hiddenSlots)
  const assets = state.assets, meshFlipV = state.meshFlipV
  const names = [...new Set(opts.animations ?? Object.keys(sk.animations))]
  if (!names.length) throw new Error('请先创建动画')
  const clips = names.map((name, i) => {
    if (!Object.hasOwn(sk.animations, name)) throw new Error('没有该动画: ' + name)
    const anim = sk.animations[name]
    const fps = opts.fps ?? anim.dst?.fps ?? state.fps()
    if (!(fps > 0 && Number.isFinite(fps))) throw new Error('帧率无效')
    const duration = Math.max(animationDuration(anim), Number.isFinite(anim.duration) ? anim.duration : 0)
    const count = (duration > 0 ? Math.max(1, Math.ceil(duration * fps - 1e-8)) : 0) + 1
    const events = (anim.events || []).map(e => eventData(sk.doc, e)).sort((a, b) => a.time - b.time)
    return { name, fps, duration, count, prefix: 'clip' + i + '/f', events }
  })
  const total = clips.reduce((n, clip) => n + clip.count, 0)
  const extra = opts.diffFrames ? total * (groups.length - 1) : 0
  if (!Number.isFinite(total) || (total + 5) * groups.length + extra + 12 > 65534) throw new Error('帧数超过 ZIP 容量，请降低帧率或减少动作数量')
  const scale = opts.scale ?? 1
  if (!(scale > 0 && Number.isFinite(scale))) throw new Error('导出比例无效')
  const sample = (clip, i) => sk.applyAnimationAtTime(clip.name, Math.min(clip.duration, i / clip.fps))
  let left = 0, right = 0, bottom = 0, top = 0
  for (const group of groups) {
    sk.setSkinLayers(group)
    for (const clip of clips) for (let i = 0; i < clip.count; i++) {
      sample(clip, i)
      const b = sk.computeBounds()
      left = Math.min(left, b.x); right = Math.max(right, b.x + b.w)
      bottom = Math.min(bottom, b.y); top = Math.max(top, b.y + b.h)
    }
  }
  const pivotX = Math.ceil(-left * scale) + 2, pivotY = Math.ceil(top * scale) + 2
  const width = pivotX + Math.ceil(right * scale) + 2, height = pivotY + Math.ceil(-bottom * scale) + 2
  const max = Math.min(8192, renderer.gl?.getParameter(renderer.gl.MAX_RENDERBUFFER_SIZE) || 8192)
  if (!(width <= max && height <= max)) throw new Error('画布超过 ' + max + ' 像素，请降低导出比例')
  const camera = { x: (width / 2 - pivotX) / scale, y: (pivotY - height / 2) / scale, zoom: scale }
  const manifest = {
    format: 'shadow-dance-frames', version: 1, project: state.projectName,
    width, height, pivotX, pivotY, scale, skinLayers: sk.skinLayers, hiddenSlots: [...hidden],
    initial: names.includes(state.animName) ? state.animName : names[0], clips,
  }
  return { sk, groups, sample, camera, manifest, assets, hidden, meshFlipV, total, onProgress: opts.onProgress, bytes: 0 }
}

async function bake(plan, renderer, index) {
  const { sk, groups, sample, camera, assets, hidden, meshFlipV, total, onProgress } = plan
  sk.setSkinLayers(groups[index])
  const manifest = { ...plan.manifest, skinLayers: [...sk.skinLayers] }
  const { clips, width, height } = manifest
  const files = []
  const surface=typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):null
  const encoder=surface?.getContext('2d',{willReadFrequently:true})
  if(encoder)encoder.globalCompositeOperation='copy'
  try {
    for (const clip of clips) for (let i = 0; i < clip.count; i++) {
      sample(clip, i)
      renderer.begin(camera, { w: width, h: height }, [0, 0, 0, 0])
      renderer.drawSkeleton(sk, assets, { showImages: true, hidden, meshFlipV })
      renderer.flush()
      // convertToBlob does not wait for a browser idle period between two frames.
      if(encoder)encoder.drawImage(renderer.canvas,0,0)
      const png = encoder ? await surface.convertToBlob({type:'image/png'}) :
        await new Promise(resolve => renderer.canvas.toBlob(resolve, 'image/png'))
      if (!png) throw new Error('PNG 编码失败')
      plan.bytes += png.size
      if (plan.bytes > 0x7f000000) throw new Error('压缩包过大，请降低帧率或导出比例')
      files.push({ name: root + frameName(clip, i), data: new Uint8Array(await png.arrayBuffer()) })
      onProgress?.((index + files.length / total) / groups.length)
    }
  } finally { renderer.resize() }
  return { files, manifest }
}

/** Compare visible RGB and alpha. RGB values behind transparent pixels have no effect. */
export function diffPixels(before, after) {
  const { width, height } = before
  if (width !== after.width || height !== after.height || width * height * 4 !== before.data.length || before.data.length !== after.data.length) {
    throw new Error('差异图需要尺寸一致的 RGBA 图像')
  }
  const data = new Uint8ClampedArray(before.data.length)
  let changed = 0
  for (let i = 0; i < data.length; i += 4) {
    const a = before.data[i + 3], b = after.data[i + 3]
    let delta = Math.abs(a - b)
    for (let j = i; j < i + 3; j++) delta = Math.max(delta, Math.abs(before.data[j] * a - after.data[j] * b) / 255)
    if (delta === 0) continue
    changed++
    data[i] = b < a ? 48 : 255
    data[i + 1] = b === a ? 175 : 65
    data[i + 2] = b < a ? 255 : 45
    data[i + 3] = 110 + delta * 145 / 255
  }
  return { width, height, data, changed, ratio: changed / (width * height || 1) }
}

async function readPixels(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  try { ctx.drawImage(bitmap, 0, 0) } finally { bitmap.close() }
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

async function writeDiff(diff) {
  const canvas = document.createElement('canvas')
  canvas.width = diff.width
  canvas.height = diff.height
  canvas.getContext('2d').putImageData(new ImageData(diff.data, diff.width, diff.height), 0, 0)
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('差异图编码失败')
  return new Uint8Array(await png.arrayBuffer())
}

function addPlayers(files, manifest, standalone = true) {
  if (!manifest.variants) {
    manifest.skins = [{name:manifest.skinLayers.join(' + ') || 'default',folder:''}]
    files.push({name:root + 'manifest.json',data:JSON.stringify(manifest,null,2)})
  }
  const {variants, ...data} = manifest
  if (variants) data.skins = variants.map(v=>({name:v.skin,folder:v.folder}))
  files.push(...godotFiles(data, standalone), ...unityFiles(data, standalone))
  if (standalone) files.push(...licenseFiles(),{name:'README.md',data:guide})
}

export async function exportGamePack(state, renderer, opts = {}) {
  const skins = opts.allSkins ? [...state.skel.skins.keys()] : opts.skins
  if (!skins) {
    const { files, manifest } = await exportBakedFrames(state, renderer, opts)
    addPlayers(files, manifest)
    return { name: safe(manifest.project) + '-Unity-Godot.zip', blob: new Blob([zip(files)], { type: 'application/zip' }), manifest }
  }
  if (!Array.isArray(skins) || !skins.length) throw new Error('请至少选择一套皮肤')
  const groups = [...new Set(skins)].map(name => [name])
  const plan = prepareBake(state, renderer, opts, groups)
  const files = [], variants = []
  let reference
  const firstFrames = new Map()
  for (let index = 0; index < groups.length; index++) {
    const { files: entries, manifest } = await bake(plan, renderer, index)
    const skin = groups[index][0]
    const folder = 'skin-' + (index + 1) + '/'
    const variant = { skin, folder }
    if (opts.diffFrames && groups.length > 1) {
      const frames = []
      let j = 0
      for (const clip of manifest.clips) for (let i = 0; i < clip.count; i++) {
        const frame = entries[j++]
        if (!index) { firstFrames.set(frame.name, frame.data); continue }
        const before = firstFrames.get(frame.name)
        const diff = diffPixels(await readPixels(before), await readPixels(frame.data))
        const record = { animation:clip.name, time:Math.min(i/clip.fps,clip.duration), changed:diff.changed, ratio:diff.ratio }
        if (diff.changed) {
          const data = await writeDiff(diff)
          record.file = 'diff/' + frameName(clip, i)
          entries.push({ name:record.file, data })
          plan.bytes += data.length
          if (plan.bytes > 0x7f000000) throw new Error('压缩包过大，请降低帧率或导出比例')
        }
        frames.push(record)
      }
      if (index) variant.frames = frames
    }
    if (opts.diff !== false && groups.length > 1) {
      const clip = manifest.clips.find(c => c.name === manifest.initial)
      const pixels = await readPixels(entries.find(f => f.name === root + frameName(clip, 0)).data)
      if (!reference) reference = pixels
      else {
        const diff = diffPixels(reference, pixels)
        const data = await writeDiff(diff)
        plan.bytes += data.length
        if (plan.bytes > 0x7f000000) throw new Error('压缩包过大，请降低帧率或导出比例')
        entries.push({ name: 'skin-diff.png', data })
        variant.diff = { reference: groups[0][0], animation: clip.name, time: 0, changed: diff.changed, ratio: diff.ratio }
      }
    }
    addPlayers(entries, manifest, false)
    for (const file of entries) files.push({ ...file, name: folder + file.name })
    variants.push(variant)
  }
  const manifest = { ...plan.manifest, variants }
  delete manifest.skinLayers
  addPlayers(files,manifest)
  files.push({ name: 'skins.json', data: JSON.stringify(manifest, null, 2) })
  return { name: safe(manifest.project) + '-Unity-Godot-skins.zip', blob: new Blob([zip(files)], { type: 'application/zip' }), manifest }
}

const guide = String.raw`# 影舞游戏播放包

## Godot 4

用 Godot 项目管理器导入根目录 project.godot，首次等待 PNG 导入后按 F5。使用动作和皮肤下拉框、暂停按钮和时间条，观察事件文本与帧号。批量包可以直接换装，无需拼接文件。

在已有项目中将根目录的 Godot/shadow_dance_player.gd 挂到 Sprite2D。单套复制 Resources 文件夹，批量模式保留各 skin-N/Resources 目录层级。导入 PNG 时关闭 Fix Alpha Border、Mipmaps 和有损压缩，导出游戏时包含所有帧。通过 play、select_skin、seek 控制，接收 fired、finished、failed 信号。暂停可设 paused，手动调用 advance(seconds) 仍会前进。

Windows 命令行验收可在解压目录执行以下命令，替换编辑器路径。headless 模式只验证逻辑。最后一行需要图形环境，将实际渲染像素与源 PNG 对比。加入 --every-frame 可逐帧回读。

    $g = 'D:\Godot\Godot_console.exe'
    & $g --headless --import
    & $g --headless --script res://Godot/verify.gd -- --result=logic.json
    & $g --script res://Godot/verify.gd -- --capture --every-frame --result=render.json

## Unity

已授权 Unity 编辑器的 Windows 机器上在解压目录中运行以下命令，替换 Unity.exe 路径。会新建独立的临时项目，复制资源、测试脚本并导入，再用摄像机检查首、中、末帧。成功标记为 SHADOW_DANCE_QA PASS。临时项目路径见命令输出，日志为 create.log 和 verify.log。

    .\Verify-Unity.ps1 -Unity 'D:\Unity\Editor\Unity.exe'

可将验收项目 Assets 下的 Resources 和 ShadowDancePlayer.cs 复制到自己的项目。手动安装单套也可直接复制 Resources 和 Unity/ShadowDancePlayer.cs。批量包保留 Unity/manifest.json 作为 Assets/Resources/ShadowDance/manifest.json，各 skin-N/Resources/ShadowDance/clip* 放在 Assets/Resources/ShadowDance/skin-N 下。导入 PNG 时使用 Default、None 非二次幂缩放、不压缩、无 mipmap、足够的 Max Size。

将 ShadowDancePlayer 挂到空物体，调用 Play、SelectSkin、Seek，监听 Fired、Finished、Failed。两个播放器都支持按原动作时间换装，默认本地缓存 12 帧。Unity 限制的是 Sprite 引用，原始纹理由 Unity 资源系统管理。游戏可在场景切换时主动释放未使用资源。

## 交付约定

循环播放跳过独立末帧，单次播放显示末帧。切换皮肤和拖时间条都不会重新触发事件。事件包含音频路径和音量，播放音频由游戏侧实现。骨架与形变已烘焙为 PNG，无法重新编辑。批量包还保留单独的 skin-N 子目录供拆分安装。skins.json 列出差异，蓝色表示透明度增加，红色表示透明度减少。`
