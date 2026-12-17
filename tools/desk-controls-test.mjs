import assert from 'node:assert/strict'
import {expression,applyCurve} from '../src/ui/desk-controls.js'
import {State} from '../src/editor/state.js'
import {createEmptyDoc} from '../src/core/spine.js'
assert.equal(expression(' = (x + .5) * -4 / 2 ',1),-3)
assert.equal(expression('1.5e2+ 3 * 2'),156)
for(const v of ['1/0','(','3 +','x = 1','x.x','3)2','0*Infinity','()','2**3',' '.repeat(10)])assert.throws(()=>expression(v,2))
const d=createEmptyDoc()
d.animations.take={bones:{root:{rotate:[{angle:3},{time:1,angle:20},{time:2,angle:40}]}}}
const s=new State()
s.loadDoc(d)
s.setAnim('take')
s.selectAllKeys()
assert.equal(applyCurve(s,[.42,0,.58,1]),2)
const keys=()=>s.doc.animations.take.bones.root.rotate
assert.notEqual(keys()[0].curve,keys()[1].curve)
assert.equal(keys()[2].curve,undefined)
s.undo();assert.equal(keys()[0].curve,undefined)
s.redo();assert.equal(keys()[0].curve[2],.58)
console.log('PASS numeric expressions, selected segments, undo and redo')
