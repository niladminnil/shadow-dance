// Standalone C# code compiled into the same motion runtime as IK and springs.
export const transformData=String.raw`
    [Serializable] public class Follow {
        public string name;
        public int[] bones;
        public int target,channel;
        public bool mapped,localSource,localTarget,additive,clamp;
        public double[] bias;
        public Mapping[] rules;
    }
    [Serializable] public class Mapping {
        public int source,dest;
        public double zero,offset,scale,max;
    }
`
export const transformSource=String.raw`
        static readonly int[] Field={2,0,1,3,4,6};
        readonly double[] mapped=new double[6];

        static double SignedTurn(double delta) {return delta-360*Math.Floor((delta+180)/360);}
        void SetPosition(int j,double x,double y) {
            int p=j*7,parent=rig.bones[j].parent;
            if (parent<0) {local[p]=x;local[p+1]=y;return;}
            var w=world[parent];
            double den=w.a*w.d-w.b*w.c;
            if (den==0) den=1;
            x-=w.x; y-=w.y;
            local[p]=(x*w.d-y*w.b)/den;
            local[p+1]=(y*w.a-x*w.c)/den;
        }

        void FollowTarget(Follow rec) {
            if (rec.mapped) {
                foreach (int j in rec.bones) ApplyMapping(rec,j);
                return;
            }
            int k=rec.channel;
            double heading=Heading(rec.target);
            var bias=rec.bias;
            foreach (int j in rec.bones) {
                var t=world[rec.target]; var w=world[j];
                int p=j*7, parent=rig.bones[j].parent;
                local[p+2]+=SignedTurn(heading+bias[0]-Heading(j))*pose[k];
                if (pose[k+1]!=0 || pose[k+2]!=0)
                    SetPosition(j,Lerp(w.x,t.x+t.a*bias[1]+t.b*bias[2],pose[k+1]),
                                  Lerp(w.y,t.y+t.c*bias[1]+t.d*bias[2],pose[k+2]));
                double px=1,py=1;
                if (parent>=0) {
                    var m=world[parent];
                    px=Hypot(m.a,m.c);py=Hypot(m.b,m.d);
                }
                double sx=(Hypot(t.a,t.c)+bias[3])/(px==0?1:px);
                double sy=(Hypot(t.b,t.d)+bias[4])/(py==0?1:py)*(t.a*t.d<t.b*t.c?-1:1);
                local[p+3]=Lerp(local[p+3],sx,pose[k+3]);
                local[p+4]=Lerp(local[p+4],sy,pose[k+4]);
                if (pose[k+5]>0) {
                    double axis=Math.Atan2(t.d,t.b)/Rad-90+bias[5]-(parent<0?0:Heading(parent));
                    local[p+6]+=SignedTurn(axis-local[p+2]-local[p+6])*pose[k+5];
                }
                UpdateBranch(j);
            }
        }

        double ReadField(int j,int f,bool relative,double[] bias) {
            double shift=bias==null?0:bias[f];
            if (relative) return local[j*7+Field[f]]+shift;
            var w=world[j];
            double reflection=w.a*w.d<w.b*w.c ? -1 : 1;
            switch(f) {
                case 0: return Heading(j)+shift*reflection;
                case 1: return w.x+w.a*shift+(bias==null?0:w.b*bias[2]);
                case 2: return w.y+w.d*shift+(bias==null?0:w.c*bias[1]);
                case 3: return Hypot(w.a,w.c)+shift;
                case 4: return Hypot(w.b,w.d)+shift;
                default: return Short(Math.Atan2(w.d,w.b)/Rad-Heading(j)-90)+shift*reflection;
            }
        }

        void ApplyMapping(Follow rec,int j) {
            int mask=0;
            foreach (var rule in rec.rules) {
                int f=rule.dest;
                double mix=pose[rec.channel+f];
                if (mix==0) continue;
                double input=ReadField(rec.target,rule.source,rec.localSource,rec.bias);
                double value=rule.offset+(input-rule.zero)*rule.scale;
                if (rec.clamp) value=Clamp(value,Math.Min(rule.offset,rule.max),Math.Max(rule.offset,rule.max));
                double old=(mask&(1<<f))==0?ReadField(j,f,rec.localTarget,null):mapped[f];
                if (f==0 || f==5) value=old+Short(rec.additive?value:value-old)*mix;
                else if (!rec.additive) value=Lerp(old,value,mix);
                else value=f==3 || f==4 ? old*Lerp(1,value,mix) : old+value*mix;
                mapped[f]=value;
                mask|=1<<f;
            }
            if (mask==0) return;
            if (rec.localTarget) {
                for (int i=0;i<6;i++) if ((mask&(1<<i))!=0) local[j*7+Field[i]]=mapped[i];
                UpdateBranch(j);
            } else {
                for (int i=0;i<6;i++) if ((mask&(1<<i))==0) mapped[i]=ReadField(j,i,false,null);
                double x=mapped[0]*Rad,y=(mapped[0]+90+mapped[5])*Rad;
                world[j]=new Matrix { x=mapped[1],y=mapped[2],
                    a=Math.Cos(x)*mapped[3],c=Math.Sin(x)*mapped[3],
                    b=Math.Cos(y)*mapped[4],d=Math.Sin(y)*mapped[4] };
                if ((mask&6)!=0) SetPosition(j,mapped[1],mapped[2]);
                for (int i=first[j]+1;i<limit[j];i++) Compose(rig.topology[i]);
            }
        }
`
