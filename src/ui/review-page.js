import { reviewFormat,reviewVersion,noteLength,reviewLimit } from '../core/review.js'

// Deliberately self-contained. No source project, editor runtime or external resources.
function player(data) {
  const $=id=>document.getElementById(id)
  const {frames,animation,start,fps,bones,labels,fingerprint,format,version}=data
  $('title').textContent=animation
  $('play').textContent='▶'
  $('add').textContent=labels.add
  $('save').textContent=labels.save
  $('message').maxLength=data.noteLength
  $('message').placeholder=labels.note
  $('bone').setAttribute('aria-label',labels.bone)
  $('bone').add(new Option('—',''))
  for (const bone of bones) $('bone').add(new Option(bone,bone))
  const range=$('frame')
  range.min=start
  range.max=start+frames.length-1
  range.value=start
  let timer
  function stop() { clearInterval(timer);timer=null;$('play').textContent='▶' }
  function draw() {
    $('image').src=frames[+range.value-start]
    $('number').textContent='#'+range.value+' · '+fps+' FPS'
  }
  range.oninput=()=>{stop();draw()}
  $('play').onclick=()=>{
    if (timer) return stop()
    $('play').textContent='Ⅱ'
    timer=setInterval(()=>{range.value=+range.value===+range.max?start:+range.value+1;draw()},1000/fps)
  }
  $('message').onfocus=stop
  const notes=[]
  function refresh() {
    $('save').disabled=!notes.length
    $('list').replaceChildren()
    for (const [index,n] of notes.entries()) {
      const item=document.createElement('li')
      const link=document.createElement('button')
      link.textContent='#'+n.frame+' '+(n.bone||'')
      link.onclick=()=>{stop();range.value=n.frame;draw()}
      const remove=document.createElement('button')
      remove.textContent='×'
      remove.onclick=()=>{notes.splice(index,1);refresh()}
      item.append(link,' '+n.text+' ',remove)
      $('list').append(item)
    }
    $('add').disabled=notes.length>=data.reviewLimit
  }
  $('add').onclick=()=>{
    const text=$('message').value.trim()
    if (!text) return
    notes.push({animation,frame:+range.value,bone:$('bone').value||null,text})
    $('message').value=''
    refresh()
  }
  $('save').onclick=()=>{
    const blob=new Blob([JSON.stringify({format,version,fingerprint,notes})],{type:'application/json'})
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download='shadow-dance.review.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  draw()
  refresh()
}

export function reviewPage(data) {
  const safe=JSON.stringify({...data,format:reviewFormat,version:reviewVersion,noteLength,reviewLimit}).replaceAll('<','\\u003c')
  return new Blob([`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Shadow Dance · Review</title>
<style>
body{margin:2rem auto;width:min(92%,720px);background:#161b24;color:#eff4f9;font:16px system-ui;overflow-wrap:anywhere}
img{width:100%;background:#252c38;border-radius:12px}section{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:.8rem 0}
button,input,select,textarea{font:inherit;background:#2b3547;color:inherit;padding:.6em;border:0;border-radius:7px;min-width:0}
input,textarea{flex:1}button{cursor:pointer}button:disabled{opacity:.4}#add{background:#a9d4ff;color:#101723}li{margin:.5em 0}
</style><header>SHADOW DANCE / REVIEW</header><h2 id="title"></h2><img id="image" alt="">
<section><button id="play"></button><input type="range" id="frame"><output id="number"></output></section>
<section><select id="bone"></select><textarea id="message"></textarea><button id="add"></button></section>
<ul id="list"></ul><button id="save"></button><script>(${player.toString()})(${safe})</script>`],{type:'text/html'})
}
