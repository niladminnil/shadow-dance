# 影舞 0.7.0 · Unity 实时骨骼

## 从角色工程到 Unity

1. 打开带图集或独立贴图的角色，选择初始动作和皮肤。在导出菜单选择 **Unity · 实时骨骼**。导出包含全部角色动作与皮肤，隐藏的插槽会跳过。缺图等提示见包内 README.txt。
2. 解压 ZIP，将 Assets 下的内容合并到 Unity 工程的 Assets。运行时需要 ShadowDanceMotion.cs、ShadowDanceRig.cs 和 Resources/ShadowDanceRig 下的资源。Editor 目录与 Verify-UnityRig.ps1 供自动验收使用。
3. 新建空物体，添加 ShadowDanceRig 组件，用正交相机观察。默认 100 个工程像素对应 1 个 Unity 单位，可调整 pixelsPerUnit、sortingLayerName 和 sortingOrder。不同角色的插槽排序范围应错开。
4. 在其他组件的 Start 中控制播放。下例适用于随附的纸盒信使。骨骼名称和动作名称区分大小写。

~~~csharp
using UnityEngine;

[RequireComponent(typeof(ShadowDanceRig))]
public class CourierExample : MonoBehaviour {
    void Start() {
        var actor = GetComponent<ShadowDanceRig>();
        actor.OnEvent += e => Debug.Log(e.name + " " + e.stringValue);
        actor.SelectSkin("costume");
        actor.Play("walk", true, 0.18);
        actor.SetBone("head", 0, 0, 8);
    }
}
~~~

## 制作与调试

- **换装**。SelectSkin("night") 切换外观并保留当前动作时刻。皮肤缺少的附件回退到 default。导出时选择的多层皮肤组合也会保存，等效于默认回退的组合会合并。
- **混合**。Play("wave", false, 0.2) 用 0.2 秒从当前姿势和颜色淡入新动作，角度走较短方向。附件、层序和网格变形立即跟随新动作。第二个参数控制循环。
- **定位**。将 paused 设为 true 后调用 Seek(0.6) 可检查服装网格在步行动作里的变形。Seek 使用秒，停止混合并静默定位。Advance(1.0 / 60) 手动推进并产生事件。恢复自动播放时将 paused 设回 false。
- **事件**。步行动作在 0.3 秒和 0.9 秒各发一次 step，参数分别为 left 和 right。一次更新跨越多个循环时按顺序回调。回调可切换动作。音频字段为元数据，音频资源和播放逻辑由游戏管理。
- **骨骼控制**。SetBone 的三个数依次为局部水平位移、垂直位移和旋转角度。偏移持续生效，传入三个零复位该骨骼，ClearBones() 清除全部偏移。actor.motion.GetWorld("head") 返回角色坐标系内的骨骼矩阵，位置单位为工程像素。换算到场景还需除以 pixelsPerUnit 并应用物体变换。
- **多角色**。运行脚本和 VertexColor.shader 共用一份。保留 Resources/ShadowDanceRig 中的着色器，把其他角色的 rig.json 和 tex*.bytes 放入 Resources 下的独立子目录，在对应组件的 resourceFolder 填写该相对目录。

## 数据与适用范围

角色包保存骨骼层级、关键帧曲线、插槽、换装映射、图集 UV、纹理及网格权重。C# 在游戏端实时计算世界矩阵、顶点蒙皮、稀疏网格变形、序列附件、颜色和绘制顺序。纸盒信使只有一张 PNG 图集，以 tex0.bytes 交付，不生成逐帧角色图片。

约束、物理、非标准继承和参数驱动的影响在导出时按每秒约 60 次计算，保存受影响骨骼的局部矩阵差量。运行时线性插值，手动改骨不会重解 IK 或重新模拟物理。采样点之间可能有偏差。父骨骼缩放到零时，子骨骼回退到原始局部姿态。单个需要约束采样的动作最长 30 分钟。

当前包面向角色。场景镜头、粒子和合成效果保留在影舞工程，裁剪附件暂未执行，双色染色仅保留亮色。需要保留粒子画面时可使用游戏播放包或 HTML。自定义渲染管线的材质显示需在目标 Unity 工程中复核。

## 独立验收

解压后，在 ZIP 根目录打开 PowerShell，用本机已授权编辑器的实际路径替换示例路径。

~~~powershell
.\Verify-UnityRig.ps1 -UnityExe "D:\Unity\Editor\Unity.exe"
~~~

脚本会在系统临时目录创建独立项目，在控制台打印项目路径，保留 create.log、verify.log 和成功渲染的 rig-preview.png。脚本检查每套皮肤与动作在 5 个时间点的网格和纹理，核对事件数，检测首张有效渲染画面是否包含非透明像素。成功时日志包含 SHADOW_DANCE_RIG PASS。验收后可检查截图的方向、层序和颜色。

在影舞代码仓库根目录运行下列命令可重新生成样例并进行独立数值测试。第二个参数为可选的 ZIP 输出目录。

~~~powershell
node tools/unity-rig-test.mjs ".\UnityRigOutput"
~~~

Windows 上有 .NET Framework 64 位编译器时，脚本编译并运行独立 C# 求值器。缺少该工具时测试会明确标记跳过。若还配置 UNITY_MANAGED 为含 UnityEngine 模块的 Managed 目录、ROSLYN_CSC 为 Roslyn csc.exe 路径，脚本会编译播放器与编辑器验收代码。程序集编译和离线数值测试不能验证 Unity 编辑器的资源导入、着色器及最终画面。
