using System;
using System.IO;
using System.Globalization;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;

// Compiled against .NET Framework only. Numeric reference comes from the editor, not this solver.
static class UnityRigCheck {
    static void Check(bool valid,string what) { if (!valid) throw new Exception(what); }
    static void Near(double actual,double expected,string what) {Check(Math.Abs(actual-expected)<1e-7,what);}
    static void WriteValues(TextWriter w,params double[] values) {
        foreach (double x in values) {w.Write(x.ToString("R",CultureInfo.InvariantCulture));w.Write(" ");}
    }
    static void Area(Surface s,double expected) {
        Check(s.art>=0 && s.clipped && s.triangles.Count%3==0,"clipped surface");
        double area=0;
        for (int i=0;i<s.triangles.Count;i+=3) {
            ClipVertex a=s.triangles[i],b=s.triangles[i+1],c=s.triangles[i+2];
            area+=Math.Abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/2;
        }
        foreach (var p in s.triangles) {
            Near(p.x,p.u*10,"clipped U"); Near(p.y,p.v*10,"clipped V");
        }
        Near(area,expected,"clipped area "+area+" expected "+expected);
    }
    static void CheckClipping(Motion m) {
        var s=m.surfaces;
        for (int round=0;round<3;round++) {
            m.Seek(0);
            Check(s[0].art<0 && s[1].art<0,"masks invisible");
            Area(s[2],56); Area(s[3],80); Check(!s[4].clipped,"inclusive end");
            m.SetBone("tool",100,0,0);
            Area(s[2],0); Area(s[3],80);
            m.ClearBones();
            m.Seek(.25);
            Area(s[2],58);
            m.Seek(.5);
            Area(s[2],80); Check(!s[3].clipped,"attachment switch");
            m.Seek(1);
            Area(s[4],84); Area(s[2],84); Check(!s[3].clipped,"draw order");
        }
        Console.WriteLine("PASS concave + inverse masks, FFD, weighted control, UV, order and end slots");
    }
    static void Main(string[] args) {
        try { Run(args); }
        catch (Exception ex) { Console.Error.WriteLine(ex.Message); Environment.ExitCode=1; }
    }
    static void Run(string[] args) {
        var json=new JavaScriptSerializer {MaxJsonLength=Int32.MaxValue};
        var rig=json.Deserialize<Rig>(File.ReadAllText(args[0]));
        var motion=new Motion(rig);
        if (args[1]=="clipping") {CheckClipping(motion);return;}
        if (args[1]=="combined") {
            int crops=0,dark=0;
            foreach (var skin in rig.skins) {
                motion.SelectSkin(skin.name);
                for (int i=0;i<=4;i++) {
                    motion.Seek(motion.Current.duration*i/4);
                    foreach (var surface in motion.surfaces) {
                        if (surface.art<0) continue;
                        if (surface.clipped && surface.triangles.Count>0) crops++;
                        if (surface.dark[0]!=0) dark++;
                    }
                }
            }
            Check(crops>0 && dark>0,"live QA coverage");
            Console.WriteLine("PASS live QA poses=15 clipped="+crops+" dark="+dark);
            return;
        }
        using (var output=File.CreateText(args[1])) {
            foreach (var skin in rig.skins) {
                motion.SelectSkin(skin.name);
                foreach (var clip in rig.clips) {
                    motion.Play(clip.name,false);
                    int steps=(int)Math.Ceiling(clip.duration*60);
                    for (int i=0;i<=steps;i++) {
                        motion.Seek(steps==0 ? 0 : clip.duration*i/steps);
                        foreach (var m in motion.world) WriteValues(output,m.a,m.b,m.c,m.d,m.x,m.y);
                        foreach (int slot in motion.order) WriteValues(output,slot);
                        foreach (var surface in motion.surfaces) {
                            WriteValues(output,surface.art);
                            if (surface.art<0) continue;
                            WriteValues(output,surface.color);
                            if (rig.hasDark) WriteValues(output,surface.dark);
                            WriteValues(output,surface.xy);
                        }
                        output.WriteLine();
                    }
                }
            }
        }
        if (args.Length>2 && args[2]=="physics") {
            motion.Seek(.333);
            var beforeSpring=motion.GetWorld("ribbon");
            motion.Advance(.4);
            motion.Seek(.333);
            Near(motion.GetWorld("ribbon").a,beforeSpring.a,"backward seek");
            motion.Advance(.1);
            var expected=motion.GetWorld("ribbon");
            motion.Seek(.333);
            motion.SetBone("root",20,0,0);
            motion.Advance(.1);
            Check(Math.Abs(motion.GetWorld("ribbon").x-expected.x-20)>.01,"inertia after live control");
            motion.ClearBones();
            motion.ResetPhysics();
            motion.Seek(.433);
            Near(motion.GetWorld("ribbon").x,expected.x,"replay after reset");
            motion.Play("walk",true);
            motion.Advance(.333);
            Near(motion.GetWorld("ribbon").a,beforeSpring.a,"single advance");
            motion.Advance(motion.Current.duration);
            Near(motion.GetWorld("ribbon").a,beforeSpring.a,"loop reset");
            Console.WriteLine("PASS physics target movement, reset, backward seek and loop");
        }
        if (args.Length>2 && args[2]=="ik") {
            motion.Seek(.437);
            Matrix head=motion.GetWorld("head"), arm=motion.GetWorld("near-upper-arm");
            motion.SetBone("near-hand",70,20,0);
            Check(Math.Abs(motion.GetWorld("head").a-head.a)>.01,"IK target movement");
            motion.ClearBones();
            Near(motion.GetWorld("head").a,head.a,"IK target restore");
            motion.SetBone("pelvis",40,-20,0);
            // Move the target relative to the upper arm, not just its shared parent.
            motion.SetBone("torso",-40,20,0);
            Check(Math.Abs(motion.GetWorld("near-upper-arm").a-arm.a)>.001,"two-bone IK target movement");
            motion.ClearBones();
            Near(motion.GetWorld("near-upper-arm").a,arm.a,"two-bone restore");
            Console.WriteLine("PASS live target movement at non-grid time");
        }
        if (args.Length>2 && args[2]=="transform") {
            motion.Seek(.457);
            Matrix prev=motion.GetWorld("parcel");
            motion.SetBone("satchel",17,8,19);
            Check(Math.Abs(motion.GetWorld("parcel").x-prev.x)>.001,"transform target movement");
            motion.ClearBones();
            Near(motion.GetWorld("parcel").x,prev.x,"transform restore");
            Console.WriteLine("PASS transform target movement at non-grid time");
        }
        if (args.Length>2) return;
        string events="";
        motion.OnEvent+=e=>events+=e.stringValue+"|";
        motion.Play("walk",true);
        motion.Seek(.5);
        motion.Seek(0);
        Check(events=="","silent seek");
        motion.Advance(2.7);
        Check(events=="left|right|left|right|left|","multiple loops "+events);
        motion.Advance(.01);
        Check(events=="left|right|left|right|left|","duplicate event "+events);
        motion.Play("walk",false);
        motion.Advance(2);
        motion.Advance(1);
        Check(motion.Finished && events.EndsWith("left|right|"),"one-shot");
        motion.Play("walk");
        Near(motion.GetWorld("root").x,-32,"setup");
        motion.Play("idle",true,.4);
        Near(motion.GetWorld("root").x,-32,"fade source");
        motion.Advance(.2);
        Near(motion.GetWorld("root").x,-16,"fade midpoint");
        motion.Advance(.2);
        Near(motion.GetWorld("root").x,0,"fade finish");
        var before=motion.GetWorld("head");
        motion.SetBone("root",4,-2,0);
        Near(motion.GetWorld("head").x,before.x+4,"translation");
        motion.SetBone("root",0,0,90);
        Near(motion.GetWorld("head").x,-before.y,"rotation");
        motion.ClearBones();
        Near(motion.GetWorld("head").x,before.x,"clear");
        motion.Play("walk");
        motion.OnEvent+=e=>motion.Play("wave",false);
        motion.Advance(3);
        Check(motion.Current.name=="wave" && motion.Time==0,"callback action");
        motion.Current.events=new [] {new Mark {time=0,stringValue="A"},new Mark {time=motion.Current.duration,stringValue="B"}};
        var loop=new Motion(rig);
        string boundary="";
        loop.OnEvent+=e=>boundary+=e.stringValue;
        loop.Play("wave");
        loop.Advance(loop.Current.duration*2);
        loop.Advance(.001);
        Check(boundary=="ABABA","boundary "+boundary);
        Console.WriteLine("PASS seek, loops, boundaries, once, fade, control, callback");
    }
}
