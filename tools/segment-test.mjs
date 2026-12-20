import assert from 'node:assert/strict'
import {Compositor,sceneAt} from '../src/core/composition.js'
import {retargetStudio} from '../src/core/controller.js'
import {segmentIssue,layersAt} from '../src/core/segments.js'
import {validateDoc} from '../src/core/validate.js'
import {State} from '../src/editor/state.js'
const s=new State(),move=x=>({bones:{root:{translate:[{x},{time:2,x:x+20}]}}})
const a={clip:'A',start:0,length:2,offset:0,speed:1,loop:false},b={...a,clip:'B',start:1,loop:true}
const n={kind:'actor',name:'A',segments:[a,b]},cast={...structuredClone(n),name:'B',source:'guest'}
const shot={name:'cam',duration:4,nodes:[n]}
s.doc={bones:[{name:'root'}],slots:[],skins:[],animations:{A:move(0),B:move(100)},studio:{shots:[shot]}}
s.rebuild()
const c=new Compositor(s,null,new Map([['guest',s]]))
assert.deepEqual(validateDoc(s.doc).errors,[])
assert.equal(c.pose(n,1.5).rig.bones[0].pose.x,60)
assert.equal(c.pose(cast,1.5).rig.bones[0].pose.x,60)
assert.ok(c.pose(n,3).hidden)
assert.equal(sceneAt([shot,shot],4.1).index,1)
assert.equal(layersAt([{...a,speed:2,offset:1}],1.25,s.skel)[0].time,2)
assert.equal(layersAt([{...a,speed:2,offset:1,loop:true}],1.25,s.skel)[0].time,1.5)
assert.equal(segmentIssue([a,b,{...a,start:1.5}],4,s.doc).code,'SEGMENT_OVERLAP')
assert.equal(segmentIssue([a],1,s.doc).code,'SEGMENT_RANGE')
shot.nodes.push(cast)
retargetStudio(s.doc,'anim','A','wave')
assert.equal(n.segments[0].clip,'wave')
assert.equal(cast.segments[0].clip,'A')
retargetStudio(s.doc,'anim','wave',null)
assert.deepEqual(n.segments,[b])
console.log('PASS cast isolation, cuts, overlap, retime, hold, gaps and references')
