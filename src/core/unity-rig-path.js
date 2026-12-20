export const pathData=String.raw`
    [Serializable] public class PathSpec {
        public string name,spacing,mode;
        public int target,curves,channel;
        public int[] bones,children;
        public bool closed,percent;
        public double rotation;
        public double[] lengths,nodes,@fixed;
    }
`
export const pathSource=String.raw`
        struct Point {
            public double x,y;
            public Point(double a,double b) {x=a;y=b;}
            public static Point operator +(Point a,Point b) {return new Point(a.x+b.x,a.y+b.y);}
            public static Point operator -(Point a,Point b) {return new Point(a.x-b.x,a.y-b.y);}
            public static Point operator *(Point a,double s) {return new Point(a.x*s,a.y*s);}
            public double Angle {get {return Math.Atan2(y,x);}}
            public double Length {get {return Hypot(x,y);}}
        }
        // Per-instance scratch space. Never store mutable solver state on
        // the shared Rig. A seek allocates no path or contour arrays.
        sealed class PathWork {
            public readonly Point[] nodes;
            public readonly double[] cumulative;
            readonly double[] segments=new double[10];
            int cached=-1;
            public PathWork(int count) {
                nodes=new Point[count*3+1]; cumulative=new double[count];
            }
            Point Bezier(int j,double t) {
                double s=1-t;
                return nodes[j]*(s*s*s)+nodes[j+1]*(3*s*s*t)+nodes[j+2]*(3*s*t*t)+nodes[j+3]*(t*t*t);
            }
            double Measure(int index,int divisions,double[] table) {
                int j=index*3;
                Point prev=nodes[j];
                double sum=0;
                for (int k=1;k<=divisions;k++) {
                    Point next=Bezier(j,(double)k/divisions);
                    sum+=(next-prev).Length;
                    if (table!=null) table[k-1]=sum;
                    prev=next;
                }
                return sum;
            }
            public double Build(PathSpec rec, Matrix[] world) {
                cached=-1;
                var packed=rec.nodes;
                int k=0;
                for (int i=0;i<=rec.curves*3;i++) {
                    var point=new Point();
                    int count=(int)packed[k++];
                    for (int n=0;n<count;n++) {
                        var w=world[(int)packed[k++]];
                        double x=packed[k++],y=packed[k++],weight=packed[k++];
                        point.x+=(w.x+w.a*x+w.b*y)*weight;
                        point.y+=(w.y+w.c*x+w.d*y)*weight;
                    }
                    nodes[i]=point;
                }
                double length=0;
                for (int i=0;i<rec.curves;i++) {
                    length=rec.@fixed.Length>0 ? rec.@fixed[i] : length+Measure(i,4,null);
                    cumulative[i]=length;
                }
                return length;
            }
            static int LocatePart(double[] values,int count,ref double distance) {
                int lo=0,hi=count-1;
                while (lo<hi) {
                    int mid=(lo+hi)/2;
                    if (values[mid]<distance) lo=mid+1;
                    else hi=mid;
                }
                double start=lo>0?values[lo-1]:0;
                distance=values[lo]>start?(distance-start)/(values[lo]-start):0;
                return lo;
            }
            public Point At(PathSpec rec,double distance,double length,out double tangent) {
                if (!rec.closed && (distance<0 || distance>=length)) {
                    int end=distance<0?0:rec.curves*3;
                    tangent=end==0?(nodes[1]-nodes[0]).Angle:(nodes[end]-nodes[end-1]).Angle;
                    return nodes[end]+new Point(Math.Cos(tangent),Math.Sin(tangent))*(end==0?distance:distance-length);
                }
                double t=distance%length;
                if (t<0) t+=length;
                int curve=LocatePart(cumulative,rec.curves,ref t), j=curve*3;
                if (rec.@fixed.Length==0) {
                    if (cached!=curve) {Measure(curve,10,segments); cached=curve;}
                    t*=segments[9];
                    int segment=LocatePart(segments,10,ref t);
                    t=(segment+t)*.1;
                }
                var point=Bezier(j,t);
                double s=1-t;
                tangent=(t<.001?nodes[j+1]-nodes[j] :
                    (nodes[j+1]-nodes[j])*(s*s)+(nodes[j+2]-nodes[j+1])*(2*s*t)+(nodes[j+3]-nodes[j+2])*(t*t)).Angle;
                return point;
            }
        }
        readonly PathWork pathWork;
        void SolvePath(PathSpec rec) {
            int c=rec.channel;
            double mix=pose[c+2],mx=pose[c+3],my=pose[c+4];
            if (mix<=0 && mx<=0 && my<=0) return;
            double total=pathWork.Build(rec,world);
            if (total<=1e-6) return;
            var matrix=world[rec.target];
            double offset=rec.rotation*(matrix.a*matrix.d<matrix.b*matrix.c?-1:1);
            double distance=pose[c]*(rec.percent?total:1),angle;
            Point point=pathWork.At(rec,distance,total,out angle);
            bool tangent=rec.mode=="tangent",scale=rec.mode=="chainscale";
            for (int i=0;i<rec.bones.Length;i++) {
                int id=rec.bones[i];
                var w=world[id];
                double unit=Hypot(w.a,w.c),length=rec.lengths[i]*unit;
                double spacing=pose[c+1];
                if (rec.spacing=="percent") spacing*=total;
                else spacing=unit*(spacing+(rec.spacing=="length"?rec.lengths[i]:0));
                if ((scale || rec.spacing!="percent") && rec.lengths[i]<1e-5) spacing=0;
                distance+=spacing;
                double nextAngle=0;
                Point next=tangent && i+1==rec.bones.Length?point:pathWork.At(rec,distance,total,out nextAngle);
                var diff=next-point;
                w.x=Lerp(w.x,point.x,mx); w.y=Lerp(w.y,point.y,my);
                double direction=tangent?angle:spacing==0?nextAngle:diff.Angle;
                if (!tangent && !scale && offset==0)
                    next=next+(new Point(Math.Cos(direction),Math.Sin(direction))*length-diff)*mix;
                double heading=Heading(id);
                if (unit==0 && (w.b!=0 || w.d!=0)) heading=Math.Abs((float)Math.Atan2(-w.b,w.d))>=Math.PI/2?180:0;
                double turn=Short(direction/Rad+offset-heading)*mix*Rad;
                double cos=Math.Cos(turn),sin=Math.Sin(turn),a=w.a,b=w.b;
                double factor=scale&&length>1e-7?Lerp(1,diff.Length/length,mix):1;
                w.a=(a*cos-w.c*sin)*factor; w.c=(a*sin+w.c*cos)*factor;
                w.b=b*cos-w.d*sin; w.d=b*sin+w.d*cos;
                world[id]=w;
                point=next; angle=nextAngle;
            }
            foreach (int id in rec.children) Compose(id);
        }
`
