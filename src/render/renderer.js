// 骨匠 OSSA — WebGL2 渲染器：区域/网格/蒙皮变形/裁剪/混合模式
import { parseColor, triangulate } from '../core/math.js'
import { sampleParticles } from '../core/particles.js'
import { particleSprite } from './particle-sprites.js'

const VERT = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
in vec4 a_color;
uniform mat3 u_proj;
out vec2 v_uv;
out vec4 v_color;
void main() {
  vec3 p = u_proj * vec3(a_pos, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
}`
const FRAG = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform vec3 u_dark;
uniform bool u_pagePma;
uniform bool u_fxPma;
in highp vec2 v_uv;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec4 t = texture(u_tex, v_uv);
  if (u_pagePma) t.rgb = t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) : vec3(0.0);
  // 单色（dark=0）时退化为乘法着色；双色染色把透明区域往 dark 拉，与 Spine 的 two-color tint 观感一致
  outColor = vec4(t.rgb * v_color.rgb + u_dark * (1.0 - t.a), t.a * v_color.a);
  if (u_fxPma) outColor.rgb *= outColor.a;
}`

const BLEND = {
  normal: [0x0302, 0x0303],     // SRC_ALPHA, ONE_MINUS_SRC_ALPHA
  additive: [0x0302, 1],        // SRC_ALPHA, ONE
  multiply: [0x0306, 0x0303],   // DST_COLOR, ONE_MINUS_SRC_ALPHA
  screen: [1, 0x0301],          // ONE, ONE_MINUS_SRC_COLOR
}
const SCREEN_PROJECTION = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])

/** 与 Spine MeshAttachment.updateUVs 完全一致的 UV 映射 */
export function regionUV(region, pageW, pageH, rx, ry, out = [0, 0]) {
  let u = region.u, v = region.v, width, height
  const degrees = region.degrees || 0
  const ox = region.offsetX || 0, oy = region.offsetY || 0
  if (degrees === 90) {
    u -= (region.originalHeight - oy - region.height) / pageW
    v -= (region.originalWidth - ox - region.width) / pageH
    width = region.originalHeight / pageW
    height = region.originalWidth / pageH
    out[0] = u + ry * width
    out[1] = v + (1 - rx) * height
    return out
  }
  if (degrees === 180) {
    u -= (region.originalWidth - ox - region.width) / pageW
    v -= oy / pageH
    width = region.originalWidth / pageW
    height = region.originalHeight / pageH
    out[0] = u + (1 - rx) * width
    out[1] = v + (1 - ry) * height
    return out
  }
  if (degrees === 270) {
    u -= oy / pageW
    v -= ox / pageH
    width = region.originalHeight / pageW
    height = region.originalWidth / pageH
    out[0] = u + (1 - ry) * width
    out[1] = v + rx * height
    return out
  }
  u -= ox / pageW
  v -= (region.originalHeight - oy - region.height) / pageH
  width = region.originalWidth / pageW
  height = region.originalHeight / pageH
  out[0] = u + rx * width
  out[1] = v + ry * height
  return out
}

// 区域四角对应的原始图 UV（0,0 = 图左上）
const REGION_UVS = [[0, 1], [0, 0], [1, 0], [1, 1]]

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      alpha: true, antialias: true, stencil: true, premultipliedAlpha: false,
      preserveDrawingBuffer: true, powerPreference: 'high-performance',
    })
    if (!gl) throw new Error('此浏览器不支持 WebGL2')
    this.gl = gl
    this.prog = this._program(VERT, FRAG)
    this.attribs = {
      pos: gl.getAttribLocation(this.prog, 'a_pos'),
      uv: gl.getAttribLocation(this.prog, 'a_uv'),
      color: gl.getAttribLocation(this.prog, 'a_color'),
    }
    this.uniforms = {
      proj: gl.getUniformLocation(this.prog, 'u_proj'),
      tex: gl.getUniformLocation(this.prog, 'u_tex'),
      dark: gl.getUniformLocation(this.prog, 'u_dark'),
      fxPma: gl.getUniformLocation(this.prog, 'u_fxPma'),
      pagePma: gl.getUniformLocation(this.prog, 'u_pagePma'),
    }
    // WebGL2 sampler state is local to a draw, so the same image can also be a clamped sprite.
    this.trailSampler = gl.createSampler()
    gl.samplerParameteri(this.trailSampler, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.samplerParameteri(this.trailSampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.samplerParameteri(this.trailSampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.samplerParameteri(this.trailSampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    this.textures = new Map()
    this.checkerBackgrounds = new Map()
    this.whiteTex = this._makeWhite()
    this.missingTex = this._makeChecker()
    this.vao = gl.createVertexArray()
    this.vbo = gl.createBuffer()
    this.ibo = gl.createBuffer()
    this.stride = 8 * 4
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(this.attribs.pos)
    gl.vertexAttribPointer(this.attribs.pos, 2, gl.FLOAT, false, this.stride, 0)
    gl.enableVertexAttribArray(this.attribs.uv)
    gl.vertexAttribPointer(this.attribs.uv, 2, gl.FLOAT, false, this.stride, 8)
    gl.enableVertexAttribArray(this.attribs.color)
    gl.vertexAttribPointer(this.attribs.color, 4, gl.FLOAT, false, this.stride, 16)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
    gl.bindVertexArray(null)
    this.verts = new Float32Array(8192 * 8)
    this.idx = new Uint32Array(16384)
    this.vcount = 0
    this.icount = 0
    this.curTex = null
    this.curBlend = 'normal'
    this.stats = { drawCalls: 0, vertices: 0 }
    this.dpr = 1
    this.viewW = 1
    this.viewH = 1
    this.cam = { x: 0, y: 0, zoom: 1 }
    this.white = { r: 1, g: 1, b: 1, a: 1 }
  }

  _program(vs, fs) {
    const gl = this.gl
    const sh = (type, src) => {
      const s = gl.createShader(type)
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
      return s
    }
    const p = gl.createProgram()
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs))
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
    return p
  }

  _makeWhite() {
    const gl = this.gl
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  _makeChecker() {
    // 缺失贴图时显示品红/黑棋盘，便于一眼发现 atlas 名称对不上
    const n = 16
    const data = new Uint8Array(n * n * 4)
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const o = (y * n + x) * 4
        const on = ((x >> 2) + (y >> 2)) % 2 === 0
        data[o] = on ? 255 : 30
        data[o + 1] = on ? 0 : 30
        data[o + 2] = on ? 255 : 30
        data[o + 3] = on ? 255 : 120
      }
    }
    return this._makeRepeatingTexture(n, data)
  }

  _makeRepeatingTexture(size, data) {
    const gl = this.gl
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    return t
  }

  resize() {
    const c = this.canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.max(1, c.clientWidth), h = Math.max(1, c.clientHeight)
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr)
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh }
    this.dpr = dpr
    this.viewW = w
    this.viewH = h
    this.gl.viewport(0, 0, bw, bh)
  }

  /** 丢弃某张图片的 GPU 贴图（画笔修改后调用） */
  invalidateImage(name) {
    const key = 'img:' + name
    const rec = this.textures.get(key)
    if (!rec) return
    try { this.gl.deleteTexture(rec.tex) } catch { /* 已删除 */ }
    this.textures.delete(key)
  }

  textureFor(entry, assets) {
    let key, img, filter = 'Linear'
    if (entry.kind === 'region') {
      key = 'page:' + entry.region.page
      const page = assets.pages.get(entry.region.page)
      img = page && page.image
      if (page && page.filter) filter = String(page.filter).split(',')[0]
    } else {
      key = (entry.particleMask?'mask:':'img:') + entry.name
      img = entry.image
    }
    if (!img) return this.whiteTex
    let rec = this.textures.get(key)
    if (rec && rec.img === img) return rec.tex
    const gl = this.gl
    const tex = rec ? rec.tex : gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    } catch (e) {
      console.warn('纹理上传失败', key, e)
      return this.whiteTex
    }
    const linear = filter !== 'Nearest'
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.textures.set(key, { tex, img })
    return tex
  }

  dropTextures() {
    for (const v of this.textures.values()) this.gl.deleteTexture(v.tex)
    this.textures.clear()
  }

  projection(cam) {
    const z = cam.zoom
    const w = this.viewW, h = this.viewH
    return new Float32Array([
      (2 * z) / w, 0, 0,
      0, (2 * z) / h, 0,
      (-2 * z * cam.x) / w, (-2 * z * cam.y) / h, 1,
    ])
  }

  begin(cam, size, clearColor) {
    const gl = this.gl
    if (size && size.w > 0 && size.h > 0) {
      // 离屏导出：临时把后备缓冲改成目标尺寸
      if (this.canvas.width !== size.w || this.canvas.height !== size.h) {
        this.canvas.width = size.w
        this.canvas.height = size.h
      }
      this.viewW = size.w
      this.viewH = size.h
      this.dpr = 1
      gl.viewport(0, 0, size.w, size.h)
    } else {
      this.resize()
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const c = clearColor || [0.09, 0.095, 0.105, 1]
    this.opaqueBackground = c[3] === 1
    gl.clearColor(c[0], c[1], c[2], c[3])
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.DEPTH_TEST)
    this._setBlend('normal')
    gl.useProgram(this.prog)
    gl.uniformMatrix3fv(this.uniforms.proj, false, this.projection(cam))
    gl.uniform1i(this.uniforms.tex, 0)
    gl.uniform3f(this.uniforms.dark, 0, 0, 0)
    this.cam = cam
    this.stats.drawCalls = 0
    this.stats.vertices = 0
    this.vcount = 0
    this.icount = 0
    this.curTex = null
    this.curBlend = 'normal'
    this.curDark = [0, 0, 0]
    this.curPagePma = false
  }

  _setBlend(blend) {
    const gl = this.gl
    const [source, destination] = BLEND[blend] || BLEND.normal
    // 保持视口底色不透明，导出透明帧沿用原来的混合方式。
    if (this.opaqueBackground) gl.blendFuncSeparate(source, destination, gl.ZERO, gl.ONE)
    else gl.blendFunc(source, destination)
  }

  drawCheckerBackground(colors, cellSize) {
    let texture = this.checkerBackgrounds.get(colors)
    if (!texture) {
      const [first, second] = colors.map((hex) => {
        const { r, g, b } = parseColor(hex)
        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255]
      })
      texture = this._makeRepeatingTexture(2, new Uint8Array([...first, ...second, ...second, ...first]))
      this.checkerBackgrounds.set(colors, texture)
    }
    this.setState(texture, 'normal')
    const u = this.viewW / (cellSize * 2), v = this.viewH / (cellSize * 2)
    this.pushVertex(-1, 1, 0, 0, this.white)
    this.pushVertex(-1, -1, 0, v, this.white)
    this.pushVertex(1, -1, u, v, this.white)
    this.pushVertex(1, 1, u, 0, this.white)
    for (const index of [0, 1, 2, 0, 2, 3]) this.pushIndex(index)
    this.flushScreenSpace()
  }

  // 标尺线和原点轴是背景的一部分，以便贴图按正常透明度覆盖它们。
  drawGrid(origin, spacing, colors) {
    if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return
    const w = this.viewW, h = this.viewH
    this.setState(this.whiteTex, 'normal')
    const rect = (left, top, right, bottom, color) => {
      const x0 = 2 * left / w - 1, x1 = 2 * right / w - 1
      const y0 = 1 - 2 * top / h, y1 = 1 - 2 * bottom / h
      const first = this.pushVertex(x0, y0, 0, 0, color)
      this.pushVertex(x0, y1, 0, 0, color)
      this.pushVertex(x1, y1, 0, 0, color)
      this.pushVertex(x1, y0, 0, 0, color)
      for (const index of [0, 1, 2, 0, 2, 3]) this.pushIndex(first + index)
    }
    const vertical = (x, half, color) => rect(x - half, 0, x + half, h, color)
    const horizontal = (y, half, color) => rect(0, y - half, w, y + half, color)
    for (let x = origin.x % spacing; x <= w; x += spacing) {
      vertical(Math.round(x) + .5, .5, colors.grid)
    }
    for (let y = origin.y % spacing; y <= h; y += spacing) {
      horizontal(Math.round(y) + .5, .5, colors.grid)
    }
    const x = Math.round(origin.x) + .5, y = Math.round(origin.y) + .5
    if (x > -1.25 && x < w + 1.25) {
      vertical(x, 1.25, colors.axisOutline)
      vertical(x, .5, colors.verticalAxis)
    }
    if (y > -1.25 && y < h + 1.25) {
      horizontal(y, 1.25, colors.axisOutline)
      horizontal(y, .5, colors.horizontalAxis)
    }
    this.flushScreenSpace()
  }

  flushScreenSpace() {
    this.gl.uniformMatrix3fv(this.uniforms.proj, false, SCREEN_PROJECTION)
    this.flush()
    this.gl.uniformMatrix3fv(this.uniforms.proj, false, this.projection(this.cam))
  }

  flush() {
    if (this.icount === 0) return
    const gl = this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.subarray(0, this.vcount * 8), gl.STREAM_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.idx.subarray(0, this.icount), gl.STREAM_DRAW)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.curTex || this.whiteTex)
    const d = this.curDark || [0, 0, 0]
    gl.uniform3f(this.uniforms.dark, d[0], d[1], d[2])
    gl.uniform1i(this.uniforms.pagePma, this.curPagePma ? 1 : 0)
    // Multiply and screen use coverage-scaled RGB. Keep normal and additive
    // straight-alpha. Separate alpha preserves soft edges on transparent exports.
    const fxPma=this.fxPass&&(this.curBlend==='multiply'||this.curBlend==='screen')
    if(fxPma)gl.uniform1i(this.uniforms.fxPma,1)
    if(this.fxPass&&!this.opaqueBackground)gl.blendFuncSeparate(...BLEND[this.curBlend],gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
    gl.drawElements(gl.TRIANGLES, this.icount, gl.UNSIGNED_INT, 0)
    if(fxPma)gl.uniform1i(this.uniforms.fxPma,0)
    if(this.fxPass&&!this.opaqueBackground)this._setBlend(this.curBlend)
    gl.bindVertexArray(null)
    this.stats.drawCalls++
    this.stats.vertices += this.vcount
    this.vcount = 0
    this.icount = 0
  }

  setState(tex, blend, dark, pagePma = false) {
    const d = dark || null
    const sameDark = (a, b) => {
      if (!a && !b) return true
      if (!a || !b) return false
      return Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4
    }
    if (tex === this.curTex && blend === this.curBlend && pagePma === this.curPagePma && sameDark(d, this.curDark)) return
    this.flush()
    if (blend !== this.curBlend) this._setBlend(blend)
    this.curTex = tex
    this.curBlend = blend
    this.curDark = d ? [d[0], d[1], d[2]] : [0, 0, 0]
    this.curPagePma = pagePma
  }

  pushVertex(x, y, u, v, c) {
    if ((this.vcount + 1) * 8 > this.verts.length) {
      const nv = new Float32Array(this.verts.length * 2)
      nv.set(this.verts)
      this.verts = nv
    }
    const o = this.vcount * 8
    this.verts[o] = x; this.verts[o + 1] = y
    this.verts[o + 2] = u; this.verts[o + 3] = v
    this.verts[o + 4] = c.r; this.verts[o + 5] = c.g
    this.verts[o + 6] = c.b; this.verts[o + 7] = c.a
    return this.vcount++
  }

  pushIndex(a) {
    if (this.icount + 1 > this.idx.length) {
      const ni = new Uint32Array(this.idx.length * 2)
      ni.set(this.idx)
      this.idx = ni
    }
    this.idx[this.icount++] = a
  }

  entryFor(att, assets) {
    if (!assets) return null
    return assets.resolve(att.path || att.__name || '')
  }

  drawParticleLayer(groups,assets,time) {
    if(!groups?.length)return
    this.flush()
    const before=this.stats.drawCalls
    this.fxPass=true
    try{
      // Never reorder. setState flushes at texture/blend transitions. The layer
      // boundary isolates stencil ranges, slots and the transparent alpha policy.
      for(const group of groups)this.drawParticles(group,assets,time)
      this.flush()
    }finally{
      this.fxPass=false
      this.stats.fxDraws+=this.stats.drawCalls-before
    }
  }

  drawParticles({emitter:p,particles,ribbon}, assets, time) {
    const blend=p.blend
    if(ribbon){
      const entry=p.trailImage&&assets?.images?.get(p.trailImage)
      const custom=entry?.kind!=='region'&&entry?.image
      const image=custom?entry:particleSprite('ribbon-'+p.trailMaterial)
      this.setState(this.textureFor(image,assets),blend,[0,0,0])
      if(custom){
        this.flush()
        this.gl.bindSampler(0,this.trailSampler)
      }
      try{
        const offset=(time*p.uvSpeed)%1
        for(let i=0;i<ribbon.length;i++){
          const pt=ribbon[i],{x,y,dx,dy}=pt,base=this.vcount
          const u=custom?pt.u*p.uvRepeat+offset:pt.u
          this.pushVertex(x+dx,y+dy,u,0,pt)
          this.pushVertex(x-dx,y-dy,u,1,pt)
          if(i)for(const j of [-2,-1,0,0,-1,1])this.pushIndex(base+j)
        }
        if(custom)this.flush()
      }finally{
        if(custom)this.gl.bindSampler(0,null)
      }
    }
    if(!particles.length)return
    if(p.halo)this.drawParticleSprites(particles,particleSprite('glow'),'additive',assets,p.halo)
    const entry=p.image && (assets?.images?.get(p.image)||assets?.resolve(p.image))
    const image=entry?.kind!=='region' && entry?.image ? entry : particleSprite(p.shape)
    this.drawParticleSprites(particles,image,blend,assets,0,!!p.originalColor&&image===entry)
  }
  drawParticleSprites(particles,image,blend,assets,halo,original=false){
    const aspect=image.image.width/Math.max(1,image.image.height)
    this.setState(this.textureFor(image,assets),blend,[0,0,0])
    for(const point of particles){
      const {x,y}=point, size=halo?point.size*3:point.size, angle=halo?0:point.angle
      const color=halo?{...point,a:point.a*halo}:original?{r:1,g:1,b:1,a:point.a}:point
      const c=Math.cos(angle),s=Math.sin(angle),base=this.vcount
      for(const [u,v] of REGION_UVS){
        const dx=(u-.5)*size*Math.min(1,aspect),dy=(.5-v)*size*Math.min(1,1/aspect)
        this.pushVertex(x+dx*c-dy*s,y+dx*s+dy*c,u,v,color)
      }
      for(const i of [0,1,2,2,3,0])this.pushIndex(base+i)
    }
  }

  // ---------------------------------------------------------------- 主绘制
  drawSkeleton(skel, assets, opts = {}) {
    const gl = this.gl
    const showImages = opts.showImages !== false
    const hidden = opts.hidden || null
    const clips = []
    const order = skel.drawOrder || []
    const usage={}
    const fx = showImages ? sampleParticles(skel,opts.particles,usage) : []
    this.stats.fxAllocated=usage.used||0
    this.stats.fxLimited=usage.truncated||false
    this.stats.fxDraws=0
    this.stats.particles=0
    this.stats.ribbons=0
    const layers=new Map()
    for(const group of fx){
      this.stats.particles+=group.particles.length
      if(group.ribbon)this.stats.ribbons++
      const p=group.emitter
      const layer=p.layer==='slot'&&skel.slotByName.has(p.slot)?p.slot:p.layer==='behind'?-1:-2
      if(!layers.has(layer))layers.set(layer,[])
      layers.get(layer).push(group)
    }
    this.drawParticleLayer(layers.get(-1),assets,skel.time)
    for (let di = 0; di < order.length; di++) {
      const slot = skel.slots[order[di]]
      if (!slot) continue
      const att = hidden?.has(slot.name) ? null : skel.currentAttachment(slot)
      if (showImages && att && att.type === 'clipping') {
        this.flush()
        const endSlot = att.end ? skel.slotByName.get(att.end) : null
        let bit=1
        while(clips.some(c=>c.bit===bit)) bit<<=1
        if(bit>128) throw new Error('同时裁剪的蒙版超过 8 层')
        clips.push({ bit, endIndex: endSlot ? endSlot.index : -1, inverse:!!att.inverse })
        this.stencilMaskPass(bit, skel, slot, att)
        this.applyStencilClip(clips)
      }
      if (showImages && att && att.type !== 'clipping') {
        this.drawAttachment(skel, slot, att, assets, opts)
      }
      if(layers.has(slot.name))this.drawParticleLayer(layers.get(slot.name),assets,skel.time)
      // Spine 语义：裁剪范围含 end 槽本身，所以在画完 end 槽之后再收栈
      for(let i=clips.length-1;i>=0;i--) if(clips[i].endIndex===slot.index) {
        this.flush()
        clips.splice(i,1)
        this.applyStencilClip(clips)
      }
    }
    // 未指定 end 的裁剪：关闭到帧尾
    this.flush()
    gl.stencilMask(0xff)
    gl.disable(gl.STENCIL_TEST)
    this.drawParticleLayer(layers.get(-2),assets,skel.time)
  }

  /** 写/擦模板缓冲：掩膜几何必须立刻 flush，不能混进正常绘制批次 */
  stencilMaskPass(bit, skel, slot, att) {
    const gl = this.gl
    gl.enable(gl.STENCIL_TEST)
    gl.stencilMask(bit)
    gl.clear(gl.STENCIL_BUFFER_BIT)
    gl.colorMask(false, false, false, false)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
    gl.stencilFunc(gl.ALWAYS, bit, bit)
    // 裁剪框如果是网格，必须带上当前变形，否则蒙版不跟着网格动
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    this.pushPolygon(skel, slot, att, deform, 1, 1, 1, 1)
    this.flush()
  }

  applyStencilClip(clips) {
    const gl=this.gl
    gl.colorMask(true,true,true,true)
    gl.stencilMask(0xff)
    gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP)
    let mask=0, match=0
    for(const c of clips) {mask|=c.bit; if(!c.inverse) match|=c.bit}
    gl.stencilFunc(gl.EQUAL,match,mask)
    if(!mask) gl.disable(gl.STENCIL_TEST)
  }

  drawAttachment(skel, slot, att, assets, opts = {}) {
    const light = slot.color || this.white
    const tint = att.color ? parseColor(att.color) : null
    const color = tint ? { r: light.r * tint.r, g: light.g * tint.g, b: light.b * tint.b, a: light.a * tint.a } : light
    if (color.a <= 0.0001) return
    const entry = this.entryFor(att, assets)
    const region = entry?.kind === 'region' ? entry.region : null
    const page = region ? assets.pages.get(region.page) : null
    const tex = entry && (!region || page?.image) ? this.textureFor(entry, assets) : this.missingTex
    // Keep the renderer's straight-alpha blend pipeline for both atlas encodings.
    this.setState(tex, slot.blend || 'normal', slot.dark ? [slot.dark.r, slot.dark.g, slot.dark.b] : null, !!(page?.image && page.pma))
    const deform = slot.deform && slot.deform.attName === slot.attachmentName ? slot.deform.data : null
    // 少数第三方管线导出的网格 uv 与图像行序相反，可在项目里开启上下镜像
    const meshFlipV = opts.meshFlipV === true

    if (att.type === 'region' || !att.type) {
      const verts = skel.computeWorldVertices(slot, att, null)
      const base = this.vcount
      const packed = region && page?.image && region.originalWidth > 0 && region.originalHeight > 0
      for (let i = 0; i < 4; i++) {
        let [u, v] = REGION_UVS[i]
        let x = verts[i * 2], y = verts[i * 2 + 1]
        if (packed) {
          // Atlas trim changes the quad as well as its UVs. Sampling the full
          // original rectangle would read beyond the packed image.
          const rx = (region.offsetX + u * region.width) / region.originalWidth
          const ry = (region.originalHeight - region.offsetY - region.height + v * region.height) / region.originalHeight
          x = verts[2] + (verts[4] - verts[2]) * rx + (verts[0] - verts[2]) * ry
          y = verts[3] + (verts[5] - verts[3]) * rx + (verts[1] - verts[3]) * ry
          const uv = regionUV(region, page.width, page.height, rx, ry)
          u = uv[0]; v = uv[1]
        }
        this.pushVertex(x, y, u, v, color)
      }
      this.pushIndex(base); this.pushIndex(base + 1); this.pushIndex(base + 2)
      this.pushIndex(base + 2); this.pushIndex(base + 3); this.pushIndex(base)
      return
    }
    if (att.type === 'mesh' || att.type === 'linkedmesh') {
      const verts = skel.computeMeshVertices(slot, att, deform)
      if (!verts || !att.triangles) return
      const uvs = att.uvs || []
      const base = this.vcount
      for (let i = 0, n = verts.length / 2; i < n; i++) {
        let u = uvs[i * 2] || 0, v = uvs[i * 2 + 1] || 0
        if (region && page?.image) {
          const uvv = regionUV(region, page.width, page.height, u, v)
          u = uvv[0]
          // 整页垂直镜像（Unity 纹理自下而上），只对网格生效
          v = meshFlipV ? 1 - uvv[1] : uvv[1]
        } else if (meshFlipV) {
          v = 1 - v
        }
        this.pushVertex(verts[i * 2], verts[i * 2 + 1], u, v, color)
      }
      for (let i = 0; i < att.triangles.length; i++) this.pushIndex(base + att.triangles[i])
    }
  }

  /** 多边形（bbox/path/clipping）填充，用于裁剪蒙版 */
  pushPolygon(skel, slot, att, deform, r, g, b, a, alreadyPushed = false) {
    if (!att) return
    const verts = att.type === 'region' || !att.type
      ? skel.computeWorldVertices(slot, att, null)
      : skel.computeMeshVertices(slot, att, deform)
    if (!verts) return
    let tris = att.triangles
    if (!tris || att.type === 'clipping' || att.type === 'boundingbox' || att.type === 'path') {
      const poly = Array.from(verts)
      tris = triangulate(poly)
    }
    if (!tris || !tris.length) return
    if (alreadyPushed) {
      // 第二次绘制用相同顶点：直接从当前批次尾部复用不可靠，重新压入
    }
    const base = this.vcount
    const color = { r, g, b, a }
    for (let i = 0; i < verts.length; i += 2) this.pushVertex(verts[i], verts[i + 1], 0, 0, color)
    for (let i = 0; i < tris.length; i++) this.pushIndex(base + tris[i])
  }
}
