<script setup lang="ts">
/**
 * 数据统计面板（需求 F-15.1）
 * 展示照片数 / 存储占用 / 按景点分布，一眼看清手账规模。
 */
import { computed, onMounted, ref } from 'vue'
import type { Poi, Photo } from '@/types'
import { listPhotos, estimateQuota } from '@/modules/db'

const props = defineProps<{ pois: Poi[] }>()

const photos = ref<Photo[]>([])
const quota = ref<{ usage: number; quota: number; ratio: number } | null>(null)

const photoCount = computed(() => photos.value.length)

const usageText = computed(() => {
  const q = quota.value
  if (!q || q.quota === 0) return '未知'
  return (q.usage / 1024 / 1024).toFixed(0) + ' MB / ' + (q.quota / 1024 / 1024).toFixed(0) + ' MB（' + (q.ratio * 100).toFixed(1) + '%）'
})

/** 按景点分布（含未归属），倒序 */
const byPoi = computed(() => {
  const counts = new Map<string, { name: string; count: number }>()
  for (const p of photos.value) {
    if (p.poiId) {
      const poi = props.pois.find((x) => x.id === p.poiId)
      const key = p.poiId
      if (!counts.has(key)) counts.set(key, { name: poi?.name ?? key, count: 0 })
      counts.get(key)!.count += 1
    } else {
      const key = '__unplaced__'
      if (!counts.has(key)) counts.set(key, { name: '未归属', count: 0 })
      counts.get(key)!.count += 1
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)
})

async function refresh(): Promise<void> {
  photos.value = await listPhotos()
  quota.value = await estimateQuota()
}

onMounted(() => { void refresh() })
</script>

<template>
  <section class="card">
    <div class="card-head">
      <h2>数据统计</h2>
      <span class="tag">{{ photoCount }} 张</span>
    </div>

    <dl class="kv">
      <div><dt>照片总数</dt><dd>{{ photoCount }} 张</dd></div>
      <div><dt>存储占用</dt><dd>{{ usageText }}</dd></div>
      <div><dt>景点分布</dt><dd>{{ byPoi.length }} 个位置</dd></div>
    </dl>

    <div v-if="byPoi.length" class="dist">
      <div v-for="d in byPoi.slice(0, 8)" :key="d.name" class="dist-row">
        <span class="dist-name">{{ d.name }}</span>
        <span class="dist-bar"><span class="dist-fill" :style="{ width: (d.count / photoCount * 100).toFixed(1) + '%' }" /></span>
        <span class="dist-count">{{ d.count }}</span>
      </div>
      <p v-if="byPoi.length > 8" class="muted small">… 其余 {{ byPoi.length - 8 }} 个位置</p>
    </div>
    <p v-else class="muted small">还没有照片，先导入。</p>
  </section>
</template>

<style scoped>
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-dim); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; color: var(--accent); background: var(--accent-soft); }
.kv { margin: 0 0 10px; display: grid; gap: 7px; }
.kv > div { display: flex; justify-content: space-between; gap: 12px; font-size: 12.5px; }
.kv dt { color: var(--text-faint); flex: none; }
.kv dd { margin: 0; text-align: right; color: var(--text-dim); overflow-wrap: anywhere; }
.dist { display: grid; gap: 5px; }
.dist-row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.dist-name { flex: none; width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-dim); }
.dist-bar { flex: 1; height: 6px; border-radius: 999px; background: var(--card-border); overflow: hidden; }
.dist-fill { display: block; height: 100%; background: var(--accent); border-radius: 999px; min-width: 2px; }
.dist-count { flex: none; width: 24px; text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>
