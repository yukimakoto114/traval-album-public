<script setup lang="ts">
/**
 * 地图骨架（PLAN 阶段 1 · P1-3）
 *
 * 职责边界：
 *   - 组件内部只使用 GCJ-02 坐标（Leaflet + 高德瓦片的世界）
 *   - 传入的数据是 WGS-84，进入图层前统一走 toGcj02()
 *   - 视口持久化到 localStorage，刷新后回到上次位置（P1-3.5）
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import L from '@/modules/leafletBoot'
import type { LngLat, Poi } from '@/types'
import type { CityConfig, MetroLineFeature, MetroStationFeature } from '@/types/city'
import { isValidLngLat, toGcj02 } from '@/utils/coord'
import { BASE_MAPS, DEFAULT_BASE_MAP, baseMapById, type BaseMapId } from '@/modules/tileConfig'

const props = defineProps<{
  city: CityConfig | null
  pois: Poi[]
  metroLines: MetroLineFeature[]
  metroStations: MetroStationFeature[]
  selectedPoiId?: string | null
}>()

const emit = defineEmits<{
  (e: 'select-poi', poiId: string): void
  (e: 'viewport-change', payload: { lng: number; lat: number; zoom: number }): void
}>()

const VIEWPORT_KEY = 'travel-note:viewport'

const containerRef = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map | null>(null)
const baseMapId = ref<BaseMapId>(DEFAULT_BASE_MAP)
const showMetro = ref(true)
const showPoi = ref(true)
const status = ref<'idle' | 'ready' | 'error'>('idle')
const errorMessage = ref<string | null>(null)
const loadedTiles = ref(0)
const failedTiles = ref(0)

let tileLayer: L.TileLayer | null = null
let metroGroup: L.LayerGroup | null = null
let poiCluster: L.MarkerClusterGroup | null = null

const poiMarkers = new Map<string, L.Marker>()

/** WGS-84 → Leaflet [lat, lng]（GCJ-02） */
function toLatLng(pos: LngLat): L.LatLngExpression {
  const g = toGcj02(pos)
  return [g.lat, g.lng]
}

function escapeHtml(s: string): string {
  const table: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => table[c] ?? c)
}

function readSavedViewport(): { center: [number, number]; zoom: number } | null {
  try {
    const raw = localStorage.getItem(VIEWPORT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { lng: number; lat: number; zoom: number }
    if (!isValidLngLat(parsed.lng, parsed.lat) || !Number.isFinite(parsed.zoom)) return null
    return { center: [parsed.lat, parsed.lng], zoom: parsed.zoom }
  } catch {
    return null
  }
}

function saveViewport(): void {
  const instance = map.value
  if (!instance) return
  const c = instance.getCenter()
  localStorage.setItem(VIEWPORT_KEY, JSON.stringify({ lng: c.lng, lat: c.lat, zoom: instance.getZoom() }))
  emit('viewport-change', { lng: c.lng, lat: c.lat, zoom: instance.getZoom() })
}

function applyBaseMap(id: BaseMapId): void {
  const instance = map.value
  if (!instance) return
  const def = baseMapById(id)
  if (tileLayer) {
    instance.removeLayer(tileLayer)
    tileLayer = null
  }
  loadedTiles.value = 0
  failedTiles.value = 0
  tileLayer = L.tileLayer(def.url, { ...def.options })
  tileLayer.on('tileload', () => {
    loadedTiles.value += 1
    if (status.value !== 'ready' && loadedTiles.value > 0) status.value = 'ready'
  })
  tileLayer.on('tileerror', () => {
    failedTiles.value += 1
  })
  tileLayer.addTo(instance)
}

function buildPoiMarkers(): void {
  const instance = map.value
  if (!instance || !poiCluster) return
  poiCluster.clearLayers()
  poiMarkers.clear()

  for (const poi of props.pois) {
    if (!isValidLngLat(poi.pos.lng, poi.pos.lat)) continue
    // 标签样式全部写成行内 style：
    // 组件里的非 scoped <style> 块在部分构建路径下不会被注入，
    // 一旦丢失，divIcon 的 12px 宽度会把中文挤成竖排，颜色也会退回浅色。
    // 行内样式不受样式表加载与否影响，是这里唯一可靠的做法。
    const labelStyle = [
      'position:absolute',
      'left:15px',
      'top:-5px',
      'display:inline-block',
      'white-space:nowrap',
      'writing-mode:horizontal-tb',
      'font-size:12px',
      'font-weight:800',
      'line-height:1.25',
      'color:#000',
      'background:rgba(255,255,255,.94)',
      'border:1px solid rgba(0,0,0,.16)',
      'border-radius:4px',
      'padding:1px 5px',
      'box-shadow:0 1px 4px rgba(0,0,0,.3)',
      'pointer-events:none',
      'min-width:max-content',
    ].join(';')

    const dotStyle = [
      'display:block',
      'width:12px',
      'height:12px',
      'border-radius:50%',
      'background:#4f9cf9',
      'border:2px solid rgba(232,238,252,.92)',
      'box-shadow:0 0 0 4px rgba(79,156,249,.22)',
    ].join(';')

    const marker = L.marker(toLatLng(poi.pos), {
      icon: L.divIcon({
        className: 'poi-marker',
        html: `<span style="${dotStyle}"></span><span style="${labelStyle}">${escapeHtml(poi.name)}</span>`,
        iconSize: [12, 12],
        iconAnchor: [6, 6],
      }),
      title: poi.name,
      riseOnHover: true,
    })
    marker.on('click', () => emit('select-poi', poi.id))
    marker.bindTooltip(poi.name, { direction: 'top', offset: [0, -6], opacity: 0.92 })
    poiMarkers.set(poi.id, marker)
    poiCluster.addLayer(marker)
  }
  if (showPoi.value && !instance.hasLayer(poiCluster)) poiCluster.addTo(instance)
}

function buildMetro(): void {
  const instance = map.value
  if (!instance || !metroGroup) return
  metroGroup.clearLayers()

  for (const line of props.metroLines) {
    const latLngs = line.geometry.coordinates
      .filter(([lng, lat]) => isValidLngLat(lng, lat))
      .map(([lng, lat]) => toLatLng({ lng, lat }))
    if (latLngs.length < 2) continue
    L.polyline(latLngs, {
      color: line.properties.color,
      weight: 4,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
      // 真实走向点较多，关闭平滑以避免低缩放级别抖动
      smoothFactor: 1.2,
    })
      .bindTooltip(line.properties.name, { sticky: true })
      .addTo(metroGroup)
  }

  for (const station of props.metroStations) {
    const [lng, lat] = station.geometry.coordinates
    if (!isValidLngLat(lng, lat)) continue
    const transfer = station.properties.transfer === true
    L.circleMarker(toLatLng({ lng, lat }), {
      radius: transfer ? 5 : 3.5,
      color: '#ffffff',
      weight: transfer ? 2 : 1.5,
      fillColor: transfer ? '#f2a93b' : '#8fa4c8',
      fillOpacity: 1,
    })
      .bindTooltip(`${station.properties.name}${transfer ? '（换乘）' : ''}`, { direction: 'top', offset: [0, -4] })
      .addTo(metroGroup)
  }

  if (showMetro.value && !instance.hasLayer(metroGroup)) metroGroup.addTo(instance)
}

function focusPoi(poiId: string): void {
  const instance = map.value
  const marker = poiMarkers.get(poiId)
  if (!instance || !marker) return
  instance.flyTo(marker.getLatLng(), Math.max(instance.getZoom(), 15), { duration: 0.6 })
  marker.openTooltip()
}

function toggleMetro(): void {
  showMetro.value = !showMetro.value
  const instance = map.value
  if (!instance || !metroGroup) return
  if (showMetro.value) metroGroup.addTo(instance)
  else instance.removeLayer(metroGroup)
}

function togglePoi(): void {
  showPoi.value = !showPoi.value
  const instance = map.value
  if (!instance || !poiCluster) return
  if (showPoi.value) poiCluster.addTo(instance)
  else instance.removeLayer(poiCluster)
}

const tileStatusText = computed(() => {
  if (status.value === 'ready') return `瓦片已加载 ${loadedTiles.value}`
  if (failedTiles.value > 0) return `瓦片失败 ${failedTiles.value}`
  return '瓦片加载中…'
})

defineExpose({ focusPoi })

onMounted(() => {
  if (!containerRef.value) return
  try {
    const saved = readSavedViewport()
    const city = props.city
    const center: L.LatLngExpression = saved ? saved.center : city ? toLatLng(city.center) : [32.055, 118.779]

    const instance = L.map(containerRef.value, {
      center,
      zoom: saved?.zoom ?? city?.zoom ?? 12,
      minZoom: city?.minZoom ?? 3,
      maxZoom: city?.maxZoom ?? 18,
      zoomControl: false,
    })
    L.control.zoom({ position: 'bottomright' }).addTo(instance)
    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(instance)

    metroGroup = L.layerGroup()
    poiCluster = L.markerClusterGroup({
      maxClusterRadius: 46,
      disableClusteringAtZoom: 12,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
    })

    map.value = instance
    applyBaseMap(baseMapId.value)
    buildMetro()
    buildPoiMarkers()

    instance.on('moveend', saveViewport)
    instance.on('zoomend', () => {
      instance.getContainer().classList.toggle('leaflet-low-zoom', instance.getZoom() < 12)
    })
    instance.getContainer().classList.toggle('leaflet-low-zoom', instance.getZoom() < 12)
  } catch (err) {
    status.value = 'error'
    errorMessage.value = err instanceof Error ? err.message : String(err)
  }
})

watch(baseMapId, (id) => applyBaseMap(id))
watch(() => props.pois, () => buildPoiMarkers(), { deep: false })
watch(() => [props.metroLines, props.metroStations], () => buildMetro(), { deep: false })
watch(
  () => props.selectedPoiId,
  (id) => {
    for (const [poiId, marker] of poiMarkers) {
      const el = marker.getElement()
      if (el) el.classList.toggle('is-selected', poiId === id)
    }
  },
)

onBeforeUnmount(() => {
  map.value?.remove()
  map.value = null
})
</script>

<template>
  <div class="map-shell">
    <div ref="containerRef" class="map-canvas" />

    <div class="map-panel">
      <div class="map-panel__row">
        <span class="map-badge" :class="status === 'ready' ? 'is-ok' : failedTiles > 0 ? 'is-error' : 'is-idle'">
          {{ tileStatusText }}
        </span>
      </div>

      <label class="map-panel__row">
        <span class="map-label">底图</span>
        <select v-model="baseMapId" class="map-select">
          <option v-for="m in BASE_MAPS" :key="m.id" :value="m.id" :disabled="!m.available">
            {{ m.name }}{{ m.available ? '' : '（本机不可达）' }}
          </option>
        </select>
      </label>

      <div class="map-panel__row map-toggles">
        <button class="map-toggle" :class="{ 'is-on': showMetro }" type="button" @click="toggleMetro">
          地铁 {{ props.metroLines.length }} 线
        </button>
        <button class="map-toggle" :class="{ 'is-on': showPoi }" type="button" @click="togglePoi">
          景点 {{ props.pois.length }}
        </button>
      </div>
    </div>

    <div v-if="status === 'error'" class="map-error">
      <strong>地图初始化失败</strong>
      <p>{{ errorMessage }}</p>
    </div>
  </div>
</template>

<style scoped>
.map-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 320px;
}

.map-canvas {
  position: absolute;
  inset: 0;
  background: #0b1220;
}

.map-panel {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 500;
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(13, 20, 34, 0.88);
  border: 1px solid rgba(74, 98, 140, 0.55);
  backdrop-filter: blur(8px);
  max-width: min(260px, 70vw);
}

.map-panel__row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.map-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
}

.map-badge.is-ok {
  color: #35c48b;
  background: rgba(53, 196, 139, 0.16);
  border-color: rgba(53, 196, 139, 0.35);
}

.map-badge.is-error {
  color: #f4667e;
  background: rgba(244, 102, 126, 0.16);
  border-color: rgba(244, 102, 126, 0.35);
}

.map-badge.is-idle {
  color: #93a2bf;
  background: rgba(147, 162, 191, 0.12);
  border-color: rgba(147, 162, 191, 0.28);
}

.map-label {
  color: #93a2bf;
  flex: none;
}

.map-select {
  flex: 1;
  min-width: 0;
  background: #111725;
  color: #e8eefc;
  border: 1px solid #22304a;
  border-radius: 8px;
  padding: 4px 8px;
  font-size: 12px;
}

.map-toggles {
  gap: 6px;
}

.map-toggle {
  flex: 1;
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid #22304a;
  background: #111725;
  color: #63718c;
}

.map-toggle.is-on {
  color: #4f9cf9;
  border-color: rgba(79, 156, 249, 0.45);
  background: rgba(79, 156, 249, 0.14);
}

.map-error {
  position: absolute;
  inset: auto 16px 16px;
  z-index: 600;
  padding: 12px 14px;
  border-radius: 12px;
  background: rgba(60, 18, 28, 0.92);
  border: 1px solid rgba(244, 102, 126, 0.4);
  color: #ffd9e0;
  font-size: 13px;
}

.map-error p {
  margin: 4px 0 0;
  font-family: var(--mono);
  font-size: 12px;
}
</style>

<style>
/* 非 scoped：Leaflet 与聚合插件生成的 DOM 在组件作用域之外，scoped 选择器命中不到 */

.poi-marker {
  background: transparent !important;
  border: none !important;
  /* 关键：divIcon 默认宽度只有 12px，会把中文标签挤成竖排 */
  width: auto !important;
  height: 12px !important;
  white-space: nowrap !important;
  writing-mode: horizontal-tb !important;
  /* 保证标签压在高德瓦片自带的地名之上 */
  z-index: 650 !important;
}

.poi-marker__dot {
  display: block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #4f9cf9;
  border: 2px solid rgba(232, 238, 252, 0.92);
  box-shadow: 0 0 0 4px rgba(79, 156, 249, 0.22);
  transition: transform 0.12s ease;
}

/* 景点名称：横向排布、黑色粗体。
 *
 * 为什么用「白底药丸」而不是文字描边：
 * 12px 字号下 4px 的白色 text-shadow 会把黑色字形糊成一团浅色；
 * 而且高德瓦片自己也会渲染「玄武湖公园」这类浅色地名，
 * 两行字叠在一起时根本分不清哪个是我们的标签。
 * 给一个实心白底 + 去光晕，黑字才真正读得出来。 */
.poi-marker__label {
  position: absolute;
  left: 15px;
  top: -5px;
  display: inline-block;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  font-size: 12px;
  font-weight: 800;
  line-height: 1.25;
  color: #000000 !important;
  letter-spacing: 0.01em;
  pointer-events: none;
  text-shadow: none;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid rgba(0, 0, 0, 0.16);
  border-radius: 4px;
  padding: 1px 5px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  -webkit-font-smoothing: antialiased;
}

.leaflet-low-zoom .poi-marker__label {
  display: none;
}

.poi-marker.is-selected .poi-marker__dot {
  background: #f2a93b;
  box-shadow: 0 0 0 6px rgba(242, 169, 59, 0.3);
  transform: scale(1.15);
}

.leaflet-container {
  background: #0b1220;
  font-family: inherit;
}

.leaflet-control-attribution {
  background: rgba(10, 13, 20, 0.78) !important;
  color: #63718c !important;
  font-size: 10px !important;
}

.leaflet-control-attribution a {
  color: #93a2bf !important;
}

.leaflet-bar a {
  background: #151d2e !important;
  color: #e8eefc !important;
  border-color: #22304a !important;
}

/* 点击景点后弹出的提示框：与常驻标签保持一致的「横向 + 黑色粗体」 */
.leaflet-tooltip {
  background: #ffffff !important;
  border: 1px solid #d8dee9 !important;
  color: #000000 !important;
  font-size: 13px !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  white-space: nowrap !important;
  writing-mode: horizontal-tb !important;
  letter-spacing: 0.01em !important;
  border-radius: 5px !important;
  padding: 5px 9px !important;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.28) !important;
}

/* 地铁线路的提示框沿用深色，避免与景点的白底样式冲突 */
.leaflet-tooltip.leaflet-tooltip-sticky,
.leaflet-tooltip:has(+ .leaflet-tooltip) {
  color: #000000 !important;
}

.leaflet-tooltip-top::before {
  border-top-color: #ffffff !important;
}

.leaflet-tooltip-bottom::before {
  border-bottom-color: #ffffff !important;
}

.leaflet-tooltip-left::before {
  border-left-color: #ffffff !important;
}

.leaflet-tooltip-right::before {
  border-right-color: #ffffff !important;
}

.marker-cluster-small,
.marker-cluster-medium,
.marker-cluster-large {
  background: rgba(79, 156, 249, 0.24) !important;
}

.marker-cluster-small div,
.marker-cluster-medium div,
.marker-cluster-large div {
  background: rgba(79, 156, 249, 0.88) !important;
  color: #0a0d14 !important;
  font-weight: 600 !important;
}
</style>
