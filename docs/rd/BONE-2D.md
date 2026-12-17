# Bone 2D 与影舞二进制格式基线

2026-12-17 从公开仓库的 Git HEAD 和 GitHub 文件接口交叉确认 [b8e4210](https://github.com/iamgatz/Bone-2D/commit/b8e4210bba9824dd15b2f69cf0af61443557b239)，提交日期 2026-12-10，版本 1.7.1。以下链接固定到此次取样。只使用源码检索和独立进程验证，未移植源码、字体、示例或图标。

## 真实能力与边界

| 项目 | 源码证据 | 影响与建议 |
| --- | --- | --- |
| 4.3 | [导入并迁移旧结构](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/import/spineJson.ts#L187)、[4.3.13 JSON 输出](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/export/spineJson.ts#L14)、[二进制版本门禁](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/import/spineBinary.ts#L131) | 4.0–4.2 JSON 要先转换。二进制只接受 4.3。应保留影舞旧版读取和逐版本报告。 |
| 输出与交互 | [导出窗](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/editor/ExportDialog.tsx#L246)提供 JSON 和二进制单选，打包关联纹理。[写入入口](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/export/spineBinary.ts#L1008)分隔文档转换与字节输出。 | 优先复用影舞自己的 JSON 规范化、曲线和降级诊断。另需验证二进制特有的引用、三角面计数和整数范围。UI 路径由源码确认，未人工计时。 |
| 网格 | [轮廓](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/mesh.ts#L254)、[三角化](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/mesh.ts#L303)、[内点](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/src/core/mesh.ts#L374) | 图像掩码选最大轮廓，Delaunator 后加边约束。离散多岛图层应按连通分量单测，避免只验证主轮廓。 |
| 差分 | [官方 SDK 夹具](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/official.ts#L1)、[二进制](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/binary.test.ts#L34)、[独立手写数据](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/binaryexotic.test.ts#L188)、[运行姿态](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/spine-parity.test.ts#L131) | 同时查 JSON/二进制结构、世界坐标、变形和约束，另有故意制造差异的对照。影舞应分开记录本地往返和外部解码。 |
| 编辑 | [种子及步长](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/fuzz.test.ts#L8)、[实际动作、校验器、二进制与撤销重做](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/tests/fuzzkit.ts#L2777) | 默认 12 个种子、各 70 步，日志可重现。全撤销及重做校验文档。仍需另测进程重启、增量恢复、日志截断。 |

## 自测与许可

本机 Windows 10，Node 24.24.0、npm 11.7.0。在隔离检出目录审查 [脚本](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/package.json)、Vite 配置、锁文件来源及测试文件操作后执行以下命令。全部 160 个测试文件、1591 条 Vitest 测试通过，用时 23.87 秒。未运行 Playwright 或正式构建。另一个 codeload ZIP 备用下载连接两次超过 70 秒，实际测试使用成功的 git clone，版本与 HEAD 一致。

```powershell
git clone https://github.com/iamgatz/Bone-2D.git
Set-Location Bone-2D
git checkout --detach b8e4210bba9824dd15b2f69cf0af61443557b239
npm ci --ignore-scripts --no-audit --no-fund
node node_modules/vitest/vitest.mjs run --maxWorkers=3
```

[LICENSE](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/LICENSE) 为 MIT，© 2026 iamgatz and Bone 2D contributors。[NOTICE](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/NOTICE) 和 [TRADEMARK](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/TRADEMARK.md) 要求保留声明，名称、标志、Kit、src/store/demo、docs/media、public/og.jpg 有单独限制。依据 [锁文件](https://github.com/iamgatz/Bone-2D/blob/b8e4210bba9824dd15b2f69cf0af61443557b239/package-lock.json)，直接产品依赖中 React、React DOM、Immer、ag-psd 标注 MIT，delaunator 与 lucide-react 标注 ISC，Inter 标注 OFL-1.1。该检查没有覆盖每个传递依赖的许可证全文。其测试依赖 spine-core 4.3.13 属 [Spine Runtimes 独立许可](https://github.com/EsotericSoftware/spine-runtimes/blob/4.3/LICENSE)，本次仅在独立检出目录中调用，影舞不引入、不打包。新增影舞二进制写入按本项目自有读取代码、JSON 导出语义和[公开格式说明](https://esotericsoftware.com/spine-binary-format)独立开发。

## 同一工程实测

影舞 6a7a93b 已有 [4.x 读取](../../src/core/skel4.js)、[JSON 导出](../../src/core/spine-write.js)，缺少 SKEL 写入。原有 `node tools/spine-animation-wire-test.mjs` 与 `node tools/spine-export-regression.mjs` 均通过。先测影舞导出 4.2.0 JSON，再独立加载 Bone 2D。两个脚本预热 40 次，取 201 次中位数与第 95 百分位。单位为毫秒，字节数不含图集、PNG。使用[内置 CC0 样例](../../samples/LICENSE.md)。

```powershell
node tools/skel-benchmark.mjs
node tools/skel-bone-compare.mjs <已审查并已安装锁定依赖的Bone-2D目录>
```

| 样例 | 影舞 JSON 字节 | JSON P50 / P95 | Bone 2D SKEL 字节 | SKEL P50 / P95 | 影舞读回 4.3.13 骨 / 槽 / 动画 |
|---|---:|---:|---:|---:|---:|
| paper-robot | 25270 | 0.4232 / 0.5961 | 10078 | 0.4773 / 0.6829 | 21 / 21 / 3 |
| tide-lantern | 56472 | 0.9754 / 1.3463 | 22013 | 0.9130 / 1.1519 | 28 / 26 / 3 |

两项 Bone 2D 导入均提示将 4.2.0 转成 4.3，读回动作名也一致。此处 4.2 JSON 编码与 4.3 二进制编码工作不同，不据此排名。测量不含导入、网络、绘制或文件落盘，骨槽数及动画名一致不保证逐帧视觉一致。
