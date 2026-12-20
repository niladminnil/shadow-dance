import {transitionData,transitionSource} from './unity-godot-transitions.js'
import {pathData,pathSource} from './unity-rig-path.js'
import {sliderData,sliderSource} from './unity-godot-slider.js'
import {fxMotion} from './unity-rig-fx.js'
import {physicsSource} from './unity-rig-physics.js'
import {transformData,transformSource} from './unity-rig-transform.js'
import {ikSource} from './unity-rig-ik.js'
import {clippingSource} from './unity-rig-clipping.js'

export const motionSource = String.raw`// Standalone C# solver. Unity deserializes the same data as the offline verifier.
using System;
using System.Collections.Generic;
namespace ShadowDance.RigRuntime {
    [Serializable] public class Rig {
        public int schema, textureCount;
        public bool hasDark, hasMasks, modern;
        public IK[] ik;
        public Follow[] follows;
        public Slider[] sliders;
        public PathSpec[] paths;
        public ControlInput[] inputs;
        public Transition[] transitions;
        public int[] stack;
        public Body[] physics;
        public string initialClip, initialSkin;
        public Bone[] bones;
        public int[] topology;
        public Slot[] slots;
        public double[] setup;
        public Skin[] skins;
        public Art[] art;
        public Clip[] clips;
        public FxProgram[] fx;
    }
${transitionData}
${pathData}
${sliderData}
    [Serializable] public class Bone { public string name; public int parent; }
    [Serializable] public class Slot { public string name, attachment, blend; }
    [Serializable] public class Skin { public string name; public int[] items; }
    [Serializable] public class Art {
        public string name;
        public int slot, texture;
        public bool pma,mask,inverse;
        public int endSlot;
        public int[] counts, joints, triangles, frames;
        public int setupFrame;
        public double[] bind, uv, tint;
    }
${transformData}
    [Serializable] public class Body {
        public string name,scaleY;
        public bool scoped;
        public bool[] enabled;
        public int bone,channel;
        public double length,unit,step,massInverse,limit,x,y,rotate,shearX,scaleX;
    }
    [Serializable] public class Reset { public int index; public double time; }
    [Serializable] public class IK {
        public string name;
        public int root,child,target,channel;
        public double length;
        public bool uniform,volume;
        public IkFlags setup;
    }
    [Serializable] public class IkFlags {
        public int index;
        public double time;
        public bool bendPositive,compress,stretch;
    }
    [Serializable] public class Clip {
        public IkFlags[] ikFlags;
        public Reset[] resets;
        public string name;
        public double duration;
        public Track[] tracks;
        public Switch[] switches;
        public Order[] orders;
        public Deform[] deforms;
        public Sequence[] sequences;
        public Mark[] events;
        public Correction[] corrections;
    }
    [Serializable] public class Track { public int index; public Key[] keys; }
    [Serializable] public class Key {
        public double time, value;
        public int mode;
        public double[] handles;
    }
    [Serializable] public class Switch { public double time; public int slot; public string name; }
    [Serializable] public class Order { public double time; public int[] slots; }
    [Serializable] public class Deform { public int art; public Warp[] keys; }
    [Serializable] public class Warp {
        public double time;
        public int offset;
        public double[] values;
        public Key curve;
    }
    [Serializable] public class Mark {
        public double time, floatValue, volume, balance;
        public int intValue;
        public string name, stringValue, audio;
    }
    [Serializable] public class Sequence { public int art; public Frame[] keys; }
    [Serializable] public class Frame { public double time, delay; public int index; public string mode; }
    [Serializable] public class Correction {
        public int skin, bone;
        public double[] values;
    }
    public struct Matrix {
        public double a,b,c,d,x,y;
        public Matrix Child(Matrix m) {
            return new Matrix {
                a=a*m.a+b*m.c, b=a*m.b+b*m.d, c=c*m.a+d*m.c, d=c*m.b+d*m.d,
                x=x+a*m.x+b*m.y, y=y+c*m.x+d*m.y
            };
        }
    }
${fxMotion}
${clippingSource}
    public class Surface {
        public bool clipped;
        public List<ClipVertex> triangles;
        public int art = -1;
        public double[] xy = new double[0];
        public readonly double[] color = new double[4], dark = new double[3];
    }

    public sealed class Motion {
        public readonly Rig rig;
        public readonly Matrix[] world;
        public readonly Surface[] surfaces;
        public readonly int[] order;
        public event Action<Mark> OnEvent;
        public Clip Current {get; private set;}
        public double Time {get; private set;}
        public int SkinIndex {get; private set;}
        public bool Loop {get; private set;}
        public bool Finished {get {return !Loop && Time >= Current.duration;}}
        readonly Clipping clipping;
        readonly double[] local;
        readonly int[] first,limit;
        readonly IkFlags[] flags;
        readonly Spring[] springs;
        readonly SpringGroup[] groups;
        readonly string[] attachments;
        readonly Dictionary<string,int>[] choices;
        readonly Dictionary<string,int> boneIndices = new Dictionary<string,int>();
        readonly double[] pose, previous, corrections, previousCorrections, offsets;
        readonly Deform[] deforms;
        readonly Sequence[] sequences;
        bool start;
        double fade, elapsed;
        int revision;

        public Motion(Rig data) {
            if (data==null || (data.schema<1 || data.schema>4)) throw new ArgumentException("Unsupported ShadowDance rig");
            rig=data;
            if (rig.transitions!=null && rig.transitions.Length>0) held=new double[rig.transitions.Length];
            if (rig.paths!=null && rig.paths.Length>0) {
                int maximum=0;
                foreach (var path in rig.paths) maximum=Math.Max(maximum,path.curves);
                pathWork=new PathWork(maximum);
            }
            if (rig.hasMasks) clipping=new Clipping();
            int n=data.bones.Length, count=data.slots.Length;
            for (int i=0;i<n;i++) boneIndices.Add(data.bones[i].name,i);
            world=new Matrix[n];
            offsets=new double[n*3];
            if (rig.physics!=null && rig.physics.Length>0) {
                springs=Array.ConvertAll(rig.physics,b=>new Spring(b));
                var clocks=new Dictionary<double,SpringGroup>();
                for (int i=0;i<springs.Length;i++) {
                    var dt=springs[i].body.step;
                    if (!clocks.ContainsKey(dt)) clocks.Add(dt,new SpringGroup());
                    clocks[dt].members.Add(i);
                }
                groups=new SpringGroup[clocks.Count];
                clocks.Values.CopyTo(groups,0);
            }
            if (rig.schema>=3 || springs!=null || rig.ik!=null && rig.ik.Length>0) {
                local=new double[n*7];
                first=new int[n]; limit=new int[n];
                flags=new IkFlags[rig.ik==null?0:rig.ik.Length];
                for (int i=n-1;i>=0;i--) {
                    int j=rig.topology[i], parent=rig.bones[j].parent;
                    first[j]=i;
                    limit[j]=Math.Max(i+1,limit[j]);
                    if (parent>=0) limit[parent]=Math.Max(limit[parent],limit[j]);
                }
            }
            pose=new double[data.setup.Length]; previous=new double[pose.Length];
            corrections=new double[n*6]; previousCorrections=new double[n*6];
            surfaces=new Surface[count]; order=new int[count]; attachments=new string[count];
            deforms=new Deform[data.art.Length];
            sequences=new Sequence[data.art.Length];
            choices=new Dictionary<string,int>[count];
            for (int i=0;i<count;i++) { surfaces[i]=new Surface(); choices[i]=new Dictionary<string,int>(); }
            SelectSkin(data.initialSkin);
            Play(data.initialClip,true,0);
        }
        public Matrix GetWorld(string name) { return world[boneIndices[name]]; }
        // Local translation in rig units, followed by a rotation in degrees around the joint.
        public void SetBone(string name,double dx,double dy,double degrees) {
            int i=boneIndices[name]*3;
            inputsChanged=true;
            offsets[i]=dx; offsets[i+1]=dy; offsets[i+2]=degrees;
            Evaluate();
        }
        public void ClearBones() { inputsChanged=true; Array.Clear(offsets,0,offsets.Length); Evaluate(); }
        public void SelectSkin(string name) {
            int index=Array.FindIndex(rig.skins,s=>s.name==name);
            if (index<0) throw new ArgumentException("Unknown skin: "+name);
            ResetPhysics();
            SkinIndex=index;
            if (springs!=null) foreach (var spring in springs)
                spring.active=!spring.body.scoped || spring.body.enabled[index];
            foreach (var map in choices) map.Clear();
            foreach (int id in rig.skins[index].items) {
                Art item=rig.art[id];
                choices[item.slot][item.name]=id;
            }
            if (Current!=null) Evaluate();
        }
        public void Play(string name,bool loop=true,double fadeSeconds=0) {
            Clip clip=Array.Find(rig.clips,c=>c.name==name);
            if (clip==null) throw new ArgumentException("Unknown clip: "+name);
            fade=Current!=null && fadeSeconds>0 ? fadeSeconds : 0;
            if (fade>0) {
                Array.Copy(pose,previous,pose.Length);
                Array.Copy(corrections,previousCorrections,corrections.Length);
            }
            ResetPhysics();
            ClearHolds();
            Current=clip; Loop=loop; Time=elapsed=0; start=true; revision++;
            Array.Clear(deforms,0,deforms.Length);
            foreach (var d in clip.deforms) deforms[d.art]=d;
            Array.Clear(sequences,0,sequences.Length);
            // Early schema-1 exports predate sequence timelines.
            if (clip.sequences!=null) foreach (var sequence in clip.sequences) sequences[sequence.art]=sequence;
            Evaluate();
        }
        public void Seek(double seconds) {
            if (Double.IsInfinity(seconds) || Double.IsNaN(seconds)) throw new ArgumentOutOfRangeException("seconds");
            Time=Math.Max(0,Math.Min(seconds,Current.duration));
            fade=0; start=false; revision++;
            elapsed=Time; ClearHolds();
            if (inputsChanged) ResetPhysics();
            Evaluate();
        }
        // Trigger the open-left, closed-right interval, including zero on entry.
        // A Play/Seek from inside a callback must take precedence over our remaining delta.
        public void Advance(double seconds) {
            if (seconds==0) {CheckTransitions(0); return;}
            if (!(seconds>0) || Double.IsInfinity(seconds)) return;
            double dt=seconds;
            int id=++revision;
            double end=Current.duration;
            if (Loop && end>0 && Time+seconds>=end) ResetPhysics();
            elapsed+=seconds;
            if (end>0 && Loop && (OnEvent==null || Current.events.Length==0)) {
                Time=(Time+seconds)%end;
                start=false;
            } else {
                do {
                    double next=Math.Min(end,Time+seconds);
                    if (end-next<1e-10) next=end;
                    if (OnEvent!=null) foreach (var e in Current.events) {
                        if ((e.time>Time+1e-10 || (start && e.time<=1e-10)) && e.time<=next+1e-10) {
                            var callback=OnEvent;
                            if (callback!=null) callback(e);
                            if (id!=revision) return;
                        }
                    }
                    start=false;
                    double remainder=seconds-(next-Time);
                    if (Time==0 && next>0 && remainder==seconds) throw new ArgumentOutOfRangeException("seconds");
                    Time=next;
                    if (Time<end || !Loop || end<=0) break;
                    Time=0; start=true;
                    if (remainder<=1e-10) {
                        if (OnEvent!=null) foreach (var e in Current.events) if (e.time==0) {
                            var callback=OnEvent;
                            if (callback!=null) callback(e);
                            if (id!=revision) return;
                        }
                        start=false; break;
                    }
                    seconds=remainder;
                } while (seconds>0);
            }
            Evaluate();
            CheckTransitions(dt);
        }
${transitionSource}

        static double Lerp(double a,double b,double t) { return a+(b-a)*t; }
        static double Cubic(double t,double p,double a,double b,double q) {
            double u=1-t;
            return u*u*u*p+3*u*u*t*a+3*u*t*t*b+t*t*t*q;
        }
        static double Sample(Key k,double end,double value,double time) {
            if (time<=k.time || k.mode==1 || end<=k.time) return k.value;
            if (k.mode==2 || time>=end) return value;
            if (k.mode==0) return Lerp(k.value,value,(time-k.time)/(end-k.time));
            var h=k.handles;
            if (k.mode==4) {
                double lo=0, hi=1;
                for (int i=0;i<24;i++) {
                    double t=(lo+hi)/2;
                    if (Cubic(t,k.time,h[0],h[2],end)<time) lo=t;
                    else hi=t;
                }
                return Cubic((lo+hi)/2,k.value,h[1],h[3],value);
            }
            double x=k.time,y=k.value;
            for (int i=1;i<=10;i++) {
                double t=i*.1;
                double nx=Cubic(t,k.time,h[0],h[2],end), ny=Cubic(t,k.value,h[1],h[3],value);
                if (nx>=time && nx>x) return Lerp(y,ny,(time-x)/(nx-x));
                x=nx; y=ny;
            }
            return value;
        }
        static int Locate(Key[] keys,double time) {
            int lo=0,hi=keys.Length;
            while (lo<hi) {
                int mid=(lo+hi)/2;
                double t=keys[mid].time;
                if (t<=time || (float)t==time) lo=mid+1;
                else hi=mid;
            }
            return lo-1;
        }
${pathSource}
${sliderSource}
        void Kinematics(double Time) {
            Array.Copy(rig.setup,pose,pose.Length);
            foreach (var track in Current.tracks) {
                var keys=track.keys;
                int i=Locate(keys,Time);
                if (i<0) continue;
                pose[track.index]=i+1<keys.Length ? Sample(keys[i],keys[i+1].time,keys[i+1].value,Time) : keys[i].value;
            }
            Array.Clear(corrections,0,corrections.Length);
            foreach (var c in Current.corrections) {
                if (c.skin>=0 && c.skin!=SkinIndex) continue;
                int last=c.values.Length/6-1;
                double t=last==0 ? 0 : Math.Min(last,Time*last/Current.duration);
                int i=(int)t, j=Math.Min(i+1,last);
                for (int k=0;k<6;k++) corrections[c.bone*6+k]=Lerp(c.values[6*i+k],c.values[6*j+k],t-i);
            }
            if (fade>elapsed) {
                double amount=elapsed/fade;
                for (int i=0;i<pose.Length;i++) {
                    double delta=pose[i]-previous[i];
                    if (i<world.Length*7 && (i%7==2 || i%7>=5)) delta-=360*Math.Floor((delta+180)/360);
                    pose[i]=previous[i]+amount*delta;
                }
                for (int i=0;i<corrections.Length;i++) corrections[i]=Lerp(previousCorrections[i],corrections[i],amount);
            }
            if (local!=null) {
                Array.Copy(pose,local,local.Length);
                for (int i=0;i<world.Length;i++) {
                    local[i*7]+=offsets[i*3]; local[i*7+1]+=offsets[i*3+1]; local[i*7+2]+=offsets[i*3+2];
                }
                foreach (int j in rig.topology) Compose(j);
                for (int i=0;i<flags.Length;i++) flags[i]=rig.ik[i].setup;
                foreach (var key in Current.ikFlags) {
                    if (key.time>Time && (float)key.time!=Time) break;
                    flags[key.index]=key;
                }
                if (rig.schema>=3) {
                    int firstPath=flags.Length+(rig.sliders==null?0:rig.sliders.Length);
                    foreach (int index in rig.stack) {
                        if (index>=firstPath) SolvePath(rig.paths[index-firstPath]);
                        else if (index>=flags.Length) SolveSlider(rig.sliders[index-flags.Length]);
                        else if (index>=0) SolveIK(rig.ik[index],flags[index]);
                        else FollowTarget(rig.follows[~index]);
                    }
                } else for (int i=0;i<flags.Length;i++) SolveIK(rig.ik[i],flags[i]);
            } else foreach (int j in rig.topology) {
                int p=j*7, k=j*6, o=j*3;
                const double rad=Math.PI/180;
                double angle=(pose[p+2]+pose[p+5])*rad;
                double yAxis=(pose[p+2]+pose[p+6]+90)*rad;
                Matrix m=new Matrix {
                    a=Math.Cos(angle)*pose[p+3]+corrections[k], b=Math.Cos(yAxis)*pose[p+4]+corrections[k+1],
                    c=Math.Sin(angle)*pose[p+3]+corrections[k+2], d=Math.Sin(yAxis)*pose[p+4]+corrections[k+3],
                    x=pose[p]+corrections[k+4]+offsets[o], y=pose[p+1]+corrections[k+5]+offsets[o+1]
                };
                if (offsets[o+2]!=0) {
                    double co=Math.Cos(offsets[o+2]*rad), si=Math.Sin(offsets[o+2]*rad);
                    m=new Matrix {a=co,b=-si,c=si,d=co}.Child(m);
                    m.x=pose[p]+corrections[k+4]+offsets[o]; m.y=pose[p+1]+corrections[k+5]+offsets[o+1];
                }
                int parent=rig.bones[j].parent;
                world[j]=parent<0 ? m : world[parent].Child(m);
            }
        }
${physicsSource}
        void Evaluate() {
            if (groups!=null) foreach (var group in groups) group.Advance(this);
            Kinematics(Time);
            if (springs!=null) foreach (var spring in springs) if (spring.active) spring.Apply(this);
            for (int i=0;i<surfaces.Length;i++) { order[i]=i; attachments[i]=rig.slots[i].attachment; }
            foreach (var key in Current.orders) { if (key.time>Time && (float)key.time!=Time) break; Array.Copy(key.slots,order,order.Length); }
            foreach (var key in Current.switches) { if (key.time>Time && (float)key.time!=Time) break; attachments[key.slot]=key.name; }
            for (int i=0;i<surfaces.Length;i++) {
                int art;
                if (String.IsNullOrEmpty(attachments[i]) || !choices[i].TryGetValue(attachments[i],out art)) surfaces[i].art=-1;
                else {
                    var frames=rig.art[art].frames;
                    if (frames!=null && frames.Length>0) art=frames[FrameAt(art,frames.Length)];
                    if (art<0) surfaces[i].art=-1;
                    else SkinMesh(i,art);
                }
            }
            if (clipping!=null) clipping.Apply(rig,surfaces,order);
        }
        void Compose(int j) {
            int p=j*7, parent=rig.bones[j].parent;
            double x=(local[p+2]+local[p+5])*Rad, y=(local[p+2]+local[p+6]+90)*Rad;
            Matrix m=new Matrix {
                a=Math.Cos(x)*local[p+3], b=Math.Cos(y)*local[p+4],
                c=Math.Sin(x)*local[p+3], d=Math.Sin(y)*local[p+4],
                x=local[p], y=local[p+1]
            };
            world[j]=parent<0 ? m : world[parent].Child(m);
        }
${ikSource}
${transformSource}
        int FrameAt(int id,int length) {
            Frame key=null;
            if (sequences[id]!=null) foreach (var item in sequences[id].keys) {
                if (item.time>Time && (float)item.time!=Time) break;
                key=item;
            }
            int index=key==null ? rig.art[id].setupFrame : key.index;
            string mode=key==null ? "hold" : key.mode;
            int step=key!=null && key.delay>0 ? (int)Math.Floor((Time-key.time)/key.delay+1e-6) : 0;
            int period=length*2-2;
            switch (mode) {
                case "loop": case "loopreverse":
                    index=((index+step)%length+length)%length;
                    break;
                case "pingpong": case "pingpongreverse":
                    index=((index+step)%period+period)%period;
                    if (index>=length) index=period-index;
                    break;
                case "once": case "oncereverse":
                    index+=step;
                    break;
            }
            index=Math.Max(0,Math.Min(length-1,index));
            return mode=="loopreverse" || mode=="oncereverse" || mode=="pingpongreverse" ? length-1-index : index;
        }
        static double Delta(Warp key,int i) {
            if (key==null) return 0;
            i-=key.offset;
            return i>=0 && i<key.values.Length ? key.values[i] : 0;
        }
        void SkinMesh(int slot,int id) {
            Art a=rig.art[id];
            Surface s=surfaces[slot];
            s.art=id;
            if (s.xy.Length!=a.counts.Length*2) s.xy=new double[a.counts.Length*2];
            for (int i=0;i<4;i++) s.color[i]=a.tint[i]*pose[world.Length*7+slot*4+i];
            if (rig.hasDark) Array.Copy(pose,world.Length*7+surfaces.Length*4+slot*3,s.dark,0,3);
            var deform=deforms[id];
            Warp from=null,to=null;
            double alpha=0;
            if (deform!=null) {
                foreach (var w in deform.keys) {
                    if (w.time>Time && (float)w.time!=Time) { to=w; break; }
                    from=w;
                }
                if (from!=null && to!=null && to.time>from.time)
                    alpha=Sample(from.curve,1,1,(Time-from.time)/(to.time-from.time));
            }
            int n=0;
            for (int i=0;i<a.counts.Length;i++) {
                double x=0,y=0;
                for (int j=0;j<a.counts[i];j++,n++) {
                    Matrix b=world[a.joints[n]];
                    double lx=a.bind[n*3],ly=a.bind[n*3+1],weight=a.bind[n*3+2];
                    if (from!=null) {
                        lx+=Lerp(Delta(from,n*2),Delta(to,n*2),alpha);
                        ly+=Lerp(Delta(from,n*2+1),Delta(to,n*2+1),alpha);
                    }
                    x+=(b.a*lx+b.b*ly+b.x)*weight;
                    y+=(b.c*lx+b.d*ly+b.y)*weight;
                }
                s.xy[i*2]=x; s.xy[i*2+1]=y;
            }
        }
    }
}
`
