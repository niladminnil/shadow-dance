# 格式与坐标约定

## 1. 内部数据模型

内部文档 = **Spine JSON 的超集**。与 Spine JSON 的唯一结构差异：

- 加权网格的顶点在内部被解码为 `{ bones: [n, boneIndex, …], vertices: [x, y, weight, …] }`；
  导出时再编码回 Spine 的 `[n, boneIndex, x, y, weight, …]` 扁平数组。
- 其余字段（bones / slots / skins / ik / transform / path / animations / events）保持 Spine 命名，
  因此读写往返不需要中间映射层。

## 2. 坐标与变换

- 世界 Y 轴向上；Spine 画布原点在左下（本工具不强制，靠视图居中）。
- 骨骼世界矩阵（对齐 `Bone.updateWorldTransform`）：

```
rotX = rotation + shearX
rotY = rotation + 90 + shearY
la = cos(rotX)·scaleX   lb = cos(rotY)·scaleY
lc = sin(rotX)·scaleX   ld = sin(rotY)·scaleY
worldA = parentA·la + parentB·lc      worldB = parentA·lb + parentB·ld
worldC = parentC·la + parentD·lc      worldD = parentC·lb + parentD·ld
worldX = parentA·x + parentB·y + parentWorldX
worldY = parentC·x + parentD·y + parentWorldY
```

- 动画关键帧语义（Spine 3.8 运行时确认）：

| 通道 | 写入 pose 的方式 |
|---|---|
| `rotate` | `setup.rotation + angle` |
| `translate` | `setup.x + x`，`setup.y + y` |
| `scale` | `setup.scaleX * x`，`setup.scaleY * y` |
| `shear` | `setup.shearX + x`，`setup.shearY + y` |

编辑器里拖动骨骼后，写帧时按上表反算（`keyValueFor`）。

## 3. 附件几何

| 类型 | 顶点来源 | 说明 |
|---|---|---|
| region | `x,y,rotation,width,height,scaleX,scaleY` 计算四角 | 纹理取整块区域 |
| mesh | `vertices`（未加权：骨骼局部；加权：每影响骨骼局部） | `triangles` 直接索引 |
| linkedmesh | 复用父网格几何 | `path` 决定贴图 |
| bbox / path / clipping | `vertices` + `vertexCount` | 骨骼局部的多边形 |

`deform` 关键帧：未加权网格直接加到顶点；加权网格加到「每影响的 x/y」，权重不变。

## 4. UV

按 `MeshAttachment.updateUVs` 分 degrees = 0 / 90 / 180 / 270：

```
u -= offsetX / pageW
v -= (originalHeight - offsetY - height) / pageH
uv = (u + rx·originalWidth/pageW, v + ry·originalHeight/pageH)
```

纹理上传 **不翻转 Y**，因此 `v=0` 对应图像顶部；`.atlas` 里的 `xy` 同样以左上为原点。

## 5. Spine 3.8 与 4.x 差异（导出时处理）

| 项 | 3.8 | 4.x |
|---|---|---|
| `skeleton.spine` | `3.8.75` | `4.2.0` |
| 曲线字段 | `curve: [cx1,cy1,cx2,cy2]`（也兼容旧式 `curve/c2/c3/c4`） | 同左；双通道可为二维数组 |
| transform 模式 | `onlyTranslation` 等（读取时统一转小写） | 同左 |
| 皮肤 | 数组或对象（读取都兼容） | 数组 |
| 序列与物理 | 无 | 支持序列换图与部分物理求值，详见 [Spine 兼容说明](SPINE43-COMPATIBILITY.md)。 |

## 6. Spriter SCML 映射（Beta）

| SCML | 骨匠 |
|---|---|
| `<bone_ref>` + bone timeline | 骨骼 + rotate/translate/scale 轨道 |
| `<object_ref type="sprite">` | **每精灵一根骨骼** + 插槽 + 区域附件 |
| object timeline 的 x/y/angle/scale | 该精灵骨骼的轨道（y 取反，角度取反） |
| `alpha` / `a` | 插槽颜色 alpha 轨道 |
| `<folder>/<file>` pivot | 区域附件的中心偏移 |
| 多 `<animation>` | 多个文档动画 |

导出时：每个贴图区域裁成独立 PNG；精灵按骨骼局部坐标写入 `object`，父级为该骨骼的父骨骼。

**坐标约定自动识别**：Spriter 原生 SCML 是 `y` 向下、角度顺时针；
但从 Spine 转出的 SCML（`generator="spinekit"`）沿用 Spine 的 `y` 向上、角度逆时针。
导入时按 generator 判断，`importScml(text, images, name, { yDown })` 可强制覆盖。
导出使用标准 Spriter 约定（`y` 向下），generator 写 `OSSA 骨匠`，再导入会被识别为 y 向下。

## 7. FLA / XFL（Beta）

- 读取 `DOMDocument.xml` 的 `DOMLayer > DOMFrame > DOMBitmapInstance`。
- 位图来自 zip 内 `bin/` / `LIBRARY/`（按文件名匹配）。
- `Matrix` 的 `a,b,c,d,tx,ty` → 位置（y 取反）、旋转 `atan2(b,a)`、缩放 `hypot(a,b)`。
- 每个图层一根骨骼，每个位图实例一个插槽；每帧的关键帧写进一个动画。

## 8. SVG（Beta）

- 逐个图形（path/rect/circle/ellipse/polygon/polyline/line/text/image）处理：
  用浏览器 `getBBox` 取包围盒 → 单独栅格化成 PNG → 一根骨骼 + 区域附件。
- `<g>` 会变成父骨骼，保持分组层级。
- 局限：矢量仍是贴图（可整体动、可缩放，但不是可编辑路径）；后续版本会保留路径数据。
