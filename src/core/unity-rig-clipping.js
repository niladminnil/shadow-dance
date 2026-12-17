// Embedded in the engine-independent motion file so offline tests and the
// Unity renderer consume exactly the same deformed and clipped triangles.
export const clippingSource = String.raw`
    public struct ClipVertex {
        public double x,y,u,v;
        public ClipVertex(double x,double y,double u=0,double v=0) {
            this.x=x; this.y=y; this.u=u; this.v=v;
        }
        public static ClipVertex Edge(ClipVertex a,ClipVertex b,double t) {
            return new ClipVertex(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,a.u+(b.u-a.u)*t,a.v+(b.v-a.v)*t);
        }
    }

    // Decompose masks afresh after skinning: even the winding can change with FFD.
    // A mask covers its end slot. End slots are independent across overlapping masks.
    sealed class Clipping {
        const double Epsilon=1e-9;
        sealed class Mask {
            public Art art;
            public readonly List<ClipVertex> ears=new List<ClipVertex>();
        }
        readonly List<Mask> active=new List<Mask>(), pool=new List<Mask>();
        readonly List<ClipVertex> ring=new List<ClipVertex>();
        List<ClipVertex> input=new List<ClipVertex>(), output=new List<ClipVertex>();
        List<ClipVertex> polygon=new List<ClipVertex>(8), inside=new List<ClipVertex>(8);
        readonly List<ClipVertex> outside=new List<ClipVertex>(8);
        static double Side(ClipVertex a,ClipVertex b,ClipVertex p) {
            return (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
        }
        static void Swap(ref List<ClipVertex> a,ref List<ClipVertex> b) {
            List<ClipVertex> temp=a; a=b; b=temp;
        }
        void Triangulate(List<ClipVertex> ears,double[] xy) {
            ears.Clear();
            ring.Clear();
            double area=0;
            for (int i=0;i<xy.Length;i+=2) {
                int j=(i+2)%xy.Length;
                area+=xy[i]*xy[j+1]-xy[j]*xy[i+1];
                ring.Add(new ClipVertex(xy[i],xy[i+1]));
            }
            if (area<0) ring.Reverse();
            while (ring.Count>=3) {
                int n=ring.Count;
                for (int i=0;i<n;i++) {
                    int prev=(i+n-1)%n, next=(i+1)%n;
                    ClipVertex a=ring[prev], b=ring[i], c=ring[next];
                    double turn=Side(a,b,c);
                    if (Math.Abs(turn)<=Epsilon) { ring.RemoveAt(i); break; }
                    if (turn<0) continue;
                    bool blocked=false;
                    for (int j=0;j<n;j++) {
                        if (j==prev || j==i || j==next) continue;
                        var p=ring[j];
                        if (Side(a,b,p)>=-Epsilon && Side(b,c,p)>=-Epsilon && Side(c,a,p)>=-Epsilon) {
                            blocked=true; break;
                        }
                    }
                    if (blocked) continue;
                    ears.Add(a); ears.Add(b); ears.Add(c);
                    ring.RemoveAt(i);
                    break;
                }
                if (ring.Count==n) throw new InvalidOperationException("Invalid clipping polygon: "+ring.Count+" vertices");
            }
        }
        void Emit(List<ClipVertex> poly) {
            for (int j=2;j<poly.Count;j++) {
                if (Math.Abs(Side(poly[0],poly[j-1],poly[j]))<=Epsilon) continue;
                output.Add(poly[0]); output.Add(poly[j-1]); output.Add(poly[j]);
            }
        }
        // Split a triangle along the three directed half-planes of an ear.
        // For subtraction, emit the rejected side at each split exactly once.
        void Cut(List<ClipVertex> ears,int j,bool subtract) {
            for (int t=0;t<input.Count;t+=3) {
                polygon.Clear();
                polygon.Add(input[t]); polygon.Add(input[t+1]); polygon.Add(input[t+2]);
                int before=output.Count;
                for (int e=0;e<3 && polygon.Count>=3;e++) {
                    ClipVertex a=ears[j+e],b=ears[j+(e+1)%3];
                    inside.Clear(); outside.Clear();
                    ClipVertex p=polygon[polygon.Count-1];
                    double d=Side(a,b,p);
                    foreach (var q in polygon) {
                        double h=Side(a,b,q);
                        if ((d<0)!=(h<0)) {
                            ClipVertex hit=ClipVertex.Edge(p,q,d/(d-h));
                            inside.Add(hit);
                            if (subtract) outside.Add(hit);
                        }
                        if (h>=0) inside.Add(q);
                        else if (subtract) outside.Add(q);
                        p=q; d=h;
                    }
                    if (subtract) Emit(outside);
                    Swap(ref polygon,ref inside);
                }
                if (!subtract) Emit(polygon);
                else if (polygon.Count<3) {
                    // A disjoint triangle keeps its topology, avoiding repeated splits.
                    output.RemoveRange(before,output.Count-before);
                    output.Add(input[t]); output.Add(input[t+1]); output.Add(input[t+2]);
                }
            }
        }
        void Crop(Surface s,Art art) {
            input.Clear();
            foreach (int i in art.triangles)
                input.Add(new ClipVertex(s.xy[i*2],s.xy[i*2+1],art.uv[i*2],art.uv[i*2+1]));
            foreach (var m in active) {
                output.Clear();
                for (int j=0;j<m.ears.Count;j+=3) {
                    Cut(m.ears,j,m.art.inverse);
                    if (m.art.inverse) { Swap(ref input,ref output); output.Clear(); }
                }
                if (!m.art.inverse) Swap(ref input,ref output);
            }
            s.clipped=true;
            if (s.triangles==null) s.triangles=new List<ClipVertex>();
            Swap(ref s.triangles,ref input);
        }
        public void Apply(Rig rig,Surface[] surfaces,int[] order) {
            active.Clear();
            int used=0;
            foreach (int slot in order) {
                Surface s=surfaces[slot];
                s.clipped=false;
                if (s.art>=0) {
                    Art art=rig.art[s.art];
                    if (art.mask) {
                        if (used==pool.Count) pool.Add(new Mask());
                        Mask m=pool[used++];
                        m.art=art;
                        Triangulate(m.ears,s.xy);
                        active.Add(m);
                        s.art=-1;
                    } else if (active.Count>0) Crop(s,art);
                }
                for (int i=active.Count-1;i>=0;i--)
                    if (active[i].art.endSlot==slot) active.RemoveAt(i);
            }
        }
    }
`
