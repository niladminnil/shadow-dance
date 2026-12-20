// A path attachment is geometry, not a sampled animation. Retain its control
// weights, not a list of solved positions. Switches or FFD on the path slot
// require an attachment-aware solver, so keep the original whole-stack fallback.
export function pathIssue(sk){
  if(!sk.paths.length)return
  if(!/^4\./.test(sk.doc.skeleton?.spine))return '旧版路径语义'
  for(const c of sk.paths){
    const slot=c.target,name=slot?.data?.attachment
    const att=sk.defaultSkin.get(slot?.name)?.[name]
    const info=sk.pathInfo(att)
    if(!info||info.mode==='polyline'||!slot?.bone||!c.bones.length||c.bones.length!==c.data.bones?.length)
      return '非标准贝塞尔路径、目标或骨链'
    if(c.data.skin||sk.skinOrder.some(n=>n!=='default'&&sk.skins.get(n).get(slot.name)?.[name]))return '随皮肤变化的路径'
    if(!['tangent','chain','chainscale'].includes(c.rotateMode.toLowerCase()))return '未知路径旋转方式'
    if(!['percent','length','fixed'].includes(c.spacingMode))return '未知路径间距方式'
    if(Object.values(sk.animations).some(a=>a.slots?.[slot.name]?.attachment?.length||
      [a.deform,a.attachments].some(groups=>Object.values(groups||{}).some(s=>s?.[slot.name]?.[name]))))
      return '路径附件切换或变形'
    if(!att.vertices?.length||!att.vertices.every(Number.isFinite))return '路径顶点无效'
    if(att.bones){
      let j=0,total=0
      for(let i=0;i<info.vc;i++){
        const count=att.bones[j++]
        if(!Number.isInteger(count)||count<1||count>att.bones.length-j)return '路径权重无效'
        for(let k=0;k<count;k++)if(!sk.bones[att.bones[j++]])return '路径绑定骨骼不存在'
        total+=count
      }
      if(j!==att.bones.length||att.vertices.length!==3*total)return '路径权重长度无效'
    }else if(att.vertices.length!==2*info.vc)return '路径顶点数量无效'
    if(att.constantSpeed===false&&att.lengths.slice(0,info.curveCount).some((v,i,a)=>
        !Number.isFinite(v)||v<=(i?a[i-1]:0)))return '路径长度表无效'
  }
}

export function pathRecord(sk,c){
  const slot=c.target
  const att=sk.defaultSkin.get(slot.name)[slot.data.attachment]
  const {curveCount,vc}=sk.pathInfo(att)
  const vertices=[]
  let b=0,v=0
  for(let i=0;i<vc;i++){
    const count=att.bones?att.bones[b++]:1
    const point=[count]
    for(let j=0;j<count;j++)point.push(att.bones?att.bones[b++]:slot.bone.index,
      att.vertices[v++],att.vertices[v++],att.bones?att.vertices[v++]:1)
    vertices.push(point)
  }
  const nodes=vertices.slice(1,att.closed?vc:-1)
  if(att.closed)nodes.push(vertices[0],vertices[1])
  const bones=c.bones.map(b=>b.index),affected=new Set(bones),children=[]
  for(const id of sk.updateOrder)if(!affected.has(id)&&affected.has(sk.bones[id].parentIndex)){
    affected.add(id)
    children.push(id)
  }
  return {name:c.name,target:slot.bone.index,bones,children,lengths:c.bones.map(b=>b.length),nodes:nodes.flat(),
    curves:curveCount,fixed:att.constantSpeed===false?att.lengths.slice(0,curveCount):[],
    closed:!!att.closed,percent:c.positionMode==='percent',spacing:c.spacingMode,
    rotation:c.offsetRotation,mode:c.rotateMode.toLowerCase()}
}

export function pathChannels(anim,paths,add){
  for(const c of paths){
    const keys=(anim.paths||anim.path)?.[c.name]
    if(!keys)continue
    add(c.channel,Array.isArray(keys)?keys:keys.position,0,k=>k.value??k.position??0)
    add(c.channel+1,keys.spacing,0,k=>k.value??k.spacing??0)
    add(c.channel+2,keys.mix,0,k=>k.mixRotate??k.rotateMix??1)
    add(c.channel+3,keys.mix,1,k=>k.mixX??k.translateMix??1)
    add(c.channel+4,keys.mix,2,k=>k.mixY??k.mixX??k.translateMix??1)
  }
}
