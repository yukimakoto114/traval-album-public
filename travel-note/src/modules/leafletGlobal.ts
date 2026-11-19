/**
 * Leaflet 全局挂载（PLAN 阶段 1 · P1-3.2）
 *
 * leaflet.markercluster 是 UMD 插件，源码里直接用裸的全局 `L`：
 *   `var MarkerClusterGroup = L.MarkerClusterGroup = L.FeatureGroup.extend(...)`
 * 在 ESM 环境下必须先让 `window.L` 存在，插件才能求值。
 *
 * ⚠️ 关键点：ESM 的静态 import 会被提升到模块顶部，**按源码顺序依次求值**。
 * 所以「赋值放这里、插件在下一个 import」这种拆文件写法才有效；
 * 如果写在同一文件里（即使 import 写在赋值语句之后）也会先求值插件。
 */
import L from 'leaflet'

declare global {
  interface Window {
    L: typeof L
  }
}

if (typeof window !== 'undefined' && !window.L) {
  window.L = L
}

export default L
