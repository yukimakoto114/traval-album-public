<script setup lang="ts">
/**
 * 景点管理面板（v6 · F-12 / 位置修正）
 *
 * 1) 二级景点：新建（含 parentId 从属 / 独立）、编辑、删除、显示在发布下拉。
 * 2) 数据库固有景点位置修正：在地图上拖动 Marker 校准，或用 ±0.0001° 微调偏移量。
 * 3) 校准写入 poiOverrides，不污染数据包；可恢复原始位置。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import L from '@/modules/leafletBoot'
import { initWhenSized, observeMapSize } from '@/modules/mapResize'
import type { LngLat, Poi, PoiOverride } from '@/types'
import {
  loadOverrides, loadCustomPois, saveOverride, clearOverride,
  createCustomPoi, updateCustomPoi, deleteCustomPoi, resolvePois,
} from '@/modules/geoOverride'
import { isValidLngLat, toGcj02, gcj02ToWgs84 } from '@/utils/coord'

const props = defineProps<{ systemPois: Poi[]; level2System: Poi[]; cityCenter: LngLat | null }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const mapEl = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map | null>(null)
/** 容器尺寸观察器（展开标签页时补 invalidateSize） */
let stopObserveSize: (() => void) | null = null
/** 等待容器有尺寸再初始化（v-show 收起时是 0×0） */
let stopWaitForSize: (() => void) | null = null
const overrides = ref<PoiOverride[]>([])
const customPois = ref<Poi[]>([])
const status = ref<string | null>(null)

// 新建/编辑表单
const editing = ref<Poi | null>(null)
const form = ref({ name: '', level: 1 as 1 | 2, parentId: '', description: '' })

// 被拖拽校准的目标（id）
const draggingId = ref<string | null>(null)
let markers: L.Marker[] = []

/** 系统景点 + 二级系统景点 + 自建地点合并 */
const allPois = computed(() => {
  const system = [...props.systemPois, ...(props.level2System ?? [])]
  return resolvePois(system, overrides.value, customPois.value)
})

const level2Pois = computed(() => allPois.value.filter((p) => p.level === 2))
const level1Pois = computed(() => allPois.value.filter((p) => p.level !== 2))

function toLatLng(pos: LngLat): L.LatLngExpression {
  const g = toGcj02(pos)
  return [g.lat, g.lng]
}
function fromLatLng(ll: L.LatLng): LngLat {
  const [lng, lat] = gcj02ToWgs84(ll.lng, ll.lat)
  return { lng, lat }
}

async function loadData(): Promise<void> {
  overrides.value = await loadOverrides()
  customPois.value = await loadCustomPois()
}

function buildMarkers(): void {
  const instance = map.value
  if (!instance) return
  for (const m of markers) instance.removeLayer(m)
  markers = []

  for (const poi of allPois.value) {
    if (!isValidLngLat(poi.pos.lng, poi.pos.lat)) continue
    const isCustom = poi.type === 'custom'
    const isLevel2 = poi.level === 2
    const calibrated = overrides.value.some((o) => o.poiId === poi.id)
    const marker = L.marker(toLatLng(poi.pos), {
      draggable: true,
      icon: L.divIcon({
        className: 'pm-marker',
        html:
          '<span class="pm-dot' + (isCustom ? ' is-custom' : '') + (isLevel2 ? ' is-level2' : '') + '"></span>' +
          '<span class="pm-label">' + escapeHtml(poi.name) + (calibrated ? ' ⟳' : '') + '</span>',
        iconSize: [110, 30],
        iconAnchor: [6, 15],
      }),
    })
    marker.bindTooltip(poi.name + (isLevel2 ? '（二级）' : '') + (calibrated ? ' · 已校准' : ''), { direction: 'top' })
    // 拖动结束 = 校准位置（写 override）
    marker.on('dragend', () => {
      const latlng = marker.getLatLng()
      const pos = fromLatLng(latlng)
      void calibratePoi(poi, pos)
    })
    marker.on('click', () => {
      draggingId.value = poi.id
      startEdit(poi)
    })
    marker.addTo(instance)
    markers.push(marker)
  }
}

function escapeHtml(s: string): string {
  const t: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => t[c] ?? c)
}

/** 校准某个景点到新位置（写 override，不污染数据包） */
async function calibratePoi(poi: Poi, pos: LngLat): Promise<void> {
  await saveOverride({ poiId: poi.id, pos, calibratedAt: Date.now(), reason: 'manual' })
  await loadData()
  buildMarkers()
  status.value = '已校准「' + poi.name + '」位置'
  emit('changed')
}

/** 微调偏移量：对某个景点按 delta 度步进 */
async function nudgePoi(poi: Poi, dLng: number, dLat: number): Promise<void> {
  const cur = allPois.value.find((p) => p.id === poi.id)?.pos ?? poi.pos
  const next: LngLat = { lng: cur.lng + dLng, lat: cur.lat + dLat }
  await calibratePoi(poi, next)
}

/** 恢复原始位置 */
async function restorePoi(poiId: string): Promise<void> {
  await clearOverride(poiId)
  await loadData()
  buildMarkers()
  status.value = '已恢复原始位置'
  emit('changed')
}

function startEdit(poi: Poi | null): void {
  if (!poi) {
    editing.value = null
    return
  }
  editing.value = poi
  form.value = {
    name: poi.name,
    level: poi.level === 2 ? 2 : 1,
    parentId: poi.parentId ?? '',
    description: poi.description ?? '',
  }
}

async function saveEdit(): Promise<void> {
  if (!editing.value) return
  const poi = editing.value
  const updated: Poi = {
    ...poi,
    name: form.value.name.trim() || poi.name,
    level: form.value.level,
    parentId: form.value.parentId || undefined,
    description: form.value.description || undefined,
  }
  if (poi.type === 'custom') {
    await updateCustomPoi(updated)
  } else {
    // 系统景点：名称/层级/描述/从属不写数据包，但位置靠 override；这里只提示位置需拖动校准
    status.value = '系统景点名称等不落盘，位置请拖动 Marker 校准'
  }
  editing.value = null
  await loadData()
  buildMarkers()
  emit('changed')
}

async function createLevel2(): Promise<void> {
  const name = form.value.name.trim()
  if (!name) return
  const center = map.value ? fromLatLng(map.value.getCenter()) : (props.cityCenter ?? { lng: 118.79, lat: 32.06 })
  const poi = await createCustomPoi(name, center, {
    level: form.value.level === 2 ? 2 : 1,
    parentId: form.value.parentId || undefined,
    description: form.value.description || undefined,
  })
  form.value = { name: '', level: 2, parentId: '', description: '' }
  await loadData()
  buildMarkers()
  status.value = '已新建二级景点「' + poi.name + '」'
  emit('changed')
}

async function removeCustomPoi(poi: Poi): Promise<void> {
  if (!window.confirm('删除「' + poi.name + '」？')) return
  await deleteCustomPoi(poi.id)
  await loadData()
  buildMarkers()
  status.value = '已删除「' + poi.name + '」'
  emit('changed')
}

function initMap(): void {
  if (!mapEl.value || map.value) return
  const center = props.cityCenter ? toLatLng(props.cityCenter) : ([32.06, 118.79] as L.LatLngTuple)
  const instance = L.map(mapEl.value, { center, zoom: 14 })
  L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
    subdomains: ['1', '2', '3', '4'], maxZoom: 18, attribution: '© 高德地图',
  }).addTo(instance)
  map.value = instance
  buildMarkers()
  stopObserveSize?.()
  stopObserveSize = observeMapSize(mapEl.value, instance)
}

onMounted(async () => {
  await loadData()
  // 面板在 v-show 收起时容器是 0×0，必须等到有尺寸再建地图
  stopWaitForSize = initWhenSized(mapEl.value, initMap)
})

onBeforeUnmount(() => {
  stopWaitForSize?.()
  stopWaitForSize = null
  stopObserveSize?.()
  stopObserveSize = null
  map.value?.remove()
  map.value = null
})

defineExpose({ refresh: async () => { await loadData(); buildMarkers() } })
</script>

<template>
  <section class="card">
    <div class="card-head">
      <h2>景点管理 · 位置修正</h2>
      <span class="tag">{{ level2Pois.length }} 二级</span>
    </div>

    <p class="muted small tip">拖动地图上的圆点校准位置（写覆盖层，不污染数据包）；点圆点编辑；下方可微调偏移。</p>

    <div class="pm-map"><div ref="mapEl" class="map-el" /></div>

    <p v-if="status" class="status-line small">{{ status }}</p>

    <!-- 新建二级景点 -->
    <div class="form-box">
      <input v-model="form.name" type="text" class="pm-input" placeholder="新景点名称" />
      <select v-model="form.level" class="pm-input">
        <option :value="2">二级景点</option>
        <option :value="1">一级景点</option>
      </select>
      <select v-model="form.parentId" class="pm-input" :disabled="form.level !== 2">
        <option value="">独立二级（无父级）</option>
        <option v-for="p in level1Pois" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button class="btn btn-sm btn-primary" type="button" @click="createLevel2">新建</button>
    </div>

    <!-- 位置微调（针对选中/全部可拖动后） -->
    <div v-if="editing" class="form-box edit-box">
      <p class="small muted">编辑「{{ editing.name }}」</p>
      <input v-model="form.name" type="text" class="pm-input" placeholder="名称" />
      <select v-model="form.level" class="pm-input">
        <option :value="1">一级</option>
        <option :value="2">二级</option>
      </select>
      <select v-model="form.parentId" class="pm-input" :disabled="form.level !== 2">
        <option value="">独立二级</option>
        <option v-for="p in level1Pois" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <textarea v-model="form.description" rows="2" class="pm-input" placeholder="描述（可空）"></textarea>
      <div class="nudge-row">
        <button class="btn btn-sm" type="button" @click="nudgePoi(editing, -0.0001, 0)">◀</button>
        <button class="btn btn-sm" type="button" @click="nudgePoi(editing, 0, 0.0001)">▲</button>
        <button class="btn btn-sm" type="button" @click="nudgePoi(editing, 0, -0.0001)">▼</button>
        <button class="btn btn-sm" type="button" @click="nudgePoi(editing, 0.0001, 0)">▶</button>
        <span class="muted small">步进 0.0001°（约 11m）</span>
      </div>
      <div class="confirm-actions">
        <button class="btn btn-sm btn-primary" type="button" @click="saveEdit">保存</button>
        <button class="btn btn-sm" type="button" @click="editing = null">取消</button>
        <button v-if="editing.type === 'custom'" class="btn btn-sm btn-danger" type="button" @click="removeCustomPoi(editing)">删除</button>
      </div>
    </div>

    <!-- 二级景点列表 -->
    <details v-if="level2Pois.length" class="list-box">
      <summary>二级景点（{{ level2Pois.length }}）</summary>
      <ul>
        <li v-for="p in level2Pois" :key="p.id">
          <span class="small">{{ p.name }}</span>
          <span class="muted small">{{ p.parentId ? '从属 ' + (level1Pois.find(x => x.id === p.parentId)?.name ?? p.parentId) : '独立' }}</span>
          <button class="btn btn-sm" type="button" @click="startEdit(p)">编辑</button>
          <button class="link-danger" type="button" @click="restorePoi(p.id)">恢复位置</button>
        </li>
      </ul>
    </details>

    <!-- 已校准列表 -->
    <details v-if="overrides.length" class="list-box">
      <summary>已校准景点（{{ overrides.length }}）</summary>
      <ul>
        <li v-for="o in overrides" :key="o.poiId">
          <span class="small">{{ allPois.find((p) => p.id === o.poiId)?.name ?? o.poiId }}</span>
          <button class="link-danger" type="button" @click="restorePoi(o.poiId)">恢复原始</button>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-dim); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; color: var(--accent); background: var(--accent-soft); }
.tip { margin: 0 0 8px; line-height: 1.5; }
.pm-map { position: relative; height: 220px; border-radius: 10px; overflow: hidden; border: 1px solid var(--card-border); margin-bottom: 8px; }
.map-el { position: absolute; inset: 0; background: #0b1220; }
.status-line { margin: 4px 0 8px; color: var(--accent); }
.form-box { display: grid; gap: 6px; margin-bottom: 8px; }
.edit-box { padding: 8px; background: var(--bg-soft); border: 1px solid var(--card-border); border-radius: 9px; }
.pm-input { background: var(--bg); border: 1px solid var(--card-border); border-radius: 7px; color: var(--text); padding: 5px 8px; font-size: 12.5px; font-family: inherit; resize: vertical; }
.nudge-row { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.confirm-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.list-box { margin-top: 8px; font-size: 12.5px; }
.list-box summary { cursor: pointer; color: var(--accent); }
.list-box ul { list-style: none; padding: 0; margin: 6px 0 0; display: grid; gap: 4px; max-height: 180px; overflow-y: auto; }
.list-box li { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.link-danger { background: none; border: none; color: var(--danger); font-size: 12px; text-decoration: underline; padding: 0; }
.btn { background: var(--accent-soft); border: 1px solid rgba(79,156,249,.35); color: var(--accent); border-radius: 9px; padding: 6px 12px; font-size: 13px; }
.btn-sm { padding: 3px 9px; font-size: 12px; }
.btn-primary { background: var(--accent); color: #04101f; border: none; font-weight: 600; }
.btn-danger { color: var(--danger); border-color: rgba(244,102,126,.4); background: var(--danger-soft); }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>

<style>
.pm-marker { background: transparent; border: none; cursor: move; }
.pm-dot { position: absolute; left: 0; top: 9px; width: 12px; height: 12px; border-radius: 50%; background: #4f9cf9; border: 2px solid #fff; box-shadow: 0 0 0 3px rgba(79,156,249,.2); }
.pm-dot.is-custom { border-radius: 3px; background: #35c48b; box-shadow: 0 0 0 3px rgba(53,196,139,.22); }
.pm-dot.is-level2 { width: 9px; height: 9px; background: transparent; border: 2px solid #35c48b; box-shadow: 0 0 0 3px rgba(53,196,139,.2); }
.pm-label { position: absolute; left: 15px; top: 6px; white-space: nowrap; writing-mode: horizontal-tb; font-size: 11.5px; font-weight: 700; color: #000; background: rgba(255,255,255,.94); border: 1px solid rgba(0,0,0,.15); border-radius: 4px; padding: 1px 5px; pointer-events: auto; }
</style>
