// The texture editor borrows the slice tools, but never enters the main document
// or its undo stack. Only the flattened bitmap and editable archive cross this boundary.
import { SliceEditor } from '../editor/slice-editor.js'
import { Assets } from '../core/assets.js'
import { createSliceSession, MAX_SIDE } from '../core/sliceedit.js'
import { activatePaint, mapPaint, plane, savePaint } from '../core/paint-layers.js'
import { createTranslator } from '../i18n/index.js'
import { paintMessages } from '../i18n/paint.js'
import { sliceRotationMessages } from '../i18n/slice-rotation.js'

const t = createTranslator({
  ...paintMessages,
  ...sliceRotationMessages,
  '粒子画板':['Particle painter','パーティクル描画','Рисование частицы','Partikel zeichnen'],
  '粒子纹理':['Particle texture','パーティクル画像','Текстура частицы','Partikeltextur'],
  '粒子图层':['Texture layers','テクスチャレイヤー','Слои текстуры','Texturebenen'],
  '保存纹理':['Save texture','画像を保存','Сохранить текстуру','Textur speichern'],
  '原始纹理':['Original texture','元のテクスチャ','Исходная текстура','Originaltextur'],
  '从纹理取色':['Sample texture','画像から採色','Цвета текстуры','Farben aus Textur'],
  '已从纹理提取 {count} 个颜色':['Colors sampled from texture · {count}','画像から {count} 色を抽出しました','Получено цветов из текстуры · {count}','Farben aus Textur · {count}'],
  '纹理中没有可取样的颜色':['No colors to sample','採取できる色がありません','Нет цветов для выборки','Keine Farben zum Aufnehmen'],
  '画板预览':['Preview on dark and light','暗色と明色でプレビュー','Просмотр на тёмном и светлом фоне','Vorschau auf dunklem und hellem Grund'],
  '放弃本次粒子绘制？':['Discard your changes to this texture?','編集内容を破棄しますか？','Отменить изменения текстуры?','Änderungen an dieser Textur verwerfen?'],
  '请先关闭当前画板':['Close the current canvas first','今のキャンバスを閉じてください','Сначала закройте текущий холст','Zuerst die offene Zeichenfläche schließen'],
  '粒子画布尺寸无效':['Invalid texture dimensions','画像サイズが無効です','Неверные размеры текстуры','Ungültige Texturgröße'],
  '粒子图层无效':['Invalid texture layers','テクスチャレイヤーが無効です','Недопустимые слои текстуры','Ungültige Texturebenen'],
  '纹理完全透明，请先绘制或显示图层':['Draw a mark or show a layer before saving','描画するかレイヤーを表示してください','Нарисуйте что-нибудь или включите видимость слоя','Zuerst zeichnen oder eine Ebene einblenden'],
  '正在保存纹理…':['Saving texture…','画像を保存中…','Сохранение текстуры…','Textur wird gespeichert…'],
  '无法保存纹理':['Cannot save texture','画像を保存できません','Не удалось сохранить текстуру','Textur kann nicht gespeichert werden'],
})

function checkSize(canvas){
  if(![canvas?.width,canvas?.height].every(n=>Number.isInteger(n)&&n>0&&n<=MAX_SIDE))
    throw Error(t('粒子画布尺寸无效'))
}

// Also accept an existing native paint archive from an asset. The input planes
// may have padding, so copy just the texture's viewport into private planes.
export async function decodeParticleLayers(layers,canvas){
  if(!layers)return
  checkSize(canvas)
  try{
    const {x,y,width,height}=layers
    if(x+canvas.width>width||y+canvas.height>height)throw Error()
    const result=await mapPaint(layers,async value=>{
      let image=value
      if(typeof value==='string'){
        if(!value.startsWith('data:image/png;base64,'))throw Error()
        image=new Image()
        image.src=value
        await image.decode()
      }
      if((image.naturalWidth??image.width)!==width||(image.naturalHeight??image.height)!==height)throw Error()
      return plane(canvas.width,canvas.height,image,-x,-y)
    })
    return {...result,x:0,y:0,width:canvas.width,height:canvas.height}
  }catch{throw Error(t('粒子图层无效'))}
}

async function encodePlane(canvas){
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
  if(!blob)throw Error(t('无法保存纹理'))
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function visible(canvas){
  const ctx=canvas.getContext('2d')
  for(let y=0;y<canvas.height;y+=64){
    const {data}=ctx.getImageData(0,y,canvas.width,Math.min(64,canvas.height-y))
    for(let i=3;i<data.length;i+=4)if(data[i])return true
  }
  return false
}

class ParticlePainter extends SliceEditor {
  build(){
    super.build()
    const q=s=>this.root.querySelector(s)
    this.root.classList.add('particle-paint')
    q('#slice-title').textContent=t('粒子画板')
    q('#slice-canvas').setAttribute('aria-label',t('粒子纹理'))
    q('.paint-inspector h3').firstChild.textContent=t('粒子图层')
    const apply=q('[data-act=apply]')
    apply.textContent=t('保存纹理')
    apply.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter Control+S Meta+S')
    apply.title=apply.textContent+' · Ctrl+S / Ctrl+Enter'
    q('[data-act=from-slice]').textContent=t('从纹理取色')
    q('[data-act=rotation-toggle]').title=t('视图旋转')
    q('[data-tool=guide]').style.display='none'
    for(const b of q('.paint-views').children)b.style.display='none'
    const preview=this.preview=document.createElement('canvas')
    preview.width=200;preview.height=64
    preview.title=t('画板预览')
    preview.setAttribute('role','img')
    preview.setAttribute('aria-label',preview.title)
    q('.paint-views').append(preview)
    this.root.addEventListener('close',()=>{if(this.session)this.close()},{once:true})
  }

  setTool(tool){if(tool!=='guide')super.setTool(tool)}

  paletteMessage(count){
    return count?t('已从纹理提取 {count} 个颜色',{count}):t('纹理中没有可取样的颜色')
  }

  render(){
    super.render()
    if(!this.session)return
    const canvas=this.session.canvas
    const g=this.preview.getContext('2d'),long=Math.max(canvas.width,canvas.height)
    for(const [offset,color] of [[0,'#151924'],[100,'#f5f2ee']]){
      g.fillStyle=color;g.fillRect(offset,0,100,64)
      for(const [cx,size] of [[32,56],[80,24]]){
        const w=canvas.width*size/long,h=canvas.height*size/long
        g.drawImage(canvas,offset+cx-w/2,32-h/2,w,h)
      }
    }
  }

  refreshInfo(strokeOnly){
    super.refreshInfo(strokeOnly)
    if(!this.session)return
    const {imageName,canvas}=this.session
    this.sub.textContent=imageName
    this.info.textContent=canvas.width+' × '+canvas.height+' px'
  }

  onKey(e){
    if(this.saving){e.preventDefault();e.stopImmediatePropagation();return}
    if(!e.isComposing&&!e.altKey&&!e.shiftKey&&(e.ctrlKey||e.metaKey)&&
      (e.key==='Enter'||e.code==='KeyS'||e.key.toLowerCase()==='s')){
      e.preventDefault();e.stopImmediatePropagation()
      if(this.keyboardStroke)this.finishStroke()
      this.action('apply')
      return
    }
    super.onKey(e)
  }

  cancel(){
    if(this.saving)return false
    if((this.session?.dirty||this.last)&&!confirm(t('放弃本次粒子绘制？')))return false
    this.close()
    return true
  }

  close(result=null){
    if(this.renderFrame)cancelAnimationFrame(this.renderFrame)
    this.resizeObserver?.disconnect()
    super.close()
    this.resolve(result)
  }

  async action(act){
    if(this.saving)return
    if(act!=='apply')return super.action(act)
    const s=this.session
    if(!s?.dirty||this.last||this.pan||this.paint.drag)return
    const body=this.root.querySelector('.slice-dialog')
    try{
      if(!visible(s.canvas)){this.note(t('纹理完全透明，请先绘制或显示图层'));return}
      this.saving=body.inert=true
      this.note(t('正在保存纹理…'))
      const layers=await mapPaint(savePaint(s,s.original),encodePlane)
      if(this.session===s)this.close({canvas:s.canvas,layers})
    }catch{
      this.saving=body.inert=false
      this.note(t('无法保存纹理'))
    }
  }
}

let pending=false
export async function paintParticle({name,canvas,layers}){
  checkSize(canvas)
  if(pending||document.querySelector('.slice-mask[open]'))throw Error(t('请先关闭当前画板'))
  pending=true
  const editor=new ParticlePainter()
  const guard=e=>{
    if(editor.session?.dirty||editor.last){e.preventDefault();e.returnValue=''}
  }
  try{
    const assets=new Assets()
    const rec=assets.addImage(name||t('粒子纹理'),{image:canvas,width:canvas.width,height:canvas.height})
    if(layers)rec.paint=await decodeParticleLayers(layers,canvas)
    if(document.querySelector('.slice-mask[open]'))throw Error(t('请先关闭当前画板'))
    const s=createSliceSession(assets,{path:rec.name},{mode:'image',fixedSize:true})
    if(s.error)throw Error(t(s.error))
    activatePaint(s,t('原始纹理'),t('绘画层'))
    editor.presets.brush.color='#ffffff'
    editor.presets.brush.size=editor.presets.eraser.size=Math.max(1,Math.min(48,Math.round(Math.min(canvas.width,canvas.height)/9)))
    window.addEventListener('beforeunload',guard)
    return await new Promise((resolve,reject)=>{
      editor.resolve=resolve
      try{editor.open(s)}catch(e){reject(e);editor.close()}
    })
  }finally{
    window.removeEventListener('beforeunload',guard)
    pending=false
  }
}
