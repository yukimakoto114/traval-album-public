/**
 * Leaflet 引导（PLAN 阶段 1 · P1-3.2）
 *
 * 求值顺序（ESM 保证）：
 *   1. ./leafletGlobal  → 把 L 挂到 window
 *   2. leaflet.markercluster → 此时全局 L 已存在，插件正常注册
 *
 * 业务代码一律从这里 `import L`，不要直接 import 'leaflet'，
 * 否则会绕过全局挂载、再次踩 `L is not defined`。
 */
import L from './leafletGlobal'
import 'leaflet.markercluster'

// 运行时兜底：插件没注册成功时给出明确错误，而不是让地图静默空白
if (typeof L.markerClusterGroup !== 'function') {
  throw new Error('leaflet.markercluster 未正确加载：请检查 src/modules/leafletBoot.ts 的 import 顺序')
}

export default L
