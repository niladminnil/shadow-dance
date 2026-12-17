# MCP / 无头接口

骨匠 OSSA 有两层机器接口，都跑在**同一条渲染管线上**（隐藏 Edge + WebGL，不需要可见窗口）：

1. **HTTP/JSON**：`host/animsrv.mjs` 起的实例，带 token 鉴权，`/v1/command`、`/v1/batch`、`/v1/tools`、`/v1/logs`。
2. **MCP（stdio）**：`mcp/ossa-mcp.mjs` 把上面这层包成 MCP 工具，任何 MCP 客户端（Claude Desktop、Cursor、自研 agent）可直接调用。

## 启动

```bat
:: 只允许应用目录（默认）
node cli\animcli.mjs server start --app .

:: 单独批准读取和写入目录，多个目录用逗号分隔
node cli\animcli.mjs server start --app . --allow "./local-corpus,../assets" --allow-write "../projects"

:: 桌面选项为无头实例启用默认用户项目工作区
node cli\animcli.mjs server start --app . --desktop
```

启动会返回 `port`、`pid`、`instanceId` 和 `tokenFile`。CLI 和 MCP 会验证实例身份。同一应用目录有多个运行中的实例时，使用 `--token-file` 或 `ANIMCLI_TOKEN_FILE` 选择其中一个。用 `ANIMCLI_TOKEN_DIR` 可以指定启动时的令牌文件目录。

## MCP 客户端配置

```json
{
  "mcpServers": {
    "ossa": {
      "command": "node",
      "args": ["D:\\ShadowDance\\mcp\\ossa-mcp.mjs"],
      "env": {
        "OSSA_ROOT": "D:\\ShadowDance",
        "OSSA_ALLOW": "D:\\Art",
        "OSSA_MCP_NO_AUTOSTART": "0"
      }
    }
  }
}
```

- 没有运行中的实例时，MCP 会自动 `animcli server start`（首次约 2–5 秒）。
- `OSSA_ALLOW_WRITE` 可以批准自动启动实例的多个写入目录，以逗号分隔。可将 MCP 命令设为 `dist\animcli.exe mcp`。
- `OSSA_MCP_NO_AUTOSTART=1` 关掉自动启动，由调用方自己管理实例。
- `ANIMCLI_TOKEN_FILE` 可指定连接某个具体实例（多实例并行时用）。

## 工具

| 工具 | 作用 |
|---|---|
| `ossa_open_project {path}` | 打开 Spine JSON / `.ossa.json`（自动带同目录 atlas 与贴图） |
| `ossa_project_info {}` | 骨骼/插槽/皮肤数量、动画列表、当前动画与时间、内容哈希 |
| `ossa_scene {depth, select}` | 骨骼层级（setup 位移/旋转）与插槽列表 |
| `ossa_render {anim, time, width, height, out}` | 无头出帧；返回 `pixelHash`、`bbox`、`bytes`，给 `out` 时写 PNG |
| `ossa_validate {}` | 结构检查（插槽骨骼缺失等） |
| `ossa_exec {name, args, dryRun, txn}` | 调用无头命令，`dryRun` 在隔离的工程副本上预演 |
| `ossa_tools {}` | 列全部无头命令与参数表 |
| `ossa_batch {commands:[...], txn}` | 顺序执行多条命令，逐条返回 diff |
| `ossa_<dotted>` | 每个 `bone.* / slot.* / anim.* / keyframe.* / doc.* / export.*` 命令的直通工具 |

### 常用无头命令

| 命令 | 参数 | 说明 |
|---|---|---|
| `bone.create` | `name?, parent?, x?, y?` | 建骨骼，返回实际名字 |
| `bone.update` | `name, x?, y?, rotation?, scaleX?, scaleY?` | 改 setup 值 |
| `bone.delete` | `name` | 删除并**重映射加权网格的骨骼下标**、丢弃受影响影响、孤立顶点改绑插槽骨骼 |
| `keyframe.insert` | `anim?, bone, track, time, value?` | `track` 可用 `rotate / translate / scale / shear`，返回该轨道的键数 |
| `anim.create` / `anim.select` / `anim.delete` | `name, time?` | 动画管理 |
| `doc.validate` / `doc.stats` / `export.spine` | — | 检查 / 统计 / 导出 JSON |
| `image.slime` | `name?, bone?, width?, height?, color?` | 生成占位贴图并挂槽，方便空工程起步 |
| `mesh.limitInfluences` | `slot, attachment?, max?` | 每顶点影响数上限（默认 4）并归一化，返回改动顶点数 |
| `mesh.splitVertices` | `slot, attachment?` | 拆分共享顶点（每个三角形独立副本），修复接缝糊边 |
| `mesh.lock` | `slot, attachment?, indexes, locked?` | 锁定/解锁顶点，写入 `att.locks` |
| `project.save` | `path` | 在授权工作区保存含贴图的 `.ossa.json`，可用 CLI `project save <path>` 调用 |
| `project.exportPackage` | `version?, pack?, maxSize?, rotate?, padding?, filter?, out` | 打包导出整包 zip，`out` 落盘到磁盘 |
| `undo` / `redo` | — | 与界面同一套撤销栈 |

## 无头 API 调用（不用 MCP）

```js
const conn = JSON.parse(fs.readFileSync('./animcli-1234.json'))
await fetch(`http://127.0.0.1:${conn.port}/v1/command`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-anim-token': conn.token },
  body: JSON.stringify({ name: 'renderFrame', args: { anim: 'idle', time: 0.4, width: 400, height: 400, out: '../projects/frame.png' } }),
})
```

`renderFrame` 和 `project.exportPackage` 的服务端落盘使用已批准的写入目录。CLI `render frame --out` 由调用 CLI 的进程将返回的 PNG 写到用户选定路径。

事务开启后，操作请求要在命令或批处理信封中携带 `txn`。CLI 支持 `--txn <token>` 或 `ANIMCLI_TXN_TOKEN`。提交和回滚使用 `txnCommit` / `txnRollback` 的 `args.token`，CLI 对应 `txn commit --token <token>` 或 `txn rollback --token <token>`。事务内可预览和编辑，提交后再保存到磁盘。

## 自检

```bat
node tools\mcp_selftest.mjs
```

会跑一遍 initialize → tools/list → 打开工程 → 出帧 → 建/删骨骼 → 错误命令，确认 MCP 链路可用。
