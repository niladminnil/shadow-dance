# 音素对齐与逐音素口型

选择一个已有动画，确认角色嘴部插槽至少包含两个当前皮肤可用的附件。在「制作 → 多轨混音」中添加并保存声音，打开该轨道的「编辑」。选择嘴部插槽，指定闭口、张口和可选的半开、齿音、圆唇。

展开「音素与嘴型时间表」，读取已对齐的本地文件。下方显示裁切范围内的区间数和预计生成的键数。播放或拖动预览可查看波形上的音素及当前映射。在「逐音素修正」中指定个别标签对应的附件。自动映射以 ◇ 标识，未匹配标签必须手动选择。点「生成口型切换帧」一次写入动作，原区间内有附件键时会先询问。未保存的音轨改动需先保存。未选时间表时保留原响度分析。

## 识别与对齐

音素识别使用可选外部 [PocketSphinx 5.1.1](https://pypi.org/project/pocketsphinx/5.1.1/) 和内置美式英语模型。影舞提供 [Python 脚本](../../tools/phoneme_align.py)，按[解码器接口](https://pocketsphinx.readthedocs.io/en/latest/pocketsphinx.html)先做词级定位，再做音素对齐。若已知台词，优先提供准确原文。拼出数字，遇到发音词典缺词会报错。省略文本参数会自动识别，结果受口音、底噪和对白内容影响。

在解压后的源码根目录执行。建议 Python 3.11。安装依赖需要联网，识别时不上传音频。输入限原始 16 kHz 单声道 16 位 PCM WAV，单次不超过 60 秒。可先把音频转换到此格式，保持原时长、时间原点及静音。长录音建议按对白拆分成独立音轨。

~~~powershell
python -m venv .audit/align
$py = '.audit/align/Scripts/python.exe'
& $py -m pip install --only-binary=:all: pocketsphinx==5.1.1
& $py tools/phoneme_align.py line.wav --text "Please bring my blue paper bag to the station." --out aligned.json
& $py tools/phoneme_align.py line.wav --out recognized.json
~~~

也支持 `--transcript line.txt` 读取 UTF-8 文本。脚本拒绝覆盖已有文件。中文等其他语言请用对应的外部对齐器，再导入下列格式并逐项指定映射。当前未提供内置中文音频识别器。

## 输入格式与写入规则

[时间表解析器](../../src/core/phoneme-track.js)使用原音频起点为零，单位为秒。只采纳与音轨裁切区间相交的部分，先减裁切入点，再加时间线起点。相邻同嘴型合并，空档闭口，结尾恢复闭口。不改变区间外的键。工程保存生成的附件键，外部时间表和临时映射需另存，重新打开编辑器后要重新选择。

* ARPAbet JSON 支持顶层数组或下方的 phonemes 格式。也可导入制表符分隔的三列文件，每行依次为起点、终点、音素，不带表头。
* [Praat TextGrid](https://praat.org/manual/TextGrid_file_formats.html) 支持 UTF-8 完整长文本，含单个名称中带 phone 或「音素」的 IntervalTier，或只有一个区间层。空标签为静音。不支持短格式、多说话人多音素层和二进制文件。
* [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) 的 JSON 使用 mouthCues 数组，按 A–H、X 映射。此次只测试自制格式夹具，未调用 Rhubarb 程序。
* 最多 4 MiB、24,000 个按时间排序的非重叠区间、128 种不同标签。时间表可能来自另一段音频，导入前请核对音频来源。当前不会自动判断表演效果。

~~~json
{
  "format": "arpabet",
  "phonemes": [
    {"start": 0, "end": 0.12, "value": "M"},
    {"start": 0.12, "end": 0.4, "value": "AY"},
    {"start": 0.4, "end": 0.6, "value": "SIL"}
  ]
}
~~~

无头调用 `audio.mouth` 时，`cues` 传入上述对象，`mapping` 可用标签到附件名的对象覆盖自动映射。原有 track、slot、closed 和 open 必填。没有传入 cues 时仍使用原响度分析。可选的 replace 表示明确同意替换区间内的旧键。

## 实测与复测

Windows x64，Python 3.11.2，PocketSphinx 5.1.1，Node 24.24.0，Edge。基线 3783206，语音工具 5d2d4ba，时间表 683ac93，编辑器 79fa741。

* 本机用 System.Speech.Synthesis 的 Microsoft Zira Desktop 朗读命令示例中的九个英文单词。WAV 共 3.37 秒，SHA-256 为 `79a461739b69ac065a17d84a5b0c6a857a3eba8d5bc9d34bf91a18f907405534`。带台词强制对齐 0.42 秒，自由识别 0.82 秒，两次各产生含静音的 32 个区间，识别文本与台词一致。单句合成测试无人工标注的音素边界，不能推断真人语音或其他口音的精度。
* 同句旧版响度路径生成 28 键，已对齐结果转五种嘴型生成 25 键。200 次 JS 生成的 p50 / p95 分别约 0.118 / 0.914 ms 和 0.014 / 0.027 ms。后者只计读取已对齐数据后的映射，不含外部识别计算。
* 在混音台读入上述真实音频及两条识别结果，首尾各裁切 0.125 秒，起点 0.5 秒，手动把 P 映射到半开，得到 21 个新键。无效时间表拒绝写入，原区间外键保持，取消写入、撤销与重做验证文档。另测无重叠、未知标签、过期预览、已有键冲突及三列文件等。
* 首次识别时 Windows 原生库无法打开位于中文路径的模型。改在独立脚本初始化期间临时切至模型目录并传入相对路径，成功后自动恢复。编辑口型时曾发现列出可选附件会触发运行时写入 __name 缓存，现改为只读枚举。初次自动化查找控件被嵌套选择框文字干扰，复测改按标签中的标题定位。

~~~powershell
node tools/phoneme-test.mjs
node tools/phoneme-browser-test.mjs
& $py tools/phoneme_align_test.py line.wav "Please bring my blue paper bag to the station."
node tools/lip-bench.mjs line.wav aligned.json
node tools/phoneme-test.mjs aligned.json
node tools/phoneme-browser-test.mjs line.wav aligned.json
~~~

Python 脚本的独立环境包含 pocketsphinx 5.1.1、sounddevice 0.5.6、cffi 2.1.1、pycparser 3.0。核对本地 wheel 的 licenses/LICENSE、[PocketSphinx 源许可](https://github.com/cmusphinx/pocketsphinx/blob/main/LICENSE) 与 en-us/en-us/README。主实现和声学模型采用保留声明及免责声明的 BSD 类条款，轮包另列 WebRTC 等组件许可。声学模型 mdef SHA-256 为 `2360f9a86889c1cfee8bd618a0269387911e5fb2920a594f506b18b8c79683b0`。未复制外部实现，未随影舞分发依赖、模型、词典、系统语音或录音。若将来内置，需要分别核实语言模型、字典和所有二进制依赖的再分发条件。
