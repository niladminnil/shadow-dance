# 技能：导入修复（import-repair）

## 适用场景
导入 Spine/SCML 工程后校验失败（缺骨骼、缺插槽、附件引用丢失）。

## 允许工具
`project.open`、`doc.validate`、`scene.query`、`bone.create`、`slot.create`、`txn.*`

## SOP
1. `project.open <path>`
2. `doc.validate` 记录错误列表
3. 按错误码制定修复计划（缺骨骼 → `bone.create`；缺插槽 → `slot.create`）
4. 用户确认后 `txn.begin` → 修复 → `doc.validate` → `txn.commit`
5. 再次 validate，确认 errors 为空

## 验收标准
- validate 返回 `ok: true`
- 修复仅新增缺失对象，不修改已有姿态

## 常见错误
- PROJECT_LOAD_FAILED：路径错误，不要盲目重试
- 修复引入重名：先 `scene.query` 查重
