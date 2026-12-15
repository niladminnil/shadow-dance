// This function is serialized into an opaque-origin iframe. All model and Core
// bytes arrive on one MessagePort, never as HTML or as fetched script URLs.
function previewFrame() {
  const canvas=document.querySelector('canvas')
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true})
  let port,model,moc,render,partDefaults,scaled
  const check=(ok,detail)=>{if (!ok) throw new Error(detail)}
  const report=(type,fields={})=>port.postMessage({type,...fields})
  async function boot({script,bytes,pages}) {
    check(gl,'预览需要 WebGL2')
    const link=URL.createObjectURL(new Blob([script],{type:'text/javascript'}))
    try {
      await new Promise((ok,fail)=>{
        const tag=document.createElement('script')
        tag.src=link
        tag.onload=ok
        tag.onerror=()=>fail(new Error('无法运行指定的本地 Core'))
        document.head.append(tag)
      })
    } finally { URL.revokeObjectURL(link) }
    const core=window.Live2DCubismCore
    check(core?.Moc?.fromArrayBuffer && core?.Model?.fromMoc,'需要官方 Core 的浏览器版 live2dcubismcore.min.js')
    if (core.Moc.prototype?.hasMocConsistency) check(core.Moc.prototype.hasMocConsistency(bytes),'模型校验未通过，请检查 moc3 与 Core 版本')
    moc=core.Moc.fromArrayBuffer(bytes)
    check(moc,'当前 Core 无法读取该 moc3')
    model=core.Model.fromMoc(moc)
    check(model,'Core 无法建立该模型')
    const p=model.parameters
    const params=Array.from(p.ids,(name,i)=>({name,min:p.minimumValues[i],max:p.maximumValues[i],value:p.defaultValues[i]}))
    partDefaults=Array.from(model.parts?.opacities || [])
    render=await renderer(core,pages)
    display({values:{},parts:{},opacity:1})
    report('ready',{params,drawables:model.drawables.count,offscreens:model.offscreens?.count || 0})
  }
  function display({values,parts,opacity,view}) {
    const params=model.parameters
    for (let i=0;i<params.count;i++) {
      const id=params.ids[i]
      params.values[i]=Object.hasOwn(values,id)?values[id]:params.defaultValues[i]
    }
    for (let i=0;i<partDefaults.length;i++) {
      const id=model.parts.ids[i]
      model.parts.opacities[i]=Object.hasOwn(parts,id)?Math.min(1,Math.max(0,parts[id])):partDefaults[i]
    }
    model.update()
    render(opacity,view)
    model.drawables.resetDynamicFlags?.()
  }
  async function renderer(core,pages) {
    const d=model.drawables
    check(d?.count>0,'没有可预览的网格')
    function shader(type,src) {
      const s=gl.createShader(type)
      gl.shaderSource(s,src)
      gl.compileShader(s)
      check(gl.getShaderParameter(s,gl.COMPILE_STATUS),gl.getShaderInfoLog(s))
      return s
    }
    const program=gl.createProgram()
    gl.attachShader(program,shader(gl.VERTEX_SHADER,`#version 300 es
      layout(location=0) in vec2 position;
      layout(location=1) in vec2 uv;
      uniform vec4 camera;
      out vec2 tc;
      void main(){
        gl_Position=vec4((position-camera.xy)*camera.zw,0.,1.);
        tc=vec2(uv.x,1.-uv.y);
      }`))
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      in vec2 tc;
      uniform sampler2D tex, mask;
      uniform vec3 mul,screen;
      uniform float opacity;
      uniform int mode;
      out vec4 color;
      void main(){
        vec4 t=texture(tex,tc);
        vec3 rgb=t.rgb*mul;
        rgb=rgb+screen-rgb*screen;
        float a=t.a*opacity;
        if (mode!=0) {
          float m=texelFetch(mask,ivec2(gl_FragCoord.xy),0).a;
          a*=mode==1?m:1.-m;
        }
        color=vec4(rgb*a,a);
      }`))
    gl.linkProgram(program)
    check(gl.getProgramParameter(program,gl.LINK_STATUS),gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const u={}
    for (const name of ['camera','tex','mask','mul','screen','opacity','mode']) u[name]=gl.getUniformLocation(program,name)
    gl.uniform1i(u.tex,0)
    gl.uniform1i(u.mask,1)
    const texture=()=>{
      const t=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,t)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      return t
    }
    const images=[]
    for (const file of pages) {
      const bitmap=await createImageBitmap(file,{premultiplyAlpha:'none'})
      try {
        const max=gl.getParameter(gl.MAX_TEXTURE_SIZE)
        check(bitmap.width<=max && bitmap.height<=max,'纹理超出 GPU 上限')
        images.push(texture())
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,bitmap)
      } finally {bitmap.close()}
    }
    const buffer=gl.createFramebuffer()
    const maskTexture=texture()
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,canvas.width,canvas.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
    gl.bindFramebuffer(gl.FRAMEBUFFER,buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,maskTexture,0)
    check(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'蒙版缓冲区初始化失败')
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    gl.enable(gl.BLEND)
    gl.clearColor(0,0,0,0)
    const positions=gl.createBuffer()
    const list=Array.from({length:d.count},(_,i)=>i)
    const meshes=list.map(i=>{
      check(images[d.textureIndices[i]],'缺少第 '+(d.textureIndices[i]+1)+' 张纹理')
      const vao=gl.createVertexArray()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER,positions)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0)
      gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER,d.vertexUvs[i],gl.STATIC_DRAW)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1,2,gl.FLOAT,false,0,0)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer())
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,d.indices[i],gl.STATIC_DRAW)
      return vao
    })
    const test=(method,flag)=>core.Utils?.[method]?.(flag)
    const tint=(loc,set,i,fallback)=>{
      const k=i*4
      if (set?.length>=k+3) gl.uniform3f(loc,set[k],set[k+1],set[k+2])
      else gl.uniform3f(loc,fallback,fallback,fallback)
    }
    let basis
    const fit=()=>{
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
      for (const i of list) {
        const p=d.vertexPositions[i]
        for (let j=0;j<p.length;j+=2) {
          x0=Math.min(x0,p[j]);x1=Math.max(x1,p[j])
          y0=Math.min(y0,p[j+1]);y1=Math.max(y1,p[j+1])
        }
      }
      const scale=1.87/Math.max(x1-x0,y1-y0)
      check(Number.isFinite(scale) && scale>0,'模型没有有效顶点')
      return {x:(x1+x0)/2,y:(y1+y0)/2,scale}
    }
    function draw(i,mode,opacity,maskOnly=false) {
      const flags=d.constantFlags[i]
      if (!d.indices[i].length) return
      if (test('hasIsDoubleSidedBit',flags)===false) gl.enable(gl.CULL_FACE)
      else gl.disable(gl.CULL_FACE)
      if (!maskOnly && test('hasBlendAdditiveBit',flags)) gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE)
      else if (!maskOnly && test('hasBlendMultiplicativeBit',flags)) gl.blendFuncSeparate(gl.DST_COLOR,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE)
      else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
      gl.uniform1i(u.mode,mode)
      gl.uniform1f(u.opacity,maskOnly?1:d.opacities[i]*opacity)
      tint(u.mul,d.multiplyColors,i,1)
      tint(u.screen,d.screenColors,i,0)
      gl.bindTexture(gl.TEXTURE_2D,images[d.textureIndices[i]])
      gl.bindVertexArray(meshes[i])
      gl.bindBuffer(gl.ARRAY_BUFFER,positions)
      gl.bufferData(gl.ARRAY_BUFFER,d.vertexPositions[i],gl.STREAM_DRAW)
      gl.drawElements(gl.TRIANGLES,d.indices[i].length,d.indices[i] instanceof Uint32Array?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,0)
    }
    return (opacity,view={})=>{
      check(!gl.isContextLost(),'WebGL 上下文已丢失，请重新预览')
      basis ||= fit()
      const scale=basis.scale*(view.zoom||1)
      gl.uniform4f(u.camera,basis.x-(view.x||0)/scale,basis.y-(view.y||0)/scale,scale,scale)
      const orders=model.getRenderOrders?.() || d.renderOrders || d.drawOrders
      if (orders) list.sort((a,b)=>orders[a]-orders[b] || a-b)
      gl.clear(gl.COLOR_BUFFER_BIT)
      let previous=''
      for (const i of list) {
        if (!(d.opacities[i]>0) || test('hasIsVisibleBit',d.dynamicFlags[i])===false) continue
        const masks=d.masks?.[i]
        let mode=0
        if (masks?.length) {
          const key=masks.join(',')
          if (key!==previous) {
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D,null)
            gl.activeTexture(gl.TEXTURE0)
            gl.bindFramebuffer(gl.FRAMEBUFFER,buffer)
            gl.clear(gl.COLOR_BUFFER_BIT)
            for (const id of masks) draw(id,0,1,true)
            gl.bindFramebuffer(gl.FRAMEBUFFER,null)
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D,maskTexture)
            gl.activeTexture(gl.TEXTURE0)
            previous=key
          }
          mode=test('hasIsInvertedMaskBit',d.constantFlags[i])?2:1
        }
        draw(i,mode,opacity)
      }
      check(gl.getError()===gl.NO_ERROR,'模型绘制失败，请检查纹理和 Core 版本')
    }
  }
  function dispose() {
    model?.release?.()
    moc?._release?.()
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
  window.addEventListener('message',e=>{
    if (e.source!==parent || port || !e.ports[0]) return
    port=e.ports[0]
    port.onmessage=async({data})=>{
      try {
        if (data.type==='start') await boot(data)
        else if (data.type==='draw') {display(data);report('drawn')}
        else if (data.type==='capture') {
          display(data)
          let output=canvas
          if (data.size && data.size!==canvas.width) {
            scaled ||= document.createElement('canvas')
            scaled.width=scaled.height=data.size
            const ctx=scaled.getContext('2d')
            ctx.imageSmoothingQuality='high'
            ctx.drawImage(canvas,0,0,data.size,data.size)
            output=scaled
          }
          output.toBlob(blob=>report('captured',{blob}),'image/png')
        }
      } catch(e) {report('error',{message:String(e.message||e)})}
    }
  })
  window.addEventListener('pagehide',dispose,{once:true})
}

export async function startCubismPreview(container,bundle,core,onError,signal) {
  if (!bundle.renderable) throw new Error('需要 moc3 与全部模型纹理')
  if (!core || !/^live2dcubismcore(?:\.min)?\.js$/i.test(core.name)) throw new Error('请单独选择本机官方 live2dcubismcore.min.js')
  const frame=document.createElement('iframe')
  frame.title='Cubism Core'
  frame.sandbox='allow-scripts'
  frame.setAttribute('referrerpolicy','no-referrer')
  frame.style.cssText='display:block;width:100%;height:100%;border:0;pointer-events:none'
  const {port1:port,port2:other}=new MessageChannel()
  const bytes=await bundle.moc.arrayBuffer()
  signal?.throwIfAborted()
  if (!container.isConnected) throw new Error('模型窗口已关闭')
  let busy=false, pending=null, stopped=false, wait, ready
  const stop=()=>{
    if (stopped) return
    stopped=true
    port.close()
    other.close()
    frame.remove()
    if (wait) wait.fail(new Error('预览已关闭'))
    if (ready) ready.fail(new Error('预览已关闭'))
  }
  const draw=pose=>{
    if (stopped) return
    if (busy) {pending=pose;return}
    busy=true
    port.postMessage({...pose,type:'draw'})
  }
  function capture(pose,size) {
    return new Promise((ok,fail)=>{
      if (stopped || wait) return fail(new Error('预览未就绪或正在保存'))
      const timer=setTimeout(()=>{onError(new Error('模型采样超时，请重新预览'));stop()},20000)
      wait={ok:blob=>{clearTimeout(timer);ok(blob)},fail:e=>{clearTimeout(timer);fail(e)}}
      port.postMessage({...pose,size,type:'capture'})
    })
  }
  const timer=setTimeout(()=>{if (ready) {ready.fail(new Error('Core 载入超时，请检查脚本及模型版本'));stop()}},20000)
  signal?.addEventListener('abort',stop,{once:true})
  try {
    return await new Promise((ok,fail)=>{
      ready={ok,fail}
      port.onmessage=({data})=>{
        if (data.type==='ready' && ready) {
          ok({stop,draw,capture,params:data.params,drawables:data.drawables,offscreens:data.offscreens})
          ready=null
        } else if (data.type==='drawn') {
          busy=false
          if (pending) {const p=pending; pending=null;draw(p)}
        } else if (data.type==='captured' && wait) {
          if (data.blob instanceof Blob && data.blob.type==='image/png') wait.ok(data.blob)
          else wait.fail(new Error('PNG 保存失败'))
          wait=null
        } else if (data.type==='error') {
          const error=new Error(String(data.message))
          if (ready) fail(error)
          else onError(error)
          stop()
        }
      }
      frame.addEventListener('load',()=>{
        if (stopped) return
        frame.contentWindow.postMessage('boot','*',[other])
        port.postMessage({type:'start',script:core,bytes,pages:bundle.textures},[bytes])
      },{once:true})
      frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="color-scheme" content="dark light"><style>html,body{background:transparent;margin:0}canvas{display:block;width:100%}</style><canvas width="1024" height="1024"></canvas><script>(${previewFrame.toString()})()</script>`
      container.append(frame)
    })
  } catch(e) {stop();throw e}
  finally {clearTimeout(timer);signal?.removeEventListener('abort',stop)}
}
