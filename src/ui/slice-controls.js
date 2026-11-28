import { escapeHtml } from '../core/math.js'
import { rgbToHex } from '../core/palette.js'
import { createTranslator } from '../i18n/index.js'
import { editorMessages } from '../i18n/editor.js'
import { sliceControlMessages } from '../i18n/slice-controls.js'

const t = createTranslator({ ...editorMessages, ...sliceControlMessages })
const h = (key, variables) => escapeHtml(t(key, variables))
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const sizeBreaks = [128, 256, 512, 1024, 2048]
const segmentLength = 64
export const maxBrushSize = sizeBreaks.at(-1)

const rangeSettings = {
  size: { property: 'size', label: '大小', min: 1, max: maxBrushSize, unit: 'px' },
  hard: { property: 'hardness', label: '硬度', min: 0, max: 100, unit: '%' },
  opacity: { property: 'opacity', label: '不透明度', min: 0, max: 100, unit: '%' },
  flow: { property: 'flow', label: '流量', min: 0, max: 100, unit: '%' },
  spacing: { property: 'spacing', label: '间距', min: 2, max: 300, unit: '%' },
}

function sizeFromSlider(position) {
  if (position <= sizeBreaks[0]) return position
  const index = Math.ceil((position - sizeBreaks[0]) / segmentLength)
  const fraction = (position - sizeBreaks[0] - (index - 1) * segmentLength) / segmentLength
  return Math.round(sizeBreaks[index - 1] + fraction * (sizeBreaks[index] - sizeBreaks[index - 1]))
}

function sizeToSlider(size) {
  if (size <= sizeBreaks[0]) return Math.round(size)
  const index = sizeBreaks.findIndex((limit) => size <= limit)
  if (index < 1) return sizeBreaks[0] + (sizeBreaks.length - 1) * segmentLength
  const fraction = (size - sizeBreaks[index - 1]) / (sizeBreaks[index] - sizeBreaks[index - 1])
  return sizeBreaks[0] + (index - 1) * segmentLength + Math.round(fraction * segmentLength)
}

export function brushField(id) {
  const { label, min, max, unit } = rangeSettings[id]
  return `<div class="slice-param">
    <label class="slice-param-label" for="slice-${id}" title="${h('左右拖动标签调整，或输入精确数值')}">${h(label)}</label>
    <div class="slice-param-number">
      <input id="slice-${id}-number" type="number" min="${min}" max="${max}" step="1" inputmode="numeric"
        aria-label="${id === 'size' ? h('笔尖大小（像素）') : h('{control}数值', { control: t(label) })}">
      <span aria-hidden="true">${unit}</span>
    </div>
    <input class="slice-range" id="slice-${id}" type="range" min="${min}" max="${id === 'size' ? sizeToSlider(max) : max}" step="1">
  </div>`
}

export function bindBrushFields(root, brush, onChange) {
  const fields = Object.entries(rangeSettings).map(([id, config]) => {
    const range = root.querySelector('#slice-' + id)
    const number = root.querySelector('#slice-' + id + '-number')
    const label = range.labels[0]
    const displayValue = () => id === 'size' ? brush()[config.property] : Math.round(brush()[config.property] * 100)
    const write = (value, keepInput = false) => {
      const exact = clamp(Math.round(value), config.min, config.max)
      brush()[config.property] = id === 'size' ? exact : exact / 100
      sync(keepInput)
      onChange()
    }
    const sync = (keepInput = false) => {
      const value = displayValue()
      if (!keepInput) number.value = value
      range.value = id === 'size' ? sizeToSlider(value) : value
      range.setAttribute('aria-valuetext', id === 'size' ? t('{value} 像素', { value }) : `${value}%`)
      const fill = ((Number(range.value) - Number(range.min)) / (Number(range.max) - Number(range.min))) * 100
      range.style.setProperty('--slice-range-fill', `${fill}%`)
      range.disabled = number.disabled = id === 'hard' && !!brush().tip
      label.title = t(range.disabled ? '采样笔尖使用自身的透明度形状。' : '左右拖动标签调整，或输入精确数值')
    }
    range.addEventListener('input', () => write(id === 'size' ? sizeFromSlider(+range.value) : +range.value))
    number.addEventListener('input', () => {
      if (number.validity.valid && Number.isFinite(number.valueAsNumber)) write(number.valueAsNumber, true)
    })
    number.addEventListener('change', () => write(Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : displayValue()))
    number.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      write(Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : displayValue())
    })
    let drag
    label.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || range.disabled || drag) return
      event.preventDefault()
      range.focus({ preventScroll: true })
      label.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, value: displayValue() }
    })
    label.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId || range.disabled) return
      drag.value = clamp(drag.value + (event.clientX - drag.x) * (event.shiftKey ? 5 : 1), config.min, config.max)
      drag.x = event.clientX
      write(drag.value)
    })
    label.addEventListener('lostpointercapture', () => { drag = null })
    return sync
  })
  return () => fields.forEach((sync) => sync())
}

export function normalizeBrushColor(value) {
  const hex = value.trim().replace(/^#/, '')
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return null
  return '#' + (hex.length === 3 ? Array.from(hex, (value) => value.repeat(2)).join('') : hex).toLowerCase()
}

export function drawBrushPreview(canvas, tip) {
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  ctx.clearRect(0, 0, width, height)
  if (!tip) {
    ctx.fillStyle = '#e0d5ff'
    ctx.beginPath()
    ctx.arc(width / 2, height / 2, Math.min(width, height) * .29, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  const scale = Math.min((width - 4) / tip.width, (height - 4) / tip.height)
  const w = Math.max(1, Math.round(tip.width * scale))
  const h = Math.max(1, Math.round(tip.height * scale))
  const tile = ctx.createImageData(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(tip.width - 1, Math.floor((x + .5) * tip.width / w))
    const sy = Math.min(tip.height - 1, Math.floor((y + .5) * tip.height / h))
    const base = (y * w + x) * 4
    tile.data[base] = 224
    tile.data[base + 1] = 213
    tile.data[base + 2] = 255
    tile.data[base + 3] = tip.mask[sy * tip.width + sx]
  }
  ctx.putImageData(tile, (width - w) >> 1, (height - h) >> 1)
}

function toHsb(color) {
  const [r, g, b] = color.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
  const high = Math.max(r, g, b)
  const low = Math.min(r, g, b)
  const delta = high - low
  let hue = 0
  if (delta) hue = high === r ? (g - b) / delta : high === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
  return { hue: (hue * 60 + 360) % 360, saturation: high ? delta / high : 0, brightness: high }
}

function fromHsb({ hue, saturation, brightness }) {
  function component(offset) {
    const position = (offset + hue / 60) % 6
    const unit = brightness * (1 - saturation * Math.max(0, Math.min(position, 4 - position, 1)))
    return Math.round(unit * 255)
  }
  return rgbToHex({ r: component(5), g: component(3), b: component(1) })
}

export function sliceColorFields() {
  return `<div class="slice-color-fields">
    <div class="slice-picker-plane" aria-hidden="true"><span></span></div>
    <div class="slice-picker-values">
      <label><span>${h('色相')}</span><output aria-hidden="true"></output>
        <input type="range" name="hue" min="0" max="359" class="slice-hue"></label>
      <label><span>${h('饱和度')}</span><output aria-hidden="true"></output>
        <input type="range" name="saturation" min="0" max="100"></label>
      <label><span>${h('明度')}</span><output aria-hidden="true"></output>
        <input type="range" name="brightness" min="0" max="100"></label>
    </div>
    <div class="slice-picker-inputs">
      <input id="slice-color" type="color" value="#ff6b6b" aria-label="${h('自选颜色')}" title="${h('自选颜色')}">
      <label>HEX <input id="slice-hex" type="text" maxlength="7" spellcheck="false" autocomplete="off"
        aria-label="${h('十六进制画笔颜色')}" aria-describedby="slice-color-error"></label>
    </div>
    <p id="slice-color-error" role="status"></p>
  </div>`
}

export function bindSliceColorFields(root, onChange) {
  const plane = root.querySelector('.slice-picker-plane')
  const hue = root.querySelector('[name="hue"]')
  const saturation = root.querySelector('[name="saturation"]')
  const brightness = root.querySelector('[name="brightness"]')
  const colorInput = root.querySelector('#slice-color')
  const hex = root.querySelector('#slice-hex')
  const error = root.querySelector('#slice-color-error')
  const ranges = [[hue, '°'], [saturation, '%'], [brightness, '%']]
  let hsb
  let shownColor
  let pointer

  function sync(color) {
    if (shownColor !== color) {
      const next = toHsb(color)
      // Gray and black can retain the chosen hue as saturation or brightness increases.
      if (hsb && !next.saturation) next.hue = hsb.hue
      if (hsb && !next.brightness) next.saturation = hsb.saturation
      hsb = next
      shownColor = color
    }
    hue.value = Math.min(359, Math.round(hsb.hue))
    saturation.value = Math.round(hsb.saturation * 100)
    brightness.value = Math.round(hsb.brightness * 100)
    for (const [input, suffix] of ranges) {
      const value = input.value + suffix
      input.previousElementSibling.textContent = value
      input.setAttribute('aria-valuetext', value)
    }
    plane.style.setProperty('--plane-hue', hsb.hue)
    plane.style.setProperty('--plane-x', `${hsb.saturation * 100}%`)
    plane.style.setProperty('--plane-y', `${(1 - hsb.brightness) * 100}%`)
    colorInput.value = hex.value = color
    hex.removeAttribute('aria-invalid')
    error.textContent = ''
  }

  function readHex() {
    const color = normalizeBrushColor(hex.value)
    if (color) onChange(color)
    else {
      hex.setAttribute('aria-invalid', 'true')
      error.textContent = t('请输入 3 位或 6 位十六进制颜色')
    }
  }
  hex.addEventListener('change', readHex)
  hex.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    readHex()
  })
  colorInput.addEventListener('input', () => onChange(colorInput.value))

  function updateFromHsb() {
    // Keep the slider values even if distinct HSB values map to the same RGB triplet.
    shownColor = fromHsb(hsb)
    onChange(shownColor)
  }
  for (const [input] of ranges) {
    input.addEventListener('input', () => {
      hsb[input.name] = input.valueAsNumber / (input === hue ? 1 : 100)
      updateFromHsb()
    })
  }

  function move(event) {
    const bounds = plane.getBoundingClientRect()
    hsb.saturation = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
    hsb.brightness = clamp(1 - (event.clientY - bounds.top) / bounds.height, 0, 1)
    updateFromHsb()
  }
  plane.addEventListener('pointerdown', (event) => {
    if (pointer != null || event.button !== 0) return
    pointer = event.pointerId
    plane.setPointerCapture(pointer)
    move(event)
  })
  plane.addEventListener('pointermove', (event) => { if (event.pointerId === pointer) move(event) })
  plane.addEventListener('lostpointercapture', () => { pointer = null })
  return sync
}
