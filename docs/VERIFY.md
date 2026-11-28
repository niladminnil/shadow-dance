# 验证记录（真实资产）

本页记录早期开发验证。旧测试素材已退出发行版；当前工程以 [原创模板许可与目录](../samples/LICENSE.md) 为准。

## 1. 核心：导入 → 采样 → 导出 → 再导入

```bat
node tools\test_core.mjs ./local-corpus\spine_by_bundle\huofa_aisha__aisha\aisha.json
```

结果（节选）：

```
骨骼 25 插槽 10 皮肤 default 动画 9
动画列表 attack:1.00 die1:0.67 die2:0.67 hit:0.67 idle:1.33 run:0.80 sk1:1.40 sk3:2.00 win:5.00
  head/head mesh bbox -176.2,27.8 .. 131.8,331.0
  ...
NaN 检查: 通过
往返 3.8: 骨骼 25/25 插槽 10/10 动画 9/9 差异 0
往返 4.2: 骨骼 25/25 插槽 10/10 动画 9/9 差异 0
```

- 网格世界包围盒与独立探针（按官方变换公式手算）一致 → 蒙皮/加权顶点解释正确。
- 9 个动画在每个动画的 0%、33%、66%、100% 时间点上采样，无 NaN。
- 3.8 / 4.2 两种导出再导入，骨骼/插槽/动画/顶点/三角面数量完全一致。

## 2. 浏览器端渲染核对

| 资产 | 检查点 | 结果 |
|---|---|---|
| `aisha`（火法，mesh 为主，含裁剪/混合） | setup 姿态与 idle 帧 | 与 `spine_preview\huofa_aisha__aisha.png` 参考图一致 |
| `annv`（暗女，49 槽，146 骨，IK） | setup / attack 帧 | 与 `spine_preview\an2__annv.png` 参考图一致；IK 生效 |

排查过程中定位并修复的两个真实缺陷（已记录，避免回归）：

1. `.atlas` 的**页面属性行是非缩进的**（`size:` / `format:` / `filter:` / `repeat:`），
   早期解析器按“缩进行”读取，导致页面尺寸缺失、UV 全部算错（画面呈碎片状）。
2. **网格 UV 不需要上下镜像**：本项目的纹理上传不翻转 Y，`v=0` 即图像顶部；
   曾按第三方管线文档加了 `v=1-v`，反而全错。现仅保留为「视图 → 网格 UV 上下镜像」开关。

## 3. 编辑器内的完整往返

在浏览器控制台执行（或看 `tools/` 里的等价脚本）：

```
importFiles(真实 File 对象 → aisha.json + atlas + png)
→ 25 骨骼 / 10 插槽 / 9 动画 / 10 区域 / 1 图集页
serializeDoc(3.8.75) + buildAtlas + zip
→ zip 561,918 字节，3 个文件
unzip → JSON 25/10/9，atlas 10 区域，mesh 顶点 731（与原文件相同），curve 保留
再用导出的 4.2.0 包走 importFiles 重新导入 → 25 骨骼 / 10 插槽 / 9 动画 / 10 区域
```

## 4. 全语料批量渲染（86 个真实工程）

`tools/make_batch_manifest.mjs` 扫描 `spine_by_bundle` 下所有「json + atlas + png」齐备的工程，
`tools/batch.html` 逐个导入、采样 3 个时间点、统计贴图解析率与 NaN，并渲染成一张对比图。

```
86 个工程：85 个全部通过（贴图 100% 解析、0 NaN、正常绘制）
唯一例外：qishituanpanel__skeleton —— 附件名 bg_bgs10，atlas 里只有 bgbgs5 / bgbgs5 1..4，
          名称对不上（数据本身的问题）；现在会显示品红棋盘作为「缺贴图」提示。
最大顶点数 1780，单帧绘制均 < 2ms。
```


复现：

```bat
node tools\make_batch_manifest.mjs ./local-corpus
node serve.mjs . 8730 --mount "/corpus=./local-corpus"
:: 浏览器打开
http://127.0.0.1:8730/tools/batch.html?n=86
```

## 5. 变形（FFD）修正

批量核对时发现并修复：内部 deform 采样把 JSON 的「偏移」又叠加了一次 setup 顶点，
导致带 deform 的网格被放大位移（`slot.deform` 与渲染端各加一次）。
现在统一为 **内部只存偏移**，与 Spine JSON 语义一致；用编辑器拖点验证：

```
拖动 20px / 缩放 1.61 → 世界位移 (12.43, 6.21)，写入 deform 偏移 (12.427, 6.2135)
→ 求值后的顶点位移 (12.43, 6.21)，完全吻合
```

## 6. 权重刷 / 加权网格变形（本轮新增）

在真实加权网格（aisha 的 `head`，242 条加权顶点记录）上用 UI 事件实测：

```
刷之前 v5 权重：head 0.061 / head2 0.520 / head3 0.419
按住左键刷 + 拖动 → head 0.044 / head2 0.375 / head3 0.581
权重和（前 20 个顶点）：1, 1, 1, …… 全部 = 1
顶点世界坐标漂移：0.0000（重算局部坐标，形变不跑位）
Ctrl+Z：权重精确回到 0.061 / 0.520 / 0.419
```

加权网格的 FFD 拖点（按影响逐个换到骨骼局部坐标）：

```
deform 数组长度 326 = 163 个影响 × 2
拖动后只有该顶点 3 个影响的 6 个分量非 0
世界位移 11.30（三个影响骨骼变换不同，所以不是 20/zoom=12.43 的精确值，符合蒙皮语义）
```

权重数据导出/再导入（3.8.75）：

```
bones 记录 242/242 完全一致，vertices 489/489 完全一致（保留 3 位小数比较相同）
```


## 7. SCML 导出 → 再导入（往返精度）

`tools/scml_roundtrip.html` 会自动构造一个「骨骼层级 + 3 个区域附件 + 位移动画 + 颜色动画」的工程，
导出 SCML、按导出贴图重建资源、再导入，逐帧比较每个插槽的世界包围盒：

```
导出：3,349 字节，3 张贴图
t=0.00   最大偏差 0.000 px
t=0.25   最大偏差 0.355 px
t=0.50   最大偏差 0.483 px
t=0.75   最大偏差 0.369 px
t=1.00   最大偏差 0.001 px
关键帧处为 0；中间帧 < 0.5px（SCML 线性插值 vs 旋转合成出的弧线，属预期）
导入后：骨骼 6、插槽 3、动画 wave 保留，颜色 alpha 动画保留
```

这次往返暴露并修掉了四个真实问题：

1. **setup 的 y / 角度符号**：导入时只对动画增量取反，setup 没取反，导入后整体上下颠倒、角度镜像。
2. **坐标约定识别**：Spriter 原生是「y 向下」，但本仓库里 `generator="spinekit"` 的 SCML 是从 Spine 转出来的，
   沿用了 y 向上。现在按 generator 自动判断（`spinekit` → y 向上），也可以用 `yDown` 参数强制。
   之前把 aisha 的 SCML 导进来是倒立的，修完与 Spine 版同一帧姿态一致。
3. **精灵时间轴缺关键帧**：导出只按「颜色轨」的时间出键，骨骼动画的关键帧没进去，
   结果精灵在 SCML 里是静止的。现在把骨骼轨道的时间并进出键集合。
4. **区域附件自身的位移/旋转/缩放**没合成进精灵变换，导致每个部件丢偏移。
   现在导出时按 `T(bone) · R(bone) · S(bone) · T(att) · R(att) · S(att)` 合成。

> 说明：对**网格**工程，SCML 导出会把网格按其贴图区域近似成精灵（Spine 的网格在 Spriter 里没有对应物），
> 所以网格角色（如 aisha）的 SCML 往返是「形状近似、动画在」，不是像素级一致。

## 8. 本轮新增：皮肤 / 关键帧剪贴板 / 序列帧导出

**皮肤切换**（合成双皮肤工程：默认皮肤区域 10×10，alt 皮肤 20×20 + 颜色）：

```
default → 世界宽度 10
切到 alt → 世界宽度 20，颜色 ff8888ff
切回 default → 世界宽度 10
导出 4.2.0 后：skins = [default, alt]，alt 的颜色字段完整保留
```

**关键帧剪贴板**（aisha / attack）：

```
Ctrl+A 选中 566 个关键帧
Ctrl+C 复制 → Ctrl+V 粘贴到 0.50s（按相对时间）
动画总关键帧 566 → 1110（同一时间的 22 个被替换，符合预期）
Ctrl+Z → 回到 566
```

**序列帧导出**（aisha / attack，15fps）：

```
16 帧（0~1.0s 含末帧），413×362，zip 2.35 MB，17 个文件（16 PNG + info.json）
单帧 PNG 143–150 KB（空白帧通常只有 2–5 KB，说明确实渲染了内容）
耗时 121ms；导出后动画/时间/画布尺寸全部复位
```

## 9. 字段级往返保真（86 个真实工程 × 两个版本）

`tools/diff_docs.mjs` 把原始 JSON 做「normalize → serialize → normalize」，再逐字段比对
（骨骼/插槽/皮肤/附件/约束/动画/关键帧/曲线，数值容差 0.002，曲线与 null 做规范化）：

```bat
node tools\diff_docs.mjs --all
```

```
工程 86 个，检查 172 组（3.8.75 + 4.2.0）
有差异 86 组，差异条目合计 86
差异分组：{ skeleton: 86 }      ← 全部只是 skeleton.spine 版本号（3.8.75 ↔ 4.2.0）
除版本号外：0 处字段差异（骨骼、插槽、皮肤、附件、顶点、三角面、UV、约束、关键帧、曲线、事件全部一致）
```

这一轮这个工具抓出 7 个真实的导出缺陷：

| # | 缺陷 | 影响 |
|---|---|---|
| 1 | 动画里的路径时间轴键名写成 `path`，实际是 **`paths`** | 路径约束动画整组丢失（juzi 的 `path-chi`） |
| 2 | `skeleton.audio` 为空字符串时被 `||` 吞掉 | 丢字段 |
| 3 | 骨骼的 `color` 没导出 | 骨骼颜色丢失（编辑器提示色） |
| 4 | `order: 0` 被当成默认值省略 | 与原始字段不一致 |
| 5 | path 附件的 `closed` / `constantSpeed` 无条件写默认值 | 多出字段 |
| 6 | 网格的 `width/height/hull` 无条件写 0 | 多出字段（Spine 里属非必要数据） |
| 7 | 4.x 导出把单条曲线展开成「每通道一份」 | 文件变大、与原始结构不一致 |

修完后，`86 个工程 × 2 个版本` 的往返只剩版本号差异；juzi（含路径约束与路径时间轴）也验证了
`paths.path-chi` 在导出→再导入后仍然存在。

## 10. 工程文件与导出包（实测）

**工程保存 → 打开**（aisha，自包含 `.ossa.json`，图片 base64 内嵌）：

```
文件 473 KB
打开前后：骨骼 25/25、插槽 10/10、动画 9/9、图集区域 10/10
包围盒 (-170, 宽297) → 完全一致
```

**Spine 导出包**（3.8.75，不落盘直接解压校验）：

```
zip 562,058 字节，内容：aisha.atlas / aisha.png / aisha.json
JSON：25 骨骼 / 9 动画 / skeleton.spine = 3.8.75
atlas：10 个区域，页尺寸与偏移与原文件一致
```

## 11. 路径约束运行时（本轮新增）

**数据自检**：

| 工程 | path 附件 | 点数 / 段数 | 判定 |
|---|---|---|---|
| juzi__jujuaisi | path-chi | 42 点 / 14 段，closed | 自洽（闭合路径 = 3×段数）✔ 精确求解 |
| an2__annv | center-wuqi / youshou / zuoshou | 6 点 / 2 段，未闭合 | 走**折线近似**（见第 20 节） |

**juzi 实测**（18 根 `xiaochichi*` 骨沿 path 摆动，rotateMix/translateMix = 1）：

```
与“关闭约束”相比，各帧骨骼最大位移：t=0 16.2 / 0.2 6.1 / 0.4 1.6 / 0.6 12.0 / 0.8 13.4 / 1.0 12.7 / 1.4 15.2（单位：世界像素）
11 个动画 × 5 个时间点采样：0 个 NaN，场景包围盒始终有限
```

数据里还有一个坑：juzi 的 `spacingMode="percent"` 但 `spacing=6`（percent 语义应为 0~1）。
实现里做了自检：percent 模式下 |spacing|>1 时按长度单位处理，否则所有骨骼会叠在一个点上。

## 12. 序列帧 / 精灵表（本轮新增）

- 两者都改为**透明背景**导出（渲染器 `begin(cam, size, clearColor)` 支持指定清屏色）
- 精灵表实测：aisha/attack，10fps → 11 帧，1576×1038（4×3 网格），1.53 MB；
  左上 120×120 采样中不透明像素仅 2143/14400（背景透明，人物像素 1042）
- 序列帧 zip：9 帧 1.26 MB，导出后画布尺寸 1376×691 自动复位

## 13. 多动画混合预览（本轮新增）

引擎侧：每层先完整采样成一个快照（骨骼 pose + 插槽颜色/附件 + deform + 绘制顺序），
再从 setup 逐层按 alpha 混合；骨骼位置/缩放/剪切线性插值，**角度按最短路径插值**，
附件 / 变形 / 绘制顺序由 alpha ≥ 0.5 的最上层决定。

实测（aisha，`shenti` 骨）：

```
idle  @0.30s → (3.9, 79.5, 99.1°)
attack@0.30s → (19.5, 68.0, 70.9°)
50/50 混合   → (12.1, 74.5, 84.8°)   ← 位置在两者之间，角度 84.8 与 (99.1+70.9)/2 = 85 一致
```

连续播放（混合开启）：t=0/0.3/0.6/0.9 包围盒均有限、0 NaN；关闭混合后回到单独 idle，
包围盒 (-170,-4,297,333) 与混合前一致。

UI：右侧「混合预览」面板，每层可选动画、拖 alpha 滑杆、设时间偏移、删除层。

## 14. 本地磁盘工作流（本轮新增）

本地服务新增受限文件 API（`/api/ls`、`/api/read`、`/api/write`、`/file`），只允许
`.` 与 `./local-corpus` 两个根，服务只绑定 `127.0.0.1`。

实测（annv，直接读磁盘、不经文件选择框）：

```
/api/ls 扫 ./local-corpus\spine_by_bundle → 86 个目录
点 an2__annv/annv.json → 96ms 载入 146 骨骼 / 49 插槽 / 12 动画 / 115 图集区域
保存工程到磁盘：3,068,679 字节；读回 JSON：146 骨骼，工程名 annv
再走「浏览本地工程」UI：目录 → boss1.json → 14 骨骼 / 6 插槽 / 6 区域，弹窗自动关闭
```

## 15. alpha 轮廓自动建网格 + 自动权重（本轮新增）

对 aisha 的 `die head` 区域附件（323×239，带 alpha 轮廓）实测：

```
建网格：19 ms，128px 掩码 → 70 顶点 / 68 三角面，轮廓 2 条
        三角面覆盖率（vs 原图 alpha 掩码）95.06%
自动权重：3 ms，70 个顶点各 2 个影响
        权重和（抽 12 点）= 1.0000
        绑定前后顶点世界坐标最大漂移 0.0001（用当前姿态世界矩阵换算，不跑位）
        例：顶点 0 → head 0.60 / head2 0.40
```


实现要点：

- 区域图先按 atlas 的 rotate/trim 还原成独立画布；
- 掩码降到 ≤128 边长，Moore 邻域追踪边界，RDP 简化（ε≈1.15 掩码像素）；
- 耳切三角化（退化时按质心扇形兜底），UV 直接由像素坐标归一化；
- 自动权重用「当前姿态」的世界矩阵换算局部坐标，所以绑定不会让部件跳位。

## 16. 一键冒烟测试（tools/smoke.html）

把关键链路收成 10 项，浏览器打开即跑，结果写到 `window.__smoke`：

```
10 / 10 通过
1  导入 Spine 工程（aisha）      25 骨 / 10 槽 / 9 动画，9 动画 × 4 时间点 0 NaN   29ms
2  Spine JSON 3.8 往返          124 KB，骨骼/插槽/动画数量一致                    5ms
3  工程保存 → 打开              473 KB 自包含工程，打开后 25 骨                   52ms
4  Spine 导出包（zip）          549 KB，aisha.atlas / aisha.png / aisha.json      30ms
5  SCML 导出 → 再导入           2355 字节，3 个时间点最大偏差 0.483px              6ms
6  SVG 导入                     9 骨 / 7 槽 / 7 贴图                            50ms
7  FLA 导入                     3 骨 / 2 槽 / 1 动画                            21ms
8  序列帧 / 精灵表导出          9 帧 / 1232 KB；精灵表 1188×1038                 114ms
9  本地文件 API                 86 个目录 / 2 个文件                            13ms
10 真实资产渲染抽样（3 个）      boss3 / waerjili / qishituanpanel，2175 顶点 0 NaN  82ms
```

![冒烟测试](smoke.png)

## 17. 单文件 exe 封装验证（本轮新增）

`pack\build.ps1` 用系统自带 `csc.exe`（.NET Framework 4.8）把 **node.exe（89.2 MB）+ www.zip（5.4 MB）**
嵌进一个 WinForms 启动器，产出 `dist\OSSA.exe` = **94.67 MB**。

实测（在受限文件沙箱里跑的，所以解包目录用 exe 同级 `runtime\`）：

```
启动器日志：server port=61993 pid=14348，进入消息循环
窗口：骨匠 OSSA · 2D 骨骼动画编辑器（466×197）；Edge 应用窗口 1500×950（msedge）
HTTP /                      → 200，7479 字节
HTTP /samples/aisha/...json → 200，149,434 字节
HTTP /file?path=...boss1.png→ 200，345,965 字节
HTTP /api/ls?path=./local-corpus   → {"ok":true,...}，86 个目录
HTTP /api/ls?path=C:\Windows→ 403（系统目录被拒）
打包版冒烟测试（/tools/smoke.html）→ 10/10 通过（第 10 项因未挂载 /corpus 跳过）
```

封装过程中修掉 3 个真问题：

1. `www.zip` 里漏了 **serve.mjs** → 启动器起服务直接 MODULE_NOT_FOUND；
2. 盘符根 `Y:\` 与 `path.sep` 拼接成双斜杠，导致 `safePath` 把所有盘内路径判成越界（403）；
3. 服务启动失败时弹模态 MessageBox，无人值守环境下会卡住 → 改为写日志 + 窗口内提示。

## 18. PSD / 分层图片导入（本轮新增）

**测试样本**：`samples/test.psd`（脚本 `tools/make_test_psd.py` 生成，8 位 RGB、未压缩通道）：

| 图层 | 位置/尺寸 | 说明 |
|---|---|---|
| bg | 0,0 400×300 | 铺满 |
| char（组） | — | lsct=1 |
| body | 100,50 200×200 | 组内 |
| head | 140,20 120×120 | 组内 |
| char 结束 | — | lsct=3 |
| extra | 300,200 80×80 | 隐藏（flags bit1） |

解析结果（Node 直接跑 `parsePsd`）：4 个像素层、组关系正确、`extra.visible=false`。

导入编辑器：

```
3 个图层 / 1 个组 / 2 根骨骼（root + char）/ 3 个插槽
跳过 1 个隐藏层
包围盒 (-200,-150,400,300) 与 PSD 画布一致
附件偏移：body y=-15、head y=55（相对 char 组中心，y 轴已翻成向上）
导出 Spine 3.8：5 个文件（test.atlas / bg.png / body.png / head.png / test.json），3 插槽 / 3 区域
```

**分层 PNG**：两张 40×40 与 60×30 的图 → 2 个插槽、画布 60×40、顺序 `layer2 → layer10`
（按自然排序，不是字典序）。

**打包版复验**：重新构建 OSSA.exe（94.95 MB），打包运行后的冒烟测试 **12/12 通过**。

## 19. GIF 导出 + 权重平滑/镜像（本轮新增）

**GIF**（aisha / attack，10fps，自写 GIF89a 编码器：中位切分 255 色 + 透明色 + LZW）：

```
文件头 GIF89a，11 帧（GCE 块计数 = 声明帧数），394×346，306 KB，编码 437 ms
浏览器 createImageBitmap 解码成功
与原始渲染逐像素对比：平均误差 3.81/255，最大 31；透明区域 79,810 像素完全一致
```

**权重平滑 / 镜像**（合成网格：2 根对称骨骼 + 2×3 顶点）：

```
自动权重后：6 个顶点，权重和 = 1
平滑 3 次（strength 0.6）：权重方差 0.0585 → 0.0162，权重和仍为 1
镜像（轴 x=0）：4 个顶点更新（中轴顶点跳过）
  左顶点 root .45 / L .31 / R .24  ↔  右顶点 root .45 / R .31 / L .24（完全对称）
两次操作后顶点世界坐标最大漂移 0.0009（重新算了局部坐标，所以不跑位）
```

**打包版**：重建 OSSA.exe（94.96 MB），打包运行后冒烟测试 **14/14 通过**。

## 20. 蒙版（clipping）编辑 + 路径数据策略（本轮新增）

**蒙版编辑**（合成工程：clipping 4 点 + 200×200 区域，`end` 指向 bg 插槽）：

```
视口拖点：点 0 → (-80,-80)
加点（最长边中点）：4 → 5 点
删点：5 → 4 点
撤销：回到 4 点
```

裁剪效果（渲染到 300×300 离屏画布，相机 zoom=1）：

```
世界 (0,0)     → (201,106,74,255) 不透明（在蒙版内）
世界 (35,35)   → 不透明
世界 (75,75)   → (0,0,0,0) 透明（蒙版外）
世界 (95,0)    → 透明
```

**路径数据策略**（不再“一刀切跳过”）：

| 数据形态 | 处理 |
|---|---|
| 闭合且 点数 = 3×曲线数（juzi 42/14） | Spine 精确求解 |
| 开放路径（annv 6 点 / 2 段） | **逐点折线近似**，链式骨骼仍沿路径摆 |
| 点数 < 2 | 禁用并在自检里提示 |

annv 实测：3 条路径约束全部按折线模式生效，骨骼包围盒始终落在路径范围附近
（路径 x[-100,58] y[-149,275]；约束后各帧骨骼 x[-107,87] y[-145,305]），12 个动画 0 NaN。

菜单 `帮助 → 路径约束自检` 会列出每条约束的模式与原因。

## 21. SCML 网格烘焙导出（本轮新增）

Spriter 没有网格概念，之前的做法是把网格当**整张区域图**导出（形变丢失）。现在新增
「导出 → Spriter SCML（网格烘焙成精灵）」：把网格按 **setup 姿态**栅格化到一张贴合轮廓的
PNG（逐三角形 UV 映射 + 裁剪），精灵放在世界坐标、无父骨骼，避免层级误差。

**合成样例**（100×100 贴图上的 40×40 四边形网格）：

```
导出 SCML 出现 s_baked.png（44×44），带 2 处引用
再导入后包围盒：原 (-20,-20,40,40) → 烘焙 (-21,-21,42,42)
最大偏差 2.0px（来自 1px 边缘留白）
```

**真实资产**（aisha，8 个网格附件）：

```
烘焙纹理 8 张，SCML 文本 443 KB
逐插槽包围盒对比：最大偏差 2px（L shoubi）
整场景包围盒：原 308×334 → 烘焙后 310×337
```

已知取舍：烘焙是**静态**的（按 setup 姿态固定），动画中的形变不会保留；换来的好处是
Spriter 侧能正确显示网格外形，而不是整张矩形贴图。逐帧烘焙会成倍放大体积，暂未实现。

## 22. 启动形态 / 拖放识别（历史记录：欢迎页已按需求移除）

> 注：早期版本启动会显示欢迎页；按用户要求已改为**直接进入空白工程**，下列验证只保留拖放与窗口形态部分。

**启动形态**（打包 exe）：

```
进程：OSSA.exe 运行但 MainWindowTitle 为空（只有托盘，没有控制窗口）
窗口：msedge "127.0.0.1_/" @ (-8,-8) 1936×1176（最大化）
页面：欢迎页（#start-screen.open）
```

**交互实测**：

```
点「打开示例」            → 载入 25 骨，欢迎页关闭，最近列表写入 ["示例：火法 Aisha"]
拖入 test.psd             → 3 插槽 / 2 骨骼，工程名 test，欢迎页关闭
拖入 aisha.json+atlas+png → 25 骨 / 10 槽 / 10 区域，工程名 aisha
关闭应用窗口              → 启动器日志 "browser exited" → "cleanup done"，OSSA 进程退出
```

**回归**：冒烟测试 17/17 通过；86 工程批量渲染 85/86、0 NaN。

## 23. 内嵌 WebView2 桌面窗口（本轮新增）

之前的 exe 是「启动器 + 系统浏览器」，现在改成**独立桌面窗口**：WinForms 窗体 + 内嵌 WebView2 控件。

```
启动日志：server port=63815 pid=22004
          creating webview env, profile=...\runtime\webview-profile
          env created, ensuring core
          webview ready
窗口：骨匠 OSSA · 2D 骨骼动画编辑器（WinForms 原生标题栏，最大化）
页面：欢迎页
Alt+F4 → 日志 "message loop ended" → "cleanup done"；进程退出，端口 63815 不再监听
```

产物（`dist\`）：

```
OSSA.exe 95.2 MB（内嵌 node.exe + www.zip）
Microsoft.Web.WebView2.Core.dll 0.58 MB
Microsoft.Web.WebView2.WinForms.dll 0.04 MB
WebView2Loader.dll 0.16 MB
```

WebView2 Runtime 检测：本机已安装 `148.0.3967.96`。缺失时启动器会弹提示并**退回系统浏览器**打开，
保证在没装运行时的机器上仍可使用（日志会记录 `webview init failed`）。

## 24. 图层可见性 / 窗口尺寸修复（本轮新增）

**隐藏图层**（aisha，10 个插槽）：

```
左侧切到「插槽」页签 → 每行左侧出现 ◉ 按钮（共 10 个）
点击第一行 → hiddenSlots = ["L xiuzi"]，该行 class 变为 "tree-row slot-hidden"（名称划线、变暗）
像素对比：隐藏 shenti 前后，300×300 离屏渲染不透明像素 80,914 → 79,610（差 1,304）
隐藏列表写入 .ossa.json 的 editor.hiddenSlots，重新打开会恢复
```

**窗口尺寸**（“拖标题栏/新建工程后界面突然缩小”）：

| 可能原因 | 处理 |
|---|---|
| 最大化窗口拖动标题栏会还原到“还原尺寸”，而默认还原尺寸很小 | 先 `Bounds = 工作区` 再最大化 → 还原尺寸=工作区；最小尺寸 1180×720 |
| 无 DPI 感知，跨屏/拖动时被系统重新缩放 | 加 `pack\app.manifest`（PerMonitorV2），csc `/win32manifest` |
| 空工程取景用 100×100 兜底，镜头跳到 5.63× | `fitView` 改用画布尺寸（400×400）→ 1.41× |

实测：新版启动为空工程，`cam.zoom = 1.41`（旧版 5.63）；窗体外框 1936×1176 最大化。
“拖动标题栏”这一条只能在真实桌面上手测，自动化无法复现拖拽——需要你确认。

## 25. 骨骼显示 / GIF 拆帧 / 画笔（本轮新增）

**空工程提示已移除**：页面里不再有 `#vp-empty` 节点（打开即空白工程，无遮罩）。

**骨骼显示方式**：工具栏「骨骼」按钮循环 `全部 → 仅选 → 隐藏`（按钮文字同步），
视图菜单也有三项；`view.boneMode` 控制 overlay 只画选中骨骼的祖先+后代。

**GIF 拖入 → 逐帧动画**（把 aisha 的 GIF 再拖回来）：

```
导出 9 帧 GIF（396×346）→ 拖入 → 得到 1 个插槽 / 9 张切片 / 动画 "gif" / 9 个 attachment 关键帧
播放采样：t=0→f0，0.2→f1，0.5→f3，0.8→f6，1.1→f8
再导出 Spine 3.8：9 个文件（atlas + f0..f6.png + json），关键帧 7 个（6fps）
```

纯 JS GIF 解码（LZW + 处置方式 + 透明色），不依赖浏览器的 ImageDecoder。

**画笔**（aisha 的 shenti 网格插槽）：

```
首次落笔 → 复制出独立切片 paint_shenti（113×325），att.path 切换到它，原图集不动
画 6 笔后像素 5899 → 6691；Ctrl+Z 撤销回 5899
导出 Spine：文件列表出现 paint_shenti.png，atlas 里也有该区域，mesh.path = paint_shenti
```

限制：压感来自 Pointer/MouseEvent.pressure（数位笔有效）；网格使用区域裁剪后的整图，
带 trim 的区域可能有轻微位移；同一图集上的其它切片不受影响（这是“生成另一份切片”的设计）。

## 26. 当前帧 PSD 导出 / 换皮导回（本轮新增）

**导出**（aisha / attack @0.3s）：

```
zip 内容：……psd（289 KB）+ ……json（换皮参数）+ ……-preview.png
PSD：8 层 / 317×356；图层名与插槽名一致，矩形坐标可解析
参数：每层记录 slot / attachment / textureW/H / rot / scale
```

**导回（未修改）**：

```
parsePsd 成功 → 8 层
替换 8 个切片（全部替换），shenti.path → reskin_shenti
渲染前后逐像素对比：平均误差 1.98/255（旋转重采样误差）
```

**导回（只把 shenti 层刷成红色）**：

```
重新编码 PSD → 导回 → 替换 8 片
reskin_shenti：113×325，12,125 个不透明像素全部为红色（编辑生效）
其它切片也生成 reskin_*，像素保持原样
```

## 27. 矢量转换桥 + PDF/AI 原生解析（本轮新增）

`serve.mjs` 新增 `/api/convert`（POST bytes + `?ext=`）与 `/api/convert/info`：

```
GET /api/convert/info → {"ok":true,"tools":{"soffice":false,"inkscape":false}}（本机未装转换器）
POST /api/convert?ext=ai（假 AI 文件）→ 501 + hint
```

**原生 PDF/AI 解析**（`src/core/pdf.js`，不依赖外部工具）：

```
test_vector.pdf（未压缩）        → 3 条路径 / 200×200 → 4 骨 / 3 槽
test_vector_flate.pdf（Flate）   → 同上（DecompressionStream 解压）
vector.ai（同一份 PDF 字节改名） → 4 骨 / 3 槽
```

**CDR / SWF 内嵌位图**（`src/core/rasterfind.js`）：

```
fake.cdr（RIFF 头 + 64×64 PNG）→ 提取 image/png，导入为 1 槽 / 64×64
```

失败时仍弹「AI 导入说明」窗口（检测结果 + 下载链接）。成功转换路径需要 Inkscape/LibreOffice；
本机没装，只验证了原生解析与“缺失→提示”分支。

## 28. PDF 内嵌位图 / SWF-CDR 探针（本轮新增）

**PDF 位图**（自造 `test_image.pdf`：32×32 Flate RGB XObject + 一条描边矩形）：

```
pdfToSvg → paths=1 images=1
SVG 里出现 <image ... href="data:image/png;base64,...">
导入结果：3 骨 / 2 槽（矩形 184×184 + 图片 124×124）
```

**SWF 探针**（自造最小 FWS）：

```
文件: test.swf 60 字节；FWS 版本 10
舞台 11000×8000 twips；帧率 24；帧数 1
标签统计: DefineShape2 1 / PlaceObject2 1 / DefineSprite 1 / ShowFrame 1 / End 1
DefineSprite #2 frames=1
```

**CDR 探针**（自造 RIFF+CDR9 容器，内嵌 PDF）：

```
RIFF form=CDR9 → LIST form=imag → IMAG 554 字节
内嵌资源 1 个：提取 pdf 554 字节
```

> 这三个都是自造样本，用于验证解析器结构；真实 SWF/CDR 尚未拿到样本。

## 29. 真实 CDR 样本分析（tree.cdr，本轮）

样本：`samples/tree.cdr`（53,482 字节，桌面 `tree.cdr` 复制而来）

```
文件头 PK：新版 CDR = ZIP 容器
  content/riffData.cdr                  19,952 字节（RIFF/CDRE）
  metadata/thumbnails/thumbnail.bmp    196,662 字节（256×256 作品图）
  metadata/thumbnails/page1.bmp        139,318 字节（181×256 页面）
  metadata/metadata.xml / textinfo.xml / links.xml
  字体：Arial / Wingdings / 宋体
```

内层 RIFF 分析：

```
RIFF form=CDRE, vrsn=0x0578（=1400 → CDR X4）
LIST cmpr → CPng（zlib）→ 解压得到 82,742 字节的内层文档
内层文档：LIST / obj / trfd / bbox / obbx / outl / loda …，共 103 个 obj
```

**卡点**：内层块的 size 字段与 RIFF 规范不一致（LIST 写 0x4F，紧接着的
flgs/bbox/obbx 却写 0x50/0x51/0x52/0x53），说明 Corel 对这一层做了长度混淆/私有编码，
需要更多简单样本才能安全逆向。

**当前可用**：拖入 `tree.cdr` → 读 zip 里的 thumbnail.bmp → **去白底 + 颜色量化 + 连通域**，
拆成独立图层（每层一个骨骼/插槽，可直接做动画）：

```
tree.cdr → 84 层 / 84 骨 / 256×256
第一层贴图 16502 个透明像素（白底已去掉）
所有层手工合成 vs 原图：覆盖率 99.8%，重合像素平均误差 0
```

冒烟测试 25/25 覆盖“CDR 去白底并分层”。

## 30. 撤销与整图导入（本轮新增）

**Ctrl+Z**：画布编辑、导入新工程（含资源）都能撤销。

```
加载 aisha（25 骨 / 10 槽）→ 移动骨骼 → 焦点在复选框上按 Ctrl+Z → 位移回 0
导入 test_figure.svg → 1 骨 / 1 槽（整图 480×400）→ Ctrl+Z → 回到 25 骨 / 10 槽
```

焦点在复选框/滑杆等控件上时仍响应全局撤销；只有文本输入框保留原生撤销。

**SVG 整图导入**：`importSvgAsImage` 把整张 SVG 按 2× 栅格化成一张带透明通道的位图，1 骨 / 1 槽；
导出位图、PSD、Spine 工程时就是单张图。

**CDR 默认整图**：`tree.cdr` → 1 槽 / 256×256，去白底后 29,395 个透明像素。

## 31. 其它格式

| 格式 | 实测 |
|---|---|
| Spriter SCML（`samples\scml_aisha`，788 KB，9 个动作组） | 导入后 8 个精灵骨骼 / 8 个插槽 / 9 个动画，渲染与 Spine 版同一角色一致 |
| SVG（`samples\test_figure.svg`，7 个图形） | 导入为 9 骨骼 / 7 插槽 / 7 张贴图，图形各自独立可动 |
| FLA（`samples\test.fla`，合成 XFL） | 2 个位图图层 → 2 骨骼 / 2 插槽 / 1 动画，24fps |
| 图片 | PNG/JPG/WebP 直接进资源库 |

## 复现命令

```bat
:: 静态服务器
node serve.mjs . 8730
:: 打开
http://127.0.0.1:8730/
:: 指定工程
http://127.0.0.1:8730/?proj=samples/annv/annv.json
:: 空白
http://127.0.0.1:8730/?empty
```

## 32. 品牌：萤火 v0.2 + 图标（本轮）

- 名称：萤火（Firefly）；版本 v0.2（内测）
- 图标：`pack/icon.ico`（16/24/32/48/64/128/256 多尺寸）；`assets/logo-64.png` 用于界面左上角
- 打包：`dist\萤火.exe`，`/win32icon:pack\icon.ico` 编译进 exe
- 窗口：标题 `萤火 v0.2 · 2D 骨骼动画编辑器`；任务栏/标题栏图标取自 exe（ExtractAssociatedIcon）
- 界面：左上角 logo + 萤火 FIREFLY v0.2；浏览器标签标题同步为「项目 — 萤火 v0.2」
- 实测：窗口标题与进程名均为「萤火」；32×32 exe 图标可辨识（见 docs/exe-icon-32.png）
