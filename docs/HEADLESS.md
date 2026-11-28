# 无头与渲染架构说明（阶段 1）

## 1. 接口边界

```
animcli (CLI)
   │ HTTP /v1/command （127.0.0.1 + token）
   ▼
host/animsrv.mjs（宿主进程）
   │ CDP (WebSocket, DevTools 协议)
   ▼
headless Edge/Chromium（?headless=1，无可见窗口）
   │ window.__headless（页面内 API）
   ▼
Command → State/Skeleton → RenderService → 离屏 canvas 帧缓冲 → PNG
```

- **CLI 只认 `/v1` JSON**，不关心渲染器实现
- **页面 API 只认 `RenderService` 接口**，不出现窗口句柄、WebView2 类型、UI 控件
- 帧图来自 `renderer.begin(cam,{w,h})` 的**离屏后备缓冲**，不截屏、不依赖窗口可见

## 2. RenderService（冻结 v1）

`src/headless/render-service.js`

| 方法 | 说明 |
|---|---|
| `renderFrame(spec) → {png,width,height,bbox}` | 纯接口，不含宿主细节 |
| `dispose()` | 释放资源 |

实现：

- `WebGLRenderService`（页面内，当前 Windows 路径）
- `NullRenderService`（Linux CI 用，抛 `NULL_RENDERER`）

## 3. 执行路径

1. `host/animsrv.mjs` 启动静态服务（`serve.mjs`），再启动 `msedge --headless=new`
2. 通过 `DevToolsActivePort`/`/json/version` 连 CDP
3. 打开 `http://127.0.0.1:<port>/?headless=1`
4. 页面 `src/headless/boot.js` 安装 `window.__headless`（不装配 UI）
5. CLI 调 `/v1/command`，宿主 `Runtime.evaluate` 执行并回传 JSON/PNG

## 4. WebView2 依赖隔离点

当前阶段用 **headless Edge**（同一 Chromium 内核，无窗口），后续可替换为：

- WebView2 隐藏窗口（Windows 打包版，`萤火.exe --headless-server`）
- headless Chromium（Linux/macOS）
- 纯 Node + headless-gl / Skia 软件渲染

替换只发生在 `host/animsrv.mjs`（启动与传输）和 `WebGLRenderService` 实现层；
`RenderService` 接口、`/v1` 协议、CLI、页面命令层不变。

## 5. 确定性

- `contentHash`：文档规范 JSON 的 SHA-256（严格，跨平台一致）
- `pixelHash`：PNG 字节 SHA-256；当前启动参数固定 SwiftShader，重复渲染一致
- 后续 `--deterministic` 将显式切换软件渲染；默认 GPU/容差模式待阶段 2 接入

## 6. 已知限制（阶段 1）

- 宿主需手动启动（`node host/animsrv.mjs`），`animcli server start/stop` 未实现
- 未提供独立 `animcli.exe`（当前为 `animcli.cmd` + 打包 node）
- 只实现只读命令 + 单帧渲染；无 txn/patch/validate 写路径
- 未接入项目文件锁与单写者（阶段 2）

## 7. 阶段 2（已完成）

- 写命令：bone/slot/anim 的 create/update/delete，keyframe.insert
- --dry-run：返回 diff（added/removed/changed + counts），不落盘
- --txn：txn begin/commit/rollback（页面快照，rollback 恢复 doc + rebuild）
- 工具注册表：nimcli tool list 输出 name/write/schema
- 通用执行：nimcli exec <command> --args JSON [--dry-run]
- 测试：`tools/stage2-test.mjs` 6/6 PASS（tool list / dry-run / rollback / commit）

尚未实现（阶段 3-6）：Agent API 的 batch/SSE、单写者文件锁、Agent Runtime、两套 UI、技能包/GUIDE/评测、格式适配器。
## 8. 阶段 3（已完成）

- /v1/batch：批量命令（支持 dryRun，stopOnError）
- /v1/tools、/v1/logs、/v1/openapi.json
- 单写者：项目级锁文件（`animcli-lock-<hash>.json`），第二个 `txn begin` 返回 CONFLICT（CLI 退出码 4）
- 测试：`tools/stage3-test.mjs` 7/7 PASS

## 9. 尚未开始

阶段 4（Agent Runtime + 两套 UI）、阶段 5（GUIDE/技能/评测）、阶段 6（格式适配层）。
## 10. 阶段 4（进行中）

已完成并测试：
- ContextBuilder（Agent Brief / token 预算 / 权限过滤）：`tools/agent-context-test.mjs` 11/11
- LLMProvider 抽象 + Mock + OpenAI 兼容（baseURL/超时/重试）
- AgentRuntime（工具循环/权限/取消/预算/回放）：`tools/agent-runtime-test.mjs` 10/10
- `/v1/agent/brief`、`/v1/agent/chat`(SSE)、`/v1/agent/runs`、`/v1/agent/runs/:id/replay`：`tools/stage4-test.mjs` 9/9
- SecretStore（环境变量优先 + Windows DPAPI + 多 profile）：`tools/agent-secret-test.mjs` 7/7

待完成：对话 UI、API/工具控制台。