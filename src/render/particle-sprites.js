// Procedural alpha masks are shared by all rigs. Each Renderer owns its GPU textures.
const masks=new Map()
export function particleSprite(shape) {
  if(masks.has(shape))return masks.get(shape)
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=96
  const g=canvas.getContext('2d')
  g.translate(48,48)
  g.fillStyle=g.strokeStyle='#fff';g.lineCap='round'
  if(shape.startsWith('ribbon-')){
    const gradient=g.createLinearGradient(0,-48,0,48)
    const stops=shape==='ribbon-edge'?[0,1,.34,.18,.08,.02,0]
      :shape==='ribbon-silk'?[0,.8,.94,1,.94,.8,0]:[0,.08,.33,1,.33,.08,0]
    stops.forEach((alpha,i)=>gradient.addColorStop(i/(stops.length-1),'rgba(255,255,255,'+alpha+')'))
    g.fillStyle=gradient;g.fillRect(-48,-48,96,96)
  }else if(shape==='glow'||shape==='smoke'){
    const gradient=g.createRadialGradient(0,0,0,0,0,48)
    const steps=shape==='smoke'?[.7,.65,.48,.25,.07,0]:[1,.82,.32,.14,.04,0]
    steps.forEach((alpha,i)=>gradient.addColorStop(i/(steps.length-1),'rgba(255,255,255,'+alpha+')'))
    g.fillStyle=gradient;g.fillRect(-48,-48,96,96)
  }else if(shape==='flake'){
    g.lineWidth=6
    for(let i=0;i<6;i++) {
      g.rotate(Math.PI/3);g.beginPath();g.moveTo(0,0);g.lineTo(42,0)
      g.moveTo(32,-12);g.lineTo(22,0);g.lineTo(32,12);g.stroke()
    }
  }else{
    g.beginPath()
    if(shape==='star'){
      g.moveTo(0,-47)
      for(let i=0;i<4;i++){g.quadraticCurveTo(5,-5,47,0);g.rotate(Math.PI/2)}
    }else if(shape==='petal'){
      g.moveTo(-44,7);g.bezierCurveTo(-5,-40,43,-26,42,-10)
      g.lineTo(30,-6);g.lineTo(45,-4);g.bezierCurveTo(38,26,-9,39,-44,7)
    }else if(shape==='spark'){
      g.moveTo(-47,0);g.lineTo(21,-9);g.quadraticCurveTo(67,0,21,9)
    }else g.arc(0,0,44,0,2*Math.PI)
    g.closePath();g.fill()
  }
  const entry={kind:'image',name:shape,image:canvas,particleMask:true}
  masks.set(shape,entry)
  return entry
}
