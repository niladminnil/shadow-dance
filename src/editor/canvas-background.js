import { parseColor } from '../core/math.js'

export const THEME_CANVAS_BACKGROUND = '#101722'
export const DEFAULT_CANVAS_BACKGROUND = 'dark-checker'
export const CANVAS_BACKGROUND_CHECKERS = {
  'light-checker': ['#ffffff', '#d8d8d8'],
  'gray-checker': ['#787878', '#929292'],
  'dark-checker': ['#303030', '#454545'],
}
export const CANVAS_BACKGROUND_PRESETS = [
  { id: 'theme', label: '跟随主题', color: null },
  { id: 'light', label: '浅色', color: '#e8edf5' },
  { id: 'dark', label: '深色', color: '#090d14' },
  { id: 'neutral', label: '中性灰', color: '#737986' },
  { id: 'light-checker', label: '白灰格子', color: 'light-checker' },
  { id: 'gray-checker', label: '中灰格子', color: 'gray-checker' },
  { id: 'dark-checker', label: '深灰格子', color: 'dark-checker' },
  { id: 'dark-gray', label: '纯深灰', color: '#303030' },
]
const LIGHT_GRID = {
  grid: parseColor('#0b12203b'),
  axisOutline: parseColor('#161e2ea6'),
  verticalAxis: parseColor('#98334d'),
  horizontalAxis: parseColor('#176748'),
}
const DARK_GRID = {
  grid: parseColor('#eff5ff38'),
  axisOutline: parseColor('#f1f8ffa8'),
  verticalAxis: parseColor('#ff7790'),
  horizontalAxis: parseColor('#72d8a3'),
}

export function normalizeCanvasBackground(value) {
  if (typeof value !== 'string') return null
  const hex = value.trim().replace(/^#/, '').toLowerCase()
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/.test(hex)) return null
  return '#' + (hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex)
}

export function normalizeCanvasBackgroundValue(value) {
  if (typeof value === 'string' && Object.hasOwn(CANVAS_BACKGROUND_CHECKERS, value)) return value
  return normalizeCanvasBackground(value)
}

export function canvasBackgroundAppearance(background) {
  const checker = Object.hasOwn(CANVAS_BACKGROUND_CHECKERS, background) ? CANVAS_BACKGROUND_CHECKERS[background] : null
  const color = checker?.[0] || background
  const { r, g, b } = parseColor(color)
  const linear = (channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  const light = .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b) >= .18
  return {
    color,
    checker,
    clear: [r, g, b, 1],
    light,
    gridColors: light ? LIGHT_GRID : DARK_GRID,
  }
}
