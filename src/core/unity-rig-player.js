export const playerSource = String.raw`using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using ShadowDance.RigRuntime;

[DisallowMultipleComponent]
public sealed class ShadowDanceRig : MonoBehaviour {
    public string resourceFolder="ShadowDanceRig";
    public float pixelsPerUnit=100, speed=1;
    public int sortingOrder;
    public string sortingLayerName="Default";
    public bool paused;
    public Motion motion {get; private set;}
    public event Action<Mark> OnEvent;
    readonly List<UnityEngine.Object> owned=new List<UnityEngine.Object>();
    readonly Dictionary<string,Material> materials=new Dictionary<string,Material>();
    class View {
        public MeshRenderer renderer;
        public Mesh mesh;
        public Vector3[] points;
        public Color[] colors;
        public int last=-1;
    }
    View[] views;
    Texture2D[] textures;
    Shader shader;

    void Awake() { Initialize(); }
    void Update() { if (!paused && speed>0) Advance(Time.deltaTime*speed); }
    void OnEnable() { if (views!=null) Draw(); }
    void OnDisable() {
        if (views!=null) foreach (View v in views) if (v!=null && v.renderer) v.renderer.enabled=false;
    }
    void OnDestroy() {
        // The renderer children are also removed when the component alone is deleted.
        for (int i=owned.Count-1;i>=0;i--) if (owned[i]) {
            if (Application.isPlaying) Destroy(owned[i]); else DestroyImmediate(owned[i]);
        }
        owned.Clear(); materials.Clear();
    }
    T Own<T>(T item) where T:UnityEngine.Object { owned.Add(item); return item; }
    TextAsset Read(string name) {
        string path=resourceFolder.TrimEnd('/')+"/"+name;
        var data=Resources.Load<TextAsset>(path);
        if (!data) throw new InvalidOperationException("Missing rig resource: "+path);
        return data;
    }
    public void Initialize() {
        if (motion!=null) return;
        var data=JsonUtility.FromJson<Rig>(Read("rig").text);
        var solver=new Motion(data);
        shader=Resources.Load<Shader>("ShadowDanceRig/VertexColor");
        if (!shader || !shader.isSupported) throw new InvalidOperationException("Missing or unsupported rig shader");
        textures=new Texture2D[data.textureCount];
        for (int i=0;i<textures.Length;i++) {
            var tex=Own(new Texture2D(2,2,TextureFormat.RGBA32,false));
            if (!tex.LoadImage(Read("tex"+i).bytes,true)) throw new InvalidOperationException("Invalid texture "+i);
            tex.wrapMode=TextureWrapMode.Clamp;
            tex.filterMode=FilterMode.Bilinear;
            textures[i]=tex;
        }
        views=new View[data.slots.Length];
        for (int i=0;i<views.Length;i++) {
            var go=Own(new GameObject(data.slots[i].name));
            go.transform.SetParent(transform,false); go.layer=gameObject.layer;
            var mesh=Own(new Mesh {name="ShadowDance "+data.slots[i].name});
            mesh.MarkDynamic();
            go.AddComponent<MeshFilter>().sharedMesh=mesh;
            views[i]=new View {mesh=mesh,renderer=go.AddComponent<MeshRenderer>()};
        }
        motion=solver;
        motion.OnEvent+=e=>{ var f=OnEvent; if (f!=null) f(e); };
        Draw();
    }
    Material MaterialFor(Art a,string blend) {
        string id=a.texture+"/"+blend;
        Material result;
        if (materials.TryGetValue(id,out result)) return result;
        result=Own(new Material(shader));
        result.mainTexture=textures[a.texture];
        var src=BlendMode.SrcAlpha;
        var dst=BlendMode.OneMinusSrcAlpha;
        if (blend=="additive" || blend=="add") dst=BlendMode.One;
        if (blend=="multiply") src=BlendMode.DstColor;
        if (blend=="screen") {src=BlendMode.One; dst=BlendMode.OneMinusSrcColor;}
        result.SetInt("_Src",(int)src);
        result.SetInt("_Dst",(int)dst);
        result.SetFloat("_Premultiply",src==BlendMode.SrcAlpha ? 0 : 1);
        materials.Add(id,result);
        return result;
    }
    public void Play(string name,bool loop=true,double fadeSeconds=0) { Initialize(); motion.Play(name,loop,fadeSeconds); Draw(); }
    public void SelectSkin(string name) { Initialize(); motion.SelectSkin(name); Draw(); }
    public void SetBone(string name,double dx,double dy,double degrees) { Initialize(); motion.SetBone(name,dx,dy,degrees); Draw(); }
    public void ClearBones() { Initialize(); motion.ClearBones(); Draw(); }
    public void Seek(double seconds) { Initialize(); motion.Seek(seconds); Draw(); }
    public void Advance(double seconds) { Initialize(); motion.Advance(seconds); Draw(); }
    public void Draw() {
        double scale=1/Math.Max(0.0001,pixelsPerUnit);
        for (int i=0;i<views.Length;i++) {
            int id=motion.order[i];
            var v=views[id];
            var s=motion.surfaces[id];
            v.renderer.enabled=enabled && s.art>=0;
            if (s.art<0) continue;
            v.renderer.sortingLayerName=sortingLayerName;
            v.renderer.sortingOrder=sortingOrder+i;
            bool changed=v.last!=s.art;
            Art a=motion.rig.art[s.art];
            if (changed) {
                v.last=s.art;
                v.mesh.Clear();
                v.mesh.indexFormat=a.counts.Length>65535 ? IndexFormat.UInt32 : IndexFormat.UInt16;
                v.points=new Vector3[a.counts.Length];
                v.colors=new Color[v.points.Length];
                v.renderer.sharedMaterial=MaterialFor(a,motion.rig.slots[id].blend);
            }
            var color=new Color((float)s.color[0],(float)s.color[1],(float)s.color[2],(float)s.color[3]);
            for (int k=0;k<v.points.Length;k++) {
                v.points[k]=new Vector3((float)(s.xy[k*2]*scale),(float)(s.xy[k*2+1]*scale),0);
                v.colors[k]=color;
            }
            v.mesh.vertices=v.points;
            v.mesh.colors=v.colors;
            if (changed) {
                var uv=new Vector2[v.points.Length];
                for (int k=0;k<uv.Length;k++) uv[k]=new Vector2((float)a.uv[k*2],(float)a.uv[k*2+1]);
                v.mesh.uv=uv; v.mesh.triangles=a.triangles;
            }
            v.mesh.RecalculateBounds();
        }
    }
}
`

export const shaderSource = String.raw`Shader "ShadowDance/RigVertexColor" {
    Properties {
        _MainTex ("Texture", 2D) = "white" {}
        _Src ("Source blend", Float) = 5
        _Dst ("Destination blend", Float) = 10
        _Premultiply ("Multiply by alpha", Float) = 0
    }
    SubShader {
        Tags {"Queue"="Transparent" "RenderType"="Transparent" "IgnoreProjector"="True"}
        Cull Off ZWrite Off
        Blend [_Src] [_Dst], One OneMinusSrcAlpha
        Pass {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            struct Vertex { float4 p:POSITION; float2 uv:TEXCOORD0; fixed4 color:COLOR; };
            struct Varying { float4 p:SV_POSITION; float2 uv:TEXCOORD0; fixed4 color:COLOR; };
            sampler2D _MainTex;
            fixed _Premultiply;
            Varying vert(Vertex input) {
                Varying o;
                o.p=UnityObjectToClipPos(input.p);
                o.uv=input.uv; o.color=input.color;
                #ifndef UNITY_COLORSPACE_GAMMA
                o.color.rgb=GammaToLinearSpace(o.color.rgb);
                #endif
                return o;
            }
            fixed4 frag(Varying input):SV_Target {
                fixed4 c=tex2D(_MainTex,input.uv)*input.color;
                c.rgb*=lerp(1,c.a,_Premultiply);
                return c;
            }
            ENDCG
        }
    }
}
`

export const verifySource = String.raw`using System;
using System.IO;
using UnityEngine;

public static class ShadowDanceRigVerify {
    public static void Run() {
        var actor=new GameObject("RigQA").AddComponent<ShadowDanceRig>();
        var camera=new GameObject("RigCamera").AddComponent<Camera>();
        var target=new RenderTexture(512,512,24,RenderTextureFormat.ARGB32);
        var image=new Texture2D(512,512,TextureFormat.RGBA32,false);
        var old=RenderTexture.active;
        try {
            actor.Initialize();
            var m=actor.motion;
            int checkedPoses=0,marks=0,expected=0;
            actor.OnEvent+=e=>marks++;
            bool captured=false;
            foreach (var skin in m.rig.skins) {
                actor.SelectSkin(skin.name);
                foreach (var clip in m.rig.clips) {
                    actor.Play(clip.name,false);
                    actor.Advance(clip.duration+.01);
                    expected+=clip.events.Length;
                    if (expected!=marks) throw new Exception("Event mismatch: "+clip.name);
                    for (int step=0;step<=4;step++) {
                        actor.Seek(clip.duration*step/4);
                        checkedPoses++;
                        bool exists=false;
                        Bounds bounds=new Bounds();
                        foreach (var view in actor.GetComponentsInChildren<MeshRenderer>()) {
                            if (!view.enabled) continue;
                            var mesh=view.GetComponent<MeshFilter>().sharedMesh;
                            if (mesh.vertexCount==0 || !view.sharedMaterial.mainTexture) throw new Exception("Invalid art: "+view.name);
                            if (!exists) bounds=view.bounds; else bounds.Encapsulate(view.bounds);
                            exists=true;
                        }
                        if (captured || !exists || bounds.size.sqrMagnitude<1e-9) continue;
                        camera.transform.position=bounds.center+Vector3.back*10;
                        camera.orthographic=true;
                        camera.orthographicSize=Mathf.Max(bounds.extents.x,bounds.extents.y)*1.15f;
                        camera.clearFlags=CameraClearFlags.SolidColor;
                        camera.backgroundColor=Color.clear;
                        camera.targetTexture=target;
                        camera.Render();
                        RenderTexture.active=target;
                        image.ReadPixels(new Rect(0,0,512,512),0,0);
                        image.Apply();
                        if (!Array.Exists(image.GetPixels32(),c=>c.a>0)) continue;
                        File.WriteAllBytes(Path.Combine(Application.dataPath,"../rig-preview.png"),image.EncodeToPNG());
                        captured=true;
                    }
                }
            }
            if (!captured && m.rig.art.Length>0) throw new Exception("Unity produced no visible pixels");
            actor.SetBone(m.rig.bones[0].name,1,2,15);
            actor.ClearBones();
            Debug.Log("SHADOW_DANCE_RIG PASS poses="+checkedPoses+" events="+marks+" image="+captured);
        } finally {
            RenderTexture.active=old;
            camera.targetTexture=null;
            UnityEngine.Object.DestroyImmediate(image);
            UnityEngine.Object.DestroyImmediate(target);
            UnityEngine.Object.DestroyImmediate(camera.gameObject);
            UnityEngine.Object.DestroyImmediate(actor.gameObject);
        }
    }
}
`

export const runnerSource = String.raw`param([Parameter(Mandatory=$true)][string]$UnityExe)
$ErrorActionPreference='Stop'
$exe=(Get-Item -LiteralPath $UnityExe).FullName
$project=Join-Path ([IO.Path]::GetTempPath()) ('ShadowDanceRigQA-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($project) | Out-Null
Write-Output $project
function Invoke-ShadowDanceRigQA([string]$Task,[string]$LogName) {
    $log=Join-Path $project $LogName
    $argsLine='-batchmode -quit '+$Task+' -logFile "'+$log+'"'
    $proc=Start-Process -FilePath $exe -WindowStyle Hidden -ArgumentList $argsLine -Wait -PassThru
    if ($proc.ExitCode -ne 0) {throw "Unity failed. Inspect $log"}
}
Invoke-ShadowDanceRigQA ('-createProject "'+$project+'"') 'create.log'
$from=Join-Path $PSScriptRoot 'Assets'
$assets=Join-Path $project 'Assets'
foreach ($relative in @('ShadowDanceMotion.cs','ShadowDanceRig.cs','Editor/ShadowDanceRigVerify.cs','Resources/ShadowDanceRig/rig.json','Resources/ShadowDanceRig/VertexColor.shader')) {
    $target=Join-Path $assets $relative
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
    Copy-Item -LiteralPath (Join-Path $from $relative) -Destination $target
}
Get-ChildItem -LiteralPath "$from/Resources/ShadowDanceRig" -File -Filter 'tex*.bytes' | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination "$assets/Resources/ShadowDanceRig"
}
Invoke-ShadowDanceRigQA ('-projectPath "'+$project+'" -executeMethod ShadowDanceRigVerify.Run') 'verify.log'
$result=Select-String -LiteralPath "$project/verify.log" -SimpleMatch 'SHADOW_DANCE_RIG PASS'
if (!$result) {throw "Result missing. Inspect $project/verify.log"}
Write-Output $result.Line
`
