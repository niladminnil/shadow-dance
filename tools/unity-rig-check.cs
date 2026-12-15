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
    static void Main(string[] args) {
        var json=new JavaScriptSerializer {MaxJsonLength=Int32.MaxValue};
        var rig=json.Deserialize<Rig>(File.ReadAllText(args[0]));
        var motion=new Motion(rig);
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
                            WriteValues(output,surface.xy);
                        }
                        output.WriteLine();
                    }
                }
            }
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
