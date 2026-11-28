# 影舞 0.3.5

2026-11-24。Windows 便携版和 CLI 文件版本为 `0.3.5.0`，构建自 `ed51d93`。

## 切片编辑

- 大小、硬度、不透明度、流量和间距都可用滑块、左右拖动参数标签或输入数值。画笔和橡皮保留各自的参数。
- 「自选颜色」支持色相、饱和度、明度和十六进制色值。可以比较原色和新色，把新色加入当前会话的色板。吸管和 `.aco` 色板继续可用。
- 底部「视图旋转」支持拖动滑块、输入角度和按 ±90° 旋转。点击「恢复 0°」或在画布上按 R 可立即复位。旋转仅作用于编辑视图，应用切片时使用原像素坐标。
- 「导入笔刷 .abr」读取 Photoshop 采样笔尖的尺寸、灰度透明度和可识别的间距。笔尖以当前颜色绘制，适用切片画笔的大小、流量、压感和间距。导入笔尖在当前应用会话内可复用。Photoshop 的散布、纹理和双重画笔效果尚未实现。

## 验证

- 完整回归 35/35 通过，0 失败，0 跳过。切片的 Chromium 回归覆盖旋转、亚像素笔尖、外扩、撤销、透明像素及高频输入。
- 用实际便携版连续检查标签拖动、自选颜色、148 个笔尖导入、旋转落笔、复位、撤销重做及应用切片。三个真实 v6.2 文件共读取 150 个笔尖。其他已支持头版本由合成文件覆盖。
- 用实际 CLI 完成原生工程保存重开、渲染哈希对比和 MCP 39 项工具握手。

格式参考 [Adobe Photoshop 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 和 [ag-psd 的 ABR 读取代码](https://github.com/Agamnentzar/ag-psd/blob/master/src/abr.ts)。真实文件测试使用了 [Myer CC0 笔刷](https://kmalexander.com/free-stuff/fantasy-map-brushes/) 和 [Patchy 的 Photoshop 导出样本](https://github.com/SethRobinson/Patchy/blob/main/test-fixtures/abr/NOTICE.txt)。

| 文件 | SHA-256 |
| --- | --- |
| `dist/影舞.exe` | `84915B9C96C2D28A6564D4E26B122AFDA7F4C4EE68C3017A64FE24834EA88CE5` |
| `dist/animcli.exe` | `E98F7FC3A2A1656A1108362D957D67E00C01C0778AD6EBC8419263196C237BD7` |
