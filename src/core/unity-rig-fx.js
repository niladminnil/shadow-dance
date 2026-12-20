export const fxMotion=String.raw`
    [Serializable] public class FxPath { public double[] values; }
    [Serializable] public class FxProgram {
        public string clip;
        public int bone,textureId,historyId;
        public bool original,repeatU;
        public double uvRepeat,uvSpeed;
        public bool instant,spark,behind,add,ribbon,detached,soft;
        public double originX,originY,start,stop,life,fade,wind,gravity,drag,sway,duration,taper,trailOpacity;
        public double noise,omega;
        public double[] burst,stream,colors,outline,width,opacity,lifeAlpha,lifeSize,lifeSpeed,lifeSpin,tint;
        public FxPath[] history;
    }
    public struct FxVertex {
        public double x,y,r,g,b,a,u,v;
    }
    // The same geometry builder is exercised by the offline .NET tests.
    public sealed class FxBatch {
        public readonly List<FxVertex> vertices=new List<FxVertex>();
        public readonly List<int> indices=new List<int>();
        public int count,segments;
        readonly List<FxVertex> centers=new List<FxVertex>();
        readonly List<double> widths=new List<double>();
        FxProgram f;
        Matrix pose;
        double[] history;
        double alpha,time;
        int budget;
        static double Mix(double a,double b,double t) {return a+(b-a)*t;}
        static double Value(double[] keys,double t) {
            if (t<=keys[0]) return keys[1];
            for (int i=2;i<keys.Length;i+=2) if (t<=keys[i])
                return Mix(keys[i-1],keys[i+1],(t-keys[i-2])/(keys[i]-keys[i-2]));
            return keys[keys.Length-1];
        }
        FxVertex multiplier;
        static FxVertex ColorAt(double[] c,double t) {
            int i=0;
            while (i+4<c.Length && t>c[i+4]) i+=4;
            int j=Math.Min(i+4,c.Length-4);
            double w=i==j?0:Math.Max(0,(t-c[i])/(c[j]-c[i]));
            return new FxVertex {r=Mix(c[i+1],c[j+1],w),g=Mix(c[i+2],c[j+2],w),b=Mix(c[i+3],c[j+3],w)};
        }
        FxVertex Tint(double t,double a) {
            var p=ColorAt(f.colors,t);
            p.r*=multiplier.r;p.g*=multiplier.g;p.b*=multiplier.b;p.a=a;
            return p;
        }
        static double Travel(double[] keys,double age,double life,double drag) {
            double result=0,start=0,v=keys[1];
            for(int i=0;i<=keys.Length && start<age;i+=2) {
                double end=i<keys.Length?keys[i]*life:life,b=i<keys.Length?keys[i+1]:v;
                if (end>start) {
                    double dt=Math.Min(end,age)-start,change=(b-v)*dt/(end-start),x=dt*drag;
                    double e0=x<1e-4?1-x*.5+x*x/6-x*x*x/24:(1-Math.Exp(-x))/x;
                    double e1=x<1e-4?.5-x/3+x*x/8-x*x*x/30:(e0-Math.Exp(-x))/x;
                    result+=Math.Exp(-drag*start)*dt*(v*e0+change*e1);
                }
                v=b;start=end;
            }
            return result;
        }
        double Drift(double phase,double age) {
            double w=f.omega;
            return f.noise*(Math.Sin(phase)+w*age*Math.Cos(phase)-Math.Sin(phase+w*age))/(w*w);
        }
        Matrix Past(int tick) {
            int i=Math.Min(tick*6,history.Length-6);
            return new Matrix {x=history[i],y=history[i+1],a=history[i+2],b=history[i+3],c=history[i+4],d=history[i+5]};
        }
        void Triangle(int a,int b,int c) { indices.Add(a);indices.Add(b);indices.Add(c); }
        void Spawn(double[] data,int i) {
            double age=Math.Max(0,time-data[i]);
            if (age>f.life+1e-8 || data[i]>time+1e-8) return;
            budget--;
            if (age>=data[i+1]) return;
            double t=age/data[i+1],size=Mix(data[i+7],data[i+8],t);
            double a=alpha*Math.Min(1,Math.Min(f.instant?1:t/.095,f.fade>0?(1-t)/f.fade:1));
            size*=Value(f.lifeSize,t);a*=Value(f.lifeAlpha,t);
            if (size<=.001 || a<=.0001) return;
            var m=f.detached?Past((int)data[i+11]):pose;
            double dt=Travel(f.lifeSpeed,age,data[i+1],f.drag),phase=data[i+6];
            double u=data[i+2]+data[i+4]*dt+f.sway*(Math.Sin(age*4+phase)-Math.Sin(phase));
            double v=data[i+3]+data[i+5]*dt;
            double x=m.x+m.a*u+m.b*v+.5*f.wind*age*age, y=m.y+m.c*u+m.d*v+.5*f.gravity*age*age;
            if (f.noise>0) { x+=Drift(phase+Math.PI*.5,age);y+=Drift(phase,age); }
            double angle=data[i+9];
            if (f.spark) angle=Math.Atan2(m.c*Math.Cos(angle)+m.d*Math.Sin(angle),m.a*Math.Cos(angle)+m.b*Math.Sin(angle));
            angle+=data[i+10]*Travel(f.lifeSpin,age,data[i+1],0);
            double cos=Math.Cos(angle)*size,sin=Math.Sin(angle)*size;
            int first=vertices.Count,n=f.outline.Length/2;
            var p=Tint(t,a);
            p.x=x;p.y=y;p.u=p.v=.5;
            if (f.original) p.r=p.g=p.b=1;
            vertices.Add(p);
            if (f.soft) p.a=0;
            for (int j=0;j<n;j++) {
                p.u=(j==1 || j==2)?1:0;
                p.v=j<2?1:0;
                p.x=x+cos*f.outline[j*2]-sin*f.outline[j*2+1];
                p.y=y+sin*f.outline[j*2]+cos*f.outline[j*2+1];
                vertices.Add(p);
                Triangle(first,first+j+1,first+(j+1)%n+1);
            }
            count++;
        }
        void Anchor(double moment) {
            int i=(int)Math.Floor(moment*60);
            var m=moment==time?pose:Past(i);
            double x=m.x+m.a*f.originX+m.b*f.originY,y=m.y+m.c*f.originX+m.d*f.originY;
            if (moment!=time) {
                var b=Past(i+1);
                x=Mix(x,b.x+b.a*f.originX+b.b*f.originY,moment*60-i);
                y=Mix(y,b.y+b.c*f.originX+b.d*f.originY,moment*60-i);
            }
            if (centers.Count>0) {
                var last=centers[centers.Count-1];
                if ((last.x-x)*(last.x-x)+(last.y-y)*(last.y-y)<1e-10) return;
            }
            double t=(time-moment)/f.duration;
            var p=Tint(t,alpha*f.trailOpacity*(1-t*t));
            p.x=x;p.y=y;
            p.u=t*f.uvRepeat+(time*f.uvSpeed)%1;
            centers.Add(p);
            widths.Add(Value(f.width,moment)*.5*Math.Max(0,1-t*f.taper));
        }
        void Strip() {
            double start=Math.Max(time-f.duration,f.start),stop=Math.Min(time,f.stop);
            if (start>=stop) return;
            centers.Clear();widths.Clear();
            Anchor(stop);
            for (int i=(int)Math.Ceiling(stop*60)-1;i>start*60;i--) Anchor(i/60.0);
            Anchor(start);
            if (centers.Count<2 || !widths.Exists(w=>w>0)) return;
            double nx=0,ny=0;
            segments=centers.Count;
            for(int i=0;i<segments;i++) {
                var a=centers[Math.Max(0,i-1)];
                var b=centers[Math.Min(segments-1,i+1)];
                double x=b.x-a.x,y=b.y-a.y,len=Math.Sqrt(x*x+y*y);
                if (len>1e-6) {
                    int sign=nx*(-y)+ny*x<0?-1:1;
                    nx=-y/len*sign;ny=x/len*sign;
                }
                int j=vertices.Count;
                var p=centers[i];
                p.x-=nx*widths[i];p.y-=ny*widths[i];vertices.Add(p);
                p.v=1;
                p.x+=2*nx*widths[i];p.y+=2*ny*widths[i];vertices.Add(p);
                if (i>0) {Triangle(j-2,j-1,j);Triangle(j,j-1,j+1);}
            }
        }
        public int Sample(Motion m,FxProgram program,int available) {
            vertices.Clear();indices.Clear();count=segments=0;
            f=program;time=m.Time;
            if (m.Current.name!=f.clip || time<f.start) return 0;
            alpha=Value(f.opacity,time);
            if (alpha<=0) return 0;
            multiplier=ColorAt(f.tint,time);
            pose=f.bone<0?new Matrix {a=1,d=1}:m.world[f.bone];
            if (f.ribbon || f.detached) history=(f.historyId>0?m.rig.fx[f.historyId-1]:f).history[m.SkinIndex].values;
            int limit=Math.Min(1024,available);
            budget=limit;
            for (int i=0;budget>0 && i<f.burst.Length;i+=12) Spawn(f.burst,i);
            int lo=0,hi=f.stream.Length/12;
            while (lo<hi) {
                int mid=(lo+hi)/2;
                if (f.stream[mid*12]<=time+1e-8) lo=mid+1; else hi=mid;
            }
            for (int i=(lo-1)*12;budget>0 && i>=0 && f.stream[i]>=time-f.life-1e-8;i-=12) Spawn(f.stream,i);
            if (f.ribbon) Strip();
            return limit-budget;
        }
    }
`
export const fxPlayer=String.raw`
    public bool particlesEnabled=true;
    View[] emitters;
    FxBatch batch;
    void InitializeEffects(Rig rig) {
        if (rig.fx==null || rig.fx.Length==0) return;
        emitters=new View[rig.fx.Length];
        batch=new FxBatch();
        var repeating=new Dictionary<int,Texture2D>();
        for(int i=0;i<emitters.Length;i++) {
            var go=Own(new GameObject("ShadowDance FX "+i));
            go.transform.SetParent(transform,false);go.layer=gameObject.layer;
            var mesh=Own(new Mesh {name=go.name});
            mesh.MarkDynamic();
            go.AddComponent<MeshFilter>().sharedMesh=mesh;
            var renderer=go.AddComponent<MeshRenderer>();
            var f=rig.fx[i];
            var art=new Art {texture=f.textureId-1};
            var mat=MaterialFor(art,f.add?"additive":"normal");
            if (f.repeatU && art.texture>=0) {
                // Wrap only this sampler. Never alter a shared slot/sprite texture.
                Texture2D tex;
                if (!repeating.TryGetValue(art.texture,out tex)) {
                    tex=Own(UnityEngine.Object.Instantiate(textures[art.texture]));
                    tex.wrapModeU=TextureWrapMode.Repeat;
                    repeating.Add(art.texture,tex);
                }
                mat=Own(new Material(mat));
                mat.mainTexture=tex;
            }
            renderer.sharedMaterial=mat;
            emitters[i]=new View {mesh=mesh,renderer=renderer};
        }
    }
    void DrawEffects(double scale) {
        if (emitters==null) return;
        int budget=4096;
        for(int i=0;i<emitters.Length;i++) {
            var f=motion.rig.fx[i];
            var v=emitters[i];
            v.renderer.enabled=false;
            if (!particlesEnabled || !enabled || f.clip!=motion.Current.name) continue;
            budget-=batch.Sample(motion,f,budget);
            if (batch.indices.Count==0) continue;
            croppedPoints.Clear();croppedColors.Clear();croppedUV.Clear();
            foreach (var p in batch.vertices) {
                croppedPoints.Add(new Vector3((float)(p.x*scale),(float)(p.y*scale),0));
                if (f.textureId>0) croppedUV.Add(new Vector2((float)p.u,(float)p.v));
                croppedColors.Add(new Color((float)p.r,(float)p.g,(float)p.b,(float)p.a));
            }
            v.mesh.Clear();
            v.mesh.SetVertices(croppedPoints);
            v.mesh.SetColors(croppedColors);
            if (f.textureId>0) v.mesh.SetUVs(0,croppedUV);
            v.mesh.SetTriangles(batch.indices,0);
            v.mesh.RecalculateBounds();
            v.renderer.sortingLayerName=sortingLayerName;
            v.renderer.sortingOrder=sortingOrder+i+(f.behind?-emitters.Length:views.Length);
            v.renderer.enabled=true;
        }
    }
`
