# 在影舞中查看、批准与撤销 Python 提案

## 打开会话

打开纸盒信使，选择「制作 → Python · 共享操作历史」。在支持目录选择的宿主中选择一个本机协作目录，记下自动创建的 shadow- 开头的子目录。每个会话只用一个 Python 写入方。脚本和编辑器仅通过本机 JSON 文件交换内容，关闭面板会断开会话。

在随包 tools 文件夹打开终端，将下面的示例保存为 example.py。命令行为 python example.py "会话子目录"。

~~~python
from pathlib import Path
import sys
from shadow_dance import EditorSession

session = EditorSession(Path(sys.argv[1]))
current = session.info()
print(current["project"], current["animation"], current["undo"][-5:])
commands = [{"name": "bone.update", "args": {"name": "root", "x": 12}}]
checks = [{"anim": "walk", "time": 0.3, "minPixels": 100,
           "minChanged": 5, "region": [0, 0, 256, 256], "tolerance": 1}]
job = session.propose(commands, checks, revision=current["revision"])
print(session.wait(job, timeout=120))
~~~

编辑器会显示当前工程与候选画面、轨道差分、失败尝试及校验结果。选择「应用到历史」后，可在编辑器直接撤销。Python 也可以请求操作历史栈顶，同样由编辑器确认。

~~~python
print(session.wait(session.propose(action="undo")))
print(session.wait(session.propose(action="redo")))
~~~

- 会话文件含工程、动作、骨骼名称和操作标签。提案不含 Python 源码或完整工程。不要将会话目录放在公用同步盘。
- 一个请求不超过 2 MiB。关闭面板后使用新会话。wait 超时只表示未取得答复，提案仍可能等待确认。拒绝后可发下一份。
- 如果目录选择不可用，点「导出会话」，将 session.json 放入空目录。用 EditorSession(该目录) 和 session.propose(commands, checks, output="request.json") 生成请求，在面板「载入提案」。手动方式没有实时回复文件，变更后需重新导出会话。
- 预览基于当前内存工程。重开、修改工程或使用过期版本号时会拒绝写入。有更改请先保存原生工程。

## 带画面约束的自动修正

下例用于独立 CLI 会话中已经打开的纸盒信使。ShadowDance 类操作已启动的 CLI 宿主。它和 EditorSession 的交互方式不同。

~~~python
from shadow_dance import ShadowDance
app = ShadowDance()
plan = app.preview(
    [{"name":"bone.update", "args":{"name":"root","x":50}}],
    [{"anim":"walk", "time":0.25, "width":256, "height":256,
      "minPixels":100, "maxChanged":0}],
    adjust={"step":0, "field":"x", "min":0, "max":50, "increment":25})
print(plan.diff, plan.frames)
~~~

示例主动尝试过大的平移。验收条件要求固定镜头下像素保持不变。失败时自动从给定范围选取与请求值最接近的备选，尝试 25 和 0。失败候选全部丢弃。真实任务中按目标区域设定阈值，检查后对有实际变化的计划调用 app.commit(plan)，可用 app.render(plan) 核对图片，再用 app.undo(plan) 恢复原内容。

区域单位为像素，原点在左上，顺序为左、上、宽、高。任一 RGBA 通道差异超过 tolerance 即计一个变化像素。minChanged 与 maxChanged 判断变化量，minPixels 限制非透明像素数量。pixelHash 对应常规自适应取景 PNG，comparisonHash 对应原视角的候选 PNG。若动作不存在于原工程，无法使用原视角对照，仍可验收新动作的透明度或指定图像哈希。

workflow.run 每个候选允许 1 到 256 步、1 到 24 帧、最多四组显式备选。数值搜索仅支持 bone.update 的位置、旋转、缩放和 keyframe.insert 的 value，区间至多 16 步。失败时不放宽阈值、不写入候选。CLI 与 MCP 仍可使用 dry run、内容哈希及事务。
