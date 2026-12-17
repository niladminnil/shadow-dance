// Editor coordinates are Y-up, overlay coordinates are device pixels with Y down.
// Keep handles in screen units even when the attachment is mirrored or nonuniformly scaled.
export function emitterGizmo({canvas,cam,controller},draft,fields,guide,changed,t){
  const identity={a:1,b:0,c:0,d:1,x:0,y:0},tau=Math.PI*2
  const mat=()=>controller.skel.boneByName.get(draft.bone)?.world||identity
  const local=(p,m)=>{
    const det=m.a*m.d-m.b*m.c
    if(Math.abs(det)<1e-8)return
    const x=cam.x+(p.x-canvas.width/2)/cam.zoom-m.x
    const y=cam.y-(p.y-canvas.height/2)/cam.zoom-m.y
    return {x:(x*m.d-y*m.b)/det,y:(y*m.a-x*m.c)/det}
  }
  const mode={origin:'位置',angle:'方向 °',width:'宽',height:'高',spread:'扩散 °'}
  canvas.dataset.handles=Object.keys(mode).join(' ')
  canvas.style.touchAction='none'
  let handles=[],drag,hover
  const point=e=>{
    const b=canvas.getBoundingClientRect()
    return {x:(e.clientX-b.left)*canvas.width/b.width,y:(e.clientY-b.top)*canvas.height/b.height}
  }
  const hit=p=>guide.checked&&handles.find(h=>Math.hypot(h.x-p.x,h.y-p.y)<h.radius)?.kind
  function put(key,value){
    const input=fields[key]
    draft[key]=input.valueAsNumber=Math.max(+input.min,Math.min(+input.max,Math.round(value*10)/10))
  }
  function move(e){
    const p=point(e)
    if(drag.kind==='pan'){
      cam.x=drag.x-(p.x-drag.u)/cam.zoom;cam.y=drag.y+(p.y-drag.v)/cam.zoom
      return
    }
    const a=local(p,mat())
    if(!a)return
    const x=a.x-draft.x,y=a.y-draft.y,angle=Math.atan2(y,x)*360/tau
    switch(drag.kind){
      case 'angle':put('angle',e.shiftKey?Math.round(angle/15)*15:angle);break
      case 'spread':put('spread',Math.abs((angle-draft.angle+900)%360-180)*2);break
      case 'width':put('width',2*Math.abs(x));break
      case 'height':put('height',2*Math.abs(y));break
      case 'both':put('width',2*Math.abs(x));put('height',2*Math.abs(y));break
      default:put('x',a.x-drag.dx);put('y',a.y-drag.dy)
    }
    changed()
  }
  function update(e){
    hover=hit(point(e))
    canvas.style.cursor=hover==='origin'?'move':hover?'grab':'crosshair'
    const label=hover?t(mode[hover]):t('拖动定位，Ctrl 拖方向，Shift 拖范围，Alt 平移')
    if(canvas.title!==label)canvas.title=label
  }
  return {
    bind(ctx){
      canvas.onpointerdown=e=>{
        if(e.button>1||drag)return
        const p=point(e),target=hit(p),anchor=local(p,mat())
        const kind=e.altKey||e.button===1?'pan':e.ctrlKey?'angle':target||(e.shiftKey?'both':'origin')
        if(!anchor&&kind!=='pan')return
        e.preventDefault();canvas.setPointerCapture(e.pointerId)
        drag={kind,x:cam.x,y:cam.y,u:p.x,v:p.y,pointer:e.pointerId,
          dx:target==='origin'&&anchor?anchor.x-draft.x:0,dy:target==='origin'&&anchor?anchor.y-draft.y:0}
        if(kind!=='pan'){
          ctx.play=false
          if(!target)move(e)
        }
      }
      canvas.onpointermove=e=>{if(!drag)update(e);else if(drag.pointer===e.pointerId)move(e)}
      canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>{
        if(drag?.pointer===e.pointerId)drag=null
      }
      canvas.onpointerleave=()=>{hover=null}
      canvas.onwheel=e=>{e.preventDefault();cam.zoom=Math.min(80,Math.max(.002,cam.zoom*Math.exp(-e.deltaY*.001)))}
    },
    paint(){
      handles=[]
      if(!guide.checked)return
      const g=canvas.getContext('2d'),m=mat(),z=cam.zoom,r=canvas.width/Math.max(canvas.clientWidth,1)
      const cx=canvas.width/2+(m.x+m.a*draft.x+m.b*draft.y-cam.x)*z
      const cy=canvas.height/2-(m.y+m.c*draft.x+m.d*draft.y-cam.y)*z
      const project=(x,y)=>[(m.a*x+m.b*y)*z,-(m.c*x+m.d*y)*z]
      const ray=(deg,len)=>{
        const a=deg*tau/360,[x,y]=project(Math.cos(a),Math.sin(a)),q=len*r/Math.max(1e-9,Math.hypot(x,y))
        return [x*q,y*q]
      }
      const teal='#79ecdb',gold='#ffca6a'
      const dot=(kind,[x,y],color,size=4)=>{
        handles.push({kind,x:x+cx,y:y+cy,radius:(size+5)*r})
        g.fillStyle=hover===kind||drag?.kind===kind?'#fff':color;g.strokeStyle='#0e2036'
        g.lineWidth=1.8*r;g.beginPath()
        if(kind==='width'||kind==='height')g.rect(x-size*r,y-size*r,2*size*r,2*size*r)
        else g.arc(x,y,size*r,0,tau)
        g.fill();g.stroke()
      }
      g.save();g.translate(cx,cy)
      if(draft.collision){
        const fy=canvas.height/2-(draft.floorY-cam.y)*z-cy
        g.strokeStyle='#ff9372';g.lineWidth=1.5*r;g.setLineDash([9*r,4*r]);g.beginPath()
        g.moveTo(-cx,fy);g.lineTo(canvas.width-cx,fy);g.stroke()
      }
      const w=draft.width/2,h=draft.height/2
      g.strokeStyle=teal;g.lineWidth=1.5*r;g.setLineDash([6*r,4*r]);g.beginPath()
      if(draft.area==='ellipse'){
        for(let i=0;i<=64;i++)g.lineTo(...project(w*Math.cos(i*tau/64),h*Math.sin(i*tau/64)))
      }else for(const [x,y] of [[w,h],[-w,h],[-w,-h],[w,-h]])g.lineTo(...project(x,y))
      g.closePath();g.stroke();g.setLineDash([])
      g.beginPath();g.moveTo(0,0)
      for(let i=0;i<=40;i++)g.lineTo(...ray(draft.angle+draft.spread*(i/40-.5),48))
      g.closePath();g.fillStyle='rgba(255,200,95,.12)';g.fill();g.strokeStyle=gold;g.stroke()
      const end=ray(draft.angle,76)
      g.beginPath();g.moveTo(0,0);g.lineTo(...end);g.stroke()
      dot('origin',[0,0],teal,6);dot('angle',end,gold,5)
      dot('spread',ray(draft.angle+draft.spread/2,48),gold)
      for(const [kind,x,y] of [['width',w,0],['height',0,h]]){
        const points=[project(x,y),project(-x,-y)]
        for(const p of points)if(handles.every(a=>Math.hypot(a.x-cx-p[0],a.y-cy-p[1])>16*r))dot(kind,p,teal)
      }
      if(drag&&drag.kind!=='pan'){
        const k=drag.kind,unit=['angle','spread'].includes(k)?'°':''
        const value=k==='origin'?draft.x+' / '+draft.y:k==='both'?draft.width+' × '+draft.height:draft[k]+unit
        g.font=12*r+'px monospace';g.fillStyle='#10223be8';g.fillRect(13*r,12*r,g.measureText(value).width+14*r,21*r)
        g.fillStyle='#fff';g.fillText(value,20*r,27*r)
      }
      g.restore()
    }
  }
}
