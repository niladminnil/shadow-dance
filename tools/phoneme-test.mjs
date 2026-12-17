import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {State} from '../src/editor/state.js'
import {planMouth} from '../src/core/lip-sync.js'
import {parseCues,timedMouthKeys} from '../src/core/phoneme-track.js'
import {makeCommands} from '../src/headless/commands.js'

const options={closed:'rest',open:'ah',half:'mid',rounded:'oo',teeth:'ss'}
const track={name:'line',start:2,trim:.5,length:1,pan:0,volume:1,fadeIn:0,fadeOut:0,asset:{duration:2,url:'data:audio/wav;base64,AA=='}}
const cue=(start,end,value)=>({start,end,value})
const keys=(table,params={})=>timedMouthKeys(table,track,{...options,...params}).map(k=>[k.time,k.name])
const intervals=[cue(0,.625,'AH0'),cue(.625,.75,'IH1'),cue(.75,.875,'IH1_E'),cue(1,1.125,'S'),cue(1.125,2,'OW')]
const arpabet={phonemes:intervals}
const expected=[[2,'ah'],[2.125,'mid'],[2.375,'rest'],[2.5,'ss'],[2.625,'oo'],[3,'rest']]
assert.deepEqual(keys(arpabet),expected)
assert.deepEqual(keys(JSON.stringify(arpabet)),expected)
assert.deepEqual(keys(intervals.map(c=>[c.start,c.end,c.value].join('\t')).join('\n')),expected)
const grid=`File type = "ooTextFile"
Object class = "TextGrid"
item []:
 item [1]:
  class = "IntervalTier"
  name = "words"
 item [2]:
  class = "IntervalTier"
  name = "phones"
  intervals: size = 5
`+intervals.map((c,i)=>`  intervals [${i+1}]:
    xmin = ${c.start}
    xmax = ${c.end}
    text = "${c.value}"`).join('\n')
assert.deepEqual(keys(grid),expected)
assert.deepEqual(keys({mouthCues:[cue(.5,1,'D'),cue(1,1.125,'F'),cue(1.125,2,'X')]}),[[2,'ah'],[2.5,'oo'],[2.625,'rest']])
assert.deepEqual(keys([cue(.5,2,'zh')],{mapping:{zh:'ah'}}),[[2,'ah'],[3,'rest']])
assert.deepEqual(keys([cue(.75,1,'汉')],{mapping:{'汉':'oo'}}),[[2,'rest'],[2.25,'oo'],[2.5,'rest']])
assert.throws(()=>keys([cue(.6,1,'unmapped')]),/Assign/)
assert.throws(()=>keys([cue(0,.5,'P')]),/overlap/)
assert.throws(()=>keys([cue(0,1.5,'S'),cue(.7,2,'P')]),/overlapping/)
assert.throws(()=>keys([cue(0,NaN,'P')]),/Invalid/)
assert.throws(()=>keys([cue(0,2,'constructor')]),/Assign/)
assert.throws(()=>keys(grid.replace('size = 5','size = 6')),/Incomplete/)
const state=new State()
state.loadDoc({bones:[{name:'root'}],slots:[{name:'mouth',bone:'root',attachment:'rest'}],
  skins:[{name:'default',attachments:{mouth:{rest:{},ah:{},oo:{},ss:{},mid:{}}}}],
  animations:{line:{slots:{mouth:{attachment:[{time:1,name:'ah'},{time:4,name:'rest'}]}}}},
  studio:{audioTracks:[track]}})
const cmd=makeCommands(state)['audio.mouth'],args={...options,track:0,slot:'mouth',cues:arpabet}
const stale=await planMouth(state,args)
let result=await cmd.run(args)
assert.equal(result.keys,expected.length)
assert.throws(()=>stale.apply(),/Project changed/)
const get=()=>state.doc.animations.line.slots.mouth.attachment.map(k=>[k.time,k.name])
assert.deepEqual(get(),[[1,'ah'],...expected,[4,'rest']])
await assert.rejects(cmd.run(args),/already exist/)
await assert.rejects(cmd.run({...args,replace:true,mapping:{S:'missing'}}),/Missing attachment/)
assert.equal(state.undoStack.length,1)
state.undo()
assert.deepEqual(get(),[[1,'ah'],[4,'rest']])
state.redo()
assert.deepEqual(get(),[[1,'ah'],...expected,[4,'rest']])
if(process.argv[2]){
  const file=parseCues(readFileSync(process.argv[2],'utf8'))
  const generated=timedMouthKeys(file,{start:0,trim:0,length:file.phonemes.at(-1).end},options)
  assert.ok(generated.length>2)
  console.log(JSON.stringify({intervals:file.phonemes.length,keys:generated.length}))
}
console.log('PASS ARPAbet, TextGrid, TSV, Rhubarb, mapping, trim, silence, validation, history and stale plan')
