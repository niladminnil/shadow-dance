# Python 3 批量编辑示例 · 0.8.4

## 实现前基线

在 05c685a 上用 Python 3.11.2 标准库调用已有 Node CLI。测试为 Windows、独立无头 Edge、随仓库提供的纸片机器人。使用临时目录隔离实例，测量不含宿主启动和打开工程时间。

- `exec projectInfo` 单次 125 ms，返回 21 根骨骼及 idle、walk、wave 三段动画。
- `batch` 内一次 `workflow.run` 预演两步相互依赖的骨骼创建与更新，单次 156 ms。walk 第 0.25 秒的 128 × 128 验收帧有 4622 个非透明像素，PNG 的 SHA-256 为 `51ed8d332acfd1af7627767c79147e3d8caafe7a4accf8d63e6326818b2cf750`。前后文档摘要相同。
- 源码依据为 `cli/animcli.mjs`、`host/animsrv.mjs` 和 `src/headless/{page-api,workflow}.js`。普通 batch 逐条执行，遇错停止，前面的命令可能已经生效。这里把整组操作作为一个 workflow 执行，预演和提交使用相同的命令序列。

## 立即试用

从仓库根目录运行 `python -X utf8 tools/python_api_test.py` 可完成一次独立演练。测试通过已有 CLI 启停自己的临时实例，打开示例并验证编辑、预览、提交、渲染和撤销。需要 Python 3.9+、项目所需的 Node.js 及可运行的无头 Edge。Python 侧只用标准库。

脚本接口连接当前 CLI 指向的已运行实例。请先在专用测试实例打开 `samples/paper-robot/paper-robot.json`。多实例时使用 CLI 自带的 `ANIMCLI_TOKEN_FILE` 选择器。Python 接口不解析认证文件，也不负责管理宿主进程。运行 `python tools/shadow_dance.py` 仅输出当前项目概况。

以下示例从仓库根目录导入。首次练习请为示例保留独立的输出目录。使用 `xb` 打开输出文件，已有同名文件时拒绝覆盖。

```python
from tools.shadow_dance import ShadowDance

app = ShadowDance()
print(app.info())
plan = app.preview([
    {"name": "bone.create", "args": {"name": "sampleDot", "parent": "torso"}},
    {"name": "bone.update", "args": {"name": "sampleDot", "x": 27}},
], [{"anim": "walk", "time": 0.25, "width": 128, "height": 128}])
print(plan.diff, plan.frames)

app.commit(plan)
try:
    image = app.render(plan)
    with open("walk-proof.png", "xb") as output:
        output.write(image)
finally:
    app.undo(plan)
```

- 预演保留命令快照，返回文档差异、变更前后摘要和各验收帧。支持的编辑操作见 `src/headless/workflow.js`，每组 1 至 256 步，1 至 24 个验收帧。
- 提交前比对原始文档摘要，提交中逐帧检查预演 PNG 摘要，再比较编辑结果摘要。只有全部匹配才提交到当前无头会话。示例不保存工程文件。执行 `render(plan, index)` 可重新渲染第 index 个验收帧，从 0 开始，并独立计算 PNG 的 SHA-256。
- 撤销仅尝试恢复最近一次匹配的整组编辑。工程已变化或撤销目标与预演起点不符时会回滚。摘要覆盖工作流的文档数据。新增空骨骼不会改变画面，因此同时验证文档结构与帧像素。严格的逐字节对比适合同一渲染环境。
- 运行失败时抛出 `EditError` 或系统调用异常。宿主停止或超时可能使事务状态无法确定，重新执行写操作前先查询工程概况。

## 实测与边界

Windows、Python 3.11.2、仓库 CLI 和临时无头 Edge 下完整回归连续通过两次。覆盖相互依赖的两步编辑、预演无副作用、错误帧拒绝、提交后骨骼数加一、实际 PNG 摘要、过期提交拒绝、故意设置错误的提交与撤销摘要后回滚、一次撤销还原、重复撤销拒绝。

首次测试发现 Windows 上宿主确认停止时 Edge 仍可能短暂占用临时文件。测试清理已改为限时重试，超时仍会报告失败。另用 `OSSA_TEST_CLI` 指向 0.8.4 的 Windows x64 便携版 `animcli.exe`，同一组预演、提交、渲染和撤销验证通过。其他 Python 版本、跨操作系统或进程中断后的自动恢复尚未验证。
