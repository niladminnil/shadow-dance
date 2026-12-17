# 动作捕捉、重定向与精简关键帧

入口为「制作 → 动作捕捉」。在「制作方式」选择捕捉、跨角色重定向或精简关键帧。三种方式均先在单独骨架预览。修改参数后重新点「更新预览」，更名再点「另存为新动作」，即可用时间轴继续编辑。重名会阻止写入，撤销一次恢复此前工程。跟踪文件、视频和模型不嵌入工程。

## 从本机视频开始

1. 已有 OpenBone v1 跟踪 JSON 或影舞关键点 JSON 时，直接在「动作捕捉」导入。使用本地视频可通过[界面提取和同屏预览](VIDEO-083.md)，也可先用下方离线工具转为 JSON。请使用已获授权的单人、固定视角、关节清晰可见的片段，首个有效姿势尽量接近角色的绑定姿势。
2. 查看骨骼映射。近侧默认指左肢，远侧默认指右肢。左右不符可选「水平镜像」并检查两侧骨名。姿势捕捉使用双肩、双髋中点和各肢段的平面方向，保留目标的骨长、父子偏移与绑定角。支持普通继承及仅平移继承。
3. 拖动时间条检查脚尖和手腕。低于可见度阈值的点按上次有效值保持，开头空缺向前填充，平滑为中心时间窗口。勾选「支撑脚锁定」还需要映射骨盆及下属脚骨，脚踝处于低位低速时调整骨盆，使单侧支撑脚原点在采样时刻保持不动。仅锁一侧，双脚同时着地时沿用原支撑脚。锁定时刻不精简。约束、驱动、脚部遮挡及透视会影响实际画面，不能保证接触精度。
4. 位移比例输入 0 使用角色髋部至上臂中点与跟踪躯干长度的比值，缺数据时回退到 1 并提示。精简误差是本地旋转的度数或位移的工程单位，0 保留全部采样。精简不保证世界空间末端的累计误差。

### 单人命令行工具和可选依赖

Windows 测试环境为 Python 3.11.2，隔离环境的 mediapipe 1.4.0 和 opencv-contrib-python 5.1.0.95，二者 wheel METADATA 均标注 Apache 2.0。参考 [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python)。本次只在本地测试 Google [Full Float16 v1 模型](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task)，SHA-256 为 `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1`。未打包依赖、权重或外部视频。使用其他模型或重新分发前需独立核实条款。

```powershell
python -m venv "$env:TEMP\shadow-pose"
$py = "$env:TEMP\shadow-pose\Scripts\python.exe"
& $py -m pip install --only-binary :all: mediapipe==1.4.0 opencv-contrib-python==5.1.0.95
# 模型及视频均为本地文件，安装后提取无需网络
& $py tools/video_pose.py take.mp4 take.pose.json --model pose_landmarker_full.task --fps 24
```

解码器取决于本机 OpenCV，采样上限 1–120 fps，最多 7200 个采样，默认 24 fps。不覆盖已有文件。至少两帧检测到人体，未检出的帧留空，便于检查遮挡。提取一次只估计一个人，无人物身份跟踪，换人、摄像机运动、背面或遮挡片段建议先分段。未做 3D 深度恢复、多人分离、实时摄像头和 VFR 素材的系统验证。

[retargetMotion(doc, capture, options)](../../src/core/mocap.js) 返回独立的 `{animation,report}`。capture 顶层含像素尺寸 width、height 和 frames。各帧 time 以秒计且严格递增，points 数组含 33 个 `[x,y,visibility]` 或 null，亦接受 landmarks 内的 `{x,y,visibility}`。原点在左上，坐标分别按宽高归一化。options.mapping 的键为目标骨名，值为 motionRoles 中的人体部位，例如 `{"near-upper-arm":"leftUpperArm","pelvis":"hips"}`。可见度与平滑强度在 0–1 内，精简误差在 0–10 内，除自动估算外显式 scale 必须为正数。

## 已有动作

* 选择「跨角色重定向」，读取另一角色的 .ossa.json 或 Spine JSON。默认按同名骨和可识别的人体部位配对，空选项交给同名匹配。检查不兼容轨道提示后可手动映射骨名。仅在确认可接受缺失时勾选「允许跳过不兼容轨道」。预览将列出遗漏，原角色的贴图不会被复制。
* 选择「精简关键帧」，指定当前工程的源动作、骨骼及时间段。仅处理线性位移与旋转。曲线、阶梯、带额外元数据、时间不递增的轨道保留，事件和其他通道原样复制。区间内最左和最右的采样一并保留。线性插值曲线之差在相邻原始键之间仍为线性，所以逐键检查各通道即可覆盖中间时刻。所有工作基于新动作，便于与原动作比较。

## 验证与问题追踪

```powershell
node tools/mocap-test.mjs
node tools/key-reduction-test.mjs
# OSSA_PLAYWRIGHT 指向本机 Playwright，默认 Edge
node tools/mocap-browser-test.mjs
# 需以上 Python 隔离依赖及用户持有的模型
& $py tools/video_pose_test.py pose_landmarker_full.task
# 可选地把提取结果纳入骨架测试与浏览器流程
node tools/mocap-test.mjs take.pose.json
node tools/mocap-browser-test.mjs take.pose.json
```

* 2026-12-17，纸盒信使 21 骨、301 帧两段手臂，均关闭平滑和精简，各得到 602 键。Node 24.24.0 的 25 次转换中，影舞 p50/p95 1.16/1.79 ms，OpenBone 2.74/3.64 ms。该窄例只测两个 API 的名义转换时间，OpenBone 输出操作序列，影舞输出片段，不外推至端到端性能。详见 [基线与对照](OPEN-BONE.md)。
* 原创几何人偶 640×640 的 MJPG AVI 48 帧，CPU 模型检出 48 帧。纸盒信使映射 15 骨，打开锁脚后保留 691/720 键，42 帧锁定。双侧前臂、手掌有遮挡提示。验证所有播放矩阵有限、已有输出拒绝覆盖。该短片不衡量真人跟踪准确率。
* 真人视频实测使用 Intel IoT DevKit 的 [one-by-one-person-detection.mp4](https://github.com/intel-iot-devkit/sample-videos/blob/57978890822836f2b4743852f04f62fc511757e4/one-by-one-person-detection.mp4)，[仓库许可](https://github.com/intel-iot-devkit/sample-videos/blob/57978890822836f2b4743852f04f62fc511757e4/LICENSE) 为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。视频 Git blob `d5e116ef305bda2b6147b99df568cdb4d789184b`，许可文件 blob `ce74a42e269e2e752f24f6f73d289e479cdeb302`，均已核对。原始文件 768×432、10 fps、1394 帧。使用上述提取命令并设 `--fps 6`，139.2 秒的 836 个采样中检出人体 725 次。纸盒信使映射 14 骨，11704 键精简为 7069 键，逐帧矩阵均为有限数，Edge 导入、预览、保存为新动作和撤销测试通过。远侧手有 835 帧不可见而未生成轨道，未检测到满足条件的支撑脚。该视频有多人先后经过，脚本只跟踪一个目标，检出次数不能代表动作精度和身份连续性。仅提取关键点并转换键以测试，未随工程发布视频或其派生数据。模型输出有方形 ROI 投影提示，非方形画面坐标未以标注真值校准。
* 线性精简功能基线 fff2b9c 的 6001 次密集播放为 51.39 ms。功能测试从 6002 键保留 1201 键，120 Hz 采样 6001 次，最大单通道误差 0.0499764 以下，低于 0.05。部分范围外逐值一致。性能受本机负载影响，此处不作加速倍数结论。
* 发现非均匀缩放父骨会产生非线性局部角。分别检查等比父骨的两端键和非等比父骨逐帧真实世界方向，覆盖负缩放和 ±180° 跨界。最初的分段算法在非均匀时间的 750 点曲线上保留 376 键。增加相邻分段再次合并，保持原误差 0.04 并复查所有原始采样后保留 328 键。
* 制作台扩为三种方式时曾因预览变量未随公共表单迁移而报错。修正后用合成轨迹和离线模型输出分别在 Edge 验证播放、失效重算、同名保护、错误输入、单步撤销和重做、严格映射与允许跳过、局部精简和连续撤销。既有制作台回归及 WebGL smoke 26/26 通过。集成跨角色入口需要 retarget.js 对应提交 9380e2d。
