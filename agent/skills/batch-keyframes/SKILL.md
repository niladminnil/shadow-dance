# 技能：批量关键帧（batch-keyframes）

## 适用场景
用户要求给多根骨骼在同一时间段批量打关键帧。

## 允许工具
`txn.begin/commit/rollback`、`batch`、`keyframe.insert`、`doc.validate`

## SOP
1. `txn.begin`
2. 组装 `batch` 命令列表（每个元素：`keyframe.insert` + 时间/骨骼/轨道）
3. 执行 `batch`（stopOnError=true）
4. `doc.validate`
5. 成功 → `txn.commit`；失败 → `txn.rollback` 并报告第几条失败

## 验收标准
- 所有关键帧数量与计划一致
- 回滚后文档 contentHash 与事务前一致

## 常见错误
- 时间点重复：同名轨道同时间会覆盖，需先查询
- TOKEN 预算：分批提交，单批 ≤ 50 条
