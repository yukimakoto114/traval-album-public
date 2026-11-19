<script setup lang="ts">
/**
 * 照片导入面板（PLAN 阶段 2 · P2-3 / P2-4）
 *
 * 支持拖拽与点选，逐张显示进度，失败项不阻塞批次。
 * 导入完成后展示「已归档 N / 待确认 M / 无定位 K」并可查看失败清单。
 */
import { computed, ref } from 'vue'
import type { LngLat, Photo, Poi } from '@/types'
import { importPhotos, dayKey, type ImportItem, type ImportProgress, type ImportResult } from '@/modules/import'
import { estimateQuota, listPhotos, requestPersist } from '@/modules/db'
import { formatDistance } from '@/modules/geo'

const props = defineProps<{ pois: Poi[] }>()

const MAX_FILES = 300

const dragging = ref(false)
const busy = ref(false)
const progress = ref<ImportProgress | null>(null)
const result = ref<ImportResult | null>(null)
const photos = ref<Photo[]>([])
const errorMessage = ref<string | null>(null)
const persistInfo = ref<string | null>(null)
const quotaText = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const summary = computed(() => {
  const r = result.value
  if (!r) return null
  return {
    archived: r.archived.length,
    pending: r.pending.length,
    unplaced: r.unplaced.length,
    duplicates: r.duplicates.length,
    failed: r.failed.length,
    total: r.archived.length + r.pending.length + r.unplaced.length + r.duplicates.length + r.failed.length,
  }
})

const barWidth = computed(() => {
  const p = progress.value
  if (!p || p.total === 0) return 0
  return Math.round((p.done / p.total) * 100)
})

const dayGroups = computed(() => {
  const groups = new Map<string, Photo[]>()
  for (const p of photos.value) {
    const k = dayKey(p.takenAt)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(p)
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
})

function openPicker(): void {
  fileInput.value?.click()
}

async function handleFiles(files: FileList | File[] | null): Promise<void> {
  if (!files) return
  const list = Array.from(files).slice(0, MAX_FILES)
  if (list.length === 0) return

  busy.value = true
  errorMessage.value = null
  result.value = null

  try {
    const persist = await requestPersist()
    persistInfo.value = persist.supported
      ? persist.granted
        ? '已获得持久化存储授权'
        : '未获得持久化授权（数据可能被系统回收）'
      : '当前浏览器不支持持久化申请'

    const existing = await listPhotos()
    result.value = await importPhotos(
      list,
      props.pois,
      existing,
      (p) => {
        progress.value = p
      },
    )
    photos.value = await listPhotos()

    const q = await estimateQuota()
    if (q && q.quota > 0) {
      const pct = (q.ratio * 100).toFixed(1)
      quotaText.value = '已用 ' + (q.usage / 1024 / 1024).toFixed(0) + ' MB / ' + (q.quota / 1024 / 1024).toFixed(0) + ' MB（' + pct + '%）'
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
    progress.value = null
  }
}

function onDrop(e: DragEvent): void {
  dragging.value = false
  const dt = e.dataTransfer
  if (!dt) return
  if (dt.files.length > 0) {
    void handleFiles(dt.files)
    return
  }
  // 兼容从桌面/Finder 拖入目录的情况
  const items = Array.from(dt.items ?? [])
  const entries = items
    .map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null))
    .filter((x): x is FileSystemEntry => Boolean(x))
  if (entries.length === 0) return
}

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement
  void handleFiles(input.files)
  input.value = ''
}

function coordText(gps: LngLat | null): string {
  if (!gps) return '无 GPS'
  return gps.lng.toFixed(5) + ', ' + gps.lat.toFixed(5)
}

function itemTitle(item: ImportItem): string {
  const parts: string[] = [item.file.name]
  if (item.matchedPoi) parts.push('→ ' + item.matchedPoi.name)
  if (item.distance != null) parts.push(formatDistance(item.distance))
  return parts.join('  ')
}
</script>

<template>
  <section class="card import-card">
    <div class="card-head">
      <h2>照片导入</h2>
      <span class="tag tag-ok">{{ photos.length }} 张已入库</span>
    </div>

    <div
      class="dropzone"
      :class="{ 'is-dragging': dragging, 'is-busy': busy }"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
      @click="openPicker"
    >
      <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="onPick" />
      <template v-if="busy">
        <strong>正在导入…</strong>
        <p class="muted small">
          {{ progress?.done ?? 0 }} / {{ progress?.total ?? 0 }}
          <template v-if="progress?.current"> · {{ progress.current }}</template>
        </p>
        <div class="bar">
          <div class="bar-fill" :style="{ width: barWidth + '%' }"></div>
        </div>
      </template>
      <template v-else>
        <strong>拖拽照片到这里，或点击选择</strong>
        <p class="muted small">单次最多 {{ MAX_FILES }} 张 · 原图不重编码 · 自动生成 400px 缩略图</p>
      </template>
    </div>

    <p v-if="errorMessage" class="err small">{{ errorMessage }}</p>

    <div v-if="summary" class="summary">
      <div class="stat"><span class="num ok">{{ summary.archived }}</span><span class="lbl">已归档</span></div>
      <div class="stat"><span class="num warn">{{ summary.pending }}</span><span class="lbl">待确认</span></div>
      <div class="stat"><span class="num dim">{{ summary.unplaced }}</span><span class="lbl">无定位</span></div>
      <div class="stat"><span class="num dim">{{ summary.duplicates }}</span><span class="lbl">重复</span></div>
      <div class="stat"><span class="num bad">{{ summary.failed }}</span><span class="lbl">失败</span></div>
    </div>

    <details v-if="result && result.failed.length" class="fail-list">
      <summary>失败清单（{{ result.failed.length }}）</summary>
      <ul>
        <li v-for="(item, i) in result.failed" :key="i">
          <span class="mono small">{{ item.file.name }}</span>
          <span class="muted small"> · {{ item.reason }}</span>
        </li>
      </ul>
    </details>

    <details v-if="result && result.pending.length" class="fail-list">
      <summary>待确认（{{ result.pending.length }}）</summary>
      <ul>
        <li v-for="(item, i) in result.pending" :key="i">
          <span class="small">{{ itemTitle(item) }}</span>
          <span class="muted small"> · {{ item.reason }}</span>
          <span class="muted small mono"> · {{ coordText(item.photo?.gps ?? null) }}</span>
          <span v-if="item.photo?.gpsAccuracy === 'low'" class="muted small"> · 低精度</span>
        </li>
      </ul>
    </details>

    <div v-if="dayGroups.length" class="days">
      <p class="muted small">按拍摄日期自动分日：</p>
      <ul>
        <li v-for="[day, list] in dayGroups" :key="day">
          <span class="mono">{{ day === 'unknown' ? '时间未知' : day }}</span>
          <span class="muted"> · {{ list.length }} 张</span>
        </li>
      </ul>
    </div>

    <p v-if="persistInfo" class="muted small">{{ persistInfo }}</p>
    <p v-if="quotaText" class="muted small">存储配额：{{ quotaText }}</p>
  </section>
</template>

<style scoped>
.import-card { }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-dim); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; }
.tag-ok { color: var(--ok); background: var(--ok-soft); border: 1px solid rgba(53,196,139,.3); }
.dropzone {
  border: 1.5px dashed var(--card-border); border-radius: 12px; padding: 20px 14px;
  text-align: center; cursor: pointer; transition: .15s ease; background: rgba(255,255,255,.015);
}
.dropzone:hover, .dropzone.is-dragging { border-color: var(--accent); background: var(--accent-soft); }
.dropzone.is-busy { cursor: default; }
.dropzone strong { display: block; font-size: 13px; margin-bottom: 4px; }
.bar { height: 5px; border-radius: 999px; background: var(--card-border); overflow: hidden; margin-top: 10px; }
.bar-fill { height: 100%; background: var(--accent); transition: width .2s ease; }
.summary { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 12px; }
.stat { text-align: center; padding: 7px 2px; background: var(--bg-soft); border: 1px solid var(--card-border); border-radius: 9px; }
.num { display: block; font-size: 17px; font-weight: 700; line-height: 1.1; }
.num.ok { color: var(--ok); } .num.warn { color: var(--warn); } .num.bad { color: var(--danger); } .num.dim { color: var(--text-dim); }
.lbl { font-size: 11px; color: var(--text-faint); }
.fail-list { margin-top: 12px; font-size: 12.5px; }
.fail-list summary { cursor: pointer; color: var(--accent); }
.fail-list ul { margin: 6px 0 0; padding-left: 18px; display: grid; gap: 3px; max-height: 160px; overflow-y: auto; }
.days { margin-top: 12px; }
.days ul { list-style: none; padding: 0; margin: 6px 0 0; display: grid; gap: 3px; font-size: 12.5px; }
.err { color: var(--danger); margin-top: 8px; }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>
