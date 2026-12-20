import {licenseFiles} from './runtime-license.js'
import {unityTransitions} from './unity-godot-transitions.js'
import {pathIssue,pathRecord,pathChannels} from './unity-godot-path.js'
import {sliderIssue,sliderRecord} from './unity-godot-slider.js'
import {nativeEffects} from './unity-godot-fx.js'
import {nativePayload,nativeLimitations,contractFile,runtimeClip} from './runtime-contract.js'
// Unity live rigs store source keyframes, local mesh influences and one copy of each texture.
import { Skeleton, keyTime, sortedKeys, regionCorners } from './skeleton.js'
import { cloneDoc } from './spine.js'
import { parseColor, curveOf } from './math.js'
import { regionUV } from '../render/renderer.js'
import { zip } from './zip.js'
import {nativeSprings,nativePhysicsSupported} from './unity-godot-springs.js'
import { springChannels, springResets } from './unity-rig-physics.js'
import { liveTransform, transformRecord, transformMix, transformTracks } from './rig-transform.js'
import { motionSource } from './unity-rig-motion.js'
import { playerSource, shaderSource, verifySource, runnerSource } from './unity-rig-player.js'

const fields = ['x','y','rotation','scaleX','scaleY','shearX','shearY']
const colors = ['r','g','b','a']
const rgba = c => colors.map(k => c[k])
const matrix = w => [w.a,w.b,w.c,w.d,w.x,w.y]
const mix = (a,b,t) => a+(b-a)*t

function curveKey(k,next,channel,value,end,transform,t=keyTime(k),until=keyTime(next),legacy=false) {
  const result={time:t,value,mode:0}
  if (k.curve==='stepped') result.mode=1
  else if (k.curve==='inverse-stepped') result.mode=2
  else {
    const handles=k.curve==null && k.curveAbsolute?.[channel]
    const curve=curveOf(k,channel)
    if (handles?.length===4) {
      result.handles=[handles[0],transform(handles[1]),handles[2],transform(handles[3])]
      result.mode=3
    } else if (curve) {
      result.handles=[mix(t,until,curve[0]),mix(value,end,curve[1]),mix(t,until,curve[2]),mix(value,end,curve[3])]
      result.mode=legacy || curve!==k.curve || curve.length!==4 ? 4 : 3
    }
  }
  return result
}

function channels(sk,anim,ik,physics,transforms,sliders,paths,inputs) {
  const tracks=[]
  function add(index,keys,channel,read,transform=x=>x,legacy=false) {
    if (!keys?.length) return
    const ordered=sortedKeys(keys)
    const values=ordered.map(k=>transform(read(k)))
    tracks.push({index,keys:ordered.map((k,i)=>i===ordered.length-1
      ? {time:keyTime(k),value:values[i],mode:0}
      : curveKey(k,ordered[i+1],channel,values[i],values[i+1],transform,undefined,undefined,legacy))})
  }
  for (const bone of sk.bones) {
    const t=anim.bones?.[bone.name]
    if (!t) continue
    const base=bone.index*7
    add(base+2,t.rotate,0,k=>k.angle??0,x=>bone.setup.rotation+x)
    for (const [kind,index] of [['translate',0],['scale',3],['shear',5]]) {
      for (let i=0;i<2;i++) {
        const axis=i?'y':'x', split=t[kind+axis] || t[kind+axis.toUpperCase()]
        const setup=bone.setup[fields[index+i]], scale=kind==='scale'
        add(base+index+i,split || t[kind],split ? 0 : i,
          k=>k[split?'value':axis]??(scale?1:0), x=>scale ? setup*x : setup+x)
      }
    }
  }
  for (const slot of sk.slots) {
    const t=anim.slots?.[slot.name]
    if (!t) continue
    const base=sk.bones.length*7+slot.index*4
    for (const [keys,field,count] of [[t.color||t.rgba,'color',4],[t.rgb,'color',3],[t.twoColor||t.rgba2,'light',4],[t.rgb2,'light',3]]) {
      for (let i=0;i<count;i++) add(base+i,keys,i,k=>parseColor(k[field])[colors[i]])
      if (field==='light') {
        const darkBase=sk.bones.length*7+sk.slots.length*4+slot.index*3
        for (let i=0;i<3;i++) add(darkBase+i,keys,count+i,k=>parseColor(k.dark||'000000')[colors[i]])
      }
    }
    add(base+3,t.alpha,0,k=>k.value??slot.setupColor.a)
  }
  for (const c of ik) {
    add(c.channel,anim.ik?.[c.name],0,k=>k.mix??1)
    add(c.channel+1,anim.ik?.[c.name],1,k=>k.softness??0)
  }
  for (const c of sliders) {
    add(c.channel,anim.slider?.[c.name]?.time,0,k=>k.value??1)
    add(c.channel+1,anim.slider?.[c.name]?.mix,0,k=>k.value??1)
  }
  for (const input of inputs) if (Object.hasOwn(anim.studioInputs||{},input.name))
    add(input.channel,anim.studioInputs[input.name],0,k=>k.value??0,x=>x,true)
  pathChannels(anim,paths,add)
  transformTracks(anim,transforms,add)
  springChannels(anim,physics,add)
  return tracks
}

function buildArt(slot,name,att,entry,page,texture,flipV,bones) {
  const region=entry.region, mesh=!!att.type && att.type!=='region'
  const mask=att.type==='clipping'
  const uv=[], points=mesh ? att.uvs : [0,1,0,0,1,0,1,1]
  const num=mask ? att.vertexCount ?? (!att.bones && att.vertices?.length/2) : points?.length/2
  if (!Number.isInteger(num) || num<3) throw new Error('Unity 网格或裁剪轮廓顶点不足 '+name)
  const vertices=mesh?att.vertices:regionCorners(att)
  const bind=[], counts=[], joints=[]
  if (!vertices?.length) throw new Error('Unity 网格数据不完整 '+name)
  let cursor=0
  for (let n=0;n<num*2;n+=2) {
    let u=points?.[n],v=points?.[n+1],x=vertices[n],y=vertices[n+1]
    if (region && !mesh && region.originalWidth>0 && region.originalHeight>0) {
      u=(region.offsetX+u*region.width)/region.originalWidth
      v=(region.originalHeight-region.offsetY-region.height+v*region.height)/region.originalHeight
      x=vertices[2]+(vertices[4]-vertices[2])*u+(vertices[0]-vertices[2])*v
      y=vertices[3]+(vertices[5]-vertices[3])*u+(vertices[1]-vertices[3])*v
    }
    if (region) [u,v]=regionUV(region,page.width,page.height,u,v)
    if (!mask) uv.push(u,mesh && flipV ? v : 1-v)
    if (mesh && att.bones) {
      const count=att.bones[cursor++]
      if (!Number.isInteger(count) || count<1 || count>att.bones.length-cursor) throw new Error('Unity 权重数量错误 '+name)
      counts.push(count)
      for (let k=0;k<count;k++) joints.push(att.bones[cursor++])
    } else {
      counts.push(1); joints.push(slot.boneIndex); bind.push(x,y,1)
    }
  }
  const packed=mesh && att.bones ? Array.from(vertices) : bind
  const triangles=mask?[]:mesh?Array.from(att.triangles||[]):[0,1,2,2,3,0]
  if ((mesh && (att.bones ? cursor!==att.bones.length : vertices.length!==num*2)) || (!mask && !triangles.length) || triangles.length%3 || triangles.some(i=>!Number.isInteger(i)||i<0||i>=counts.length)
      || joints.some(i=>!Number.isInteger(i)||i<0||i>=bones) || joints.length*3!==packed.length
      || !packed.every(Number.isFinite) || !uv.every(Number.isFinite)) throw new Error('Unity 网格索引或顶点错误 '+name)
  return {name,slot:slot.index,texture,pma:!!(page?.image && page.pma),counts,joints,bind:packed,triangles,uv,tint:rgba(parseColor(att.color))}
}

// Convert the constrained world transform back into a local matrix. Unaffected
// bones keep their exact original curves and cost no samples in the file.
function local(b) {
  const w=b.world, p=b.parent?.world
  if (!p) return matrix(w)
  const det=p.a*p.d-p.c*p.b
  if (Math.abs(det)<1e-10) return null
  const x=w.x-p.x,y=w.y-p.y
  return [(p.d*w.a-p.b*w.c)/det,(p.d*w.b-p.b*w.d)/det,
    (p.a*w.c-p.c*w.a)/det,(p.a*w.d-p.c*w.b)/det,(p.d*x-p.b*y)/det,(p.a*y-p.c*x)/det]
}
async function residuals(sk,raw,clip,skin,warnings) {
  const steps=Math.ceil(clip.duration*60)
  if (steps>108000) throw new Error('单段约束动画超过 30 分钟，请拆分后导出')
  const entries=new Map()
  for (let i=0;i<=steps;i++) {
    if (i%120===119) await new Promise(resolve=>setTimeout(resolve,0))
    const t=steps ? clip.duration*i/steps : 0
    raw.applyAnimationAtTime(clip.name,t,false)
    sk.applyAnimationAtTime(clip.name,t)
    for (const b of sk.bones) {
      if (!b.active) continue
      const m=local(b)
      if (!m) { warnings.add('父骨骼缩放为零时，子骨骼使用原始局部姿态'); continue }
      const p=raw.bones[b.index].pose
      const a=(p.rotation+p.shearX)*Math.PI/180, y=(p.rotation+p.shearY+90)*Math.PI/180
      const base=[Math.cos(a)*p.scaleX,Math.cos(y)*p.scaleY,Math.sin(a)*p.scaleX,Math.sin(y)*p.scaleY,p.x,p.y]
      const delta=m.map((x,k)=>Math.round((x-base[k])*1e8)/1e8)
      if (!delta.some(x=>x!==0)) continue
      if (!entries.has(b.index)) entries.set(b.index,new Array((steps+1)*6).fill(0))
      const values=entries.get(b.index)
      for (let k=0;k<6;k++) values[i*6+k]=delta[k]
    }
  }
  for (const [bone,values] of entries) {
    const constant=values.every((x,k)=>x===values[k%6])
    clip.corrections.push({skin,bone,values:constant?values.slice(0,6):values})
  }
}

function ikFlags(k,index) {
  return {index,time:keyTime(k),bendPositive:k.bendPositive!==false,compress:!!k.compress,stretch:!!k.stretch}
}

function makeClip(sk,doc,name,sources,artwork,ik=[],physics=[],transforms=[],sliders=[],paths=[],inputs=[]) {
  const anim=doc.animations[name] || {}
  const switches=[],orders=[],deforms=[],sequences=[]
  for (const slot of sk.slots) {
    for (const k of anim.slots?.[slot.name]?.attachment||[]) switches.push({time:keyTime(k),slot:slot.index,name:k.name||''})
  }
  const times=new Set([...(anim.drawOrder||[]),...(anim.drawOrderFolder||[]).flatMap(f=>f.keys||[])].map(keyTime))
  for (const time of [...times].sort((a,b)=>a-b)) {
    sk.applyAnimationAtTime(name,time,false)
    orders.push({time,slots:sk.drawOrder.slice()})
  }
  sources.forEach((source,art)=>{
    const s=source.timeline||source
    if (artwork[art].frames?.length) {
      const timeline=anim.attachments?.[source.skin]?.[source.slot]?.[source.name] || anim.attachments?.[s.skin]?.[s.slot]?.[s.name]
      const keys=sortedKeys(timeline?.sequence||[]).map(k=>({
        time:keyTime(k),index:k.index??0,delay:k.delay??0,mode:String(k.mode||'hold').toLowerCase(),
      }))
      if (keys.length) sequences.push({art,keys})
    }
    const keys=anim.deform?.[s.skin]?.[s.slot]?.[s.name]
    if (keys?.length) deforms.push({art,keys:sortedKeys(keys).map(k=>({
      time:keyTime(k),offset:k.offset||0,values:Array.from(k.vertices||[]),
      curve:curveKey({curve:k.curve},{},0,0,1,x=>x,0,1,!/^4\./.test(doc.skeleton?.spine)),
    }))})
  })
  const {duration,events}=runtimeClip(doc,name)
  return {name,duration,tracks:channels(sk,anim,ik,physics,transforms,sliders,paths,inputs),resets:springResets(anim,physics),
    ikFlags:sortedKeys(ik.flatMap((c,i)=>(anim.ik?.[c.name]||[]).map(k=>ikFlags(k,i)))),events,orders,deforms,sequences,
    switches:sortedKeys(switches),corrections:[]}
}

async function imageBytes(image) {
  if (image instanceof Blob && image.type==='image/png') return new Uint8Array(await image.arrayBuffer())
  const canvas=typeof image.toBlob==='function'?image:document.createElement('canvas')
  if (canvas!==image) {
    canvas.width=image.naturalWidth||image.width
    canvas.height=image.naturalHeight||image.height
    canvas.getContext('2d').drawImage(image,0,0)
  }
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
  if (!blob) throw new Error('Unity 纹理编码失败')
  return new Uint8Array(await blob.arrayBuffer())
}

export async function exportUnityRig(state,opts={}) {
  const doc=cloneDoc(state.doc)
  if (!doc?.bones?.length) throw new Error('请先打开含骨骼的工程')
  if (!Object.keys(doc.animations||{}).length) doc.animations={setup:{}}
  const sk=new Skeleton(doc),warnings=new Set(),images=new Map(),seen=new Map(),sources=[]
  const skinLayers=sk.skinOrder.map(name=>[name])
  let initialSkin=state.skel?.activeSkin || 'default'
  if (!sk.skins.has(initialSkin)) initialSkin='default'
  const current=state.skel?.skinLayers?.filter(s=>sk.skins.has(s))
  const defaultMembership=sk.skinMembership.get('default')
  const defaultIsFallback=current?.length===2 && current[0]==='default' &&
    !Object.values(defaultMembership||{}).some(set=>set.size)
  if (current?.length>1 && !defaultIsFallback) {
    initialSkin=current.join(' + ')
    while (sk.skins.has(initialSkin)) initialSkin+='*'
    skinLayers.push(current.slice())
  }
  const rig={schema:1,initialClip:sk.animNames.includes(state.animName) ? state.animName : sk.animNames[0],initialSkin,
    bones:sk.bones.map(b=>({name:b.name,parent:b.parentIndex})),topology:sk.updateOrder,
    slots:sk.slots.map(s=>({name:s.name,attachment:s.data.attachment||'',blend:s.blend})),
    setup:sk.bones.flatMap(b=>fields.map(k=>b.setup[k])).concat(sk.slots.flatMap(s=>rgba(s.setupColor))),
    art:[],skins:[],clips:[]}
  if (doc.studio?.shots?.length) warnings.add('导出角色本体，镜头、场景合成保留在工程内')
  const hasDark=sk.slots.some(s=>s.data.dark) || sk.animNames.some(n=>Object.values(doc.animations[n].slots||{}).some(t=>t.twoColor||t.rgba2||t.rgb2))
  if (hasDark) {
    rig.schema=2
    rig.hasDark=true
    rig.setup=rig.setup.concat(sk.slots.flatMap(s=>rgba(parseColor(s.data.dark||'000000')).slice(0,3)))
  }
  for (const layers of skinLayers) {
    sk.setSkinLayers(layers)
    sk.resetPose(false)
    const items=[]
    for (const slot of sk.slots) {
      if (!slot.bone?.active || state.hiddenSlots?.has(slot.name)) continue
      const names=new Set(sk.skinLookupOrder.flatMap(n=>Object.keys(sk.skins.get(n)?.get(slot.name)||{})))
      for (const name of names) {
        const att=sk.getAttachment(slot.index,name)
        if (!att) continue
        // One mesh object may be shared by several slots with distinct bindings.
        const binding=JSON.stringify([sk.attachmentSource.get(att).skin,slot.index,name])
        if (att.type==='clipping') {
          if (!seen.has(binding)) {
            const mask=buildArt(slot,name,att,{},null,-1,false,sk.bones.length)
            const end=att.end ? sk.slotByName.get(att.end) : null
            if (att.end && !end) warnings.add('裁剪结束槽不存在，将持续至帧尾 '+att.end)
            seen.set(binding,rig.art.length)
            rig.schema=2
            rig.hasMasks=true
            rig.art.push({...mask,mask:true,inverse:!!att.inverse,endSlot:end?.index??-1})
            sources.push(sk.attachmentSource.get(att))
          }
          items.push(seen.get(binding))
          continue
        }
        if (att.type && !['region','mesh','linkedmesh'].includes(att.type)) continue
        if (!seen.has(binding)) {
          const seq=att.sequence
          const count=Number.isInteger(seq?.count) && seq.count>0 ? seq.count : 1
          if (count>65520) throw new Error('附件序列超过 ZIP 容量 '+name)
          const frames=[]
          for (let i=0;i<count;i++) {
            const suffix=seq?.count>0 ? String((seq.start??1)+i).padStart(Math.min(16,seq.digits??0),'0') : ''
            const entry=state.assets.resolve((att.path||name)+suffix)
            const page=entry?.region ? state.assets.pageFor(entry.region) : null
            const image=page?.image || entry?.image
            if (!image) {
              warnings.add('找不到纹理 '+slot.name+'/'+name+suffix)
              frames.push(-1)
              continue
            }
            if (!images.has(image)) images.set(image,images.size)
            frames.push(rig.art.length)
            sources.push(sk.attachmentSource.get(att))
            rig.art.push(buildArt(slot,name,att,entry,page,images.get(image),state.meshFlipV,sk.bones.length))
          }
          const first=frames.find(i=>i>=0)
          if (first==null) continue
          if (count>1) {
            rig.art[first].frames=frames
            rig.art[first].setupFrame=seq.setup??0
          }
          seen.set(binding,first)
        }
        items.push(seen.get(binding))
      }
    }
    rig.skins.push({name:layers.length>1?initialSkin:layers[0],items})
  }
  if (rig.art.some(a=>a.pma)) rig.schema=2
  if (!images.size && sk.slots.some(s=>!sk.paths.some(c=>c.target===s))) throw new Error('Unity 未找到可渲染的图集或图片，请检查贴图及可见性')
  const constraints=['ik','transform','path','physics','slider']
  const complex=doc.studio?.drivers?.length || sk.bones.some(b=>b.transform!=='normal')
    || sk.animNames.some(n=>Object.values(doc.animations[n].bones||{}).some(t=>t.inherit))
  // Solve a supported constraint graph as a unit. Mixing sampled corrections
  // and live solves arbitrarily would double-apply some ancestors.
  const issue=sliderIssue(sk)||pathIssue(sk)
  if (issue) warnings.add(issue+'，保留整组约束采样。')
  const live=(sk.constraints.length || doc.physics?.length) && !complex &&
    !issue && sk.transforms.every(liveTransform)
    && !sk.bones.some(b=>b.skinRequired) && nativePhysicsSupported(sk,doc)
    && sk.iks.every(c=>!c.data.skin && c.target && c.bones.length===c.data.bones?.length
      && (c.bones.length===1 || c.bones.length===2 && c.bones[1].parent===c.bones[0]))
  if (live) {
    rig.schema=2
    rig.modern=/^4\.3\b/.test(doc.skeleton?.spine)
    rig.ik=sk.constraints.filter(c=>c.kind==='ik').map((c,i)=>{
      const channel=rig.setup.length
      rig.setup.push(c.setup.mix,c.setup.softness)
      return {name:c.name,root:c.bones[0].index,child:c.bones[1]?.index??-1,target:c.target.index,channel,
        uniform:c.setup.uniform,volume:c.data.scaleY==='volume',length:c.bones.at(-1).length,setup:ikFlags(c.setup,i)}
    })
  }
  if (live && (sk.transforms.length || sk.sliders.length || sk.paths.length)) {
    // Schema 3 adds interleaved transforms. Older players must reject these data
    // instead of silently discarding transforms removed from the sampled track.
    rig.schema=3
    rig.follows=sk.constraints.filter(c=>c.kind==='transform').map(c=>{
      const channel=rig.setup.length
      rig.setup.push(...transformMix(c))
      return {...transformRecord(c),channel}
    })
    if (sk.sliders.length) {
      rig.schema=4
      rig.sliders=sk.constraints.filter(c=>c.kind==='slider').map(c=>{
        const channel=rig.setup.length
        rig.setup.push(c.setup.time,c.setup.mix)
        return {...sliderRecord(sk,c),channel}
      })
    }
    if (sk.paths.length) {
      rig.schema=4
      rig.paths=sk.constraints.filter(c=>c.kind==='path').map(c=>{
        const channel=rig.setup.length
        const p=c.setup
        rig.setup.push(p.position,p.spacing,p.rotateMix,p.translateMix,p.translateMixY)
        return {...pathRecord(sk,c),channel}
      })
    }
    let ik=0, follow=0, slider=rig.ik.length, path=slider+sk.sliders.length
    rig.stack=sk.constraints.map(c=>c.kind==='ik' ? ik++ : c.kind==='slider' ? slider++ : c.kind==='path' ? path++ : ~follow++)
  }
  if (live) {
    nativeSprings(sk,doc,rig,skinLayers)
    if (rig.physics?.some(c=>c.scoped)) {
      rig.schema=4
      rig.stack??=rig.ik.map((_,i)=>i)
    }
  }
  unityTransitions(doc,rig,warnings)
  const corrected=!live && (constraints.some(k=>doc[k]?.length) || complex)
  if (corrected) warnings.add('此约束或驱动组合使用约 60 Hz 局部差量，手动控制不会重算约束')
  const perSkin=doc.path?.length || sk.bones.some(b=>b.skinRequired) || constraints.some(k=>doc[k]?.some(c=>c.skin))
  const raw=corrected ? new Skeleton({...doc,ik:[],transform:[],path:[],physics:[],slider:[]}) : null
  if (raw) raw.rawPose=true
  for (const name of sk.animNames) {
    const clip=makeClip(sk,doc,name,sources,rig.art,rig.ik,rig.physics,rig.follows,rig.sliders,rig.paths,rig.inputs)
    if (raw) {
      for (let i=0;i<(perSkin?skinLayers.length:1);i++) {
        sk.setSkinLayers(skinLayers[i]); raw.setSkinLayers(skinLayers[i])
        await residuals(sk,raw,clip,perSkin?i:-1,warnings)
      }
    }
    rig.clips.push(clip)
  }
  rig.fx=nativeEffects(doc,skinLayers,rig.clips,warnings,state.assets,images)
  nativeLimitations(doc,warnings)
  rig.textureCount=images.size
  if (images.size>65520) throw new Error('纹理数量超过 ZIP 容量')
  const directory='Assets/Resources/ShadowDanceRig/'
  const files=[
    ...licenseFiles(),
    contractFile(doc,'unity',live?'live':'sampled',warnings),
    {name:'Assets/ShadowDanceMotion.cs',data:motionSource},
    {name:'Assets/ShadowDanceRig.cs',data:playerSource},
    {name:'Assets/Editor/ShadowDanceRigVerify.cs',data:verifySource},
    {name:'Verify-UnityRig.ps1',data:runnerSource},
    {name:directory+'VertexColor.shader',data:shaderSource},
    {name:directory+'rig.json',data:JSON.stringify(rig,(_,value)=>{
      if (typeof value==='number' && !Number.isFinite(value)) throw new Error('Unity 数据中存在无效数值')
      return value
    })},
    {name:'README.txt',data:'\uFEFF'+guide(rig,warnings)},
  ]
  for (const [image,id] of images) files.push({name:directory+'tex'+id+'.bytes',data:await imageBytes(image)})
  const name=String(state.projectName||'ShadowDance').replace(/[\\/:*?"<>|]/g,'_')+'-Unity实时骨骼.zip'
  return {blob:new Blob([zip(nativePayload(files,opts.dataOnly))],{type:'application/zip'}),name,warnings:[...warnings]}
}

function guide(rig,warnings) {
  return [
    '影舞 · Unity 实时骨骼播放包 0.8',
    '将 Assets 内的文件复制到 Unity 工程的 Assets。创建空物体，添加 ShadowDanceRig 组件，使用正交相机查看。默认每单位 100 像素。每个场景可创建多个实例。',
    '多套角色共用两个运行脚本及着色器。将额外角色的 rig.json 和 tex*.bytes 放到 Resources 下的新子目录，设置组件的 resourceFolder。脚本和同名资源切勿重复覆盖。',
    '动作  '+rig.clips.map(c=>c.name).join(' / '),'皮肤  '+rig.skins.map(s=>s.name).join(' / '),
    '裁剪范围包含结束插槽。支持可变形的简单凹多边形、反向裁剪和多层蒙版，避免让轮廓在动画中自交。',
    '支持插槽双色染色，亮色和暗色各自按曲线采样。更新时请同时替换播放器、求值器和着色器，并保留原资源备份。',
    '在 Start 中取得 var actor = GetComponent<ShadowDanceRig>();',
    'actor.Play("'+rig.initialClip+'", true, 0.18);    // 以秒为单位，从当前骨骼姿势与颜色淡入。附件、层级、FFD 从目标动作读取。',
    'actor.SelectSkin("'+rig.initialSkin+'");',
    'actor.motion.OnEvent += e => Debug.Log(e.name + " " + e.stringValue);',
    'actor.SetBone("'+rig.bones[0].name+'", 0, 0, 10);    // 局部平移和旋转增量，传入三个零后复原',
    'actor.Seek(0.25);    // 静默定位，不发事件。暂停时可用 actor.Advance(0.016) 手动推进。',
    'actor.motion.GetWorld("'+rig.bones[0].name+'");    // 返回角色内部的世界矩阵，单位为项目像素',
    '实时计算骨骼层级、曲线、权重和网格变形。',
    ...(rig.ik?.length ? ['运行时实时求解 IK，可用 SetBone 改变目标并观察骨链响应。'] : []),
    ...(rig.schema===4 ? ['本包为 schema 4，支持按优先级实时求解路径、骨骼滑块、IK 和变换约束。请同时更新播放器和求值器。'] : []),
    ...(rig.schema===3 ? ['本包为 schema 3，变换约束与 IK 按优先级交错求解。请同时更新播放器和求值器。'] : []),
    ...(rig.physics?.length ? ['按约束帧率实时模拟物理，支持皮肤限定。SetWind / SetGravity 按约束名覆盖风力和重力，ClearWind / ClearGravity 恢复。下一步生效，显式 Seek 按当前输入重建，最多回放 600 步。切换动作、换装或循环重置模拟。'] : []),
    '解压到独立目录后运行 PowerShell 命令 .\\Verify-UnityRig.ps1 -UnityExe "路径\\Unity.exe"。脚本新建临时项目，保留验收日志及渲染截图。',
    ...(rig.transitions?.length?['启用 actor.autoTransitions 后，SetInput 设置转换条件，ClearInputs 恢复动画输入。支持全部、任意及持续时间。']:[]),
    '导出提示',...([...warnings].length?[...warnings]:['无']),
  ].join('\r\n')
}
