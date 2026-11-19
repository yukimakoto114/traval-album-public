<script setup lang="ts">
/**
 * 编辑端主界面（PLAN 阶段 1 · P1-3 / P1-4）
 *
 * 本阶段的骨架：左侧地图 + 右侧信息面板 + 城市切换器。
 * 景点详情抽屉（阶段 6）与照片导入（阶段 2）后续接入。
 */
import { computed, onMounted, ref } from 'vue'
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
import { toGcj02 } from '@/utils/coord'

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

const selectedPoi = computed(() => pois.value.find((p) => p.id === selectedPoiId.value) ?? null)

const transferStationCount = computed(
  () => metroStations.value.filter((s) => s.properties.transfer === true).length,
)

/** 选中景点的 GCJ-02 坐标，用于向用户解释坐标系转换 */
const selectedGcj = computed(() => {
  const poi = selectedPoi.value
  if (!poi) return null
  return toGcj02(poi.pos)
})

function selectPoi(poiId: string): void {
  selectedPoiId.value = poiId
  mapRef.value?.focusPoi(poiId)
}

/** 运行时景点详情（含自建地点与校准覆盖），用于详情抽屉 */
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

/**
 * 运行时景点 = 系统数据包 ⊕ 校准覆盖 ⊕ 自建地点（需求 6.2）
 *
 * 发布面板必须用这份合并结果，否则：
 *   - 校准过的位置发布后不生效（仍用数据包原坐标）
 *   - 自建地点根本不在下拉框里，照片归不过去
 */
const runtimePois = ref<Poi[]>([])

async function refreshRuntimePois(): Promise<void> {
  const [ovs, customs] = await Promise.all([loadOverrides(), loadCustomPois()])
  // 系统景点 + 二级系统景点 合并后再叠加校准/自建，保证发布下拉包含二级景点（需求 F-12.5）
  const system = [...pois.value, ...level2Pois.value]
  runtimePois.value = resolvePois(system, ovs, customs)
}

/** 落点或校准后，同步刷新发布面板与落点面板 */
async function onDropChanged(): Promise<void> {
  await refreshRuntimePois()
  void dropPanelRef.value?.refresh()
}

onMounted(() => {
  void bootstrap()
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

    <main class="layout">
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

      <aside class="side-pane">
        <section v-if="false" class="card">
          <h2>数据包</h2>
          <dl class="kv">
            <div><dt>城市</dt><dd>{{ city?.name ?? '—' }}（{{ city?.id ?? '—' }}）</dd></div>
            <div><dt>景点</dt><dd>{{ pois.length }} 个</dd></div>
            <div v-if="level2Pois.length"><dt>二级景点</dt><dd>{{ level2Pois.length }} 个（zoom≥15 可见）</dd></div>
            <div><dt>地铁线路</dt><dd>{{ metroLines.length }} 条</dd></div>
            <div><dt>关键站点</dt><dd>{{ metroStations.length }} 个（换乘 {{ transferStationCount }}）</dd></div>
            <div><dt>坐标口径</dt><dd>存储 WGS-84 · 渲染 GCJ-02</dd></div>
          </dl>
        </section>

        <ImportPanel :pois="pois" />

        <MapDropPanel
          :system-pois="pois"
          :city-center="city?.center ?? null"
          @changed="onDropChanged"
        />

        <PoiManager
          :system-pois="pois"
          :level2-system="level2Pois"
          :city-center="city?.center ?? null"
          @changed="onDropChanged"
        />

        <PublishPanel :pois="runtimePois" :city-id="city?.id ?? 'nanjing'" />

        <StatsPanel :pois="runtimePois" />

        <BackupPanel />

        <section class="card">
          <h2>选中景点</h2>
          <template v-if="selectedPoi">
            <p class="poi-name">{{ selectedPoi.name }}</p>
            <p class="muted small">{{ selectedPoi.category ?? '未分类' }} · {{ selectedPoi.type === 'scenic' ? '系统景点' : '自建地点' }}</p>
            <dl class="kv">
              <div>
                <dt>WGS-84</dt>
                <dd class="mono">{{ selectedPoi.pos.lng.toFixed(6) }}, {{ selectedPoi.pos.lat.toFixed(6) }}</dd>
              </div>
              <div v-if="selectedGcj">
                <dt>GCJ-02</dt>
                <dd class="mono">{{ selectedGcj.lng.toFixed(6) }}, {{ selectedGcj.lat.toFixed(6) }}</dd>
              </div>
              <div>
                <dt>攻略</dt>
                <dd>{{ selectedPoi.guideId ? '已有' : '攻略完善中' }}</dd>
              </div>
            </dl>
            <button class="btn detail-open" type="button" @click="openDetail(selectedPoi.id)">
              查看详情 · 照片墙 · 相关日记
            </button>
          </template>
          <p v-else class="muted small">点地图上的景点查看详情（坐标转换结果也会显示在这里）。</p>
        </section>

        <section v-if="false" class="card">
          <h2>项目进度</h2>
          <ul class="checklist">
            <li class="done">阶段 0 环境与骨架（Vite + Node 服务 + 局域网二维码）</li>
            <li class="done">阶段 1 数据包与地图（高德瓦片 + 30 景点 + 8 地铁线）</li>
            <li class="done">阶段 2 照片导入（EXIF 七条规则 + 缩略图）</li>
            <li class="done">阶段 3 发布器（派生图 + 静态包 + 二维码）</li>
            <li class="done">阶段 4 展示端（三视图只读 SPA）</li>
            <li class="done">阶段 5 局域网联调（最小可演示链路）</li>
            <li class="done">阶段 6 详情页与照片浏览（攻略 + 照片墙 + 批注）</li>
            <li class="done">阶段 7 手动落点与位置校准（三层数据分离）</li>
            <li class="done">阶段 8 备份与配额（zip 往返 + 配额告警）</li>
            <li class="done">阶段 9 打磨与答辩准备</li>
          </ul>
        </section>

        <p v-if="viewport" class="muted small viewport-note">
          当前视口 zoom {{ viewport.zoom.toFixed(1) }} · {{ viewport.lng.toFixed(4) }}, {{ viewport.lat.toFixed(4) }}（刷新后回到这里）
        </p>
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
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--card-border);
  background: rgba(10, 13, 20, 0.92);
  backdrop-filter: blur(10px);
  flex: none;
  z-index: 900;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 4px rgba(79, 156, 249, 0.18);
  flex: none;
}

.brand-name {
  font-weight: 600;
  letter-spacing: 0.01em;
}

.brand-tag {
  font-size: 12px;
  color: var(--text-faint);
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--card-border);
  white-space: nowrap;
}

.city-switch {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-dim);
}

.city-switch select {
  background: var(--bg-soft);
  color: var(--text);
  border: 1px solid var(--card-border);
  border-radius: 9px;
  padding: 5px 10px;
  font-size: 13px;
}

.layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 320px;
}

.map-pane {
  position: relative;
  min-height: 0;
}

.side-pane {
  border-left: 1px solid var(--card-border);
  background: var(--bg-soft);
  padding: 14px;
  overflow-y: auto;
  display: grid;
  align-content: start;
  gap: 12px;
}

.card {
  background: var(--card);
  border: 1px solid var(--card-border);
  border-radius: 12px;
  padding: 14px;
}

.card h2 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-dim);
  letter-spacing: 0.02em;
}

.kv {
  margin: 0;
  display: grid;
  gap: 7px;
}

.kv > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
}

.kv dt {
  color: var(--text-faint);
  flex: none;
}

.kv dd {
  margin: 0;
  text-align: right;
  color: var(--text-dim);
  overflow-wrap: anywhere;
}

.poi-name {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}

.detail-open {
  margin-top: 10px;
  width: 100%;
}

.muted {
  color: var(--text-dim);
}

.small {
  font-size: 12px;
}

.checklist {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 7px;
  font-size: 12.5px;
  color: var(--text-dim);
}

.checklist li {
  position: relative;
  padding-left: 18px;
}

.checklist li::before {
  position: absolute;
  left: 0;
}

.checklist li.done::before {
  content: '✓';
  color: var(--ok);
}

.checklist li.pending::before {
  content: '→';
  color: var(--warn);
}

.overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  gap: 8px;
  text-align: center;
  color: var(--text-dim);
  font-size: 13px;
}

.overlay-error {
  color: var(--danger);
}

.viewport-note {
  margin: 0;
  padding: 0 2px;
}

@media (max-width: 860px) {
  .layout {
    grid-template-columns: 1fr;
    grid-template-rows: 1fr auto;
  }

  .side-pane {
    border-left: none;
    border-top: 1px solid var(--card-border);
    max-height: 42vh;
  }
}
</style>
