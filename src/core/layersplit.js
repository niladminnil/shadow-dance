// 骨匠 OSSA — 把一张（CDR 预览）位图拆成多层：去白底 + 颜色量化 + 连通域
// 输出：按面积从大到小的图层（每层带自己的裁剪画布与画布内位置）

// 去白底：全图纯白 → 透明（包括主体内部的封闭白色，保留镂空）
function floodRemoveWhite(data, w, h, thresh = 246) {
  for (let p = 0; p < w * h; p++) {
    const i = p * 4
    if (data[i] >= thresh && data[i + 1] >= thresh && data[i + 2] >= thresh) data[i + 3] = 0
  }
}

function quantize(data, w, h, maxColors = 14) {
  const hist = new Map()
  for (let p = 0; p < w * h; p++) {
    const i = p * 4
    if (data[i + 3] === 0) continue
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)
    hist.set(key, (hist.get(key) || 0) + 1)
  }
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxColors).map(([k]) => [
    (((k >> 10) & 31) << 3) + 4,
    (((k >> 5) & 31) << 3) + 4,
    ((k & 31) << 3) + 4,
  ])
  const label = new Int16Array(w * h).fill(-1)
  for (let p = 0; p < w * h; p++) {
    const i = p * 4
    if (data[i + 3] === 0) continue
    let best = 0, bestD = Infinity
    for (let k = 0; k < top.length; k++) {
      const dr = data[i] - top[k][0], dg = data[i + 1] - top[k][1], db = data[i + 2] - top[k][2]
      const d = dr * dr + dg * dg + db * db
      if (d < bestD) { bestD = d; best = k }
    }
    label[p] = best
  }
  return { label, palette: top }
}

export async function removeWhiteBackground(blob) {
  const bmp = await createImageBitmap(blob)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d')
  ctx.drawImage(bmp, 0, 0)
  const img = ctx.getImageData(0, 0, c.width, c.height)
  floodRemoveWhite(img.data, c.width, c.height)
  ctx.putImageData(img, 0, 0)
  return c
}

export async function splitIntoLayers(blob, opts = {}) {
  const bmp = await createImageBitmap(blob)
  const w = bmp.width, h = bmp.height
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  ctx.drawImage(bmp, 0, 0)
  const img = ctx.getImageData(0, 0, w, h)
  const data = img.data
  floodRemoveWhite(data, w, h)
  const { label } = quantize(data, w, h, opts.maxColors || 14)
  const minArea = opts.minArea || 24
  const seen = new Uint8Array(w * h)
  const layers = []
  const residual = []
  for (let p0 = 0; p0 < w * h; p0++) {
    if (seen[p0] || label[p0] < 0) continue
    const lab = label[p0]
    const stack = [p0]
    const pixels = []
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    seen[p0] = 1
    while (stack.length) {
      const p = stack.pop()
      pixels.push(p)
      const x = p % w, y = (p - x) / w
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]
      for (const q of nb) {
        if (q < 0 || seen[q] || label[q] !== lab) continue
        seen[q] = 1
        stack.push(q)
      }
    }
    if (pixels.length < minArea) { residual.push(...pixels); continue }
    const lw = x1 - x0 + 1, lh = y1 - y0 + 1
    const lc = document.createElement('canvas')
    lc.width = lw; lc.height = lh
    const lctx = lc.getContext('2d')
    const out = lctx.createImageData(lw, lh)
    let sumR = 0, sumG = 0, sumB = 0
    for (const p of pixels) {
      const x = p % w, y = (p - x) / w
      const si = p * 4, di = ((y - y0) * lw + (x - x0)) * 4
      out.data[di] = data[si]
      out.data[di + 1] = data[si + 1]
      out.data[di + 2] = data[si + 2]
      out.data[di + 3] = 255
      sumR += data[si]; sumG += data[si + 1]; sumB += data[si + 2]
    }
    lctx.putImageData(out, 0, 0)
    layers.push({
      canvas: lc, x: x0, y: y0, w: lw, h: lh, area: pixels.length,
      color: [Math.round(sumR / pixels.length), Math.round(sumG / pixels.length), Math.round(sumB / pixels.length)],
      pageW: w, pageH: h,
    })
  }
  layers.sort((a, b) => b.area - a.area)
  // 小碎片汇成一张“细节”层，保证画面没有洞
  if (residual.length) {
    const rc = document.createElement('canvas')
    rc.width = w; rc.height = h
    const rctx = rc.getContext('2d')
    const out = rctx.createImageData(w, h)
    for (const p of residual) {
      const si = p * 4
      out.data[si] = data[si]; out.data[si + 1] = data[si + 1]; out.data[si + 2] = data[si + 2]; out.data[si + 3] = 255
    }
    rctx.putImageData(out, 0, 0)
    layers.push({ canvas: rc, x: 0, y: 0, w, h, area: residual.length, color: [0, 0, 0], pageW: w, pageH: h, details: true })
  }
  return layers
}
