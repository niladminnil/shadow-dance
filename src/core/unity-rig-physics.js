// Use the same fixed-step settings as the project's motion.js. Dynamic
// properties stay on the same scalar curves as all other animated channels.
import {springFields} from './rig-springs.js'
export function springChannels(anim,physics,add) {
  for (const c of physics) {
    for (const [i,k] of springFields.entries()) {
      if (c.global.includes(k)) add(c.channel+i,anim.physics?.['']?.[k],0,key=>key.value)
      add(c.channel+i,anim.physics?.[c.name]?.[k],0,key=>key.value)
    }
  }
}

export function springResets(anim,physics) {
  return physics.flatMap((c,index)=>[...(anim.physics?.['']?.reset||[]),...(anim.physics?.[c.name]?.reset||[])]
    .map(k=>({index,time:k.time||0})))
}

export const physicsSource=String.raw`
        // The editor evaluates animated targets with physics disabled. Replaying
        // only the kinematics here also prevents recursive constraint updates.
        sealed class SpringGroup {
            public readonly List<int> members=new List<int>();
            public long end=-1;
            public void Advance(Motion m) {
                double dt=m.springs[members[0]].body.step;
                long last=(long)Math.Floor(m.Time/dt+(m.rig.modern ? 1e-8 : 1e-7));
                long start=Math.Max(0,last-600);
                if (end>last || end<start) {
                    foreach (int index in members) m.springs[index].Reset();
                    end=start-1;
                }
                // All members read the same unconstrained pose per tick.
                for (long frame=end+1;frame<=last;frame++) {
                    m.Kinematics(frame*dt);
                    foreach (int index in members) {
                        var spring=m.springs[index];
                        if (spring.active) spring.Tick(m,index,frame);
                    }
                }
                end=last;
            }
        }
        sealed class Spring {
            public readonly Body body;
            public bool active;
            public double? wind,gravity;
            public long end=-1;
            Matrix previous;
            readonly double[] position=new double[4], velocity=new double[4], prior=new double[4];
            public Spring(Body data) {body=data;}
            public void Reset() {
                end=-1;
                Array.Clear(position,0,4);
                Array.Clear(velocity,0,4);
                Array.Clear(prior,0,4);
            }
            public void Tick(Motion m,int index,long frame) {
                double dt=body.step;
                Matrix target=m.world[body.bone];
                foreach (var key in m.Current.resets) {
                    if (key.index==index && key.time>(frame-1)*dt && key.time<=frame*dt) { Reset(); break; }
                }
                if (end>=0) Step(m,target);
                previous=target;
                end=frame;
            }
            void Step(Motion m,Matrix w) {
                var b=body;
                int k=b.channel;
                double dt=b.step, cap=b.limit*dt;
                double inertia=Clamp(m.pose[k],0,1), strength=m.pose[k+1];
                double decay=Math.Pow(Clamp(m.pose[k+2],0,1),60*dt);
                double factor=dt*(b.massInverse>=0 ? b.massInverse : 1/Math.Max(.01,m.pose[k+3]));
                double wind=this.wind??m.pose[k+4],gravity=this.gravity??m.pose[k+5];
                double dx=w.a*b.length,dy=w.c*b.length;
                double x=Clamp(previous.x-w.x,-cap,cap),y=Clamp(previous.y-w.y,-cap,cap);
                double vx=Clamp(previous.x+previous.a*b.length-(w.x+dx),-cap,cap);
                double vy=Clamp(previous.y+previous.c*b.length-(w.y+dy),-cap,cap);
                if (m.rig.modern) {
                    double length=Math.Max(1e-6,Hypot(dx,dy)),ux=dx/length,uy=dy/length;
                    double angle=Math.Atan2(dy,dx)+position[2]*(b.rotate+b.shearX)*m.pose[k+6];
                    double co=Math.Cos(angle),si=Math.Sin(angle);
                    double torque=-(si*wind+co*gravity)*length/b.unit;
                    double strain=co*wind-si*gravity;
                    for (int i=0;i<4;i++) {
                        double drift=i==0 ? x : i==1 ? y : i==2 ? Math.Atan2(vy*ux-vx*uy,length+vx*ux+vy*uy) : (ux*vx+uy*vy)/length;
                        double force=i==0 ? wind*b.unit : i==1 ? -gravity*b.unit : i==2 ? torque : strain;
                        prior[i]=position[i]+inertia*drift;
                        double speed=velocity[i]+(force-strength*prior[i])*factor;
                        velocity[i]=speed*decay;
                        position[i]=prior[i]+speed*dt;
                        if (!(Math.Abs(position[i])<=1e7)) position[i]=velocity[i]=prior[i]=0;
                    }
                } else {
                    strength=Math.Max(0,strength);
                    double stability=1/(1+strength*factor*dt);
                    for (int i=0;i<4;i++) {
                        double drift=i==0 ? x : i==1 ? y : i==2 ? vx : vy;
                        double force=(i%2==0 ? wind : -gravity)*b.unit;
                        position[i]+=inertia*drift;
                        velocity[i]=(velocity[i]*decay+(force-strength*position[i])*factor)*stability;
                        position[i]+=velocity[i]*dt;
                    }
                }
            }
            public void Apply(Motion m) {
                var b=body;
                int j=b.bone;
                Matrix w=m.world[j];
                double mix=Clamp(m.pose[b.channel+6],0,1);
                double det=w.a*w.d-w.b*w.c;
                if (mix==0 || Math.Abs(det)<1e-8) return;
                double f=Clamp(m.Time/b.step-end,0,1);
                double dx=(m.rig.modern ? Lerp(prior[0],position[0],f) : position[0])*mix*b.x;
                double dy=(m.rig.modern ? Lerp(prior[1],position[1],f) : position[1])*mix*b.y;
                double vx=w.a*b.length,vy=w.c*b.length;
                double tx=vx+position[2]-dx,ty=vy+position[3]-dy;
                double turn=m.rig.modern ? Lerp(prior[2],position[2],f) : Math.Atan2(ty,tx)-Math.Atan2(vy,vx);
                double strain=m.rig.modern ? Lerp(prior[3],position[3],f) : Hypot(tx,ty)/Math.Max(1e-5,Hypot(vx,vy))-1;
                double angle=Short(turn/Rad)*Rad*mix;
                double x=angle*(b.rotate+b.shearX),y=angle*b.rotate;
                double sx=Clamp(1+strain*b.scaleX*mix,.01,100);
                double sy=b.scaleY=="volume" ? 1/sx : b.scaleY=="uniform" ? sx : 1;
                double a=(w.a*Math.Cos(x)-w.c*Math.Sin(x))*sx,c=(w.a*Math.Sin(x)+w.c*Math.Cos(x))*sx;
                double h=(w.b*Math.Cos(y)-w.d*Math.Sin(y))*sy,d=(w.b*Math.Sin(y)+w.d*Math.Cos(y))*sy;
                Matrix change=new Matrix {
                    a=(a*w.d-h*w.c)/det, b=(h*w.a-a*w.b)/det,
                    c=(c*w.d-d*w.c)/det, d=(d*w.a-c*w.b)/det
                };
                change.x=w.x+dx-change.a*w.x-change.b*w.y;
                change.y=w.y+dy-change.c*w.x-change.d*w.y;
                for (int i=m.first[j];i<m.limit[j];i++) {
                    int bone=m.rig.topology[i];
                    m.world[bone]=change.Child(m.world[bone]);
                }
            }
        }
        bool inputsChanged;
        bool Force(string name,double value,bool isWind) {
            if (springs==null || Double.IsInfinity(value) || Double.IsNaN(value)) return false;
            foreach (var spring in springs) if (spring.body.name==name) {
                if (isWind) spring.wind=value; else spring.gravity=value;
                inputsChanged=true;
                return true;
            }
            return false;
        }
        public bool SetWind(string name,double value) { return Force(name,value,true); }
        public bool SetGravity(string name,double value) { return Force(name,value,false); }
        public void ClearWind() {
            if (springs!=null) foreach (var spring in springs) spring.wind=null;
            inputsChanged=true;
        }
        public void ClearGravity() {
            if (springs!=null) foreach (var spring in springs) spring.gravity=null;
            inputsChanged=true;
        }
        public void ResetPhysics() {
            inputsChanged=false;
            if (groups!=null) foreach (var group in groups) group.end=-1;
            if (springs!=null) foreach (var spring in springs) spring.Reset();
        }
`
