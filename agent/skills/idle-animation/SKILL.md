# 技能：待机动画（idle-animation）

## 适用场景
用户要求给角色制作呼吸/待机循环动画。

## 允许工具
`scene.query`、`anim.create`、`keyframe.insert`、`doc.validate`、`render.frame`、`txn.*`

## SOP
1. `scene.query --select bones` 找到躯干/头部骨骼
2. `anim.create {name:"idle"}`
3. `keyframe.insert`：0s 基准姿态、1s 轻微位移（±2~4 单位）、2s 回到基准
4. `doc.validate`
5. `render.frame --anim idle --time 1` 视觉抽查
6. `txn.commit`

## 验收标准
- 动画存在且首尾关键帧闭合
- validate 无错误
- 渲染帧可见角色轮廓正确

## 常见错误
- CONFLICT：已有事务，先回滚
- VALIDATION_FAILED：关键帧引用了不存在的骨骼
