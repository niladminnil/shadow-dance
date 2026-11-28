# 萤火 Agent 化改造 — 阶段验收汇总（阶段 0–6）

## 运行方式

```
node tools/stage1-test.mjs   # 无头核心 + RenderService + 只读 CLI
node tools/stage2-test.mjs   # 写命令 + dry-run + txn
node tools/stage3-test.mjs   # Agent API + tools + logs + 单写者
node tools/stage4-test.mjs   # Agent Runtime + brief/chat/runs/replay + UI
node tools/stage5-test.mjs   # GUIDE + tools.json + skills + 30 任务 + 评测
node tools/stage6-test.mjs   # Adapter + Spine 往返 + SCML 样板 + lossReport
node tools/agent-context-test.mjs
node tools/agent-runtime-test.mjs
node tools/agent-secret-test.mjs
```

## 结果（最近一次全量执行：9/9 套件 exit=0，FAIL 计数 0）

| 阶段 | 内容 | 测试 | 结果 |
|---|---|---|---|
| 1 | 隐藏 Edge 宿主、RenderService/NullRenderer、/v1/command、project/scene/render、hash | stage1 | 15/15 |
| 2 | 写命令、dry-run diff、txn begin/commit/rollback | stage2 | 6/6 |
| 3 | /v1/batch、tools、logs、openapi、单写者锁 | stage3 | 7/7 |
| 4 | Provider/SecretStore/ContextBuilder/Runtime、brief、chat SSE、runs/replay、Agent UI | stage4 | 10/10 |
| 4 单元 | ContextBuilder / Runtime / SecretStore | agent-* | 11/11、10/10、7/7 |
| 5 | GUIDE、tools.json 生成、3 技能包、30 任务、评测指标 | stage5 | 22/22 |
| 6 | Adapter 接口、Spine JSON 往返、SCML 显式映射、能力矩阵、lossReport | stage6 | 14/14 |

## 产物

- 无头：`host/animsrv.mjs`、`src/headless/{boot,page-api,commands,render-service}.js`
- CLI：`cli/animcli.mjs`、`animcli.cmd`
- Agent：`src/agent/{providers,context-builder,runtime,secret-store,ui.html}`
- 指南：`agent/GUIDE.md`、`agent/tools.json`、`agent/tasks.json`、`agent/skills/*/SKILL.md`
- 格式：`src/formats/{adapter,spine-json,scml,index}.js`
- 报告：`reports/agent-eval.json`
- 文档：`docs/HEADLESS.md`、本文件

## 已知限制

- Windows 无头实现为隐藏 Edge（headless Chromium）；Linux 路径留 `NullRenderService` 与宿主替换点
- `animcli.exe` 打包尚未做（当前 `animcli.cmd` + node）
- 默认 mock provider；配置 `OPENAI_API_KEY` 后切换 OpenAI 兼容接口
- `animcli server start/stop/status` 未实现（宿主由测试/手动拉起）
- 格式适配器的 SCML 为显式子集映射（bones/slots/三条变换轨道），有损项见 lossReport
