<script setup lang="ts">
/**
 * 手动落点面板（PLAN 阶段 7 · P7-1 / P7-2 / P7-3 / P7-4 / P7-5 / P7-8）
 *
 * 这是照片归位的**主路径**（需求 3.6）：两张样张一张无 GPS、一张 CELLID 低精度，
 * 都不会被自动吸附，必须靠手动落点。
 *
 * 交互：
 *   1. 左侧勾选照片（支持多选 = 批量）
 *   2. 在地图上点击位置 → 立即落点
 *   3. 或拖拽照片缩略图到地图上
 *   4. 落点后可选「同时校准景点位置」
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import L from '@/modules/leafletBoot'
import { initWhenSized, observeMapSize } from '@/modules/mapResize'
import type { LngLat, Photo, Poi, PoiOverride } from '@/types'
import { getThumbBlob, listPhotos, assignPhotosToPoi } from '@/modules/db'
import { loadOverrides, loadCustomPois, saveOverride, clearOverride, createCustomPoi, resolvePois, detectAggregate, isCalibrated } from '@/modules/geoOverride'
import { distanceMeters, formatDistance } from '@/modules/geo'
import { isValidLngLat, toGcj02, gcj02ToWgs84 } from '@/utils/coord'

const props = defineProps<{ systemPois: Poi[]; cityCenter: LngLat | null }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const mapEl = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map | null>(null)
/** 容器尺寸观察器（展开标签页时补 invalidateSize） */
let stopObserveSize: (() => void) | null = null
/** 等待容器有尺寸再初始化（v-show 收起时是 0×0） */
let stopWaitForSize: (() => void) | null = null
const photos = ref<Photo[]>([])
const overrides = ref<PoiOverride[]>([])
const customPois = ref<Poi[]>([])
const selectedIds = ref<Set<string>>(new Set())
const thumbUrls = ref<Map<string, string>>(new Map())
const status = ref<string | null>(null)
const busy = ref(false)

// 落点后弹出的确认条
const pendingDrop = ref<{ pos: LngLat; photoIds: string[] } | null>(null)
const nearestPoi = ref<{ poi: Poi; distance: number } | null>(null)
const calibrateTarget = ref<string>('')

// 汇聚提示
const aggregateHint = ref<{ center: LngLat; count: number } | null>(null)

// 新建地点
const creatingAt = ref<LngLat | null>(null)
const newPoiName = ref('')

let dropMarker: L.Marker | null = null
let poiMarkers: L.Marker[] = []

/** 合并三层数据后的景点 */
const allPois = computed(() => resolvePois(props.systemPois, overrides.value, customPois.value))

/** 未归位的照片（没有 poiId 的） */
const unplaced = computed(() => photos.value.filter((p) => !p.poiId))

const selectedCount = computed(() => selectedIds.value.size)

function toLatLng(pos: LngLat): L.LatLngExpression {
  const g = toGcj02(pos)
  return [g.lat, g.lng]
}

function fromLatLng(ll: L.LatLng): LngLat {
  const [lng, lat] = gcj02ToWgs84(ll.lng, ll.lat)
  return { lng, lat }
}

function escapeHtml(s: string): string {
  const t: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => t[c] ?? c)
}

async function loadData(): Promise<void> {
  photos.value = await listPhotos()
  overrides.value = await loadOverrides()
  customPois.value = await loadCustomPois()
  const map2 = new Map<string, string>()
  for (const p of photos.value.slice(0, 80)) {
    const blob = await getThumbBlob(p.thumbKey ?? p.blobKey)
    if (blob) map2.set(p.id, URL.createObjectURL(blob))
  }
  thumbUrls.value = map2
}

function buildPoiLayer(): void {
  const instance = map.value
  if (!instance) return
  for (const m of poiMarkers) instance.removeLayer(m)
  poiMarkers = []

  for (const poi of allPois.value) {
    if (!isValidLngLat(poi.pos.lng, poi.pos.lat)) continue
    const calibrated = isCalibrated(poi.id, overrides.value)
    const isCustom = poi.type === 'custom'
    const marker = L.marker(toLatLng(poi.pos), {
      icon: L.divIcon({
        className: 'dp-marker',
        html:
          '<span class="dp-dot ' + (isCustom ? 'is-custom' : '') + '"></span>' +
          '<span class="dp-label">' + escapeHtml(poi.name) + (calibrated ? ' ⟳' : '') + '</span>',
        iconSize: [100, 30],
        iconAnchor: [6, 15],
      }),
    })
    marker.bindTooltip(poi.name + (calibrated ? '（已校准）' : ''), { direction: 'top' })
    marker.addTo(instance)
    poiMarkers.push(marker)
  }
}

function initMap(): void {
  if (!mapEl.value || map.value) return
  const center = props.cityCenter ? toLatLng(props.cityCenter) : ([32.06, 118.79] as L.LatLngTuple)
  const instance = L.map(mapEl.value, { center, zoom: 13 })
  L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
    subdomains: ['1', '2', '3', '4'],
    maxZoom: 18,
    attribution: '© 高德地图',
  }).addTo(instance)

  // 点击地图 = 落点
  instance.on('click', (e: L.LeafletMouseEvent) => {
    handleMapClick(e.latlng)
  })

  // 长按 = 新建地点（需求 F-4.1）
  let pressTimer: number | undefined
  instance.on('mousedown', () => {
    pressTimer = window.setTimeout(() => {
      const c = instance.getCenter()
      creatingAt.value = fromLatLng(c)
      newPoiName.value = ''
    }, 700)
  })
  instance.on('mouseup', () => window.clearTimeout(pressTimer))
  instance.on('mousemove', () => window.clearTimeout(pressTimer))

  map.value = instance
  buildPoiLayer()
  // 面板在 v-show 里展开时容器才从 0×0 变成真实尺寸，必须补一次尺寸同步
  stopObserveSize?.()
  stopObserveSize = observeMapSize(mapEl.value, instance)
}

function handleMapClick(ll: L.LatLng): void {
  const pos = fromLatLng(ll)
  if (selectedIds.value.size === 0) {
    status.value = '请先在左侧勾选要落点的照片'
    return
  }
  const ids = [...selectedIds.value]
  pendingDrop.value = { pos, photoIds: ids }

  // 找最近景点，供「同时校准」选择
  let best: { poi: Poi; distance: number } | null = null
  for (const p of allPois.value) {
    const d = distanceMeters(pos, p.pos)
    if (!best || d < best.distance) best = { poi: p, distance: d }
  }
  nearestPoi.value = best
  calibrateTarget.value = best?.poi.id ?? ''

  // 落点标记
  if (dropMarker) map.value?.removeLayer(dropMarker)
  dropMarker = L.marker([ll.lat, ll.lng], {
    icon: L.divIcon({
      className: 'dp-drop',
      html: '<span class="dp-pin"></span>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    }),
  }).addTo(map.value!)
}

/** 确认落点：只改照片归属 */
async function confirmDrop(): Promise<void> {
  const drop = pendingDrop.value
  if (!drop) return
  busy.value = true
  try {
    await assignPhotosToPoi(drop.photoIds, calibrateTarget.value || null)
    await loadData()
    const poi = allPois.value.find((p) => p.id === calibrateTarget.value)
    status.value = '已把 ' + drop.photoIds.length + ' 张照片落到「' + (poi?.name ?? '未归属') + '」'
    cancelDrop()
    emit('changed')

    // 汇聚检测：把该景点现有照片位置聚一下
    checkAggregate()
  } finally {
    busy.value = false
  }
}

/** 确认落点：同时校准景点位置（需求 F-4.3） */
async function confirmDropAndCalibrate(): Promise<void> {
  const drop = pendingDrop.value
  if (!drop || !calibrateTarget.value) return
  busy.value = true
  try {
    await assignPhotosToPoi(drop.photoIds, calibrateTarget.value)
    await saveOverride({
      poiId: calibrateTarget.value,
      pos: drop.pos,
      calibratedAt: Date.now(),
      reason: 'manual',
    })
    await loadData()
    buildPoiLayer()
    const poi = allPois.value.find((p) => p.id === calibrateTarget.value)
    status.value = '已把景点「' + (poi?.name ?? '') + '」校准到该位置，并落下 ' + drop.photoIds.length + ' 张照片'
    cancelDrop()
    emit('changed')
  } finally {
    busy.value = false
  }
}

function cancelDrop(): void {
  if (dropMarker) {
    map.value?.removeLayer(dropMarker)
    dropMarker = null
  }
  pendingDrop.value = null
  nearestPoi.value = null
}

/** 汇聚提示：同一景点已落点的照片若聚在 100m 内 ≥3 张，建议校准 */
function checkAggregate(): void {
  const groups = new Map<string, LngLat[]>()
  for (const p of photos.value) {
    if (!p.poiId || !p.gps) continue
    if (!groups.has(p.poiId)) groups.set(p.poiId, [])
    groups.get(p.poiId)!.push(p.gps)
  }
  for (const [poiId, positions] of groups) {
    const agg = detectAggregate(positions)
    if (!agg) continue
    const poi = allPois.value.find((p) => p.id === poiId)
    if (!poi) continue
    // 只有偏离当前景点位置较远时才值得提示
    if (distanceMeters(agg.center, poi.pos) > 100) {
      aggregateHint.value = agg
      status.value =
        '「' + poi.name + '」有 ' + agg.count + ' 张照片聚在 ' + formatDistance(distanceMeters(agg.center, poi.pos)) + ' 外，是否重新定位？'
      return
    }
  }
  aggregateHint.value = null
}

async function applyAggregate(): Promise<void> {
  const agg = aggregateHint.value
  if (!agg) return
  // 找到该汇聚点对应的景点
  const groups = new Map<string, LngLat[]>()
  for (const p of photos.value) {
    if (!p.poiId || !p.gps) continue
    if (!groups.has(p.poiId)) groups.set(p.poiId, [])
    groups.get(p.poiId)!.push(p.gps)
  }
  for (const [poiId, positions] of groups) {
    const a = detectAggregate(positions)
    if (a && a.center === agg.center) {
      await saveOverride({ poiId, pos: agg.center, calibratedAt: Date.now(), reason: 'aggregate', sampleCount: a.count })
      await loadData()
      buildPoiLayer()
      aggregateHint.value = null
      status.value = '已按 ' + a.count + ' 张照片的汇聚位置校准景点'
      emit('changed')
      return
    }
  }
}

/** 恢复某景点的原始位置（需求 F-4.7） */
async function restorePoi(poiId: string): Promise<void> {
  await clearOverride(poiId)
  await loadData()
  buildPoiLayer()
  status.value = '已恢复原始位置'
  emit('changed')
}

/** 新建地点（需求 F-4.1） */
async function confirmNewPoi(): Promise<void> {
  if (!creatingAt.value) return
  const poi = await createCustomPoi(newPoiName.value, creatingAt.value)
  creatingAt.value = null
  newPoiName.value = ''
  await loadData()
  buildPoiLayer()
  status.value = '已新建地点「' + poi.name + '」'
  emit('changed')
}

function toggleSelect(id: string): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function selectAllUnplaced(): void {
  selectedIds.value = new Set(unplaced.value.map((p) => p.id))
}

/** 全选（含已归属，便于批量改归属） */
function selectAllPhotos(): void {
  selectedIds.value = new Set(photos.value.map((p) => p.id))
}

/** 反选 */
function invertSelection(): void {
  const next = new Set<string>()
  for (const p of photos.value) if (!selectedIds.value.has(p.id)) next.add(p.id)
  selectedIds.value = next
}

/** 拖拽落点：从缩略图拖到地图（需求 F-4.8 的交互形态） */
function onThumbDragStart(e: DragEvent, photoId: string): void {
  e.dataTransfer?.setData('text/plain', photoId)
  if (!selectedIds.value.has(photoId)) selectedIds.value = new Set([photoId])
}

function onMapDrop(e: DragEvent): void {
  e.preventDefault()
  const instance = map.value
  if (!instance) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const point = L.point(e.clientX - rect.left, e.clientY - rect.top)
  const ll = instance.containerPointToLatLng(point)
  handleMapClick(ll)
}

onMounted(async () => {
  await loadData()
  // 必须等容器真的有尺寸再建地图：面板在 v-show 收起时是 display:none，
  // 此刻 L.map() 会得到一张 0×0 的地图，之后即使显示出来也不铺瓦片
  stopWaitForSize = initWhenSized(mapEl.value, initMap)
})

onBeforeUnmount(() => {
  stopWaitForSize?.()
  stopWaitForSize = null
  stopObserveSize?.()
  stopObserveSize = null
  map.value?.remove()
  map.value = null
  for (const url of thumbUrls.value.values()) URL.revokeObjectURL(url)
})

defineExpose({ refresh: async () => { await loadData(); buildPoiLayer() } })
</script>

<template>
  <section class="card drop-card">
    <div class="card-head">
      <h2>手动落点</h2>
      <span class="tag" :class="unplaced.length ? 'tag-warn' : 'tag-ok'">
        {{ unplaced.length }} 张待落点
      </span>
    </div>

    <p class="muted small tip">
      勾选照片 → 点地图落点；或直接把缩略图拖到地图上。长按地图可新建地点。
    </p>

    <div class="sel-bar">
      <button class="btn btn-sm" type="button" @click="selectAllUnplaced">选中待落点</button>
      <button class="btn btn-sm" type="button" @click="selectAllPhotos">全选</button>
      <button class="btn btn-sm" type="button" @click="invertSelection">反选</button>
      <button v-if="selectedCount" class="btn btn-sm" type="button" @click="selectedIds = new Set()">
        清除（{{ selectedCount }}）
      </button>
    </div>

    <div class="thumbs" v-if="photos.length">
      <button
        v-for="p in photos"
        :key="p.id"
        type="button"
        class="thumb"
        :class="{ 'is-on': selectedIds.has(p.id), 'is-placed': p.poiId }"
        draggable="true"
        :title="(p.fileName ?? '') + (p.poiId ? ' · 已归属' : ' · 待落点')"
        @click="toggleSelect(p.id)"
        @dragstart="onThumbDragStart($event, p.id)"
      >
        <img v-if="thumbUrls.get(p.id)" :src="thumbUrls.get(p.id)" alt="" loading="lazy" draggable="false" />
        <span v-else class="thumb-ph" />
        <span v-if="p.poiId" class="thumb-badge">已归属</span>
        <span v-else class="thumb-badge warn">待落点</span>
      </button>
    </div>
    <p v-else class="muted small">还没有照片，先导入。</p>

    <div
      class="drop-map"
      @dragover.prevent
      @drop="onMapDrop"
    >
      <div ref="mapEl" class="map-el" />
    </div>

    <p v-if="status" class="status-line small">{{ status }}</p>

    <!-- 落点确认条 -->
    <div v-if="pendingDrop" class="confirm-bar">
      <p class="small">
        落点：{{ pendingDrop.pos.lng.toFixed(5) }}, {{ pendingDrop.pos.lat.toFixed(5) }}
        · {{ pendingDrop.photoIds.length }} 张照片
      </p>
      <label class="small">
        归到景点
        <select v-model="calibrateTarget">
          <option value="">（不归属，仅记录位置）</option>
          <option v-for="poi in allPois" :key="poi.id" :value="poi.id">
            {{ poi.name }}{{ poi.type === 'custom' ? '（自建）' : '' }}
          </option>
        </select>
      </label>
      <p v-if="nearestPoi" class="muted small">
        最近景点：{{ nearestPoi.poi.name }} · {{ formatDistance(nearestPoi.distance) }}
      </p>
      <div class="confirm-actions">
        <button class="btn btn-sm btn-primary" type="button" :disabled="busy" @click="confirmDrop">
          仅改照片归属
        </button>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="busy || !calibrateTarget"
          @click="confirmDropAndCalibrate"
        >
          同时校准景点位置
        </button>
        <button class="btn btn-sm" type="button" @click="cancelDrop">取消</button>
      </div>
    </div>

    <!-- 汇聚提示 -->
    <div v-if="aggregateHint" class="aggregate-bar">
      <p class="small">{{ status }}</p>
      <div class="confirm-actions">
        <button class="btn btn-sm btn-primary" type="button" @click="applyAggregate">应用汇聚位置</button>
        <button class="btn btn-sm" type="button" @click="aggregateHint = null">忽略</button>
      </div>
    </div>

    <!-- 新建地点 -->
    <div v-if="creatingAt" class="confirm-bar">
      <p class="small">在地图中心新建地点</p>
      <input v-model="newPoiName" type="text" class="poi-name-input" placeholder="地点名称" @keyup.enter="confirmNewPoi" />
      <div class="confirm-actions">
        <button class="btn btn-sm btn-primary" type="button" @click="confirmNewPoi">创建</button>
        <button class="btn btn-sm" type="button" @click="creatingAt = null">取消</button>
      </div>
    </div>

    <!-- 已校准列表 + 恢复 -->
    <details v-if="overrides.length" class="calibrated">
      <summary>已校准景点（{{ overrides.length }}）</summary>
      <ul>
        <li v-for="o in overrides" :key="o.poiId">
          <span class="small">{{ allPois.find((p) => p.id === o.poiId)?.name ?? o.poiId }}</span>
          <span class="muted small"> · {{ o.reason === 'aggregate' ? '汇聚 ' + (o.sampleCount ?? 0) + ' 张' : '手动' }}</span>
          <button class="link-danger" type="button" @click="restorePoi(o.poiId)">恢复原始</button>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.drop-card { }
.tip { margin: 0 0 8px; line-height: 1.5; }
.sel-bar { display: flex; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(56px, 1fr)); gap: 5px; max-height: 130px; overflow-y: auto; margin-bottom: 8px; }
.thumb { position: relative; aspect-ratio: 1; border-radius: 7px; overflow: hidden; border: 2px solid transparent; padding: 0; background: var(--bg-soft); cursor: grab; }
.thumb.is-on { border-color: var(--accent); }
.thumb.is-placed { opacity: .55; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb-ph { display: block; width: 100%; height: 100%; background: var(--card-border); }
.thumb-badge { position: absolute; left: 1px; bottom: 1px; font-size: 8px; padding: 0 3px; border-radius: 3px; background: rgba(0,0,0,.62); color: #fff; }
.thumb-badge.warn { background: rgba(242,169,59,.92); color: #222; }
.drop-map { position: relative; height: 260px; border-radius: 10px; overflow: hidden; border: 1px solid var(--card-border); }
.map-el { position: absolute; inset: 0; background: #0b1220; }
.status-line { margin: 8px 0 0; color: var(--accent); }
.confirm-bar, .aggregate-bar { margin-top: 10px; padding: 10px; border-radius: 9px; background: var(--bg-soft); border: 1px solid var(--card-border); display: grid; gap: 7px; }
.aggregate-bar { border-color: rgba(242,169,59,.45); background: var(--warn-soft); }
.confirm-bar p, .aggregate-bar p { margin: 0; }
.confirm-bar label { display: flex; align-items: center; gap: 6px; }
.confirm-bar select { flex: 1; min-width: 0; background: var(--bg); color: var(--text); border: 1px solid var(--card-border); border-radius: 7px; padding: 4px 7px; font-size: 12.5px; }
.confirm-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.poi-name-input { background: var(--bg); border: 1px solid var(--card-border); border-radius: 7px; color: var(--text); padding: 5px 8px; font-size: 12.5px; }
.calibrated { margin-top: 10px; font-size: 12.5px; }
.calibrated summary { cursor: pointer; color: var(--accent); }
.calibrated ul { list-style: none; padding: 0; margin: 6px 0 0; display: grid; gap: 4px; }
.calibrated li { display: flex; align-items: center; gap: 6px; }
.link-danger { background: none; border: none; color: var(--danger); font-size: 12px; text-decoration: underline; padding: 0; }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>

<style>
/* 落点地图上的自定义标记（非 scoped，Leaflet DOM 在组件作用域外） */
.dp-marker { background: transparent; border: none; cursor: pointer; }
.dp-dot { position: absolute; left: 0; top: 9px; width: 12px; height: 12px; border-radius: 50%; background: #4f9cf9; border: 2px solid #fff; box-shadow: 0 0 0 3px rgba(79,156,249,.2); }
.dp-dot.is-custom { border-radius: 3px; background: #35c48b; box-shadow: 0 0 0 3px rgba(53,196,139,.22); }
.dp-label { position: absolute; left: 15px; top: 6px; white-space: nowrap; writing-mode: horizontal-tb; font-size: 11.5px; font-weight: 700; color: #000; background: rgba(255,255,255,.94); border: 1px solid rgba(0,0,0,.15); border-radius: 4px; padding: 1px 5px; pointer-events: auto; }
.dp-drop { background: transparent; border: none; }
.dp-pin { display: block; width: 20px; height: 20px; border-radius: 50%; background: #f2a93b; border: 3px solid #fff; box-shadow: 0 0 0 5px rgba(242,169,59,.3); animation: dp-pulse 1.4s ease-in-out infinite; }
@keyframes dp-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.15); } }
</style>
