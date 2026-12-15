import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { importParameters,exportParameters } from '../src/core/parameter-exchange.js'
import { sampleMulti } from '../src/core/skeleton.js'
import { openProjectFile,saveProject,importFiles } from '../src/editor/io.js'
const s=new State()
const id='ParamMouthOpenY'
const model={Target:'Model',Id:'EyeBlink',Segments:[0,1,0,1,0]}
const original={Version:3,Meta:{Duration:4,Fps:24},Curves:[model,{Target:'Parameter',Id:id,FadeInTime:.25,
  Segments:[0,0,0,1,1,1,1.3,1.8,1.7,1.8,2,1,2,3,0,3,4,.5]}],UserData:[{Time:.5,Value:'寸'}]}
const file=new File([JSON.stringify(original)],'face.motion3.json')
await importFiles(s,[{name:file.name,file}])
assert.equal(s.animName,'face')
const at=t=>sampleMulti(s.doc.animations.face.studioInputs[id],t,['value'])[0]
assert.equal(at(.5),.5)
assert.ok(at(1.5)>1.5)
assert.equal(at(2.5),1)
assert.equal(at(3.5),.5)
s.setTime(2.5)
assert.deepEqual(exportParameters(s,true).Parameters,[{Id:id,Value:1,Blend:'Overwrite'}])
const copy=new State()
await openProjectFile(copy,new Blob([(await saveProject(s,{download:false})).text]))
const out=exportParameters(copy)
assert.deepEqual(out.Curves,original.Curves)
assert.equal(out.Meta.TotalPointCount,9)
assert.equal(out.Meta.TotalSegmentCount,5)
assert.equal(out.Meta.TotalUserDataSize,3)
copy.doc.studio.inputs[0].value=.3
importParameters(copy,{Type:'Live2D Expression',Parameters:[{Id:id,Blend:'Multiply',Value:2},{Id:'Blink',Blend:'Add',Value:-.5}]},'face')
assert.equal(copy.animName,'face_2')
assert.deepEqual(exportParameters(copy,true).Parameters.map(i=>i.Value),[.6,-.5])
copy.undo()
assert.equal(copy.animName,'face')
assert.equal(copy.doc.studio.inputs.length,1)
assert.throws(()=>importParameters(copy,{Version:3,Curves:[{Id:'p',Target:'Parameter',Segments:[0,0,1]}]},'bad'))
assert.ok(!copy.doc.animations.bad)
console.log('motion3 / exp3 parameter curves, expression blend, user data, native round trip and undo passed')
