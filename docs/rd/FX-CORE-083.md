# 粒子生命周期、地面碰撞与纹理拖尾

2026-12-17，Windows x64，Node 24.24.0。此页补充 [特效工作区](FX-083.md)。范围为编辑器、WebGL2 预览及共用该实现的输出，不能据此推断 Unity 或 Godot 的功能覆盖。

## 参数与求值

[粒子采样器](../../src/core/particles.js) 从绝对时间计算发射时刻、寿命变化、轨迹及色彩。原有随机数顺序保持不变。新字段可省略。[工程校验](../../src/core/validate.js) 会报告越界、重复时间、颜色格式错误及缺图。新增轨道各接受 1 至 32 个键，时间严格递增，线性插值，首尾以外保持端点。回到默认值时删除对应字段。

| 字段 | 含义与范围 |
|---|---|
| `lifeCurves.size` | 以年龄除以实际寿命为时间，在原有尺寸变化上乘 0 至 4。 |
| `lifeCurves.opacity` | 在原有透明度及淡入淡出上乘 0 至 1。 |
| `lifeCurves.speed` | 对发射初速乘 0 至 4，逐段积分线性倍率与指数阻力的乘积。风与重力另计。 |
| `lifeCurves.spin` | 对旋转速度乘 −4 至 4 后积分，负值反转。初速和旋转速度为 0 时单独调整倍率不会产生运动。 |
| `gradient` | 按生命比例采样的多点渐变，替代起色与终色。拖尾沿尾段年龄渐变。 |
| `colorKeys` | 动画秒数 0 至 36000 的全局乘法色，影响当前所有可见粒子及拖尾，白色保持原色。颜色采用 `#rrggbb`，直接插值编码后的 RGB 分量。 |
| `noise`、`noiseFrequency` | 0 至 1000 的扰动加速度和 0.01 至 30 Hz 的频率，默认为 0 和 1.5。种子控制相位，两轴相差四分之一周期，解析积分两次。原 wind 是世界 X 轴上的均匀加速度。 |
| `collision`、`floorY`、`restitution` | 水平面世界 Y 坐标 −50000 至 50000，恢复系数 0 至 1。默认关闭、高度 0、系数 0.55。 |
| `trailImage`、`uvRepeat`、`uvSpeed` | 工程内独立图片名。沿拖尾重复 0.01 至 64 次，每秒滚动 −32 至 32 周期。默认空图、重复 1、滚动 0。使用独立采样器，宽度方向夹紧。缺图回退到选定的程序化材质。 |
| `blend` | normal、additive、multiply、screen。后两种在片元着色器中按覆盖率预乘 RGB。正片叠底需要已有底色才能体现效果。 |

例如，发射初速 100，寿命 2 秒，倍率从 0 匀速升至 2，无阻力、无风且方向沿 X 轴时，第一秒移动 50。对应的配置片段如下。

~~~json
{
  "speed": 100, "life": 2, "angle": 0, "spread": 0, "variance": 0, "sway": 0,
  "lifeCurves": {"speed": [{"time": 0, "value": 0}, {"time": 1, "value": 2}]},
  "gradient": [{"time": 0, "color": "#ffff00"}, {"time": 0.5, "color": "#ff4040"}, {"time": 1, "color": "#8000ff"}]
}
~~~

## 性能与限制

- 仅重力和初速度影响垂直运动时，使用解析碰撞时刻和逐次反弹周期的几何级数。复合力场在每秒 60 至 120 个固定时间点检查穿越，接触时二分细化 14 次。垂直加速度上界非正时，只需二分查找相同网格内的首次接触。一个时间间隔内跨越后立即离开的短暂接触可能漏检。低于时间分辨率的反弹按贴地处理。仅处理粒子中心与单个水平面，不处理任意形状、粒子互撞或拖尾碰撞。跟随骨骼时使用当前变换重建轨迹。
- [WebGL2 绘制](../../src/render/renderer.js) 保持层级、遮罩、槽位和透明顺序，只合并相邻且贴图和混合方式相同的批次。自定义纹理条带单独提交。轨迹与顶点仍由 CPU 求值。总预算 4096，单发射器 1024，最多 32 个发射器。`stats.fxAllocated` 包含因寿命或透明度被裁掉的候选。实际可见数见 `stats.particles`，超限见 `stats.fxLimited`，粒子、光晕和条带提交次数见 `stats.fxDraws`。
- 复合碰撞在高粒子数、多速度节点、长寿命或高频噪声时仍可能超出 60 fps 的单帧预算。WebGL2 结果只代表本机浏览器，未实测移动端或独显持续帧率。

## 回归证据

需可解析 Playwright，可设置 OSSA_PLAYWRIGHT 指向模块目录。基线 e3a9e34，采样与校验 d1e01f5，渲染 70894a8，新用例 39549d3，碰撞优化 48785ae。

~~~powershell
node tools/fx-core-test.mjs
node tools/fx-core-browser-test.mjs
node tools/fx-test.mjs
node tools/fx-browser-test.mjs
node tools/effects-test.mjs
node tools/effects-browser-test.mjs
node tools/fx-bench.mjs
node tools/fx-bench.mjs --ribbon
~~~

1. [数值断言](../../tools/fx-core-test.mjs) 覆盖积分、小阻力消去误差、颜色叠加、任意定位、碰撞、坏数据与预算临界值。初版用例误把越界数值的回退视为默认值。核对既有规则后分别断言有限数值按边界截取、非法曲线剔除及校验器报告错误。
2. [Edge 读回](../../tools/fx-core-browser-test.mjs) 在 RGB 为 (102,102,102) 的背景上绘制半透明红色，普通、加色、正片叠底、滤色的中心 RGB 分别为 (179,51,51)、(230,102,102)、(102,51,51)、(179,102,102)，透明底四次中心 alpha 均为 128。4096 个同材质粒子提交一次，16384 顶点。纹理重复和滚动分别改变 2436 和 5600 个通道值。还原重绘与缺图回退相对对照的差异均为 0。
3. 原有四组数值与浏览器用例通过。纸盒信使 13 帧烘焙样例的指定帧，关闭拖尾可见像素差为 946，重新打开与烘焙图相对直接绘制差异为 0。独立 HTML 正常启动。新材质逐帧视频、全部宿主组合未逐项验证。
4. [旧场景基准](../../tools/fx-bench.mjs) 每项 7200 个计时样本，不含绘制。单次对比显示额外求值开销，默认 p50 / p95 从 54.4 / 82.6 增至 64.9 / 97.4 微秒，拖尾场景从 95.8 / 141.5 增至 106.5 / 161.7 微秒。默认每圈 6557 个粒子，SHA-256 为 `486b74033719f201a0f699752f13f2060e46b5c43eeb22037c996d9370230557`。开启拖尾后为 8160 个，散列 `ce5be9b6f95ec965e126c9ac559e2193e96bf637dab63606797a122a33415dac`。两项前后相同。
5. 对比 39549d3 与 48785ae 的复合碰撞路径，四组每秒 500 个、寿命 2 秒的发射器连续六次定位，后三次中位数从 37.59 降至 16.78 毫秒，以下脚本再次复测为 39.88 与 17.63 毫秒。对 50 个时刻的 14549 个粒子比较 Y 坐标，最大差异约 1.14 × 10⁻¹³。以下命令读取本地 Git 对象，不切换工作区。计时会受 JIT 与系统负载影响。

~~~powershell
@'
import {execFileSync} from 'node:child_process'
const load=rev=>import('data:text/javascript;base64,'+execFileSync('git',['show',rev+':src/core/particles.js']).toString('base64'))
const a=await load('39549d3'),b=await load('48785ae')
const base=a.particlePreset('lights',{rate:500,width:40,height:0,y:20,gravity:-100,life:2,variance:0,
  spread:20,angle:90,speed:10,collision:true,noise:12,drag:1,
  lifeCurves:{speed:[{time:0,value:.8},{time:.5,value:2},{time:1,value:0}]}})
for(const api of [a,b]){
  const items=Array(4).fill(base),rig={animDuration:()=>0,time:9.17},times=[]
  for(let i=0;i<6;i++){
    const start=performance.now()
    api.sampleParticles(rig,items)
    times.push(performance.now()-start)
  }
  console.log(times)
}
let n=0,error=0
for(let f=0;f<50;f++){
  const rig={animDuration:()=>0,time:.173+f*.045}
  const items=[{...base,rate:160,height:30,gravity:-140,variance:.32,spread:360,speed:26,restitution:.3+f*.01,drag:.5}]
  const old=a.sampleParticles(rig,items)[0].particles,now=b.sampleParticles(rig,items)[0].particles
  if(old.length!==now.length)throw Error('particle count')
  for(let i=0;i<old.length;i++){
    n++
    error=Math.max(error,Math.abs(old[i].y-now[i].y))
  }
}
console.log({n,error})
'@ | node --input-type=module
~~~
