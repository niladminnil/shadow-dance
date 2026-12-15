// Emit only the player in individual variant folders.
export function unityFiles(manifest,standalone) {
  return [{name:'Unity/ShadowDancePlayer.cs',data:player},...(standalone ? [
    {name:'Unity/Editor/ShadowDanceVerify.cs',data:verify},
    {name:'Unity/manifest.json',data:JSON.stringify(manifest,null,2)},
    {name:'Verify-Unity.ps1',data:runner},
  ] : [])]
}

const player = `using System;
using System.Collections.Generic;
using UnityEngine;

[RequireComponent(typeof(SpriteRenderer))]
public class ShadowDancePlayer : MonoBehaviour {
    [Serializable] public class Mark {
        public string name, stringValue, audio;
        public int intValue;
        public double time;
        public float floatValue, volume, balance;
    }
    [Serializable] public class Clip {
        public string name, prefix;
        public int count;
        public double fps, duration;
        public Mark[] events;
    }
    [Serializable] public class Skin {
        public string name, folder;
    }
    [Serializable] public class Manifest {
        public string initial;
        public float width, height, pivotX, pivotY, scale;
        public Clip[] clips;
        public Skin[] skins;
    }
    public float pixelsPerUnit = 100f;
    public int cacheLimit = 12;
    public bool paused;
    public float speed = 1f;
    public event Action<Mark> Fired;
    public event Action<string> Failed, Finished;
    public Manifest Data { get; private set; }
    public int SkinIndex { get; private set; }
    public int FrameIndex { get; private set; }
    public double Elapsed { get; private set; }
    public bool Playing { get; private set; }
    public Clip Current { get; private set; }
    public int CachedCount { get { return cache.Count; } }

    const string Root = "ShadowDance/";
    readonly Dictionary<string, Sprite> cache = new Dictionary<string, Sprite>();
    readonly Queue<string> order = new Queue<string>();
    SpriteRenderer target;
    bool looping;
    int revision;

    void Awake() { Initialize(); }

    public bool Initialize() {
        if (Data != null) return true;
        target = GetComponent<SpriteRenderer>();
        TextAsset file = Resources.Load<TextAsset>(Root + "manifest");
        if (!file) return Failure(Root + "manifest.json");
        Data = JsonUtility.FromJson<Manifest>(file.text);
        if (Data == null || Data.skins == null || Data.skins.Length == 0 || Data.clips == null) {
            Data = null;
            return Failure("Invalid ShadowDance manifest");
        }
        return true;
    }

    void Start() {
        if (Current == null && Initialize()) Play(Data.initial);
    }

    public bool SelectSkin(string name) {
        if (!Initialize()) return false;
        int next = Array.FindIndex(Data.skins, s => s.name == name);
        if (next < 0) return false;
        SkinIndex = next;
        return Current == null || Draw(FrameIndex);
    }

    public bool Play(string name, bool loop = true) {
        if (!Initialize()) return false;
        var next = Array.Find(Data.clips, c => c.name == name);
        if (next == null) return false;
        revision++;
        Current = next;
        looping = loop;
        Playing = Current.duration > 0;
        Elapsed = 0;
        if (!Draw(0)) return false;
        Dispatch(-1, 0);
        return true;
    }

    public bool Seek(double seconds) {
        if (Current == null || double.IsNaN(seconds) || double.IsInfinity(seconds)) return false;
        revision++;
        Elapsed = Math.Min(Math.Max(0, seconds), Current.duration);
        Playing = Current.duration > 0 && (Elapsed < Current.duration || looping);
        return DrawTime();
    }

    void Dispatch(double from, double to) {
        if (Fired == null || Current.events == null) return;
        int token = revision;
        foreach (Mark mark in Current.events) {
            if (mark.time > from && mark.time <= to && Fired != null) Fired(mark);
            if (token != revision) return;
        }
    }

    void Update() {
        if (!paused && speed > 0) Advance(Time.deltaTime * speed);
    }

    public void Advance(double delta) {
        if (!Playing || delta <= 0 || double.IsNaN(delta) || double.IsInfinity(delta)) return;
        int token = revision;
        while (delta > 0) {
            double before = Elapsed;
            double left = Current.duration - before;
            bool ends = delta + Math.Min(1e-9, Current.duration * 1e-8) >= left;
            Elapsed = ends ? Current.duration : before + delta;
            delta = ends ? Math.Max(0, delta - left) : 0;
            Dispatch(before, Elapsed);
            if (token != revision) return;
            if (!ends) break;
            if (!looping) {
                Playing = false;
                if (Draw(Current.count - 1) && Finished != null) Finished(Current.name);
                return;
            }
            Elapsed = 0;
            Dispatch(-1, 0);
            if (token != revision) return;
        }
        DrawTime();
    }

    bool DrawTime() {
        int last = Current.count - 1;
        if (Elapsed >= Current.duration) return Draw(last);
        return Draw(Math.Max(0, Math.Min(last - 1, (int)(Elapsed * Current.fps + 1e-8))));
    }

    bool Failure(string path) {
        Playing = false;
        if (target) target.sprite = null;
        Debug.LogError("Invalid Shadow Dance asset " + path);
        if (Failed != null) Failed(path);
        return false;
    }

    bool Draw(int index) {
        string path = Root + Data.skins[SkinIndex].folder + Current.prefix + index;
        FrameIndex = index;
        Sprite sprite;
        if (!cache.TryGetValue(path, out sprite)) {
            Texture2D image = Resources.Load<Texture2D>(path);
            if (!image || image.width != Data.width || image.height != Data.height) return Failure(path);
            var pivot = new Vector2(Data.pivotX / Data.width, 1f - Data.pivotY / Data.height);
            sprite = Sprite.Create(image, new Rect(0, 0, image.width, image.height), pivot,
                pixelsPerUnit * Data.scale, 0, SpriteMeshType.FullRect);
            cache.Add(path, sprite);
            order.Enqueue(path);
        }
        target.sprite = sprite;
        while (cache.Count > Math.Max(1, cacheLimit)) {
            string old = order.Dequeue();
            if (old == path) { order.Enqueue(old); continue; }
            Release(cache[old]);
            cache.Remove(old);
        }
        return true;
    }

    static void Release(Sprite value) {
        if (Application.isPlaying) Destroy(value);
        else DestroyImmediate(value);
    }
    void OnDestroy() {
        foreach (var value in cache.Values) Release(value);
        cache.Clear();
        order.Clear();
    }
}
`
const verify = `using UnityEngine;
using UnityEditor;
using System;
using System.IO;

public static class ShadowDanceVerify {
    static void Check(bool ok,string why) { if (!ok) throw new Exception(why); }
    static int frames, events, renders;
    static void Setup() {
        foreach (string path in AssetDatabase.GetAllAssetPaths()) {
            if (!path.StartsWith("Assets/Resources/ShadowDance/") || !path.EndsWith(".png")) continue;
            var tex = (TextureImporter)AssetImporter.GetAtPath(path);
            tex.textureType=TextureImporterType.Default;
            tex.mipmapEnabled=false;
            tex.alphaIsTransparency=false;
            tex.maxTextureSize=8192;
            tex.npotScale=TextureImporterNPOTScale.None;
            tex.textureCompression=TextureImporterCompression.Uncompressed;
            tex.filterMode=FilterMode.Point;
            tex.SaveAndReimport();
        }
    }

    public static void Run() {
        Setup();
        var go=new GameObject("Verify");
        go.AddComponent<SpriteRenderer>();
        var p=go.AddComponent<ShadowDancePlayer>();
        Check(p.Initialize(),"Manifest");
        p.cacheLimit=3;
        p.Fired += mark => events++;
        foreach (var skin in p.Data.skins) {
            Check(p.SelectSkin(skin.name),"Skin "+skin.name);
            foreach (var c in p.Data.clips) {
                int start=events;
                int total=c.events==null ? 0 : c.events.Length;
                int zeros=c.events==null ? 0 : Array.FindAll(c.events,e=>e.time==0).Length;
                Check(p.Play(c.name,false),c.name);
                p.Advance(c.duration*.5);
                p.Advance(c.duration+1);
                Check(!p.Playing && p.FrameIndex==c.count-1 && events-start==total,"End "+c.name);
                start=events;
                Check(p.Play(c.name),c.name);
                p.Advance(c.duration*2);
                Check(p.FrameIndex==0 && events-start==(c.duration>0 ? total*2+zeros : total),"Loop "+c.name);
                start=events;
                for (int i=0;i<c.count;i++) {
                    Check(p.Seek(i/c.fps) && p.FrameIndex==i && p.CachedCount<=3,"Seek "+c.name+" "+i);
                    var s=go.GetComponent<SpriteRenderer>().sprite;
                    string source="Assets/Resources/ShadowDance/"+skin.folder+c.prefix+i+".png";
                    Check(AssetDatabase.GetAssetPath(s.texture)==source,"Texture "+source);
                    if (i==0 || i==c.count/2 || i==c.count-1) Capture(p,source);
                    frames++;
                }
                Check(events==start,"Silent seek");
            }
        }
        Debug.Log("SHADOW_DANCE_QA PASS frames="+frames+" events="+events+" captures="+renders);
        UnityEngine.Object.DestroyImmediate(go);
    }

    static void Capture(ShadowDancePlayer p,string source) {
        var cameraGo=new GameObject("Capture");
        Camera cam=cameraGo.AddComponent<Camera>();
        var d=p.Data;
        int w=(int)d.width,h=(int)d.height;
        float unit=p.pixelsPerUnit*d.scale;
        cam.enabled=false;
        cam.orthographic=true;
        cam.orthographicSize=h/(2f*unit);
        cam.transform.position=new Vector3((w*.5f-d.pivotX)/unit,(d.pivotY-h*.5f)/unit,-10);
        cam.clearFlags=CameraClearFlags.SolidColor;
        cam.backgroundColor=Color.black;
        var rt=RenderTexture.GetTemporary(w,h,16,RenderTextureFormat.ARGB32);
        var pixels=new Texture2D(w,h,TextureFormat.RGBA32,false);
        var raw=new Texture2D(2,2);
        var previous=RenderTexture.active;
        try {
            cam.targetTexture=rt;
            cam.aspect=(float)w/h;
            cam.Render();
            RenderTexture.active=rt;
            pixels.ReadPixels(new Rect(0,0,w,h),0,0);
            Check(raw.LoadImage(File.ReadAllBytes(source)),"PNG");
            Color32[] a=raw.GetPixels32(),b=pixels.GetPixels32();
            int wrong=0;
            for(int i=0;i<a.Length;i++) {
                if(a[i].a>250 && (Math.Abs(a[i].r-b[i].r)>8 || Math.Abs(a[i].g-b[i].g)>8 || Math.Abs(a[i].b-b[i].b)>8)) wrong++;
                if(a[i].a==0 && (b[i].r>8 || b[i].g>8 || b[i].b>8)) wrong++;
            }
            Check(wrong==0,"Camera "+source+" pixels "+wrong);
            renders++;
        } finally {
            RenderTexture.active=previous;
            cam.targetTexture=null;
            RenderTexture.ReleaseTemporary(rt);
            UnityEngine.Object.DestroyImmediate(pixels);
            UnityEngine.Object.DestroyImmediate(raw);
            UnityEngine.Object.DestroyImmediate(cameraGo);
        }
    }
}
`
const runner = `param([Parameter(Mandatory=$true)][string]$Unity)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Unity).Path
$project=Join-Path ([IO.Path]::GetTempPath()) ('ShadowDanceQA-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($project) | Out-Null
Write-Output $project
function Invoke-ShadowDanceUnity([string]$Task,[string]$LogName) {
    $log=Join-Path $project $LogName
    $argsLine='-batchmode -quit '+$Task+' -logFile "'+$log+'"'
    $proc=Start-Process -FilePath $exe -WindowStyle Hidden -ArgumentList $argsLine -Wait -PassThru
    if ($proc.ExitCode -ne 0) {throw "Unity failed. Inspect $log"}
}
Invoke-ShadowDanceUnity ('-createProject "'+$project+'"') 'create.log'
$assets=Join-Path $project 'Assets'
[IO.Directory]::CreateDirectory((Join-Path $assets 'Editor')) | Out-Null
$dest=Join-Path $assets 'Resources/ShadowDance'
[IO.Directory]::CreateDirectory($dest) | Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/Unity/ShadowDancePlayer.cs" -Destination $assets
Copy-Item -LiteralPath "$PSScriptRoot/Unity/Editor/ShadowDanceVerify.cs" -Destination "$assets/Editor"
Copy-Item -LiteralPath "$PSScriptRoot/Unity/manifest.json" -Destination $dest
$manifest=Get-Content "$PSScriptRoot/Unity/manifest.json" -Encoding utf8 -Raw | ConvertFrom-Json
foreach ($skin in $manifest.skins) {
    if ($skin.folder -notmatch '^(skin-[0-9]+/)?$'){throw 'Invalid folder'}
    $target=Join-Path $dest $skin.folder
    [IO.Directory]::CreateDirectory($target) | Out-Null
    $source=Join-Path $PSScriptRoot ($skin.folder+'Resources/ShadowDance')
    Get-ChildItem -LiteralPath $source -Directory -Filter 'clip*' | ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse}
}
Invoke-ShadowDanceUnity ('-projectPath "'+$project+'" -executeMethod ShadowDanceVerify.Run') 'verify.log'
$result=Select-String -LiteralPath "$project/verify.log" -SimpleMatch "SHADOW_DANCE_QA PASS"
if (!$result) {throw "Result missing. Inspect $project/verify.log"}
Write-Output $result.Line
`
