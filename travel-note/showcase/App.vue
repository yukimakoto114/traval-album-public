<script setup lang="ts">
/**
 * 展示端主界面（PLAN 阶段 4 · P4-2 / P4-3）
 *
 * 三个只读视图：封面 / 地图 / 相册。
 * 无任何编辑入口、无上传能力（需求 F-7.7）。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import L from 'leaflet'
import type { PoiCollection, ShowcaseManifest } from './types'
import { loadManifest, loadPois, thumbUrl, viewUrl } from './data'

type ViewKey = 'cover' | 'map' | 'album'

const loading = ref(true)
const errorMessage = ref<string | null>(null)
const manifest = ref<ShowcaseManifest | null>(null)
const pois = ref<PoiCollection>({ type: 'FeatureCollection', features: [] })
const view = ref<ViewKey>('cover')

// 大图浏览
const lightboxIndex = ref<number | null>(null)
const lightboxSrc = ref<string>('')

// 地图
const mapEl = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map | null>(null)
const selectedPoi = ref<string | null>(null)

const photos = computed(() => manifest.value?.photos ?? [])

/** 按天分组（相册视图） */
const dayGroups = computed(() => {
  const m = manifest.value
  if (!m) return []
  const map = new Map<string, typeof m.photos>()
  for (const p of m.photos) {
    if (!map.has(p.day)) map.set(p.day, [])
    map.get(p.day)!.push(p)
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
})

/** 每个景点关联的照片（地图视图） */
const photosByPoi = computed(() => {
  const groups = new Map<string, typeof photos.value>()
  for (const p of photos.value) {
    if (!p.poiId) continue
    if (!groups.has(p.poiId)) groups.set(p.poiId, [])
    groups.get(p.poiId)!.push(p)
  }
  return groups
})

const coverPhoto = computed(() => {
  const m = manifest.value
  const coverName = m?.cover
  if (coverName) {
    const hit = photos.value.find((p) => p.name === coverName)
    if (hit) return hit
  }
  return photos.value[0] ?? null
})

const dateRangeText = computed(() => {
  const r = manifest.value?.dateRange
  if (!r) return ''
  if (r.start === r.end) return r.start
  return r.start + ' 至 ' + r.end
})

const selectedPoiPhotos = computed(() => {
  if (!selectedPoi.value) return []
  return photosByPoi.value.get(selectedPoi.value) ?? []
})

const selectedPoiName = computed(() => {
  if (!selectedPoi.value) return ''
  return pois.value.features.find((f) => f.properties.id === selectedPoi.value)?.properties.name ?? ''
})

const selectedPoiDesc = computed(() => {
  if (!selectedPoi.value) return ''
  return pois.value.features.find((f) => f.properties.id === selectedPoi.value)?.properties.description ?? ''
})

/** WGS-84 → GCJ-02（高德瓦片坐标系） */
function toGcj02(lng: number, lat: number): [number, number] {
  const PI = Math.PI
  const A = 6378245.0
  const EE = 0.00669342162296594323
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat]
  const tLat = (x: number, y: number): number => {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3
    r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3
    r += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3
    return r
  }
  const tLng = (x: number, y: number): number => {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3
    r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3
    r += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3
    return r
  }
  let dLat = tLat(lng - 105, lat - 35)
  let dLng = tLng(lng - 105, lat - 35)
  const radLat = (lat / 180) * PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI)
  dLng = (dLng * 180) / ((A / sqrtMagic) * Math.cos(radLat) * PI)
  return [lng + dLng, lat + dLat]
}

function initMap(): void {
  if (!mapEl.value || map.value) return
  const instance = L.map(mapEl.value, { zoomControl: true, attributionControl: true })
  L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
    subdomains: ['1', '2', '3', '4'],
    maxZoom: 18,
    attribution: '© 高德地图',
  }).addTo(instance)

  const features = pois.value.features
  const bounds: L.LatLngExpression[] = []

  for (const f of features) {
    const [lng, lat] = f.geometry.coordinates
    const g = toGcj02(lng, lat)
    const count = photosByPoi.value.get(f.properties.id)?.length ?? 0
    // 判定范围：整个标签连同圆点都是可点区域。
    // 之前 iconSize 只有 12×12，而标签是绝对定位溢出的，
    // 结果「鼠标只有移到圆心才有反应」——手机上也极难点中。
    // 这里把图标盒子做成一个覆盖圆点 + 标签的透明热区。
    const labelWidth = Math.min(220, 26 + f.properties.name.length * 14 + (count > 0 ? 18 : 0))
    const marker = L.marker([g[1], g[0]], {
      icon: L.divIcon({
        className: 'sc-marker',
        html:
          '<span class="sc-hit"></span>' +
          '<span class="sc-dot"></span>' +
          '<span class="sc-label">' + escapeHtml(f.properties.name) +
          (count > 0 ? ' <b>' + count + '</b>' : '') +
          '</span>',
        iconSize: [labelWidth, 34],
        iconAnchor: [6, 17],
      }),
    })
    marker.on('click', () => {
      selectedPoi.value = f.properties.id
    })
    marker.addTo(instance)
    bounds.push([g[1], g[0]])
  }

  if (bounds.length > 0) {
    instance.fitBounds(L.latLngBounds(bounds).pad(0.25))
  } else {
    instance.setView([32.06, 118.79], 12)
  }
  map.value = instance
}

function escapeHtml(s: string): string {
  const table: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => table[c] ?? c)
}

/** 大图缩放状态（Plan 阶段 4 · P4-3 增强） */
const zoomScale = ref(1)
const panX = ref(0)
const panY = ref(0)
/** 拖动中：用于关闭 transform 过渡，避免跟手迟滞 */
const panning = ref(false)
const MIN_SCALE = 1
const MAX_SCALE = 5

function resetZoom(): void {
  zoomScale.value = 1
  panX.value = 0
  panY.value = 0
}

/** 以某个屏幕点为中心缩放（滚轮 / 双指都走这里） */
function zoomAt(nextScale: number, anchorX: number, anchorY: number): void {
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale))
  const ratio = clamped / zoomScale.value
  // 让锚点在缩放前后保持在同一个位置
  panX.value = anchorX - (anchorX - panX.value) * ratio
  panY.value = anchorY - (anchorY - panY.value) * ratio
  zoomScale.value = clamped
  if (clamped === 1) {
    panX.value = 0
    panY.value = 0
  }
}

function onWheel(e: WheelEvent): void {
  if (lightboxIndex.value == null) return
  e.preventDefault()
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const ax = e.clientX - rect.left - rect.width / 2
  const ay = e.clientY - rect.top - rect.height / 2
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
  zoomAt(zoomScale.value * factor, ax, ay)
}

/** 双击：在 1x 与 2.5x 之间切换 */
function onDoubleClick(e: MouseEvent): void {
  if (lightboxIndex.value == null) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const ax = e.clientX - rect.left - rect.width / 2
  const ay = e.clientY - rect.top - rect.height / 2
  if (zoomScale.value > 1.05) resetZoom()
  else zoomAt(2.5, ax, ay)
}

const imgStyle = computed(() => ({
  transform: 'translate(' + panX.value + 'px, ' + panY.value + 'px) scale(' + zoomScale.value + ')',
  transition: panning ? 'none' : 'transform 0.12s ease-out',
  cursor: zoomScale.value > 1 ? (panning ? 'grabbing' : 'grab') : 'zoom-in',
}))

function openLightbox(index: number): void {
  lightboxIndex.value = index
  const name = photos.value[index]?.name
  lightboxSrc.value = name ? viewUrl(name) : ''
  resetZoom()
}

function closeLightbox(): void {
  lightboxIndex.value = null
  resetZoom()
}

function stepLightbox(delta: number): void {
  const i = lightboxIndex.value
  if (i == null) return
  // 放大状态下，左右键优先用于平移而不是翻页
  if (zoomScale.value > 1.05) {
    panX.value -= delta * 120
    return
  }
  const next = i + delta
  if (next < 0 || next >= photos.value.length) return
  openLightbox(next)
}

/** 触摸手势：单指拖动平移、双指捏合缩放、单指快速滑动翻页 */
let touchStartX = 0
let touchStartY = 0
let lastPanX = 0
let lastPanY = 0
let pinchStartDist = 0
let pinchStartScale = 1
let moved = false

function touchDistance(touches: TouchList): number {
  if (touches.length < 2) return 0
  const dx = touches[0].clientX - touches[1].clientX
  const dy = touches[0].clientY - touches[1].clientY
  return Math.hypot(dx, dy)
}

function onTouchStart(e: TouchEvent): void {
  moved = false
  if (e.touches.length >= 2) {
    pinchStartDist = touchDistance(e.touches)
    pinchStartScale = zoomScale.value
    return
  }
  touchStartX = e.touches[0]?.clientX ?? 0
  touchStartY = e.touches[0]?.clientY ?? 0
  lastPanX = panX.value
  lastPanY = panY.value
  if (zoomScale.value > 1.05) panning.value = true
}

function onTouchMove(e: TouchEvent): void {
  if (lightboxIndex.value == null) return

  // 双指捏合
  if (e.touches.length >= 2 && pinchStartDist > 0) {
    e.preventDefault()
    const ratio = touchDistance(e.touches) / pinchStartDist
    zoomAt(pinchStartScale * ratio, 0, 0)
    moved = true
    return
  }

  // 放大状态下的单指拖动
  if (zoomScale.value > 1.05 && e.touches.length === 1) {
    e.preventDefault()
    const dx = (e.touches[0]?.clientX ?? 0) - touchStartX
    const dy = (e.touches[0]?.clientY ?? 0) - touchStartY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true
    panX.value = lastPanX + dx
    panY.value = lastPanY + dy
  }
}

function onTouchEnd(e: TouchEvent): void {
  const wasPanning = panning.value
  panning.value = false

  if (e.touches.length === 0) pinchStartDist = 0
  if (wasPanning || moved) return

  // 未放大时才允许滑动翻页
  if (zoomScale.value > 1.05) return
  const endX = e.changedTouches[0]?.clientX ?? 0
  const dx = endX - touchStartX
  if (Math.abs(dx) < 50) return
  stepLightbox(dx > 0 ? -1 : 1)
}

function onKey(e: KeyboardEvent): void {
  if (lightboxIndex.value == null) return
  if (e.key === 'Escape') closeLightbox()
  else if (e.key === 'ArrowLeft') stepLightbox(-1)
  else if (e.key === 'ArrowRight') stepLightbox(1)
}

watch(view, (v) => {
  if (v === 'map') {
    // 地图容器在 v-if 之后才存在，等一帧再初始化
    requestAnimationFrame(() => {
      initMap()
      map.value?.invalidateSize()
    })
  }
})

function dayLabel(date: string): string {
  if (date === 'unknown') return '时间未知'
  const [, m, d] = date.split('-')
  return m + ' 月 ' + d + ' 日'
}

onMounted(async () => {
  try {
    manifest.value = await loadManifest()
    pois.value = await loadPois()
    document.title = manifest.value.tripTitle + ' · 旅行相册'
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  map.value?.remove()
  map.value = null
})
</script>

<template>
  <div class="sc-shell">
    <div v-if="loading" class="sc-center">正在加载旅行相册…</div>

    <div v-else-if="errorMessage" class="sc-center sc-error">
      <strong>加载失败</strong>
      <p>{{ errorMessage }}</p>
      <p class="sc-hint">请确认通过发布页面的地址打开，而不是直接打开本地文件。</p>
    </div>

    <template v-else-if="manifest">
      <!-- 封面视图 -->
      <section v-if="view === 'cover'" class="sc-cover">
        <div class="sc-cover-img">
          <img v-if="coverPhoto" :src="thumbUrl(coverPhoto.name)" :alt="manifest.tripTitle" />
          <div class="sc-cover-mask" />
        </div>
        <div class="sc-cover-body">
          <p class="sc-eyebrow">旅行相册</p>
          <h1>{{ manifest.tripTitle }}</h1>
          <p v-if="manifest.description" class="sc-desc">{{ manifest.description }}</p>
          <p class="sc-meta">
            <span v-if="dateRangeText">{{ dateRangeText }}</span>
            <span v-if="dateRangeText"> · </span>
            <span>{{ manifest.photoCount }} 张照片</span>
            <span v-if="manifest.days.length"> · {{ manifest.days.length }} 天</span>
          </p>
          <div class="sc-cover-actions">
            <button type="button" class="sc-btn sc-btn-primary" @click="view = 'album'">查看相册</button>
            <button type="button" class="sc-btn" @click="view = 'map'">地图浏览</button>
          </div>
        </div>
      </section>

      <!-- 地图视图 -->
      <section v-else-if="view === 'map'" class="sc-mapview">
        <div ref="mapEl" class="sc-map" />
        <div v-if="selectedPoi" class="sc-poi-panel">
          <button type="button" class="sc-close" @click="selectedPoi = null">×</button>
          <h3>{{ selectedPoiName }}</h3>
          <p v-if="selectedPoiDesc" class="sc-dim sc-small">{{ selectedPoiDesc }}</p>
          <p class="sc-dim sc-small">{{ selectedPoiPhotos.length }} 张照片</p>
          <div v-if="selectedPoiPhotos.length" class="sc-grid sc-grid-sm">
            <button
              v-for="p in selectedPoiPhotos"
              :key="p.name"
              type="button"
              class="sc-cell"
              :aria-label="'放大查看 ' + p.name"
              @click="openLightbox(photos.findIndex((x) => x.name === p.name))"
            >
              <img :src="thumbUrl(p.name)" :alt="p.name" loading="lazy" decoding="async" />
            </button>
          </div>
          <p v-else class="sc-dim sc-small">这个地点还没有照片。</p>
        </div>
      </section>

      <!-- 相册视图 -->
      <section v-else class="sc-album">
        <div v-for="[day, list] in dayGroups" :key="day" class="sc-day">
          <h2 class="sc-day-title">{{ dayLabel(day) }}<span class="sc-count">{{ list.length }}</span></h2>
          <div class="sc-grid">
            <button
              v-for="p in list"
              :key="p.name"
              type="button"
              class="sc-cell"
              :aria-label="'放大查看 ' + p.name"
              @click="openLightbox(photos.findIndex((x) => x.name === p.name))"
            >
              <img :src="thumbUrl(p.name)" :alt="p.name" loading="lazy" decoding="async" />
              <span class="sc-zoom">⤢</span>
            </button>
          </div>
        </div>
        <p v-if="dayGroups.length === 0" class="sc-dim sc-center">这次旅行还没有照片。</p>
      </section>

      <!-- 底部导航（只读） -->
      <nav class="sc-nav">
        <button type="button" :class="{ 'is-on': view === 'cover' }" @click="view = 'cover'">封面</button>
        <button type="button" :class="{ 'is-on': view === 'map' }" @click="view = 'map'">地图</button>
        <button type="button" :class="{ 'is-on': view === 'album' }" @click="view = 'album'">相册</button>
      </nav>
    </template>

    <!-- 大图浏览 -->
    <div
      v-if="lightboxIndex !== null"
      class="sc-lightbox"
      @click.self="closeLightbox"
      @wheel.prevent="onWheel"
      @touchstart="onTouchStart"
      @touchmove="onTouchMove"
      @touchend="onTouchEnd"
    >
      <button type="button" class="sc-lb-close" @click="closeLightbox">×</button>
      <button type="button" class="sc-lb-prev" :disabled="lightboxIndex === 0" @click="stepLightbox(-1)">‹</button>
      <img
        :src="lightboxSrc"
        :alt="photos[lightboxIndex]?.name"
        :style="imgStyle"
        draggable="false"
        @dblclick="onDoubleClick"
      />
      <svg
        v-if="photos[lightboxIndex]?.annotations?.length"
        class="sc-lb-annotations"
        :style="imgStyle"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
      >
        <template v-for="(a, ai) in photos[lightboxIndex]?.annotations" :key="ai">
          <rect
            v-if="a.type === 'rect'"
            :x="Math.min(a.x, a.x + a.w)"
            :y="Math.min(a.y, a.y + a.h)"
            :width="Math.abs(a.w)"
            :height="Math.abs(a.h)"
            :stroke="a.color"
            fill="none"
          />
          <ellipse
            v-else-if="a.type === 'circle'"
            :cx="a.x + a.w / 2"
            :cy="a.y + a.h / 2"
            :rx="Math.abs(a.w) / 2"
            :ry="Math.abs(a.h) / 2"
            :stroke="a.color"
            fill="none"
          />
          <g v-else-if="a.type === 'arrow'">
            <line :x1="a.x" :y1="a.y" :x2="a.x + a.w" :y2="a.y + a.h" :stroke="a.color" />
            <circle :cx="a.x + a.w" :cy="a.y + a.h" r="0.012" :fill="a.color" stroke="none" />
          </g>
        </template>
      </svg>
      <button
        type="button"
        class="sc-lb-next"
        :disabled="lightboxIndex >= photos.length - 1"
        @click="stepLightbox(1)"
      >›</button>
      <p class="sc-lb-meta">
        {{ lightboxIndex + 1 }} / {{ photos.length }}
        <span class="sc-lb-zoom">{{ Math.round(zoomScale * 100) }}%</span>
      </p>
      <p v-if="photos[lightboxIndex]?.caption" class="sc-lb-caption">{{ photos[lightboxIndex]?.caption }}</p>
      <div class="sc-lb-tools">
        <button type="button" @click="zoomAt(zoomScale * 1.4, 0, 0)" aria-label="放大">＋</button>
        <button type="button" @click="zoomAt(zoomScale / 1.4, 0, 0)" aria-label="缩小">－</button>
        <button type="button" @click="resetZoom" aria-label="还原">⟲</button>
      </div>
    </div>
  </div>
</template>
