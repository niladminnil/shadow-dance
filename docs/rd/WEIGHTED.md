# 五方加权三角形世界坐标测试

2026-12-17，Windows x64，Node 24.24.0。[独立工具](../../tools/compare-weighted.mjs) 内置原创 CC0-1.0 数据。五方分别在独立 Node 进程解析完全相同的 4.2.0 JSON，UTF-8 SHA-256 为 `0e7bf768f57816458f07201a5f25c58453c1c02fa52e7010208eb3cf9f6263eb`。仅读取本地已核验和许可允许的运行库，不随源码分发第三方实现。未启动 Spine 编辑器。

初始三角形顶点为 (0,0)、(16,0)、(8,12)。根骨平移 (3t,−2t)，关节位于根骨局部 (8,0)，逆时针旋转 90t 度。每个顶点分别有 25%、75%、50% 权重归关节，剩余权重归根骨。令 x=3t、y=−2t、c=cos(πt/2)、s=sin(πt/2)。直接按各顶点的局部坐标和权重展开，得到独立于五方求值器的理论世界坐标。

- 顶点 0 为 (x+2−2c, y−2s)。
- 顶点 1 为 (x+10+6c, y+6s)。
- 顶点 2 为 (x+8−6s, y+6+6c)。

逐帧取 t=i/60，含两端 i=0…60。每方 61 帧，共 183 个顶点与 366 个坐标分量。下表误差单位均为工程像素。要求每个分量有限且最大绝对误差小于 0.0001。

| 运行库 | 读取位置 | 最大绝对误差 | 均方根误差 | 最差帧 / 顶点 / 分量 |
|---|---|---:|---:|---|
| 影舞集成 bd1cf8f | Skeleton.computeWorldVertices | 9.455894e-7 | 1.990800e-7 | 8 / 1 / x |
| Spine Core 4.2.121 | MeshAttachment.computeWorldVertices | 4.306992e-7 | 1.782667e-7 | 11 / 2 / x |
| Rigby2D 0.6.2 | Pose.worldVertices | 3.552714e-15 | 8.160919e-16 | 2 / 1 / x |
| Bone 2D 1.7.1 | meshWorldVertices | 9.455894e-7 | 2.580436e-7 | 8 / 1 / x |
| OpenBone 0.4.20 | Skeleton.drawList 的顶点数组 | 9.455894e-7 | 1.990800e-7 | 8 / 1 / x |

五方均通过。影舞基线 6a7a93b 复测结果与集成版相同，集成求值器 skeleton.js 换行归一化后的 SHA-256 为 `c30bc27c837ef3259190d15ccabef37159f20d6bdeb3ea3fce8baa8c1e93698c`。各方坐标存储精度不同，微小误差不足以说明复杂角色变形保真度。此次只覆盖线性平移、旋转和两骨蒙皮。未覆盖 FFD、曲线、约束、图像、渲染与性能。

## 复测

在影舞仓库运行。将路径换成本机独立检出的源码或已获授权的官方运行库。Bone 2D 需可用 Vite，OpenBone 需工作区依赖，实验性 TypeScript 转换警告不影响本次结果。工具在标准输出保留完整精度及最差点的实测值和理论值。

~~~powershell
node tools/compare-weighted.mjs shadow
node tools/compare-weighted.mjs rigby D:\sources\rigby2d
node tools/compare-weighted.mjs bone D:\sources\Bone-2D
node --experimental-transform-types tools/compare-weighted.mjs openbone D:\sources\open-bone
node tools/compare-weighted.mjs spine42 D:\reference\node_modules\@esotericsoftware\spine-core\dist
~~~
