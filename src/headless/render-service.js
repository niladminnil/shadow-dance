// 萤火 — RenderService 抽象接口（冻结版 v1）
// 上层（CLI / Agent / UI）只依赖这个接口；不出现 WebView2、窗口句柄、UI 控件类型。

export class RenderService {
  /** @returns {Promise<{png: Uint8Array, width:number, height:number, bbox:object}>} */
  async renderFrame(_spec) { throw new Error('RenderService.renderFrame not implemented') }
  async dispose() {}
}

export class NullRenderService extends RenderService {
  async renderFrame(_spec) {
    const e = new Error('NULL_RENDERER: 当前环境没有可用的渲染实现')
    e.code = 'NULL_RENDERER'
    throw e
  }
}
