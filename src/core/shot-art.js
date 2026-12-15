import { clamp } from './math.js'

export function celAt(node,time) {
  let result=null
  for(const cel of node.cels||[]) if(cel.time<=time+1e-7 && (!result || cel.time>=result.time)) result=cel
  return result
}
export function drawLines(g,lines) {
  g.lineCap='round'
  g.lineJoin='round'
  for(const line of lines) {
    const p=line.points
    if(!p?.length) continue
    g.beginPath()
    g.moveTo(...p[0])
    if(line.smooth && p.length>2) {
      for(let i=1;i<p.length-1;i++) g.quadraticCurveTo(...p[i],(p[i][0]+p[i+1][0])/2,(p[i][1]+p[i+1][1])/2)
      g.lineTo(...p.at(-1))
    } else for(const pt of p.slice(1)) g.lineTo(...pt)
    if(line.closed) g.closePath()
    if(line.fill){g.fillStyle=line.fill;g.fill()}
    g.lineWidth=clamp(line.width||1,.1,200)
    g.strokeStyle=line.color||'#ffffff'
    g.stroke()
  }
}

// Fixed-step position based dynamics. Positions use the shot's world coordinates, Y up.
export class Cloth {
  constructor(options,anchor) {
    this.o=options
    this.anchor=anchor
    this.cols=clamp(Math.round(options.cols||8),2,24)
    this.rows=clamp(Math.round(options.rows||10),2,24)
    this.dx=clamp(options.width||80,1,4096)/this.cols
    this.dy=clamp(options.height||120,1,4096)/this.rows
    this.reset()
  }
  reset(){
    this.step=0
    const pin=this.anchor(0), {cols,rows,dx,dy}=this
    this.points=[]
    this.edges=[]
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
      const x=pin.x+(i-cols/2)*dx,y=pin.y-j*dy
      const fixed=!j && (this.o.pins!=='corners' || i===0 || i===cols)
      const point={x,y,px:x,py:y,w:fixed?0:1}
      const k=this.points.push(point)-1
      const add=(offset,d,kappa=1)=>this.edges.push([point,this.points[k-offset],d,kappa])
      if(i) add(1,dx)
      if(j) add(cols+1,dy)
      if(j && i) add(cols+2,Math.hypot(dx,dy),.55)
      if(j && i<cols) add(cols,Math.hypot(dx,dy),.55)
      if(j>1) add(2*(cols+1),2*dy,.2)
      if(i>1) add(2,2*dx,.2)
    }
  }
  tick(){
    const t=++this.step/60, o=this.o, pin=this.anchor(t)
    const gravity=clamp(o.gravity??580,-5000,5000)/3600
    const wind=clamp(o.wind??240,-5000,5000)/3600
    const drag=1-clamp(o.damping??.04,0,1)
    for(const [k,p] of this.points.entries()) {
      if(!p.w) {p.x=pin.x+(k-this.cols/2)*this.dx;p.y=pin.y;continue}
      const wave=Math.sin(t*6-p.y*.044+p.x*.02)
      const x=p.x,y=p.y
      p.x+=(x-p.px)*drag+wind*(.75+wave*.56)
      p.y+=(y-p.py)*drag-gravity+wind*wave*.4
      p.px=x;p.py=y
    }
    for(let pass=0;pass<5;pass++) {
      for(const [a,b,d,k] of this.edges) {
        const weight=a.w+b.w
        if(!weight) continue
        const x=b.x-a.x,y=b.y-a.y
        const f=(1-d/Math.max(.00001,Math.sqrt(x*x+y*y)))*k/weight
        a.x+=x*f*a.w;a.y+=y*f*a.w;b.x-=x*f*b.w;b.y-=y*f*b.w
      }
      if(o.radius>0) for(const p of this.points) {
        if(!p.w) continue
        const x=p.x-(o.cx||0),y=p.y-(o.cy||0),len=Math.hypot(x,y)
        if(len<o.radius) {
          p.x=(o.cx||0)+(len?x/len:1)*o.radius
          p.y=(o.cy||0)+(len?y/len:0)*o.radius
        }
      }
    }
    if(this.step%60===0) {
      this.history.set(this.step,this.points.map(p=>({...p})))
      if(this.history.size>60) this.history.delete(this.history.keys().next().value)
    }
  }
  sample(time) {
    const step=Math.max(0,Math.floor(time*60+1e-7))
    if(!Number.isSafeInteger(step)||step>36000) throw new Error('请将布料镜头拆分至十分钟内')
    this.history ||= new Map()
    if(step<this.step || step-this.step>60) {
      const prev=Math.max(0,...[...this.history.keys()].filter(n=>n<=step))
      if(prev && (prev>this.step || step<this.step)) {
        this.step=prev
        this.history.get(prev).forEach((p,i)=>Object.assign(this.points[i],p))
      } else if(step<this.step) this.reset()
    }
    while(this.step<step) this.tick()
    return this.points
  }
  draw(g,time,texture) {
    const points=this.sample(time), {cols,rows}=this
    g.fillStyle=this.o.color || '#db885b'
    g.lineJoin='round'
    for(let j=0;j<rows;j++) for(let i=0;i<cols;i++){
      const k=j*(cols+1)+i
      const a=points[k],b=points[k+1],c=points[k+cols+2],d=points[k+cols+1]
      if(texture) {
        const w=texture.width/cols,h=texture.height/rows
        function triangle(p,q,r,x,y,s) {
          g.save();g.beginPath();g.moveTo(p.x,p.y);g.lineTo(q.x,q.y);g.lineTo(r.x,r.y);g.closePath();g.clip()
          g.transform((q.x-p.x)*s/w,(q.y-p.y)*s/w,(r.x-p.x)*s/h,(r.y-p.y)*s/h,p.x,p.y)
          g.drawImage(texture,-x*w,-y*h);g.restore()
        }
        triangle(a,b,d,i,j,1);triangle(c,d,b,i+1,j+1,-1)
      } else {
        g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.lineTo(c.x,c.y);g.lineTo(d.x,d.y);g.closePath()
        g.fill();g.lineWidth=.65;g.strokeStyle=g.fillStyle;g.stroke()
        g.save();g.fillStyle='rgba(0,0,0,'+Math.min(.35,Math.abs(b.y-a.y)/this.dx*.45)+')';g.fill();g.restore()
      }
    }
  }
}
