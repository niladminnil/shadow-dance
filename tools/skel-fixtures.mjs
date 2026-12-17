// Independent data. The two art-bearing examples are the repository's own CC0 templates.
import { readFileSync } from 'node:fs'
import { normalizeDoc } from '../src/core/spine.js'

function exercise() {
  const turns=[.3,2,.8,3]
  const weighted=[1,0,0,0,1,2,0,4,0,.5,1,4,1,.5,1,1,2,5,1]
  const mesh={type:'mesh',uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3,vertices:weighted,width:12,height:16}
  return {
    skeleton:{spine:'4.2.0',width:128,height:120,referenceScale:60,images:'img/',audio:'sound/'},
    bones:[{name:'root'},{name:'arm',parent:'root',length:5},{name:'goal',parent:'root',x:4,y:8},
      {name:'lock',parent:'root',length:3},{name:'leaf',parent:'arm',x:4,inherit:'noScale'},{name:'rail',parent:'root'}],
    slots:[{name:'cut',bone:'arm',attachment:'mask'},{name:'layer',bone:'arm',attachment:'三角',dark:'111122'},
      {name:'rail',bone:'root',attachment:'guide'},{name:'token',bone:'leaf',attachment:'coin',blend:'additive'}],
    skins:[{name:'default',attachments:{
      cut:{mask:{type:'clipping',vertexCount:3,vertices:[0,0,4,0,4,4],end:'token'}},
      layer:{'三角':mesh,box:{type:'boundingbox',vertexCount:3,vertices:[0,0,1,0,0,1]},anchor:{type:'point',x:1,y:3}},
      rail:{guide:{type:'path',constantSpeed:false,vertexCount:6,vertices:[-1,0,0,0,1,0,3,0,4,0,5,0],lengths:[4,8]}},
      token:{coin:{path:'t',width:10,height:12,rotation:13,color:'ff0000ff',sequence:{count:3,start:1,digits:2}}}
    }},{name:'extra',bones:['leaf'],physics:['wind'],attachments:{layer:{link:{type:'linkedmesh',skin:'default',parent:'三角'}}}}],
    ik:[{name:'reach',order:0,bones:['arm'],target:'goal',mix:.7,softness:.1,stretch:true}],
    transform:[{name:'copy',order:1,bones:['lock'],target:'arm',local:true,rotation:7,mixX:.2}],
    path:[{name:'follow',order:2,bones:['rail'],target:'rail',rotateMode:'chainScale',position:.3}],
    physics:[{name:'wind',order:3,bone:'leaf',rotate:1,mass:2,windGlobal:true,wind:.2}],
    events:{'铃':{int:-42,float:2,string:'声',audio:'ring.ogg',volume:.5,balance:.2}},
    animations:{'挥手':{
      bones:{root:{translate:[{x:0,y:-2,curve:[...turns,...turns]},{time:1,x:4,y:3}],
        rotate:[{value:0,curve:'stepped'},{time:1,value:9}]},
        leaf:{translatex:[{value:8}],scaley:[{value:2}],shear:[{x:1,y:2}],inherit:[{inherit:'onlyTranslation'}]}},
      slots:{layer:{rgba2:[{light:'aaccee88',dark:'553311',curve:Array(7).fill([.3,.1,.8,.9]).flat()},
        {time:1,light:'ffffeeee',dark:'000033'}]},token:{attachment:[{name:'coin'},{time:1,name:null}],alpha:[{value:1},{time:1,value:0}]}},
      ik:{reach:[{mix:.3,softness:.2,curve:[...turns,...turns]},{time:1,mix:.6,softness:.4,bendPositive:false}]},
      transform:{copy:[{mixX:.4},{time:.8,mixX:.7}]},path:{follow:{spacing:[{value:1}],position:[{value:.25}],mix:[{mixX:.12}]}},
      physics:{wind:{mass:[{value:1}],reset:[{time:.4}]},'':{wind:[{value:.5}]}},
      attachments:{default:{layer:{'三角':{deform:[{curve:[.3,.1,.8,.9]},{time:1,offset:2,vertices:[-1,3,2,-1]}]}},
        token:{coin:{sequence:[{delay:.2,mode:'loop',index:1}]}}}},
      drawOrder:[{time:.5,offsets:[{slot:'token',offset:-1}]},{time:1}],
      events:[{time:.4,name:'铃'},{time:.8,name:'铃',int:0,string:'',balance:-1,volume:0}]
    }}
  }
}

function special43() {
  return {
    skeleton:{spine:'4.3.13'},
    bones:[{name:'root'},{name:'lever',parent:'root',x:1},{name:'follower',parent:'root'},{name:'tip',parent:'root'}],
    slots:[{name:'base',bone:'root',attachment:'tile'},{name:'copy',bone:'follower',attachment:'leaf'},{name:'last',bone:'tip'}],
    skins:[{name:'default',attachments:{
      base:{tile:{type:'mesh',vertices:[0,0,1,0,0,1],uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3}},
      copy:{leaf:{type:'linkedmesh',slot:'base',source:'tile'}},
      last:{hole:{type:'clipping',inverse:true,convex:true,end:'last',vertexCount:3,vertices:[0,0,2,0,2,2]}}
    }}],
    constraints:[{type:'slider',name:'phase',animation:'source',mix:1,time:0},
      {type:'transform',name:'turn',bones:['follower'],source:'lever',localTarget:true,localSource:true,clamp:true,
        properties:{x:{offset:1,to:{rotate:{offset:3,scale:2,max:40}}}}}],
    animations:{
      play:{color:'33bb44ff',bones:{lever:{translatex:[{value:0},{time:1,value:21}]}},
        slider:{phase:{time:[{value:0,curve:[.25,0,.75,1]},{time:1,value:1}]}},
        drawOrderFolder:[{slots:['copy','last'],keys:[{offsets:[{slot:'last',offset:-1}]},{time:1}]}]},
      source:{bones:{tip:{translatex:[{value:0},{time:1,value:5}]}},
        attachments:{default:{base:{tile:{deform:[{},{time:1,vertices:[2,1]}]}}}}},
    }
  }
}

export function skelFixtures(modern=false) {
  const list=['paper-robot','tide-lantern'].map(id=>{
    const raw=JSON.parse(readFileSync(new URL('../samples/'+id+'/'+id+'.json',import.meta.url)))
    return [id,normalizeDoc(raw)]
  })
  list.push(['exercise',normalizeDoc(exercise())])
  if (modern) {
    list.push(['unified',normalizeDoc(special43())])
    const driven=special43()
    Object.assign(driven.constraints[0],{bone:'lever',property:'x',local:true,from:1,scale:.04,to:.1,max:1})
    delete driven.animations.play.slider
    driven.animations.play.slider={phase:{mix:[{value:.25},{time:1,value:.75}]}}
    list.push(['driven',normalizeDoc(driven)])
    const scaled=normalizeDoc(exercise())
    Object.assign(scaled.physics[0],{scaleX:.6,scaleY:'volume',shearX:.15})
    Object.assign(scaled.ik[0],{scaleY:'volume',bendPositive:false})
    Object.assign(scaled.bones[1],{icon:'star',iconSize:1.7,iconRotation:18})
    list.push(['scaled',scaled])
  }
  return list
}
