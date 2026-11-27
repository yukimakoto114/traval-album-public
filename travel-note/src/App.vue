<script setup lang="ts">
/**
 * 编辑端主界面（PLAN 阶段 1 · P1-3 / P1-4）
 * v6.1：侧边栏按功能分标签页（导入 / 落点 / 景点管理 / 发布 / 数据），可拖拽调整宽度。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import MapView from '@/components/MapView.vue'
import ImportPanel from '@/components/ImportPanel.vue'
import MapDropPanel from '@/components/MapDropPanel.vue'
import BackupPanel from '@/components/BackupPanel.vue'
import PublishPanel from '@/components/PublishPanel.vue'
import PoiDetailPanel from '@/components/PoiDetailPanel.vue'
import StatsPanel from '@/components/StatsPanel.vue'
import PoiManager from '@/components/PoiManager.vue'
import type { Poi } from '@/types'
import type { CityConfig, MetroLineFeature, MetroStationFeature } from '@/types/city'
import { listCityIds, loadCityConfig, loadMetro, loadPois, loadPoisLevel2, poiFromFeature, splitMetro } from '@/modules/cityData'
import { loadOverrides, loadCustomPois, resolvePois } from '@/modules/geoOverride'

const loading = ref(true)
const loadError = ref<string | null>(null)
const city = ref<CityConfig | null>(null)
const pois = ref<Poi[]>([])
const level2Pois = ref<Poi[]>([])
const showLevel2 = ref(true)
const metroLines = ref<MetroLineFeature[]>([])
const metroStations = ref<MetroStationFeature[]>([])
const selectedPoiId = ref<string | null>(null)
const detailPoiId = ref<string | null>(null)
const viewport = ref<{ lng: number; lat: number; zoom: number } | null>(null)

const mapRef = ref<InstanceType<typeof MapView> | null>(null)

const CITY_ID = 'nanjing'

/** 侧边栏标签页（v6.1 反馈 39：把功能放到不同窗口） */
type TabKey = 'import' | 'drop' | 'pois' | 'publish' | 'stats'
const activeTab = ref<TabKey>('publish')
const TABS: Array<{ id: TabKey; label: string }> = [
  { id: 'import', label: '导入' },
  { id: 'drop', label: '落点' },
  { id: 'pois', label: '景点管理' },
  { id: 'publish', label: '发布' },
  { id: 'stats', label: '数据' },
]

/** 侧边栏宽度（v6.1 反馈 40：自由调节大小） */
const SIDE_STORAGE_KEY = 'travel-note:side-width'
const DEFAULT_SIDE = 380
const MIN_SIDE = 260
const MAX_SIDE = 820
const sideWidth = ref(DEFAULT_SIDE)

/**
 * 面板停靠方式：右侧栏 / 底部栏
 * 用户既可以要"右边一列"，也可以要"下面一条"，两种都能拖拽调比例，
 * 所以这里不写死方向，而是把方向交给一个状态：
 *   dock = 'right'  → grid 三列：地图 | 6px 分隔条 | 侧栏
 *   dock = 'bottom' → grid 三行：地图 | 6px 分隔条 | 底栏
 * 绑定 style 根据 dock 产出不同的模板，CSS 负责横竖两种分隔条形态。
 */
type DockMode = 'right' | 'bottom'
const DOCK_STORAGE_KEY = 'travel-note:dock-mode'
const HEIGHT_STORAGE_KEY = 'travel-note:bottom-height'
const DEFAULT_HEIGHT = 320
const MIN_HEIGHT = 160
const dock = ref<DockMode>('right')
const bottomHeight = ref(DEFAULT_HEIGHT)

const layoutStyle = computed(() =>
  dock.value === 'right'
    ? { gridTemplateColumns: '1fr 6px ' + sideWidth.value + 'px', gridTemplateRows: '100%' }
    : { gridTemplateColumns: '100%', gridTemplateRows: '1fr 6px ' + bottomHeight.value + 'px' },
)

let dragging = false

/** 读回上次拖到的宽度（越界值直接忽略，避免旧数据把布局撑坏） */
function restoreSideWidth(): void {
  try {
    const raw = Number(localStorage.getItem(SIDE_STORAGE_KEY))
    if (Number.isFinite(raw) && raw >= MIN_SIDE && raw <= MAX_SIDE) sideWidth.value = raw
    const h = Number(localStorage.getItem(HEIGHT_STORAGE_KEY))
    if (Number.isFinite(h) && h >= MIN_HEIGHT && h <= window.innerHeight * 0.75) bottomHeight.value = h
    const mode = localStorage.getItem(DOCK_STORAGE_KEY)
    if (mode === 'right' || mode === 'bottom') dock.value = mode
  } catch {
    // 隐私模式下 localStorage 可能抛错，用默认值即可
  }
}
function persistSideWidth(): void {
  try {
    localStorage.setItem(SIDE_STORAGE_KEY, String(Math.round(sideWidth.value)))
    localStorage.setItem(HEIGHT_STORAGE_KEY, String(Math.round(bottomHeight.value)))
    localStorage.setItem(DOCK_STORAGE_KEY, dock.value)
  } catch {
    // 存不了就算了，不影响本次使用
  }
}

/** 切换停靠方向（右侧 / 底部），切换后同样可以继续拖拽 */
function setDock(mode: DockMode): void {
  dock.value = mode
  persistSideWidth()
}

function startResize(e: PointerEvent): void {
  dragging = true
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  // 拖动时锁住全局光标，鼠标划过地图也不会变成抓手
  document.body.classList.add('is-resizing')
}
function onResize(e: PointerEvent): void {
  if (!dragging) return
  const el = document.querySelector('.layout') as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (dock.value === 'right') {
    // 从右边缘量到指针 = 侧栏宽
    const w = rect.right - e.clientX
    sideWidth.value = Math.min(MAX_SIDE, Math.max(MIN_SIDE, w))
  } else {
    // 从下边缘量到指针 = 底栏高；上限取视口 75%，避免把地图压没
    const h = rect.bottom - e.clientY
    const maxH = Math.max(MIN_HEIGHT + 40, Math.round(rect.height * 0.75))
    bottomHeight.value = Math.min(maxH, Math.max(MIN_HEIGHT, h))
  }
}
function stopResize(): void {
  if (!dragging) return
  dragging = false
  document.body.classList.remove('is-resizing')
  persistSideWidth()
}
/** 双击分隔条复位到默认尺寸 */
function resetSideWidth(): void {
  sideWidth.value = DEFAULT_SIDE
  bottomHeight.value = DEFAULT_HEIGHT
  persistSideWidth()
}

const selectedPoi = computed(() => pois.value.find((p) => p.id === selectedPoiId.value) ?? null)

function selectPoi(poiId: string): void {
  selectedPoiId.value = poiId
  mapRef.value?.focusPoi(poiId)
}

const detailPoi = computed(() => runtimePois.value.find((p) => p.id === detailPoiId.value) ?? null)

function openDetail(poiId: string): void {
  selectedPoiId.value = poiId
  detailPoiId.value = poiId
}

async function bootstrap(): Promise<void> {
  loading.value = true
  loadError.value = null
  try {
    const cityId = CITY_ID
    if (!listCityIds().includes(cityId)) {
      throw new Error(`数据包未注册：${cityId}（可用：${listCityIds().join(', ') || '无'}）`)
    }
    const config = await loadCityConfig(cityId)
    const poiCollection = await loadPois(cityId)
    const level2Collection = await loadPoisLevel2(cityId)
    const metroCollection = await loadMetro(cityId)
    const { lines, stations } = splitMetro(metroCollection)

    city.value = config
    pois.value = poiCollection.features.map(poiFromFeature)
    level2Pois.value = level2Collection.features.map(poiFromFeature)
    metroLines.value = lines
    metroStations.value = stations
    await refreshRuntimePois()
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

const dropPanelRef = ref<InstanceType<typeof MapDropPanel> | null>(null)

const runtimePois = ref<Poi[]>([])

async function refreshRuntimePois(): Promise<void> {
  const [ovs, customs] = await Promise.all([loadOverrides(), loadCustomPois()])
  const system = [...pois.value, ...level2Pois.value]
  runtimePois.value = resolvePois(system, ovs, customs)
}

async function onDropChanged(): Promise<void> {
  await refreshRuntimePois()
  void dropPanelRef.value?.refresh()
}

onMounted(() => {
  restoreSideWidth()
  void bootstrap()
})
onBeforeUnmount(() => {
  dragging = false
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-dot" />
        <span class="brand-name">城市旅行手账</span>
        <span class="brand-tag">本地编辑 · 局域网只读展示</span>
      </div>

      <div class="topbar-right">
        <label class="city-switch">
          <span>城市</span>
          <select :value="city?.id ?? CITY_ID" @change="() => {}">
            <option v-for="c in city?.cities ?? []" :key="c.id" :value="c.id" :disabled="!c.enabled">
              {{ c.name }}{{ c.enabled ? '' : '（未开放）' }}
            </option>
          </select>
        </label>
      </div>
    </header>

    <main class="layout" :class="'dock-' + dock" :style="layoutStyle">
      <section class="map-pane">
        <div v-if="loading" class="overlay">正在加载南京数据包…</div>
        <div v-else-if="loadError" class="overlay overlay-error">
          <strong>数据包加载失败</strong>
          <p>{{ loadError }}</p>
        </div>
        <MapView
          v-else
          ref="mapRef"
          :city="city"
          :pois="pois"
          :level2-pois="level2Pois"
          :show-level2="showLevel2"
          :metro-lines="metroLines"
          :metro-stations="metroStations"
          :selected-poi-id="selectedPoiId"
          @select-poi="selectPoi"
          @viewport-change="(v) => (viewport = v)"
          @toggle-level2="showLevel2 = !showLevel2"
        />
      </section>

      <!-- 可拖拽分隔条：拖动改比例，双击复位 -->
      <div
        class="resizer"
        :title="dock === 'right' ? '拖动调整侧栏宽度，双击复位' : '拖动调整底栏高度，双击复位'"
        @pointerdown="startResize"
        @pointermove="onResize"
        @pointerup="stopResize"
        @pointercancel="stopResize"
        @dblclick="resetSideWidth"
      />

      <aside class="side-pane">
        <nav class="tabs">
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            class="tab"
            :class="{ 'is-on': activeTab === t.id }"
            @click="activeTab = t.id"
          >{{ t.label }}</button>
          <button
            type="button"
            class="dock-toggle"
            :title="dock === 'right' ? '把面板移到底部' : '把面板移到右侧'"
            @click="setDock(dock === 'right' ? 'bottom' : 'right')"
          >{{ dock === 'right' ? '⇩' : '⇥' }}</button>
        </nav>

        <div class="tab-body">
          <ImportPanel v-show="activeTab === 'import'" :pois="pois" />

          <MapDropPanel
            v-show="activeTab === 'drop'"
            ref="dropPanelRef"
            :system-pois="pois"
            :city-center="city?.center ?? null"
            @changed="onDropChanged"
          />

          <PoiManager
            v-show="activeTab === 'pois'"
            :system-pois="pois"
            :level2-system="level2Pois"
            :city-center="city?.center ?? null"
            @changed="onDropChanged"
          />

          <div v-show="activeTab === 'publish'">
            <PublishPanel :pois="runtimePois" :city-id="city?.id ?? 'nanjing'" />
          </div>

          <div v-show="activeTab === 'stats'">
            <StatsPanel :pois="runtimePois" />
            <BackupPanel />
          </div>

          <!-- 选中景点摘要（所有标签页顶部） -->
          <section class="card selected-card">
            <h2>选中景点</h2>
            <template v-if="selectedPoi">
              <p class="poi-name">{{ selectedPoi.name }}</p>
              <p class="muted small">{{ selectedPoi.category ?? '未分类' }} · {{ selectedPoi.type === 'scenic' ? '系统景点' : '自建地点' }}</p>
              <button class="btn detail-open" type="button" @click="openDetail(selectedPoi.id)">查看详情 · 照片墙 · 相关日记</button>
            </template>
            <p v-else class="muted small">点地图上的景点查看详情。</p>
          </section>
        </div>
      </aside>
    </main>

    <PoiDetailPanel
      v-if="detailPoi"
      :poi="detailPoi"
      :city-id="city?.id ?? 'nanjing'"
      @close="detailPoiId = null"
      @focus="selectPoi"
    />
  </div>
</template>

<style scoped>
.app-shell { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--card-border); background: rgba(10, 13, 20, 0.92); backdrop-filter: blur(10px); flex: none; z-index: 900; }
.brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.brand-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 4px rgba(79, 156, 249, 0.18); flex: none; }
.brand-name { font-weight: 600; letter-spacing: 0.01em; }
.brand-tag { font-size: 12px; color: var(--text-faint); padding: 2px 8px; border-radius: 999px; border: 1px solid var(--card-border); white-space: nowrap; }
.city-switch { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-dim); }
.city-switch select { background: var(--bg-soft); color: var(--text); border: 1px solid var(--card-border); border-radius: 9px; padding: 5px 10px; font-size: 13px; }
/*
 * 三列：地图（弹性）| 分隔条（6px 固定）| 侧栏（可拖宽度）
 * 列数必须与子元素个数一致，否则第三个子元素会被挤到下一行 —— 之前侧栏
 * 掉到地图下方、右侧留一片空白、第二行又撑出视口被裁掉，就是这么来的。
 */
.layout { flex: 1; min-height: 0; display: grid; overflow: hidden; }
.map-pane { position: relative; min-height: 0; min-width: 0; overflow: hidden; }
.resizer { position: relative; background: transparent; z-index: 100; touch-action: none; }
/* 视觉上仍是 6px，实际可抓范围两侧各放宽 3px，避免「必须压在 1px 线上」 */
.resizer::before { content: ''; position: absolute; }
.resizer:hover { background: var(--accent-soft); }

/* 右侧停靠：竖向分隔条 */
.layout.dock-right .resizer {
  width: 6px;
  cursor: col-resize;
  border-left: 1px solid var(--card-border);
  border-right: 1px solid var(--card-border);
}
.layout.dock-right .resizer::before { inset: 0 -3px; }

/* 底部停靠：横向分隔条 */
.layout.dock-bottom .resizer {
  height: 6px;
  cursor: row-resize;
  border-top: 1px solid var(--card-border);
  border-bottom: 1px solid var(--card-border);
}
.layout.dock-bottom .resizer::before { inset: -3px 0; }
.side-pane { background: var(--bg-soft); min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.layout.dock-right .side-pane { border-left: 1px solid var(--card-border); }
.layout.dock-bottom .side-pane { border-top: 1px solid var(--card-border); }
.tabs { display: flex; gap: 2px; padding: 8px 8px 0; border-bottom: 1px solid var(--card-border); flex: none; position: sticky; top: 0; z-index: 5; background: var(--bg-soft); }
.tab { flex: 1; background: transparent; border: none; color: var(--text-dim); font-size: 12.5px; padding: 7px 4px; border-radius: 8px 8px 0 0; white-space: nowrap; }
.tab.is-on { color: var(--accent); background: var(--accent-soft); font-weight: 600; }
.dock-toggle { flex: none; width: 30px; background: transparent; border: none; color: var(--text-faint); font-size: 13px; border-radius: 8px 8px 0 0; }
.dock-toggle:hover { color: var(--accent); background: var(--accent-soft); }
.tab-body { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 12px; display: grid; align-content: start; gap: 12px; overscroll-behavior: contain; }
/* 深色背景下系统默认滚动条几乎看不见 —— 之前「滑动条消失」也有这个原因 */
.tab-body { scrollbar-width: thin; scrollbar-color: rgba(120, 150, 200, 0.45) transparent; }
.tab-body::-webkit-scrollbar { width: 10px; }
.tab-body::-webkit-scrollbar-track { background: transparent; }
.tab-body::-webkit-scrollbar-thumb { background: rgba(120, 150, 200, 0.35); border-radius: 999px; border: 2px solid transparent; background-clip: content-box; }
.tab-body::-webkit-scrollbar-thumb:hover { background: rgba(120, 150, 200, 0.6); background-clip: content-box; }
.card { background: var(--card); border: 1px solid var(--card-border); border-radius: 12px; padding: 14px; }
.card h2 { margin: 0 0 10px; font-size: 13px; font-weight: 600; color: var(--text-dim); letter-spacing: 0.02em; }
.poi-name { margin: 0 0 4px; font-size: 16px; font-weight: 600; }
.detail-open { margin-top: 10px; width: 100%; }
.btn { background: var(--accent-soft); border: 1px solid rgba(79,156,249,.35); color: var(--accent); border-radius: 9px; padding: 6px 12px; font-size: 13px; }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
.overlay { position: absolute; inset: 0; display: grid; place-content: center; gap: 8px; text-align: center; color: var(--text-dim); font-size: 13px; }
.overlay-error { color: var(--danger); }
.selected-card { margin-top: 4px; }
/* 窄屏（手机）改为上下堆叠：地图在上，侧栏在下，侧栏限高且自己滚动 */
@media (max-width: 860px) {
  /* 窄屏强制竖排：列宽是行内 style 给的，样式表必须 !important 才盖得住 */
  .layout { grid-template-columns: 1fr !important; grid-template-rows: 1fr auto !important; }
  .resizer { display: none; }
  .side-pane { max-height: 46vh; min-height: 180px; border-left: none !important; border-top: 1px solid var(--card-border); }
  .tab-body { padding: 10px; }
  .dock-toggle { display: none; }
}
</style>
