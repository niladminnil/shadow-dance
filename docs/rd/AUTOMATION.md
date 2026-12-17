# 0.8.2 自动化与脚本

## 用插件生成一段动作

在源码目录执行。先安装 Node.js 22 以上版本和 Edge。Windows 便携版可用 `animcli.exe` 替代 `node cli/animcli.mjs`。测试中源码的样例位于便携版内嵌工作区以外，首次打开被文件访问控制拒绝。下方显式授权读取样例目录和写入指定输出目录。

~~~powershell
$sample = (Resolve-Path './samples/paper-robot').Path
$dest = (New-Item -ItemType Directory -Path './.audit/recipe-output' -Force).FullName
node cli/animcli.mjs server start --allow $sample --allow-write $dest
node cli/animcli.mjs project open "$sample/paper-robot.json"
node cli/animcli.mjs plugin run samples/recipes/courier-breathe.json --dry-run
node cli/animcli.mjs plugin run samples/recipes/courier-breathe.json
node cli/animcli.mjs render frame --anim breathing --time 0.5 --out "$dest/preview.png"
node cli/animcli.mjs project save "$dest/courier.ossa.json"
node cli/animcli.mjs project export-skel --version 4.3 --out "$dest/courier.zip"
node cli/animcli.mjs server stop
~~~

请在独立工程副本和空输出目录试运行。文件名以 .skel 结束时仅输出骨架，以 .zip 结束时包含图集和贴图。版本默认 4.2。4.3 使用 4.3.13。只有明确允许排除工作室专属数据时才传 `--omit-studio`。另请保留原工程。

## 扩展接口

[示例配方](../../samples/recipes/courier-breathe.json) 声明模板名、格式版本、参数、操作和验收帧。可复制并改为另一角色的骨骼名。参数类型为 string、number 或 boolean。写成 `{"$param":"rise"}` 的值由参数替换，命令行用 `--args` 传递 JSON 字符串。插件仅使用数据，无法直接加载脚本、读写磁盘或操纵历史。定义在 [参数展开器](../../src/headless/recipe.js) 和 [可用命令表](../../src/headless/workflow.js)。

以下名称可用 `animcli exec <名称> --file args.json --dry-run` 或 MCP 的 `ossa_exec` 调用。MCP 客户端还可发现对应的下划线工具名，例如 `ossa_workflow_run`。如果目标动作名已存在，生成类命令拒绝写入。

| 命令 | 参数和结果 |
|---|---|
| `rig.layers` | 可选 slots 为一组插槽名，mode 为 auto、rigid 或 bend，返回图层、骨骼和顶点数量。 |
| `motion.capture` | name、capture 和可选 options。capture 为关键点 JSON 对象，options.mapping 为目标骨名到人体角色。返回置信度提示、锁定帧数和压缩前后键数。 |
| `motion.retarget` | source 为源角色的 Spine JSON 或解析后的原生工程对象，name 为新动作，options.animation 为源动作名，options.mapping 为源骨名到目标骨名。仅在确认丢弃未匹配轨道时设置 allowPartial。 |
| `motion.simplify` | source 为已有动作名，name 为新动作，options 可含 bone、start、end、tolerance。 |
| `motion.cycle` | name、duration、channels，可选 pose 为姿势库条目名。每通道指定 bone、x/y 位移振幅、angle 角度振幅、phase 相位角与 cycles 循环数。用解析切线产生周期贝塞尔曲线，可在时间轴继续编辑。 |
| `audio.mouth` | 以零为起点的 track、slot、closed、open，可选 half、teeth、fps、anim。目标时间段已有切换帧时默认拒绝，replace 为 true 才替换区间内键。 |
| `export.skel` | 默认回传 skelBase64。提供 out 可写入批准的目录。连同贴图请用 `project.exportPackage` 并设 format 为 skel。 |
| `workflow.run` | commands 和 checks，或者 extension 与 params。可带 expectedHash。返回候选编号、失败摘要、验收帧哈希和可见像素数，外层给出差异与修改前后文档哈希。 |

## 验收与回滚

每组最多 256 个命令，1–24 帧，最多 4 组备选。下例在单独的工作区分支编辑。主方案失败时丢弃候选，从同一原始状态尝试 alternatives。全部失败时原工程保持不变。对多次调用的事务，可先发 txnBegin，再通过 token 运行脚本，最后执行 txnRollback 或 txnCommit。

~~~json
{
  "commands": [{"name":"bone.update","args":{"name":"head","rotation":3}}],
  "alternatives": [[{"name":"bone.update","args":{"name":"head","rotation":1}}]],
  "checks": [{"anim":"walk","time":0.25,"width":256,"height":256,"minPixels":500}]
}
~~~

`minPixels` 检查 alpha 非零像素，能拦截空画面。要求与已确认画面完全一致时提供 `pixelHash`，它取自 PNG 字节，不同 GPU、系统或编解码器之间可能不同。将预演返回的 contentHash 作为 expectedHash 可防止基于过期文档提交，不能替代纹理内容核验。当前的自动重试使用预设分支，不会自行猜测美术意图。实现与失败样例见 [无头 API](../../src/headless/page-api.js) 和 [工作流验证](../../tools/workflow-e2e.mjs)。
