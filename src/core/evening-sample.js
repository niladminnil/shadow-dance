import {wav} from './mixer.js'
import {particlePreset as preset} from './particles.js'

// All scenery, sound and curves are generated locally. These are editable shot layers.
function bell(notes) {
  const rate=24000
  const duration=1.6
  const samples=new Float32Array(rate*duration)
  for (const [time,hz] of notes) for(let i=Math.round(time*rate);i<samples.length;i++) {
    const t=i/rate-time, phase=t*hz*2*Math.PI
    samples[i]+=.27*Math.min(1,t*120)*Math.exp(-t*4.8)*(Math.sin(phase)+.23*Math.sin(phase*2.01))
  }
  const data=wav({getChannelData:()=>samples,sampleRate:rate,length:samples.length})
  let raw=''
  for(let i=0;i<data.length;i+=8192)raw+=String.fromCharCode(...data.subarray(i,i+8192))
  return {url:'data:audio/wav;base64,'+btoa(raw),file:'bells.wav',duration,peaks:Array.from({length:320},(_,i)=>Math.max(...samples.slice(i*120,(i+1)*120).map(Math.abs)))}
}
export function eveningSample(doc) {
  const lines=[]
  const line=(color,width,points,closed=false)=>lines.push({color,width,points,closed,fill:closed?color:null})
  const shape=(c,...p)=>line(c,.5,p,true)
  const box=(c,x,y,w,h)=>shape(c,[x,y],[x+w,y],[x+w,y+h],[x,y+h])
  const oval=(c,x,y,w,h=w)=>shape(c,...Array.from({length:36},(_,i)=>[x+w*Math.cos(i*Math.PI/18),y+h*Math.sin(i*Math.PI/18)]))
  box('#172846',-600,-200,1200,750)
  for(let i=0;i<65;i++) {
    const x=(i*107)%800-400,y=120+(i*59)%246
    oval(i%4?'#7396b0':'#fbd9a2',x,y,.6+i%3*.35)
    if(!(i%8)){line('#f9d6ad',1,[[x,y-6],[x,y+6]]);line('#f9d6ad',1,[[x-4,y],[x+4,y]])}
  }
  oval('#284462',190,235,60)
  oval('#f7ca84',190,235,47)
  oval('#ffe6ac',190,235,41)
  for(const y of [140,115,91]) box('#344668',-450,y,900,25)
  shape('#415479',[-500,0],[-500,170],[-300,228],[-126,96],[8,181],[125,112],[300,188],[500,120],[500,0])
  shape('#26415c',[-500,0],[-500,138],[-265,176],[-125,70],[25,136],[147,68],[256,161],[500,81],[500,0])
  for(let i=0;i<29;i++){
    const x=i*26-380,y=44+((i*17)%57)
    box('#1c354b',x,0,30,y)
    for(let j=0;j<3;j++)if((i+j)%3) box(i%2?'#ebac67':'#61a4ad',x+4+j*7,y-14,3,6)
  }
  box('#36505c',-500,-125,1000,157)
  box('#ac6660',-500,29,1000,6)
  box('#ffd190',-500,34,1000,2)
  for(let i=-6;i<7;i++)line('#263e53',2,[[i*57,28],[i*103,-125]])
  for(const y of [-60,-10,17])box('#223e4d',-500,y,1000,2)
  oval('#203948',60,-4,114,12);oval('#263948',-130,-5,82,9)
  box('#152d3e',-253,0,6,290);box('#e5ab70',-253,265,67,4);oval('#ffcb84',-250,291,7)
  const bg={kind:'vector',name:'Night',cels:[{time:0,lines}]}
  const flag={kind:'cloth',name:'Flag',x:-217,y:265,width:52,height:100,gravity:390,wind:260,damping:.036,color:'#ef784d',radius:12,cx:-242,cy:180}
  const art={kind:'blend',name:'Background',a:'Night',b:'Flag',blend:'source-over'}
  for(const shot of doc.studio.shots) {
    const actor=shot.nodes.at(-1).name
    shot.nodes=[...structuredClone([bg,flag,art]),...shot.nodes,{name:'Scene',kind:'blend',a:'Background',b:actor,blend:'source-over'}]
    shot.output='Scene'
  }
  const track=(name,start,pan,notes)=>({name,start,pan,trim:0,volume:.64,length:1.6,fadeIn:.01,fadeOut:.2,muted:false,solo:false,asset:bell(notes)})
  doc.studio.audioTracks=[track('Arrival',.2,-.45,[[0,440],[.3,659],[.6,880]]),track('Greeting',2.62,.3,[[0,554],[.22,659],[.44,988],[.76,880]])]
}

export function starlightSample(doc) {
  doc.studio.particles=[
    preset('stars',{name:'Antenna',bone:'antenna',space:'trail',x:2,y:30,rate:17,width:12,height:10,speed:39,endColor:'#ffa744'}),
    preset('lights',{name:'Fireflies',layer:'behind',width:330,height:215,y:98,rate:24,speed:23,opacity:.94,size:21,endSize:8,seed:781}),
    preset('sparks',{name:'Footsteps',clip:'walk',bone:'root',event:'step',y:9,angle:118,burst:22,seed:712}),
    preset('petals',{name:'Petals',clip:'wave',width:440,y:318,rate:12,speed:82,opacity:.9,seed:137})
  ]
}
