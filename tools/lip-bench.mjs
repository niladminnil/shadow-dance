// Optional 16 kHz mono WAV. No recordings needed to run the synthetic baseline.
import {readFileSync} from 'node:fs'
import {mouthKeys} from '../src/core/lip-sync.js'

const hz=16000
const samples=(()=>{
  if(!process.argv[2])return Float32Array.from({length:hz*8},(_,i)=>i%8000<1500?0:.4*Math.sin(i*(i%8000<4200?.2:1.3)))
  const bytes=readFileSync(process.argv[2])
  if(bytes.readUInt16LE(20)!==1||bytes.readUInt16LE(22)!==1||bytes.readUInt32LE(24)!==hz||bytes.readUInt16LE(34)!==16)
    throw Error('Expected 16 kHz, PCM16, mono')
  const header=bytes.indexOf('data')
  return Float32Array.from({length:bytes.readUInt32LE(header+4)/2},(_,i)=>bytes.readInt16LE(header+8+2*i)/32768)
})()
const buffer={numberOfChannels:1,sampleRate:hz,length:samples.length,getChannelData(){return samples}}
const track={start:0,trim:0,length:samples.length/hz}
const options={closed:'closed',open:'open',teeth:'teeth',half:'half'}
function measure(fn){
  const times=[]
  let keys
  for(let i=-25;i<200;i++){
    const start=performance.now()
    keys=fn()
    if(i>=0)times.push(performance.now()-start)
  }
  times.sort((a,b)=>a-b)
  return {p50ms:times[99],p95ms:times[189],keys:keys.length,shapes:[...new Set(keys.map(k=>k.name))]}
}
console.log(JSON.stringify({seconds:track.length,rms:measure(()=>mouthKeys(buffer,track,options))}))
if(process.argv[3]){
  const {timedMouthKeys}=await import('../src/core/phoneme-track.js')
  const cues=JSON.parse(readFileSync(process.argv[3],'utf8'))
  console.log(JSON.stringify({phonemes:measure(()=>timedMouthKeys(cues,track,{...options,rounded:'round'}))}))
}
