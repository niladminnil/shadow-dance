# Zipzi 2D 与影舞的制作体验对照

2026 年 12 月 17 日。对照 [Zipzi 2D v0.9.0-alpha.1](https://github.com/getzipzi/zipzi-2d/releases/tag/v0.9.0-alpha.1) 的公开源码，提交 `181ca21b65de9c964893d3388df6334d3547214d`。在公开播放器查看[梁非凡Pakho 的开发日志](https://www.bilibili.com/video/BV12b1xzEEZ1/)前 30 秒，全片 75 秒。没有运行对方的客户端，以下不比较双方帧率，也不推断未观看片段。演示中的《棕色尘埃2》模型及相关作品归原权利人所有。本文和示例只用影舞自己的素材。

| 制作时的好处 | 对照依据 | 影舞 v0.8.4 |
|---|---|---|
| 细骨骼减少对衣纹和五官的遮挡，关节中心容易找 | 约 6 秒的骨架视口和用户描述的根环、菱形 | 新增环菱，可与圆底锥切换。改变描边、环半径和菱角位置不会改动画。 |
| 同一网格的零件可以分别绑定 | [连通区域与权重命令](https://github.com/getzipzi/zipzi-2d/blob/v0.9.0-alpha.1/crates/zipzi-editor-core/src/document/weight_binding.rs#L29-L78) | 新增 [Shift 单击连通赋权](WEIGHT-ISLAND-084.md)，确认高亮区域后整体提交。当前是单骨全权重，保留多骨混合需用笔刷。 |
| 人和脚本可以接力修改，出错时容易恢复 | [Python SDK 与工作方式](https://github.com/getzipzi/zipzi-2d/tree/v0.9.0-alpha.1) | 新增 [Python 接口示例](PYTHON-084.md)，复用影舞 CLI 的当前实例，核对文档摘要和渲染帧，一步撤销。未实现 Zipzi 的完整 SDK 或跨编辑器会话同步。 |
| 建模与动画切换保留主视口，检查器和轨道随选择更新 | 视频约 4、11、25 秒 | 影舞已有五个制作工作区、分轨时间轴和独立预览。本轮统一次级编辑器主题，未实现所有对象的统一检查器。 |
| 参数范围与二维组合同时可见 | 视频约 16 至 21 秒的 PSD、Warp 树、AngleX 与滑杆 | 影舞支持部分 Cubism 参数和动作。等价的二维参数格、完整变形器建模仍有差距。 |
| 复杂编辑在确认前有即时反馈 | [曲线交互测试](https://github.com/getzipzi/zipzi-2d/blob/v0.9.0-alpha.1/crates/zipzi-editor/headless_tests/ui_performance/bone_bezier.rs#L133-L229)和[导出预检](https://github.com/getzipzi/zipzi-2d/blob/v0.9.0-alpha.1/crates/zipzi-spine/src/export/preflight.rs#L105-L182) | 粒子画稿和连通赋权支持先预览再提交。已有格式预检。逐对象定位所有导出问题和可单独取消的多任务导出仍待改进。 |

## 骨骼对照

![相同长度下的骨骼轮廓](../images/bones-084.png)

| 圆底锥 | 环菱 |
|---|---|
| ![圆底锥实机](../images/cone-084.png) | ![环菱实机](../images/ring-084.png) |

同一影舞信使、同一帧、相同缩放和颜色。环菱使用屏幕坐标计算环半径与菱身宽度，短骨退为单环。相邻关节相接时给下一个环留出空间，选择半径保留原来的下限。在「骨骼外观」勾选「沿唯一子关节显示」可连接独生子骨，不改原骨长。实现见 [bone-display.js](../../src/editor/bone-display.js) 和 [viewport.js](../../src/editor/viewport.js)。

在 Windows Edge 的独立 1200 × 600 Canvas 2D 上按 10 列 50 行绘制 500 根 96 px 的常态骨骼，使用 willReadFrequently、每轮清空并回读 1 像素、预热 6 次后记录 30 次。旧版默认中位数 16.1 ms，P95 为 17.5 ms。本轮圆底锥为 16.3 / 17.4 ms，纯色环菱为 10.9 / 11.7 ms。材质和形状都不同，仅反映这组样式的局部开销，不能推断编辑器整体帧率。使用 `node tools/bone-skins-test.mjs --browser` 检查环孔、关节间距、零长度、三种状态、材质、旧皮肤迁移和五语显示。

## 来源和边界

[Zipzi 的许可证说明](https://github.com/getzipzi/zipzi-2d/blob/main/LICENSING.md)区分编辑器、SDK、第三方依赖和模型。影舞本轮独立实现，没有引入对方的源文件、图标、运行时或演示资产。
