import assert from 'node:assert/strict'
import {videoTracks} from '../src/core/video-tracks.js'
import {repairOcclusion,retargetMotion} from '../src/core/mocap.js'
const figure=(x,lean=0)=>{
  const points=Array.from({length:33},()=>[0,0,0])
  for(const [i,dx,y] of [[11,-.04,.25],[12,.04,.25],[23,-.03,.54],[24,.03,.54],[27,-.03,.82],[29,-.03,.85],[31,-.07,.85]])
    points[i]=[x+dx+(i<20?lean:0),y,.98]
  return points
}
const crowd=Array.from({length:31},(_,i)=>{
  const poses=[figure(.2+.02*i),figure(.81-.02*i,.09)]
  if(i===13)poses.shift()
  return {time:i/30,poses:i%2?poses.reverse():poses}
})
const tracks=videoTracks(crowd,640,400,30)
assert.equal(tracks.length,2)
assert.equal(tracks[0].detected,31)
assert.equal(tracks[1].detected,30)
for(const [i,f] of tracks[1].frames.entries()){
  if(i===13)assert.equal(f.points[23],null)
  else assert.equal(f.points[23][0],.2+.02*i-.03)
}
const cut=[...crowd.slice(0,2),...crowd.slice(27)]
assert.equal(videoTracks(cut,640,400,30).length,4)
const gap=[[1,2],null,[2,3],null,[4,5]].map(p=>[p])
assert.equal(repairOcclusion(gap,[0,.1,.2,.3,1]),1)
assert.deepEqual(gap[1][0],[1.5,2.5])
assert.equal(gap[3][0],null)
const rig={bones:[{name:'hips'},{name:'left-foot',parent:'hips',x:4,y:-10}]}
const capture={width:640,height:400,frames:Array.from({length:31},(_,i)=>({time:i/30,points:figure(.5)}))}
capture.frames[6].points[27]=null
capture.frames[18].points[27][1]=1.2
const lock=repairGaps=>retargetMotion(rig,capture,{lockFeet:true,repairGaps}).report
assert.equal(lock(false).lockedFrames,0)
assert.equal(lock(true).lockedFrames,30)
assert.equal(lock(true).repaired,1)
assert.equal(capture.frames[6].points[27],null)
console.log('PASS pose matching, crossing, gap, cut and ankle outlier')
