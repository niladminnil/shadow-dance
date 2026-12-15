# OSSA 运行时 SDK

播放层无需第三方库。保留仓库中的 `runtime`、`src/core` 和 `src/render` 相对路径。它复用几何和纹理坐标函数，不要求宿主创建 WebGL 上下文。宿主负责解码图集和图片。

```js
import { createRuntime, buildDrawList } from './runtime/ossa-runtime.js'

const rt = createRuntime(spineJson, atlasText, { 'atlas.png': imageBitmap })
rt.state.on('event', (e) => console.log(e.name, e.animation, e.time))
rt.state.setAnimation('idle', { loop: true, mix: 0.2 })  // 0.2 秒交叉淡入
rt.state.addAnimation('attack', 0, false)                 // 队列：idle→attack

function frame(dt) {
  rt.state.update(dt)                  // 推进时间、采样姿态、触发事件
  const draw = buildDrawList(rt.skeleton, rt.assets)
  // draw[i] = { slot, attachment, texture, kind:'region'|'mesh', vertices, uvs, triangles, color, dark, blend }
  // 直接塞进 Phaser/Pixi/Unity/Godot 的顶点批处理即可
}
```

## API

| 方法 | 说明 |
| --- | --- |
| `createRuntime(doc, atlasText?, images?, opts?)` | `doc` 为 Spine 3.8/4.x 或 OSSA JSON；`opts.meshFlipV` 打开宽高镜像 |
| `state.setAnimation(name, { loop, mix, restart })` | 立即切换；`mix` 为淡入秒数 |
| `state.addAnimation(name, delay?, loop?)` | 队列播放，当前动画结束后接续 |
| `state.update(dt)` | 返回本帧触发的事件数组 |
| `state.on(type, fn)` / `off` | `start` / `end` / `complete` / `event` / `mixComplete` |
| `state.timeScale` | 全局速度（0 = 暂停） |
| `buildDrawList(skeleton, assets, options)` | 按当前绘制顺序生成世界顶点、纹理、UV、颜色、混合与三角索引，支持 hidden、clip、meshFlipV |

## 驱动原生工程的状态机

使用状态机时，由它独立推进骨架。不要在同一帧再用 `rt.state.update` 覆写结果。

```js
import { createRuntime, MotionController, buildDrawList } from './runtime/ossa-runtime.js'
const rt = createRuntime(project, atlasText, decodedImages)
const controller = new MotionController(rt.skeleton, 'idle')
const stopListening = controller.listen(canvas)
controller.bind({ Move: 1, ParamAngleZ: 8 })
function frame(dt) {
  controller.update(dt)
  return buildDrawList(rt.skeleton, rt.assets, { hidden: new Set(project.editor?.hiddenSlots || []) })
}
// 卸载时调用 stopListening()
```

参数可通过 `controller.set(name, value)` 覆盖。按转换列表从上到下检查，第一条满足条件的转换生效。普通动画队列及事件回调仍由 AnimationState 提供。

## 与 Spine 官方 runtime 的差异

- 交叉淡入走 `Skeleton.applyAnimationLayers()`：先各自完整采样再按权重混合，附件/变形/绘制顺序由权重大的一层决定（Spine 是逐属性 mix，观感基本一致，极端情况下 deform 不会平滑过渡）。
- 绘制列表默认使用 CPU 裁剪，切割处插值 UV。宿主自行裁剪时可传 `{clip:false}`。
- 双色染色数据已随绘制列表输出（`color` / `dark`），但公式由宿主决定；OSSA 自身的 WebGL 渲染用 `texture.rgb * light + dark * (1 - alpha)`。
