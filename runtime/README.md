# OSSA 运行时 SDK

零依赖、引擎无关的播放层。只依赖 `src/core` 的纯数学模块，不碰 DOM/WebGL。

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
| `buildDrawList(skeleton, assets)` | 世界顶点 + 图集 UV + 三角索引 |

## 与 Spine 官方 runtime 的差异

- 交叉淡入走 `Skeleton.applyAnimationLayers()`：先各自完整采样再按权重混合，附件/变形/绘制顺序由权重大的一层决定（Spine 是逐属性 mix，观感基本一致，极端情况下 deform 不会平滑过渡）。
- 裁剪附件（clipping）不生成掩膜：绘制列表只给可见附件，裁剪需要引擎自己用 stencil/scissor 实现。
- 双色染色数据已随绘制列表输出（`color` / `dark`），但公式由宿主决定；OSSA 自身的 WebGL 渲染用 `texture.rgb * light + dark * (1 - alpha)`。
