<script setup lang="ts">
/**
 * 大图浏览 + EXIF 面板 + 图片批注（PLAN 阶段 6 · P6-3 / P6-4）
 * v6：文字说明改为「图片下方 caption」，不在图上叠字；批注支持撤销。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Annotation, Photo } from '@/types'
import { getThumbBlob, getViewBlob } from '@/modules/db'
import Annotator from './Annotator.vue'

type Tool = 'rect' | 'circle' | 'arrow' | null

const props = defineProps<{ photo: Photo }>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', annotations: Annotation[], caption: string): void
}>()

const imgUrl = ref('')
const imgKind = ref<'view' | 'thumb' | 'none'>('none')
const tool = ref<Tool>(null)
const color = ref('#f2a93b')
const annotations = ref<Annotation[]>([...props.photo.annotations])
const caption = ref(props.photo.caption ?? '')
const saved = ref(false)
const undoStack = ref<Annotation[][]>([])

const TOOLS: Array<{ id: Exclude<Tool, null>; label: string }> = [
  { id: 'rect', label: '框' },
  { id: 'circle', label: '圈' },
  { id: 'arrow', label: '箭头' },
]
const COLORS = ['#f2a93b', '#4f9cf9', '#35c48b', '#f4667e', '#ffffff']

let objectUrl: string | null = null

async function loadImage(): Promise<void> {
  const view = await getViewBlob(props.photo.blobKey)
  if (view) {
    imgUrl.value = URL.createObjectURL(view)
    objectUrl = imgUrl.value
    imgKind.value = 'view'
    return
  }
  const thumb = await getThumbBlob(props.photo.thumbKey ?? props.photo.blobKey)
  if (thumb) {
    imgUrl.value = URL.createObjectURL(thumb)
    objectUrl = imgUrl.value
    imgKind.value = 'thumb'
  }
}

const takenAtText = computed(() => {
  const t = props.photo.takenAt
  return t == null ? '未知' : new Date(t).toLocaleString('zh-CN')
})

const gpsText = computed(() => {
  const g = props.photo.gps
  return g ? g.lng.toFixed(5) + ', ' + g.lat.toFixed(5) : '无'
})

function onUpdate(next: Annotation[]): void {
  if (next.length > annotations.value.length) {
    undoStack.value.push(annotations.value)
  }
  annotations.value = next
  saved.value = false
}

function undo(): void {
  const prev = undoStack.value.pop()
  if (prev) {
    annotations.value = prev
    saved.value = false
  }
}

function onSave(): void {
  emit('save', annotations.value, caption.value.trim())
  saved.value = true
}

function revoke(): void {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

onMounted(() => { void loadImage() })
onBeforeUnmount(revoke)
</script>

<template>
  <div class="lb-mask" @click.self="emit('close')">
    <div class="lb-stage">
      <button class="lb-close" type="button" @click="emit('close')">×</button>

      <div class="lb-img-wrap">
        <img v-if="imgUrl" :src="imgUrl" :alt="photo.fileName ?? photo.id" class="lb-img" draggable="false" />
        <div v-else class="lb-img lb-img-ph">正在加载…</div>
        <Annotator :annotations="annotations" :tool="tool" :color="color" @update="onUpdate" />
      </div>

      <div class="lb-side">
        <div class="lb-block">
          <h3>批注工具</h3>
          <div class="lb-tools">
            <button
              v-for="t in TOOLS"
              :key="t.id"
              type="button"
              class="lb-tool"
              :class="{ 'is-on': tool === t.id }"
              @click="tool = tool === t.id ? null : t.id"
            >{{ t.label }}</button>
            <button class="lb-tool lb-tool-undo" type="button" :disabled="undoStack.length === 0" @click="undo">↩ 撤销</button>
          </div>
          <div class="lb-colors">
            <button
              v-for="c in COLORS"
              :key="c"
              type="button"
              class="lb-color"
              :class="{ 'is-on': color === c }"
              :style="{ background: c }"
              @click="color = c"
            />
          </div>
        </div>

        <div class="lb-block">
          <h3>图片说明</h3>
          <p class="lb-hint">文字写在图片下方，不遮挡画面（发布后大图可见）。</p>
          <textarea v-model="caption" rows="3" class="lb-caption-input" placeholder="给这张照片写一句说明…" />
        </div>

        <div class="lb-block">
          <h3>EXIF 信息</h3>
          <dl class="lb-kv">
            <div><dt>机型</dt><dd>{{ photo.exif.model ?? '未知' }}</dd></div>
            <div><dt>拍摄时间</dt><dd>{{ takenAtText }}</dd></div>
            <div><dt>原始时间</dt><dd>{{ photo.exif.dateTimeOriginal ?? '—' }}</dd></div>
            <div><dt>尺寸</dt><dd>{{ photo.w }} × {{ photo.h }}</dd></div>
            <div><dt>GPS</dt><dd>{{ gpsText }}</dd></div>
            <div><dt>定位精度</dt><dd>{{ photo.gpsAccuracy === 'low' ? '低（基站）' : photo.gpsAccuracy === 'high' ? '高' : '无' }}</dd></div>
            <div><dt>定位来源</dt><dd>{{ photo.gpsSource === 'manual' ? '手动' : photo.gpsSource === 'exif' ? 'EXIF' : '无' }}</dd></div>
            <div><dt>图片类型</dt><dd>{{ imgKind === 'view' ? '2048px 展示图' : imgKind === 'thumb' ? '400px 缩略图' : '—' }}</dd></div>
            <div v-if="photo.hasBurnedWatermark"><dt>水印</dt><dd class="lb-warn">已烧录（发布将一并公开）</dd></div>
          </dl>
        </div>

        <div class="lb-block">
          <p v-if="annotations.length" class="lb-hint">批注 {{ annotations.length }} 处；点图上形状可删除，或点「撤销」撤回上一步。</p>
          <button class="lb-save" type="button" @click="onSave">{{ saved ? '✓ 已保存' : '保存批注与说明' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lb-mask { position: fixed; inset: 0; z-index: 3000; background: rgba(4, 7, 12, 0.9); display: flex; padding: 18px; }
.lb-stage { flex: 1; min-width: 0; min-height: 0; display: flex; gap: 14px; position: relative; }
.lb-close { position: absolute; top: -6px; right: -6px; z-index: 10; background: #151d2e; color: #e8eefc; border: 1px solid #22304a; border-radius: 50%; width: 32px; height: 32px; font-size: 18px; line-height: 1; }
.lb-img-wrap { flex: 1; min-width: 0; position: relative; display: flex; align-items: center; justify-content: center; background: #0a0d14; border: 1px solid #22304a; border-radius: 12px; overflow: hidden; }
.lb-img { max-width: 100%; max-height: 100%; object-fit: contain; }
.lb-img-ph { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #63718c; font-size: 14px; }
.lb-side { width: 300px; flex: none; overflow-y: auto; display: grid; align-content: start; gap: 12px; }
.lb-block { background: #151d2e; border: 1px solid #22304a; border-radius: 12px; padding: 12px; }
.lb-block h3 { margin: 0 0 10px; font-size: 12px; font-weight: 600; color: #93a2bf; letter-spacing: 0.02em; }
.lb-tools { display: flex; gap: 6px; flex-wrap: wrap; }
.lb-tool { background: #111725; border: 1px solid #22304a; color: #63718c; border-radius: 8px; padding: 5px 10px; font-size: 12.5px; }
.lb-tool.is-on { color: #4f9cf9; border-color: rgba(79,156,249,.45); background: rgba(79,156,249,.14); }
.lb-tool-undo:disabled { opacity: .4; cursor: default; }
.lb-colors { display: flex; gap: 6px; margin-top: 10px; }
.lb-color { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; }
.lb-color.is-on { border-color: #e8eefc; }
.lb-caption-input { width: 100%; background: #111725; border: 1px solid #22304a; color: #e8eefc; border-radius: 8px; padding: 8px 10px; font-size: 13px; font-family: inherit; resize: vertical; }
.lb-kv { margin: 0; display: grid; gap: 6px; }
.lb-kv > div { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; }
.lb-kv dt { color: #63718c; flex: none; }
.lb-kv dd { margin: 0; text-align: right; color: #93a2bf; overflow-wrap: anywhere; }
.lb-warn { color: #f2a93b; }
.lb-hint { margin: 0 0 8px; font-size: 12px; color: #63718c; line-height: 1.5; }
.lb-save { width: 100%; background: #4f9cf9; color: #04101f; border: none; border-radius: 9px; padding: 9px; font-weight: 700; font-size: 13px; }
@media (max-width: 860px) { .lb-stage { flex-direction: column; } .lb-side { width: 100%; flex-direction: row; flex-wrap: wrap; } .lb-side .lb-block { flex: 1; min-width: 200px; } }
</style>
