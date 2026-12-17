// Generate a self-contained swipe viewer from a completed WebGL round.
// It contains only the measured, original CC0 screenshots and numeric results.
import {readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const folder=process.argv[2],output=process.argv[3]
if (!folder || !output) throw Error('Usage: node tools/compare-gallery.mjs <WebGL result folder> <new.html>')
const report=JSON.parse(await readFile(resolve(folder,'report.json'),'utf8'))
const names={shadow:'影舞',rigby:'Rigby2D',bone:'Bone 2D',openbone:'OpenBone',spine42:'Spine Core 4.2'}
const table={}
for(const [engine,name] of Object.entries(names)) {
  const row=report.runs.find(item=>item.engine===engine)
  assert.ok(row?.scene?.diffs)
  table[engine]={name,frames:{}}
  for(const clip of ['idle','walk','wave']) {
    const key=engine+'-'+clip+'.png'
    const record=row.captures.find(r=>r.file===key)
    const image=await readFile(resolve(folder,key))
    assert.equal(createHash('sha256').update(image).digest('hex'),record.sha256,key)
    const info=row.scene.diffs.find(c=>c.clip===clip)
    const frame=info.images.find(i=>i.i===24)
    assert.ok(Number.isSafeInteger(frame.pixels)&&frame.pixels>=0&&Number.isFinite(info.translation))
    table[engine].frames[clip]={src:'data:image/png;base64,'+image.toString('base64'),
      pixels:frame.pixels,translation:info.translation}
  }
}
const data=JSON.stringify(table).replaceAll('<','\\u003c')
const html=`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>影舞 · 五方骨架对照</title>
<style>
*{box-sizing:border-box}body{background:#16191c;color:#ecebe7;font:15px/1.55 system-ui,"Microsoft YaHei",sans-serif;margin:auto;padding:clamp(16px,4vw,46px);max-width:1250px}
header,main,nav,.labels{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}
header{margin-bottom:24px} small,label,h2{color:#d4bc89;letter-spacing:.05em}h1{margin:4px 0 0;font-size:clamp(20px,3vw,32px);line-height:1.2}
main{align-items:flex-start;gap:28px}section{flex:3;min-width:min(100%,390px)}aside{flex:1;min-width:min(100%,270px)}
nav{gap:8px;justify-content:flex-start}select,button{color:inherit;background:#252c32;border:1px solid #495158;padding:8px 14px;border-radius:6px;font:inherit}
button{cursor:pointer}button:hover{border-color:#d4bc89}button[aria-pressed=true]{color:#121a20;background:#d4bc89}
#panel{position:relative;aspect-ratio:1;width:100%;background-color:#212830;background-image:radial-gradient(#394149 1px,transparent 1px);background-size:16px 16px;overflow:hidden;border:1px solid #485059}
#panel>*{position:absolute;inset:0;width:100%;height:100%}#panel img{object-fit:contain;pointer-events:none}
#line{width:1px;background:#e1c692;box-shadow:0 0 6px #191919}
input{cursor:ew-resize;opacity:0;margin:0}#panel:focus-within{outline:2px solid #d4bc89} .labels{margin:8px 0;color:#d4bc89}
strong{display:block;font:34px/1.5 monospace;font-variant-numeric:tabular-nums}p,footer{color:#b5bec7}
h2{font-size:15px;margin:0 0 12px}hr{border:0;border-top:1px solid #3a4249;margin:22px 0}
footer{font-size:13px;margin-top:20px}code{color:#d4bc89}
</style></head>
<body><header><div><small>SHADOW DANCE · 0.8.3</small><h1>纸盒信使 · 五方骨架对照</h1></div>
<nav aria-label="镜头选择"><label>动作 <select id="clip"><option value="wave">挥手</option><option value="walk">走路</option><option value="idle">待机</option></select></label>
<label>比较对象 <select id="engine"></select></label></nav></header>
<main><section><div id="panel"><img id="original" alt="影舞实测帧"><img id="peer" alt="比较对象实测帧">
<div id="line"></div><input type="range" min="0" max="100" step=".25" value="62" aria-label="左右拖动对照"></div>
<div class="labels"><span>← 影舞</span><span id="label"></span></div></section>
<aside><h2>0.400 秒 · 第 24 帧 / 60 Hz</h2>
<nav><button id="left">查看影舞</button><button id="both">对照</button><button id="right">查看对方</button></nav>
<p>左右拖动分界线，或在两张实测图之间切换。挥手时可留意画面左侧抬起的手掌和手臂轮廓。</p>
<hr><label>本帧超差像素数</label><strong id="pixels"></strong><p>在 1024 × 1024 画面中，任一 RGBA 分量相差超过 2 的像素计一次。</p>
<label>全动作最大平移差 · 工程像素</label><strong id="distance"></strong><p>每秒读取 60 个姿态，取全部骨骼 X 或 Y 分量相对影舞的最大绝对差。</p>
<hr><small>同一个渲染器</small><p>各运行库实时求解骨骼，统一由影舞 WebGL2 绘制，共用图集和附件切换。该比较未运行其他产品的编辑器。</p></aside></main>
<footer>素材为影舞原创 CC0 纸盒信使。只含本地实测 PNG 和数据，不包含第三方运行库。</footer>
<script>
const data=${data}
const el=id=>document.getElementById(id)
const slider=document.querySelector('input')
function set(v){
 slider.value=v
 el('peer').style.clipPath='inset(0 0 0 '+v+'%)'
 el('line').style.left=v+'%'
 el('line').hidden=v===0||v===100
 for(const [key,active] of [['left',v===100],['right',v===0],['both',v>0&&v<100]])el(key).setAttribute('aria-pressed',String(active))
}
function show(){
 const d=data[el('engine').value],clip=el('clip').value,f=d.frames[clip]
 el('original').src=data.shadow.frames[clip].src
 el('peer').src=f.src
 el('label').textContent=d.name+' →'
 el('pixels').textContent=f.pixels.toLocaleString('zh-CN')
 el('distance').textContent=f.translation.toFixed(6)
}
for(const [key,d] of Object.entries(data))if(key!=='shadow')el('engine').add(new Option(d.name,key))
slider.oninput=()=>set(Number(slider.value))
el('left').onclick=()=>set(100)
el('both').onclick=()=>set(62)
el('right').onclick=()=>set(0)
el('clip').onchange=el('engine').onchange=show
show()
set(62)
</script></body></html>`
await writeFile(output,html,{flag:'wx'})
console.log('PASS verified 15 PNG hashes, wrote local 5-engine comparison',output)
