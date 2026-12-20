import {fxPlayer} from './unity-rig-fx.js'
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
        public bool cropped;
    }
    // Shared scratch lists. Unity uploads the current ranges into each slot's mesh.
    readonly List<Vector3> croppedPoints=new List<Vector3>();
    readonly List<Vector2> croppedUV=new List<Vector2>();
    readonly List<Color> croppedColors=new List<Color>();
    readonly List<int> croppedIndices=new List<int>();
    View[] views;
    Texture2D[] textures;
    Shader shader;
    MaterialPropertyBlock tint;

${fxPlayer}
    void Awake() { Initialize(); }
    void Update() { if (!paused && speed>0) Advance(Time.deltaTime*speed); }
    void OnEnable() { if (views!=null) Draw(); }
    void OnDisable() {
        if (emitters!=null) foreach (View v in emitters) if (v!=null && v.renderer) v.renderer.enabled=false;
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
        if (data.hasDark) tint=new MaterialPropertyBlock();
        InitializeEffects(data);
        motion=solver;
        motion.OnEvent+=e=>{ var f=OnEvent; if (f!=null) f(e); };
        Draw();
    }
    Material MaterialFor(Art a,string blend) {
        string id=a.texture+"/"+blend+(a.pma ? "/pma" : "");
        Material result;
        if (materials.TryGetValue(id,out result)) return result;
        result=Own(new Material(shader));
        result.mainTexture=a.texture<0?Texture2D.whiteTexture:textures[a.texture];
        var src=BlendMode.SrcAlpha;
        var dst=BlendMode.OneMinusSrcAlpha;
        if (blend=="additive" || blend=="add") dst=BlendMode.One;
        if (blend=="multiply") src=BlendMode.DstColor;
        if (blend=="screen") {src=BlendMode.One; dst=BlendMode.OneMinusSrcColor;}
        result.SetInt("_Src",(int)src);
        result.SetInt("_Dst",(int)dst);
        result.SetFloat("_Premultiply",src==BlendMode.SrcAlpha ? 0 : 1);
        result.SetFloat("_PagePma",a.pma ? 1 : 0);
        materials.Add(id,result);
        return result;
    }
    public void Play(string name,bool loop=true,double fadeSeconds=0) { Initialize(); motion.Play(name,loop,fadeSeconds); Draw(); }
    public void SelectSkin(string name) { Initialize(); motion.SelectSkin(name); Draw(); }
    public void SetBone(string name,double dx,double dy,double degrees) { Initialize(); motion.SetBone(name,dx,dy,degrees); Draw(); }
    public void ClearBones() { Initialize(); motion.ClearBones(); Draw(); }
    public bool SetWind(string name,double value) { Initialize(); return motion.SetWind(name,value); }
    public bool SetGravity(string name,double value) { Initialize(); return motion.SetGravity(name,value); }
    public void ClearWind() { Initialize(); motion.ClearWind(); }
    public void ClearGravity() { Initialize(); motion.ClearGravity(); }
    public void Seek(double seconds) { Initialize(); motion.Seek(seconds); Draw(); }
    public bool autoTransitions;
    public bool SetInput(string name,double value) { Initialize(); return motion.SetInput(name,value); }
    public void ClearInputs() { Initialize(); motion.ClearInputs(); }
    public void Advance(double seconds) { Initialize(); motion.AutoTransitions=autoTransitions; motion.Advance(seconds); Draw(); }
    public void Draw() {
        double scale=1/Math.Max(0.0001,pixelsPerUnit);
        for (int i=0;i<views.Length;i++) {
            int id=motion.order[i];
            var v=views[id];
            var s=motion.surfaces[id];
            bool visible=s.art>=0 && (!s.clipped || s.triangles.Count!=0);
            v.renderer.enabled=enabled && visible;
            if (!visible) continue;
            v.renderer.sortingLayerName=sortingLayerName;
            v.renderer.sortingOrder=sortingOrder+i;
            bool changed=v.last!=s.art || v.cropped;
            Art a=motion.rig.art[s.art];
            if (changed || s.clipped) {
                // A previous crop can have the same art id but different topology.
                if (v.last!=s.art) v.renderer.sharedMaterial=MaterialFor(a,motion.rig.slots[id].blend);
                v.last=s.art;
                v.cropped=s.clipped;
                v.mesh.Clear();
                int count=s.clipped ? s.triangles.Count : a.counts.Length;
                IndexFormat format=count>65535 ? IndexFormat.UInt32 : IndexFormat.UInt16;
                if (v.mesh.indexFormat!=format) v.mesh.indexFormat=format;
                if (!s.clipped && (v.points==null || v.points.Length!=count)) {
                    v.points=new Vector3[count];
                    v.colors=new Color[count];
                }
            }
            if (tint!=null) {
                tint.SetVector("_Dark",new Vector4((float)s.dark[0],(float)s.dark[1],(float)s.dark[2],0));
                v.renderer.SetPropertyBlock(tint);
            }
            var color=new Color((float)s.color[0],(float)s.color[1],(float)s.color[2],(float)s.color[3]);
            if (s.clipped) {
                croppedPoints.Clear(); croppedUV.Clear(); croppedColors.Clear(); croppedIndices.Clear();
                foreach (var p in s.triangles) {
                    croppedIndices.Add(croppedPoints.Count);
                    croppedPoints.Add(new Vector3((float)(p.x*scale),(float)(p.y*scale),0));
                    croppedUV.Add(new Vector2((float)p.u,(float)p.v));
                    croppedColors.Add(color);
                }
                v.mesh.SetVertices(croppedPoints);
                v.mesh.SetColors(croppedColors);
                v.mesh.SetUVs(0,croppedUV);
                v.mesh.SetTriangles(croppedIndices,0,true);
                continue;
            }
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
        DrawEffects(scale);
    }
}
`

export const shaderSource = String.raw`Shader "ShadowDance/RigVertexColor" {
    Properties {
        _MainTex ("Texture", 2D) = "white" {}
        _Src ("Source blend", Float) = 5
        _Dst ("Destination blend", Float) = 10
        _Premultiply ("Multiply by alpha", Float) = 0
        _Dark ("Dark tint", Vector) = (0,0,0,0)
        _PagePma ("Premultiplied input", Float) = 0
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
            fixed _Premultiply, _PagePma;
            float4 _Dark;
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
                float4 texel=tex2D(_MainTex,input.uv);
                float3 dark=_Dark.rgb;
                #ifndef UNITY_COLORSPACE_GAMMA
                dark=GammaToLinearSpace(dark);
                #endif
                if (_PagePma>0.5) {
                    #ifndef UNITY_COLORSPACE_GAMMA
                    texel.rgb=LinearToGammaSpace(texel.rgb);
                    #endif
                    texel.rgb=texel.a>0 ? saturate(texel.rgb/texel.a) : 0;
                    #ifndef UNITY_COLORSPACE_GAMMA
                    texel.rgb=GammaToLinearSpace(texel.rgb);
                    #endif
                }
                float4 c=texel*input.color;
                c.rgb+=dark*(1-texel.a);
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
    static void Near(double a,double b,string what) {
        if (!(Math.Abs(a-b)<=1e-5*Math.Max(1,Math.Abs(b)))) throw new Exception(what);
    }
    public static void Run() {
        var actor=new GameObject("RigQA").AddComponent<ShadowDanceRig>();
        var camera=new GameObject("RigCamera").AddComponent<Camera>();
        var target=new RenderTexture(512,512,24,RenderTextureFormat.ARGB32);
        var image=new Texture2D(512,512,TextureFormat.RGBA32,false);
        var old=RenderTexture.active;
        try {
            actor.Initialize();
            var m=actor.motion;
            int checkedPoses=0,marks=0,expected=0,crops=0,darkSlots=0,uploads=0,captured=0;
            double scale=1.0/Math.Max(.0001,actor.pixelsPerUnit);
            var properties=new MaterialPropertyBlock();
            actor.OnEvent+=e=>marks++;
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
                        for (int id=0;id<m.surfaces.Length;id++) {
                            var s=m.surfaces[id];
                            var view=actor.transform.GetChild(id).GetComponent<MeshRenderer>();
                            bool visible=s.art>=0 && (!s.clipped || s.triangles.Count>0);
                            if (view.enabled!=visible) throw new Exception("Visibility mismatch: "+view.name);
                            if (!visible) continue;
                            var mesh=view.GetComponent<MeshFilter>().sharedMesh;
                            if (mesh.vertexCount==0 || !view.sharedMaterial.mainTexture) throw new Exception("Invalid art: "+view.name);
                            int count=s.clipped ? s.triangles.Count : s.xy.Length/2;
                            var uv=mesh.uv;
                            var colors=mesh.colors;
                            var points=mesh.vertices;
                            if (mesh.vertexCount!=count || uv.Length!=count || colors.Length!=count)
                                throw new Exception("Vertex stream mismatch: "+view.name);
                            var material=view.sharedMaterial;
                            if (!material.shader || !material.shader.isSupported || material.shader.name!="ShadowDance/RigVertexColor"
                                || material.passCount==0 || !material.HasProperty("_Dark"))
                                throw new Exception("Invalid rig shader: "+view.name);
                            var art=m.rig.art[s.art];
                            for (int v=0;v<count;v++) {
                                Near(points[v].x,scale*(s.clipped?s.triangles[v].x:s.xy[v*2]),"Vertex X: "+view.name);
                                Near(points[v].y,scale*(s.clipped?s.triangles[v].y:s.xy[v*2+1]),"Vertex Y: "+view.name);
                                Near(uv[v].x,s.clipped?s.triangles[v].u:art.uv[v*2],"UV X: "+view.name);
                                Near(uv[v].y,s.clipped?s.triangles[v].v:art.uv[v*2+1],"UV Y: "+view.name);
                                for (int k=0;k<4;k++) Near(colors[v][k],s.color[k],"Color: "+view.name);
                                uploads++;
                            }
                            if (s.clipped) {
                                if (mesh.triangles.Length!=count) throw new Exception("Clipped indices: "+view.name);
                                crops++;
                            }
                            if (m.rig.hasDark) {
                                view.GetPropertyBlock(properties);
                                var rgb=properties.GetVector("_Dark");
                                if (Math.Abs(rgb.x-s.dark[0])>1e-5 || Math.Abs(rgb.y-s.dark[1])>1e-5 || Math.Abs(rgb.z-s.dark[2])>1e-5)
                                    throw new Exception("Tint mismatch: "+view.name);
                                if (rgb.sqrMagnitude>0) darkSlots++;
                            }
                            if (!exists) bounds=view.bounds; else bounds.Encapsulate(view.bounds);
                            exists=true;
                        }
                        if (m.rig.fx!=null) for(int i=0;i<m.rig.fx.Length;i++) {
                            var fx=actor.transform.GetChild(m.surfaces.Length+i).GetComponent<MeshRenderer>();
                            if (!fx.enabled) continue;
                            var mesh=fx.GetComponent<MeshFilter>().sharedMesh;
                            if (mesh.vertexCount==0 || mesh.vertexCount!=mesh.colors.Length || mesh.triangles.Length==0)
                                throw new Exception("Invalid live FX mesh: "+fx.name);
                            if (!exists) bounds=fx.bounds; else bounds.Encapsulate(fx.bounds);
                            exists=true;
                        }
                        // Store the first visible pose and up to 15 additional checks.
                        if (captured>=16 || !exists || bounds.size.sqrMagnitude<1e-9) continue;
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
                        string filename=captured==0?"rig-preview.png":"rig-preview-"+captured+".png";
                        File.WriteAllBytes(Path.Combine(Application.dataPath,"../"+filename),image.EncodeToPNG());
                        captured++;
                    }
                }
            }
            if (captured==0 && m.rig.art.Length>0) throw new Exception("Unity produced no visible pixels");
            actor.SetBone(m.rig.bones[0].name,1,2,15);
            actor.ClearBones();
            Debug.Log("SHADOW_DANCE_RIG PASS poses="+checkedPoses+" events="+marks+" image="+captured+" clipped="+crops+" dark="+darkSlots+" uploads="+uploads+" schema="+m.rig.schema);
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

export const runnerSource = String.raw`param([string]$UnityExe=$env:UNITY_EDITOR)
$ErrorActionPreference='Stop'
if (!$UnityExe) { throw 'Pass -UnityExe with your authorized Unity.exe path or set UNITY_EDITOR.' }
$exe=Get-Item -LiteralPath $UnityExe
if ($exe.PSIsContainer -or $exe.Name -ne 'Unity.exe') {throw 'Expected the Unity Editor executable Unity.exe.'}
$exe=$exe.FullName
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
if (Select-String -LiteralPath "$project/verify.log" -Pattern 'Shader error in .*ShadowDance|error CS[0-9]{4}') {
    throw "Script or shader compile error. Inspect $project/verify.log"
}
$metrics=[ordered]@{engine=(Get-Item -LiteralPath $exe).VersionInfo.FileVersion}
foreach ($match in [regex]::Matches($result.Line,'([a-z]+)=([0-9]+)')) {
    $metrics[$match.Groups[1].Value]=[int]$match.Groups[2].Value
}
foreach ($field in 'poses','events','image','clipped','dark','uploads','schema') {
    if (!$metrics.Contains($field)) {throw "Missing field $field"}
}
$images=@(Get-ChildItem -LiteralPath $project -File -Filter 'rig-preview*.png')
if ($images.Count -ne $metrics.image) {throw 'Missing capture'}
$coverage=Join-Path $PSScriptRoot 'QA-minimum.json'
if (Test-Path -LiteralPath $coverage) {
    $minimum=Get-Content -Raw -LiteralPath $coverage | ConvertFrom-Json
    foreach ($field in $minimum.PSObject.Properties) {
        if (!$metrics.Contains($field.Name) -or $metrics[$field.Name] -lt $field.Value) {
            throw "Incomplete QA coverage for $($field.Name)"
        }
    }
}
$metrics['captures']=@($images | ForEach-Object { [ordered]@{name=$_.Name;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash} })
$metrics | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath "$project/rig-report.json" -Encoding utf8
Write-Output $result.Line
Write-Output "$project/rig-report.json"
`
