# 影舞 0.8.4 · 自制粒子图片格式

在特效工作区选择导入图片。每张图片解码为独立、带透明通道的画布，可继续改画。解码失败时会显示提示，解码器不会添加资源或修改当前工程。图像必须有内容，文件不超过 32 MiB，宽高各 1 至 2048 像素。超出范围时请先另存较小副本。

## 支持范围

| 输入 | 读取方式和限制 |
|---|---|
| PNG、JPEG（JPG、JFIF）、WebP、GIF、BMP、AVIF、ICO | 使用当前浏览器或 WebView2 的图像解码支持。ICO 取浏览器选用的图标。透明度以原格式和文件实际编码为准。 |
| 动态 PNG、GIF、动态 WebP、动态 AVIF | 取静态首帧，导入时有提示。所有 GIF 均显示首帧提示。需要特定帧时请先将该帧另存透明 PNG。 |
| PSD | 使用 8 位 RGB 或灰度的兼容合成图，支持原始和 PackBits 行压缩。合成图带透明通道标记时保留透明度。不会导入原 PSD 的图层结构。若提示无法读取，请在原软件中启用兼容性合成图，或导出透明 PNG。 |
| TGA | 扩展名须为 .tga。支持无调色板的 8 位灰度、24 或 32 位真彩色，原始或 RLE 压缩。依据方向位和透明属性位读取。 |
| 静态 SVG | 最大 2 MiB。按数值或 px 尺寸栅格化，缺失时根据 viewBox 推断。仅保留现有 SVG 导入器允许的静态绘图属性。动画、脚本、嵌套位图等不在此入口的支持范围。保留矢量源文件便于后续编辑。 |

## 验收与复现

Windows x64，Edge，Node 24.24.0。设置 OSSA_PLAYWRIGHT 指向本地 Playwright 模块。在源码根目录运行以下命令。

~~~powershell
node tools/particle-import-test.mjs --baseline
node tools/particle-import-test.mjs
~~~

- [基线及复测入口](../../tools/particle-import-test.mjs)使用原创 16×16 色块。基线为 8b5d1aa 的通用位图读取路径。PSD 与 TGA 读取失败，只有 viewBox 的 SVG 得到 150×150。
- [粒子图片导入器](../../src/ui/particle-import.js)在 Edge 通过 13 个样本，包括动图首帧、透明和半透明区域。另测 JFIF 扩展名、反向扫描 TGA、原始 PSD、2048 像素边界、12 个错误输入和五语报错。重用[静态 SVG 过滤](../../src/core/svg.js)和 [PSD 行解码](../../src/core/psd.js)。预编码夹具由 Pillow 13 生成，运行时与测试均无需 Python。
- 512² PNG 从文件解码至画布并读回一个像素，预热 4 次，计时 24 次。旧、新、新、旧、旧、新各自独立启动。三轮中位数 P50 从 2.7 到 2.9 ms，P95 均为 3.1 ms。包含格式和尺寸检查，不含绘制特效、磁盘读取和持久化。
- 以上验证覆盖本机 Edge。不同 WebView2 版本对 AVIF 和图标变体的支持可能不同。色彩配置、厂商私有图层、调色板 TGA、ZIP 压缩 PSD 和 PSB 未验收。
