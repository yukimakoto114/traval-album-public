<script setup lang="ts">
/**
 * 景点详情抽屉（PLAN 阶段 6 · P6-1 / P6-2）
 * 需求 F-2.x：上攻略、下照片墙、相关日记。
 * 照片按拍摄时间倒序，支持日期筛选；点击进入大图浏览（含 EXIF + 批注）。
 */
import { computed, ref, watch } from 'vue'
import type { Guide } from '@/types/city'
import type { Annotation, Note, Photo, Poi } from '@/types'
import { listPhotos, listNotes, createNote, deleteNote, saveAnnotations, saveCaption, getThumbBlob } from '@/modules/db'
import { loadGuide, resolveGuideImage } from '@/modules/cityData'
import { dayKey } from '@/modules/import'
import PhotoLightbox from './PhotoLightbox.vue'

const props = defineProps<{
  poi: Poi
  cityId: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'focus', poiId: string): void
}>()

const guide = ref<Guide | null>(null)
const guideLoading = ref(false)
const guideImageUrl = ref<string | null>(null)
const photos = ref<Photo[]>([])
const notes = ref<Note[]>([])
const dateFilter = ref('all')
const thumbUrls = ref<Map<string, string>>(new Map())
const lightboxPhoto = ref<Photo | null>(null)

const showNoteForm = ref(false)
const noteTitle = ref('')
const noteText = ref('')

const poiPhotos = computed(() =>
  photos.value.filter((p) => p.poiId === props.poi.id).sort((a, b) => (b.takenAt ?? 0) - (a.takenAt ?? 0)),
)

const dayOptions = computed(() => {
  const days = new Set<string>()
  for (const p of poiPhotos.value) days.add(dayKey(p.takenAt))
  return ['all', ...Array.from(days).sort().reverse()]
})

const filteredPhotos = computed(() =>
  dateFilter.value === 'all' ? poiPhotos.value : poiPhotos.value.filter((p) => dayKey(p.takenAt) === dateFilter.value),
)

const relatedNotes = computed(() =>
  notes.value.filter((n) => n.blocks.some((b) => b.type === 'poi' && b.poiId === props.poi.id)),
)

function revokeThumbs(): void {
  for (const url of thumbUrls.value.values()) URL.revokeObjectURL(url)
}

async function refresh(): Promise<void> {
  const [p, n] = await Promise.all([listPhotos(), listNotes()])
  photos.value = p
  notes.value = n
  revokeThumbs()
  const map = new Map<string, string>()
  for (const photo of p) {
    if (photo.poiId !== props.poi.id) continue
    const blob = await getThumbBlob(photo.thumbKey ?? photo.blobKey)
    if (blob) map.set(photo.id, URL.createObjectURL(blob))
  }
  thumbUrls.value = map
  if (props.poi.guideId) {
    guideLoading.value = true
    guide.value = await loadGuide(props.cityId, props.poi.guideId)
    guideImageUrl.value = guide.value?.image ? resolveGuideImage(props.cityId, guide.value.image) : null
    guideLoading.value = false
  } else {
    guide.value = null
    guideImageUrl.value = null
  }
}

async function submitNote(): Promise<void> {
  const text = noteText.value.trim()
  const title = noteTitle.value.trim()
  if (!text && !title) return
  await createNote(title, [
    { type: 'text', text: text || title },
    { type: 'poi', poiId: props.poi.id },
  ])
  noteTitle.value = ''
  noteText.value = ''
  showNoteForm.value = false
  await refresh()
}

async function removeNote(id: string): Promise<void> {
  if (!window.confirm('删除这篇日记？')) return
  await deleteNote(id)
  await refresh()
}

async function onSaveAnnotations(annotations: Annotation[], caption: string): Promise<void> {
  if (!lightboxPhoto.value) return
  await saveAnnotations(lightboxPhoto.value.id, annotations)
  await saveCaption(lightboxPhoto.value.id, caption)
  lightboxPhoto.value = null
  await refresh()
}

function thumbUrl(p: Photo): string {
  return thumbUrls.value.get(p.id) ?? ''
}

function dayLabel(date: string): string {
  if (date === 'unknown') return '时间未知'
  const [, m, d] = date.split('-')
  return m + ' 月 ' + d + ' 日'
}

watch(() => props.poi.id, () => {
  dateFilter.value = 'all'
  lightboxPhoto.value = null
  void refresh()
}, { immediate: true })
</script>

<template>
  <div class="pd-mask" @click.self="emit('close')">
    <aside class="pd-drawer">
      <header class="pd-head">
        <div class="pd-title">
          <h2>{{ poi.name }}</h2>
          <p class="pd-sub">{{ poi.category ?? '未分类' }} · {{ poi.type === 'scenic' ? '系统景点' : '自建地点' }}</p>
          <p v-if="poi.description" class="pd-desc">{{ poi.description }}</p>
        </div>
        <div class="pd-head-actions">
          <button class="pd-btn" type="button" @click="emit('focus', poi.id)">地图定位</button>
          <button class="pd-close" type="button" @click="emit('close')">×</button>
        </div>
      </header>

      <div class="pd-body">
        <section class="pd-section">
          <h3>攻略</h3>
          <div v-if="guideLoading" class="pd-muted">加载中…</div>
          <div v-else-if="guide" class="guide">
            <img v-if="guideImageUrl" :src="guideImageUrl" :alt="guide.title" class="guide-img" />
            <p v-if="guide.subtitle" class="guide-sub">{{ guide.subtitle }}</p>
            <dl class="guide-meta">
              <div v-if="guide.district"><dt>区域</dt><dd>{{ guide.district }}</dd></div>
              <div v-if="guide.transit"><dt>交通</dt><dd>{{ guide.transit }}</dd></div>
              <div v-if="guide.hours"><dt>开放</dt><dd>{{ guide.hours }}</dd></div>
              <div v-if="guide.ticket"><dt>门票</dt><dd>{{ guide.ticket }}</dd></div>
            </dl>
            <div v-for="(s, i) in guide.sections" :key="i" class="guide-sec">
              <h4 v-if="s.heading">{{ s.heading }}</h4>
              <p v-if="s.type === 'text' && s.body">{{ s.body }}</p>
              <ul v-else-if="s.type === 'list' && s.items">
                <li v-for="(it, j) in s.items" :key="j">{{ it }}</li>
              </ul>
            </div>
          </div>
          <p v-else class="pd-muted">攻略完善中。</p>
        </section>

        <section class="pd-section">
          <div class="pd-section-head">
            <h3>我的照片（{{ poiPhotos.length }}）</h3>
            <select v-model="dateFilter" class="pd-select">
              <option value="all">全部日期</option>
              <option v-for="d in dayOptions.filter((x) => x !== 'all')" :key="d" :value="d">{{ dayLabel(d) }}</option>
            </select>
          </div>
          <div v-if="filteredPhotos.length" class="pd-grid">
            <button
              v-for="p in filteredPhotos"
              :key="p.id"
              type="button"
              class="pd-cell"
              @click="lightboxPhoto = p"
            >
              <img v-if="thumbUrl(p)" :src="thumbUrl(p)" :alt="p.fileName ?? p.id" loading="lazy" decoding="async" />
              <span v-else class="pd-cell-ph" />
              <span v-if="p.annotations.length" class="pd-ann-badge">{{ p.annotations.length }}</span>
            </button>
          </div>
          <p v-else class="pd-muted">这个景点还没有照片。导入照片后在「发布」面板归到本景点即可。</p>
        </section>

        <section class="pd-section">
          <div class="pd-section-head">
            <h3>相关日记（{{ relatedNotes.length }}）</h3>
            <button class="pd-btn" type="button" @click="showNoteForm = !showNoteForm">{{ showNoteForm ? '收起' : '写日记' }}</button>
          </div>

          <div v-if="showNoteForm" class="note-form">
            <input v-model="noteTitle" type="text" placeholder="标题（可选）" class="pd-input" />
            <textarea v-model="noteText" rows="2" placeholder="记点什么…" class="pd-input"></textarea>
            <button class="pd-btn pd-btn-primary" type="button" @click="submitNote">保存日记</button>
          </div>

          <div v-if="relatedNotes.length" class="notes">
            <article v-for="n in relatedNotes" :key="n.id" class="note">
              <header class="note-head">
                <strong>{{ n.title }}</strong>
                <button class="note-del" type="button" @click="removeNote(n.id)">删除</button>
              </header>
              <p v-for="(b, i) in n.blocks" :key="i" class="note-body">
                <template v-if="b.type === 'text'">{{ b.text }}</template>
                <span v-else-if="b.type === 'poi'" class="note-poi">📍 {{ poi.name }}</span>
              </p>
            </article>
          </div>
          <p v-else class="pd-muted">还没有关联本景点的日记，点「写日记」记一笔。</p>
        </section>
      </div>
    </aside>

    <PhotoLightbox v-if="lightboxPhoto" :photo="lightboxPhoto" @close="lightboxPhoto = null" @save="onSaveAnnotations" />
  </div>
</template>

<style scoped>
.pd-mask { position: fixed; inset: 0; z-index: 1500; background: rgba(4, 7, 12, 0.5); display: flex; justify-content: flex-end; }
.pd-drawer { width: min(440px, 94vw); height: 100%; background: #0d1420; border-left: 1px solid #22304a; display: flex; flex-direction: column; box-shadow: -12px 0 40px rgba(0,0,0,.5); }
.pd-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid #22304a; flex: none; }
.pd-title h2 { margin: 0; font-size: 18px; }
.pd-sub { margin: 3px 0 0; font-size: 12px; color: #93a2bf; }
.pd-desc { margin: 6px 0 0; font-size: 12.5px; color: #c9d8ff; line-height: 1.6; }
.guide-img { width: 100%; border-radius: 10px; margin: 0 0 8px; aspect-ratio: 16 / 9; object-fit: cover; background: #0b1220; }
.pd-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.pd-btn { background: #111725; border: 1px solid #22304a; color: #93a2bf; border-radius: 8px; padding: 5px 10px; font-size: 12px; }
.pd-btn-primary { background: #4f9cf9; color: #04101f; border: none; font-weight: 600; }
.pd-close { background: none; border: none; color: #93a2bf; font-size: 24px; line-height: 1; padding: 0 4px; }
.pd-body { flex: 1; min-height: 0; overflow-y: auto; display: grid; align-content: start; gap: 14px; padding: 14px 16px; }
.pd-section { display: grid; gap: 8px; }
.pd-section h3 { margin: 0; font-size: 13px; font-weight: 600; color: #93a2bf; letter-spacing: 0.02em; }
.pd-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.pd-section-head h3 { margin: 0; font-size: 13px; font-weight: 600; color: #93a2bf; }
.pd-select { background: #111725; border: 1px solid #22304a; color: #e8eefc; border-radius: 8px; padding: 4px 8px; font-size: 12px; }
.pd-muted { margin: 0; font-size: 12.5px; color: #63718c; }
.guide-sub { margin: 0 0 6px; color: #e8eefc; font-size: 13px; }
.guide-meta { margin: 0 0 8px; display: grid; gap: 4px; }
.guide-meta > div { display: flex; gap: 8px; font-size: 12px; }
.guide-meta dt { color: #63718c; flex: none; }
.guide-meta dd { margin: 0; color: #93a2bf; }
.guide-sec h4 { margin: 8px 0 3px; font-size: 13px; color: #e8eefc; }
.guide-sec p { margin: 0; font-size: 13px; color: #93a2bf; line-height: 1.6; }
.guide-sec ul { margin: 4px 0 0; padding-left: 18px; font-size: 13px; color: #93a2bf; display: grid; gap: 3px; }
.pd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px; }
.pd-cell { position: relative; aspect-ratio: 1; border: 1px solid #22304a; border-radius: 8px; overflow: hidden; padding: 0; background: #111725; cursor: pointer; }
.pd-cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pd-cell-ph { display: block; width: 100%; height: 100%; background: #22304a; }
.pd-ann-badge { position: absolute; right: 4px; top: 4px; font-size: 10px; background: rgba(0,0,0,.65); color: #fff; border-radius: 999px; padding: 0 6px; line-height: 16px; }
.note-form { display: grid; gap: 6px; }
.pd-input { background: #111725; border: 1px solid #22304a; color: #e8eefc; border-radius: 8px; padding: 7px 9px; font-size: 13px; font-family: inherit; resize: vertical; }
.notes { display: grid; gap: 8px; }
.note { background: #151d2e; border: 1px solid #22304a; border-radius: 10px; padding: 10px 12px; }
.note-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.note-head strong { font-size: 13px; }
.note-del { background: none; border: none; color: #f4667e; font-size: 12px; text-decoration: underline; }
.note-body { margin: 0; font-size: 13px; color: #93a2bf; line-height: 1.6; }
.note-poi { color: #4f9cf9; }
</style>
