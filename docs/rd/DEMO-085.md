# 雪夜邮局 · Snowpost

纸盒信使把最后一件包裹带到了山脚小镇。移动鼠标，看看他如何迎着雪花抬头、挥手，或踏出发光的脚印。

[在线体验](https://niladminnil.github.io/shadow-dance/) · [获取工程](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.ossa.json) · [获取离线 HTML](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.html)

![雪夜邮局](../images/snowpost-085.png)

## 直接体验

用桌面版 Edge 或 Chrome 打开 `Snowpost-085.html`，启用 WebGL 2。素材和互动播放器已内嵌，离线可用。

| 操作 | 观察 |
| --- | --- |
| 左右移动指针 | 角色转头，眼睛与围巾一起变形，雪花随风偏移 |
| 上下移动 | 角色抬头、低头，灯火改变亮度 |
| 在画面上半部按住超过 0.12 秒 | 信使挥手，手套带出星光 |
| 松开，回到待机后在下半部按住 | 信使走动，出现蓝白脚印 |
| 关闭自动转换 | 可以手动选择 idle、wave、walk，暂停后还可拖参数检查造型 |

## 在影舞中继续制作

源码仓库也包含[可编辑工程](../../samples/snowpost/)。

- 打开 `Snowpost-085.ossa.json`。选中 ribbon 插槽，在「动画 → 二维变形器」试着调整围巾左端。切换 face 插槽可以修改当前表情。三种表情和围巾分别有一套九点关键形，共用「风向」和「仰角」。
- 在「制作 → 粒子特效」选中「灯火」或「雪粉」，展开「粒子规则」调整输入映射。脚印和招手星光只在指定动作里出现。
- 在「制作 → 交互状态机」试播节点，点击编号编辑转换。进入挥手或走动时需同时满足按住和高度条件。放开后才会回到待机。
- `Snowpost-085.png` 是从重开的工程渲染的挥手帧，尺寸为 1620 × 1068。

## 复现和来源

从影舞源码根目录运行 `node tools/demo-085.mjs <输出目录>`。脚本使用已有 Playwright 和 Edge，生成工程、互动页、预览图及本说明，随后实际打开互动页验证切换和画面恢复。输入输出面向影舞 0.8.5 与配套 HTML。

纸盒信使美术、骨架与基础动作取自仓库 `samples/paper-robot` 的 CC0 样例，详见 `samples/LICENSE.md`。雪夜场景由生成脚本绘制。互动播放器包含影舞运行时代码和 GPL-3.0-only 声明，详见 HTML 末尾的许可说明。
