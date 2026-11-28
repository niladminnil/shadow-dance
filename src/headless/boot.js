// 无头页面入口：只装 API，不装配 UI
import { installHeadlessApi } from './page-api.js'

installHeadlessApi()
console.log('[headless] api ready')
