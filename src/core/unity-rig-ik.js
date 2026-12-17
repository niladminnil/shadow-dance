// Live constraints operate on a working copy so repeated seeks and crossfades
// never feed yesterday's solved angles back into the authored animation.
export const ikSource = String.raw`
        const double Rad=Math.PI/180;
        static double Hypot(double x,double y) { return Math.Sqrt(x*x+y*y); }
        static double Clamp(double x,double min,double max) { return Math.Max(min,Math.Min(x,max)); }
        static double Short(double angle) {
            angle%=360;
            return angle>180 ? angle-360 : angle< -180 ? angle+360 : angle;
        }
        double Heading(int j) {
            return rig.bones[j].parent<0 ? local[j*7+2]+local[j*7+5] : Math.Atan2(world[j].c,world[j].a)/Rad;
        }
        void Stretch(IK ik,int p,double factor) {
            local[p+3]*=factor;
            if (ik.uniform) local[p+4]*=factor;
            else if (ik.volume && factor>1e-6) local[p+4]/=factor;
        }
        void UpdateBranch(int root) {
            // The exporter emits depth-first topology with an exclusive subtree bound.
            for (int i=first[root];i<limit[root];i++) Compose(rig.topology[i]);
        }
        void SolveIK(IK ik,IkFlags flags) {
            int j=ik.root, child=ik.child, p=j*7, q=child*7;
            double mix=pose[ik.channel], softness=pose[ik.channel+1];
            if (mix<=0) return;
            Matrix target=world[ik.target], baseWorld=world[j];
            double dx=target.x-baseWorld.x,dy=target.y-baseWorld.y;
            double sx=local[p+3],sy=local[p+4];
            bool ellipse=child>=0 && rig.modern && ik.length>1e-5 && Math.Abs(local[q])>1e-5 && sx>0 && sy>0 && local[q+3]>0;
            int parent=rig.bones[j].parent;
            if ((child<0 || ellipse) && parent>=0) {
                Matrix m=world[parent];
                double det=m.a*m.d-m.b*m.c;
                if (det==0) det=1;
                double x=target.x-m.x,y=target.y-m.y;
                dx=(x*m.d-y*m.b)/det-local[p];
                dy=(y*m.a-x*m.c)/det-local[p+1];
            }
            double distance=Hypot(dx,dy);
            if (child<0) {
                double turn=Math.Atan2(dy,dx)/Rad-local[p+2]-local[p+5]+(sx<0 ? 180 : 0);
                local[p+2]+=Short(turn)*mix;
                double reach=ik.length*Math.Abs(sx);
                if (reach>0 && (flags.compress && distance<reach || flags.stretch && distance>reach))
                    Stretch(ik,p,Lerp(1,distance/reach,mix));
                UpdateBranch(j);
                return;
            }
            int bend=flags.bendPositive ? 1 : -1;
            if (ellipse) {
                double ax=local[q]*sx,ay=Math.Abs(sx-sy)>1e-4 || flags.stretch ? 0 : local[q+1]*sy;
                double line=Hypot(ax,ay),offset=Math.Atan2(ay,ax);
                double xRadius=ik.length*local[q+3]*sx, yRadius=ik.length*local[q+3]*sy;
                double soften=Math.Max(0,softness)*sx*(1+local[q+3])*.5;
                if (soften>0 && distance>line+xRadius-soften) {
                    double u=Clamp((distance-line-xRadius+soften)/(2*soften),0,1);
                    distance=line+xRadius-soften*(1-u)*(1-u);
                }
                if (flags.stretch && distance>line+xRadius) Stretch(ik,p,Lerp(1,distance/(line+xRadius),mix));
                double a=xRadius*xRadius-yRadius*yRadius,b=line*xRadius,c=line*line+yRadius*yRadius-distance*distance;
                double disc=b*b-a*c;
                double cosine=Clamp(disc<0 ? -b/a : -c/(b+Math.Sqrt(disc)),-1,1);
                double elbow=Math.Acos(cosine)*bend;
                double aim=Math.Atan2(dy,dx)-Math.Atan2(yRadius*Math.Sin(elbow),line+xRadius*cosine)-offset;
                local[p+2]+=Short(aim/Rad-local[p+2])*mix;
                local[q+2]+=Short((elbow+offset)/Rad-local[q+5]-local[q+2])*mix;
                if (ay==0) local[q+1]=0;
                UpdateBranch(j);
                return;
            }
            double len=Hypot(world[child].x-baseWorld.x,world[child].y-baseWorld.y);
            double end=ik.length*Math.Abs(local[q+3])*(sx==0 ? 1 : Math.Abs(sx));
            if (end<=1e-5) end=len*.5;
            len=Math.Max(1e-5,len);
            if (distance>len+end) {
                if (flags.stretch) Stretch(ik,p,Lerp(1,distance/(len+end),mix));
                distance=len+end-1e-4;
            } else if (distance<Math.Abs(len-end)) distance=Math.Abs(len-end)+1e-4;
            if (distance<=1e-4) return;
            double angle=Math.Acos(Clamp((len*len+distance*distance-end*end)/(2*len*distance),-1,1));
            double delta=(Math.Atan2(dy,dx)-bend*angle)/Rad-Heading(j);
            local[p+2]+=mix*(delta-360*Math.Floor((delta+180)/360))-local[p+5];
            UpdateBranch(j);
            delta=Math.Atan2(target.y-world[child].y,target.x-world[child].x)/Rad-Heading(child);
            local[q+2]+=mix*(delta-360*Math.Floor((delta+180)/360))-local[q+5];
            UpdateBranch(child);
        }
`
