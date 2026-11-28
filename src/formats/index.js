// 格式适配器注册表（阶段 6）
import { AdapterRegistry } from './adapter.js'
import { SpineJsonAdapter } from './spine-json.js'
import { ScmlAdapter } from './scml.js'

export const registry = new AdapterRegistry()
  .register(new SpineJsonAdapter())
  .register(new ScmlAdapter())
