// Extend the bundled, original Paper Robot Courier art without altering its files.
export function prepareStudioSample(doc) {
  doc.skeleton.spine='4.2.0'
  doc.skins.push({name:'costume',attachments:{torso:{torso:{
    type:'mesh',path:'torso',width:114,height:99,hull:4,
    vertices:[-57,49.5,57,49.5,57,-49.5,-57,-49.5],
    uvs:[0,0,1,0,1,1,0,1],triangles:[0,1,2,2,3,0],
  }}}})
  doc.skins.push({name:'night',attachments:{torso:{torso:{
    type:'region',path:'torso',width:114,height:99,color:'8db7ffff',
  }}}})
  doc.events ||= {}
  doc.events.step={int:0,float:0,string:'foot'}
  const walk=doc.animations.walk
  walk.events=[{time:.3,name:'step',string:'left'},{time:.9,name:'step',string:'right'}]
  walk.drawOrder=[{time:.25,offsets:[{slot:'satchel',offset:7}]},{time:.6,offsets:[]}]
  walk.bones.root={translatex:[{time:0,value:-32},{time:.6,value:32},{time:1.2,value:-32}]}
  walk.deform={costume:{torso:{torso:[
    {time:0,vertices:[]},{time:.6,vertices:[-5,1,5,1,3,-2,-3,-2]},{time:1.2,vertices:[]},
  ]}}}
  doc.physics=[{name:'ribbon-wind',order:0,bone:'ribbon',rotate:.8,inertia:.5,wind:1.4,gravity:2,damping:.89,strength:85,mix:.7,fps:60}]
  doc.studio={
    inputs:[{name:'ParamAngleZ',min:-15,max:15,value:0,listener:'pointerX'},{name:'Move',min:0,max:1,value:0,listener:'pressed'}],
    drivers:[{input:'ParamAngleZ',target:'head',field:'rotation',from:-15,to:15,low:-15,high:15}],
    transitions:[
      {from:'idle',to:'walk',input:'Move',op:'>=',threshold:.5,fade:.18},
      {from:'walk',to:'idle',input:'Move',op:'<',threshold:.5,fade:.25},
    ],
    width:960,fps:24,shots:[
      {name:'Delivery',duration:2.4,start:{x:0,y:135,zoom:1.4},end:{x:0,y:145,zoom:1.8},nodes:[
        {name:'Partner',kind:'actor',x:-130,y:0,scale:.88,clip:'wave',skin:'night'},
        {name:'Depth',kind:'blur',a:'Partner',value:2.4},
        {name:'Courier',kind:'actor',x:65,clip:'walk',skin:'costume'},
        {name:'Final',kind:'blend',a:'Depth',b:'Courier',blend:'source-over'},
      ]},
      {name:'Hello',duration:2.3,start:{x:0,y:182,zoom:2.1},end:{x:5,y:190,zoom:2.7},nodes:[{name:'Courier',kind:'actor',clip:'wave'}]},
    ],
  }
  doc.animations.idle.studioInputs={ParamAngleZ:[{time:0,value:-6},{time:1.2,value:7},{time:2.4,value:-6}]}
  return doc
}
