// Conservative texture-space tessellation. Keep every nonzero alpha and one
// pixel of filtering support. The 4.2/4.3 SKEL writer requires a single disk.
export function alphaMesh(width,height,rgba,detail=24){
  const w=width,h=height,n=w*h
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>16_777_216||
     rgba?.length!==n*4||!Number.isInteger(detail)||detail<6||detail>48)throw Error('Invalid layer surface')
  const step=Math.max(1,Math.ceil(Math.max(w,h)/detail))
  const cols=Math.ceil(w/step),rows=Math.ceil(h/step)
  const live=new Uint8Array(cols*rows),pixels=new Uint8Array(n)
  const min=(a,b)=>a<b?a:b,max=(a,b)=>a>b?a:b
  let count=0,islands=0,mass=0,sx=0,sy=0,xx=0,xy=0,yy=0,x0=w,y0=h,x1=0,y1=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,a=rgba[i*4+3]
    if(!a)continue
    pixels[i]=1;count++
    mass+=a;sx+=a*x;sy+=a*y;xx+=a*x*x;xy+=a*x*y;yy+=a*y*y
    x0=min(x0,x);x1=max(x1,x+1);y0=min(y0,y);y1=max(y1,y+1)
    const loX=Math.floor(max(x-1,0)/step),hiX=Math.floor(min(w-1,x+1)/step)
    const loY=Math.floor(max(y-1,0)/step),hiY=Math.floor(min(h-1,y+1)/step)
    for(let v=loY;v<=hiY;v++)for(let u=loX;u<=hiX;u++)live[v*cols+u]=1
  }
  if(!count)return null
  // Exact source island count, independent of mesh density.
  const queue=new Uint32Array(count)
  for(let i=0;i<n;i++){
    if(!pixels[i])continue
    islands++;pixels[i]=0;queue[0]=i
    let next=1
    for(let j=0;j<next;j++){
      const k=queue[j]
      if(k%w&&pixels[k-1]){queue[next++]=k-1;pixels[k-1]=0}
      if(k%w!==w-1&&pixels[k+1]){queue[next++]=k+1;pixels[k+1]=0}
      if(k>=w&&pixels[k-w]){queue[next++]=k-w;pixels[k-w]=0}
      if(k<n-w&&pixels[k+w]){queue[next++]=k+w;pixels[k+w]=0}
    }
  }
  sx/=mass;sy/=mass
  const axis=.5*Math.atan2(2*(xy/mass-sx*sy),xx/mass-sx*sx-yy/mass+sy*sy)
  // Join disconnected groups by narrow transparent bridges. Fill holes only
  // in the triangle topology. Source alpha stays untouched.
  const cells=live.length
  const adjacent=(i,visit)=>{
    if(i%cols)visit(i-1)
    if(i%cols!==cols-1)visit(i+1)
    if(i>=cols)visit(i-cols)
    if(i<cells-cols)visit(i+cols)
  }
  const joined=new Uint8Array(cells)
  const flood=(mask,start,accept)=>{
    const list=[]
    const push=i=>{if(!mask[i]&&accept(i)){mask[i]=1;list.push(i)}}
    for(const i of start)push(i)
    for(let i=0;i<list.length;i++)adjacent(list[i],push)
  }
  for(let i=0;i<cells;i++)if(live[i]&&!joined[i]){
    let nearest=-1,distance=Infinity
    let x=i%cols,y=Math.floor(i/cols)
    for(let j=0;j<cells;j++)if(joined[j]){
      const d=Math.abs(j%cols-x)+Math.abs(Math.floor(j/cols)-y)
      if(d<distance){nearest=j;distance=d}
    }
    if(nearest>=0){
      const tx=nearest%cols,ty=Math.floor(nearest/cols)
      while(x!==tx){x+=Math.sign(tx-x);live[y*cols+x]=1}
      while(y!==ty){y+=Math.sign(ty-y);live[y*cols+x]=1}
    }
    flood(joined,[i],k=>live[k])
  }
  // Remove point contacts, then flood the outside to find enclosed cells.
  let again=true
  while(again){
    again=false
    for(let y=0;y<rows-1;y++)for(let x=0;x<cols-1;x++){
      const i=y*cols+x
      if(live[i]===live[i+cols+1]&&live[i+1]===live[i+cols]&&live[i]!==live[i+1]){
        live[i]=live[i+1]=1;again=true
      }
    }
  }
  const outside=new Uint8Array(cells),edge=[]
  for(let i=0;i<cells;i++)if(i<cols||i>=cells-cols||!((i+1)%cols)||!(i%cols))edge.push(i)
  flood(outside,edge,k=>!live[k])
  const boundary=new Map(),indices=[],stride=cols+1
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const cell=y*cols+x
    if(outside[cell])continue
    const tl=y*stride+x,tr=tl+1,bl=tl+stride,br=bl+1
    if(!x||outside[cell-1])boundary.set(tl,bl)
    if(x===cols-1||outside[cell+1])boundary.set(br,tr)
    if(!y||outside[cell-cols])boundary.set(tr,tl)
    if(y===rows-1||outside[cell+cols])boundary.set(bl,br)
    indices.push(tl,tr,br,br,bl,tl)
  }
  const vertices=[],lookup=new Map()
  const add=k=>{
    if(!lookup.has(k)){
      lookup.set(k,vertices.length)
      vertices.push([min(w,(k%stride)*step),min(h,Math.floor(k/stride)*step)])
    }
    return lookup.get(k)
  }
  let first=boundary.keys().next().value,k=first
  while(boundary.has(k)&&!lookup.has(k)){add(k);k=boundary.get(k)}
  const hull=vertices.length
  const triangles=indices.map(add)
  if(k!==first||hull!==boundary.size||triangles.length!==3*(2*vertices.length-hull-2))throw Error('Non-manifold mesh')
  const coverage=indices.length/(6*cells)
  return {vertices,triangles,hull,w,h,islands,coverage,x0,x1,y0,y1,axis,cx:sx+.5,cy:sy+.5}
}
