// Intervals are expressed on the original audio file's clock, in seconds.
// A shape can be overridden by exact label even for an unfamiliar phonetic alphabet.
export const maxCueBytes=4*1024*1024
const phoneGroups={
  closed:'SIL SP SPN PAU NSN <SIL> <EPS> +NOISE+ +SPN+ M B P',
  teeth:'F V S Z SH ZH CH JH TH DH',
  half:'IY IH EY Y NG K G T D N L R ER HH',
  rounded:'OW OY AO UH UW W',
  open:'AA AE AH AW AY AX EH'
}
const phones=new Map()
for(const [shape,letters] of Object.entries(phoneGroups)){
  for(const letter of letters.split(' '))phones.set(letter,shape)
}
const visemes=new Map(Object.entries({X:'closed',A:'closed',B:'teeth',C:'half',D:'open',
  E:'rounded',F:'rounded',G:'teeth',H:'half'}))

function longTextGrid(text){
  const tracks=text.split(/^\s*item\s*\[\d+\]\s*:\s*$/m).slice(1)
    .filter(block=>/^\s*class\s*=\s*"IntervalTier"\s*$/m.test(block))
  const phoneTracks=tracks.filter(block=>/^\s*name\s*=\s*"[^"]*(?:phone|音素)[^"]*"\s*$/im.test(block))
  const chosen=phoneTracks.length?phoneTracks:tracks
  if(chosen.length!==1)throw Error('Expected one phone IntervalTier in a long-format TextGrid')
  const pieces=chosen[0].split(/^\s*intervals\s*\[\d+\]\s*:\s*$/m)
  const count=Number(pieces.shift().match(/intervals:\s*size\s*=\s*(\d+)/)?.[1])
  if(!Number.isInteger(count)||count!==pieces.length)throw Error('Incomplete TextGrid tier')
  return pieces.map(block=>{
    const text=block.match(/^\s*text\s*=\s*"((?:[^"\n]|"")*)"\s*$/m)
    if(!text)throw Error('Invalid TextGrid label')
    return {start:Number(block.match(/^\s*xmin\s*=\s*([+\d.eE-]+)\s*$/m)?.[1]),
      end:Number(block.match(/^\s*xmax\s*=\s*([+\d.eE-]+)\s*$/m)?.[1]),
      value:text[1].replaceAll('""','"')||'SIL'}
  })
}
export function parseCues(source){
  if(typeof source==='string'){
    if(source.length>maxCueBytes)throw Error('Cue file exceeds 4 MiB')
    const text=source.trim()
    if(text.startsWith('{')||text.startsWith('['))source=JSON.parse(text)
    else if(text.includes('"TextGrid"'))source=longTextGrid(text)
    else source=text.split(/\r?\n/).map(row=>{
      const fields=row.split('\t')
      if(fields.length!==3||!fields[0].trim()||!fields[1].trim())throw Error('Expected start, end and phone, separated by tabs')
      return {start:Number(fields[0]),end:Number(fields[1]),value:fields[2]}
    })
  }
  const format=source?.mouthCues?'rhubarb':source?.format??'arpabet'
  const rows=Array.isArray(source)?source:source?.mouthCues??source?.phonemes
  if(!['arpabet','rhubarb'].includes(format)||!Array.isArray(rows)||!rows.length||rows.length>24000)
    throw Error('Expected 1–24000 ARPAbet or Rhubarb intervals')
  let previous=0
  const labels=new Set()
  const phonemes=rows.map((row,i)=>{
    const {start,end,value}=row||{}
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<previous||end<=start||end>86400||
      typeof value!=='string'||!value.trim()||value.length>48||/[\x00-\x1F]/.test(value))throw Error('Invalid or overlapping interval #'+(i+1))
    labels.add(value.trim())
    previous=end
    return {start,end,value:value.trim()}
  })
  if(labels.size>128)throw Error('Too many phone labels')
  return {format,phonemes}
}

export function suggestedMouth(format,label,options){
  const name=label.toUpperCase()
  const shape=format==='rhubarb'?visemes.get(name):phones.get(name.replace(/_[BIES]$/,'').replace(/[012]$/,''))
  if(!shape)return ''
  if(shape==='teeth')return options.teeth||options.half||options.open
  if(shape==='rounded')return options.rounded||options.open
  if(shape==='half')return options.half||options.open
  return options[shape]
}

export function timedMouthKeys(cues,track,options){
  const {closed,open,mapping={}}=options
  if(!closed||!open||closed===open||!mapping||typeof mapping!=='object'||Array.isArray(mapping))
    throw Error('Select distinct closed/open attachments and a valid mapping')
  const {format,phonemes}=parseCues(cues)
  const start=track.trim,stop=start+track.length
  const keys=[]
  function emit(time,name){
    const at=track.start+(time-start)
    if(keys.at(-1)?.name!==name)keys.push({time:at,name})
  }
  let cursor=start,count=0
  for(const cue of phonemes){
    if(cue.end<=start||cue.start>=stop)continue
    const name=Object.hasOwn(mapping,cue.value)?mapping[cue.value]:suggestedMouth(format,cue.value,options)
    if(typeof name!=='string'||!name)throw Error('Assign a mouth shape for '+cue.value)
    const t=Math.max(cue.start,start)
    if(cursor<t)emit(cursor,closed)
    emit(t,name)
    cursor=Math.min(stop,cue.end)
    count++
  }
  if(!count)throw Error('No cues overlap the trimmed track')
  if(cursor<stop)emit(cursor,closed)
  if(keys.at(-1)?.name!==closed)keys.push({time:track.start+track.length,name:closed})
  return keys
}
