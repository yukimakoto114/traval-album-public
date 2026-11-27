/**
 * Leaflet 尺寸同步（地图黑屏的根因修复）
 *
 * Leaflet 在 L.map() 那一刻就把容器尺寸记下来了，之后容器变大变小它都不会知道：
 *   - 布局被拖动 / 侧栏切换后，地图容器变了，旧尺寸之外的部分就永远不铺瓦片 → 黑屏
 *   - 面板藏在 v-show="false" 的标签页里时容器是 0×0，初始化后切回来还是一块黑
 * 官方解法是手动调 map.invalidateSize()，但没人记得在每个时机都调一次。
 * 这里用 ResizeObserver 统一盯着容器：只要尺寸真的变了就补一次。
 */
import type L from 'leaflet'

type MapLike = Pick<L.Map, 'invalidateSize' | 'getContainer' | 'remove'>

/**
 * 开始观察容器尺寸，尺寸变化时自动 invalidateSize。
 * @returns 停止观察的函数（组件卸载时调用）
 */
export function observeMapSize(container: HTMLElement | null | undefined, map: MapLike | null | undefined): () => void {
  if (!container || !map) return () => undefined

  let frame = 0
  let lastW = 0
  let lastH = 0

  const sync = (): void => {
    // 合并同一帧内的多次回调，拖动分隔条时 ResizeObserver 会高频触发
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const rect = container.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w === lastW && h === lastH) return
      // 容器被 display:none 收起时是 0×0，此时算尺寸只会把地图搞乱，等它重新展开
      if (w <= 0 || h <= 0) return
      lastW = w
      lastH = h
      try {
        map.invalidateSize({ animate: false, pan: false })
      } catch {
        // 地图已经被销毁（切换标签页时可能发生），忽略
      }
    })
  }

  const observer = new ResizeObserver(sync)
  observer.observe(container)
  // 首帧补一次：如果容器在初始化时就已经不是最终尺寸，这一步能立刻纠正
  sync()

  return () => {
    observer.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}

/**
 * 等容器有真实尺寸再初始化地图。
 *
 * 标签页用 v-show 隐藏时，里面的 DOM 是 display:none，容器量出来是 0×0。
 * 这时候调 L.map() 会建出一张 0×0 的地图：瓦片层没有任何可见区域，
 * 之后即使标签页显示出来，也只看到一块空白背景 —— 这正是「落点 / 景点管理
 * 两张小地图不加载」的直接原因。
 *
 * 所以不在地图"挂载时"初始化，而是在它"有尺寸时"初始化。
 * @returns 停止等待的函数（组件提前卸载时调用）
 */
export function initWhenSized(container: HTMLElement | null | undefined, init: () => void): () => void {
  if (!container) return () => undefined

  const sized = (): boolean => container.clientWidth > 0 && container.clientHeight > 0
  if (sized()) {
    // 已经可见，下一帧再初始化，等布局稳定（宽高可能是刚算出来的）
    const raf = requestAnimationFrame(init)
    return () => cancelAnimationFrame(raf)
  }

  let done = false
  const observer = new ResizeObserver(() => {
    if (done || !sized()) return
    done = true
    observer.disconnect()
    requestAnimationFrame(init)
  })
  observer.observe(container)
  return () => observer.disconnect()
}
