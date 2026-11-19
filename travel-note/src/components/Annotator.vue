<script setup lang="ts">
/**
 * 图片批注层（PLAN 阶段 6 · P6-4）
 *
 * 批注坐标一律归一化到 0–1（需求 F-5.3）：
 * 无论图片在屏幕上显示成多大、窗口如何缩放，批注都相对图片本身，换窗口尺寸不错位。
 * 形状用 SVG 渲染（rect/circle/arrow 允许随容器拉伸），文字用 HTML 定位（避免被拉伸变形）。
 */
import { computed, ref } from 'vue'
import type { Annotation } from '@/types'

type Tool = 'rect' | 'circle' | 'arrow' | 'text' | null

const props = defineProps<{
  annotations: Annotation[]
  tool: Tool
  color: string
}>()

const emit = defineEmits<{
  (e: 'update', annotations: Annotation[]): void
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const draft = ref<Annotation | null>(null)
const textDraft = ref<{ x: number; y: number } | null>(null)
const textInput = ref('')

const shapes = computed(() => props.annotations.filter((a) => a.type !== 'text'))
const texts = computed(() => props.annotations.filter((a) => a.type === 'text'))

function toNorm(clientX: number, clientY: number): { x: number; y: number } {
  const el = containerRef.value
  if (!el) return { x: 0, y: 0 }
  const rect = el.getBoundingClientRect()
  return {
    x: Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width))),
    y: Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height))),
  }
}

function newId(): string {
  return 'ann-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function onPointerDown(e: PointerEvent): void {
  if (!props.tool) return
  const p = toNorm(e.clientX, e.clientY)
  if (props.tool === 'text') {
    textDraft.value = p
    textInput.value = ''
    return
  }
  draft.value = { id: 'draft', type: props.tool, x: p.x, y: p.y, w: 0, h: 0, color: props.color, createdAt: Date.now() }
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
}

function onPointerMove(e: PointerEvent): void {
  if (!draft.value) return
  const p = toNorm(e.clientX, e.clientY)
  draft.value = { ...draft.value, w: p.x - draft.value.x, h: p.y - draft.value.y }
}

function onPointerUp(): void {
  if (!draft.value) return
  const d = draft.value
  draft.value = null
  if (Math.abs(d.w) < 0.006 && Math.abs(d.h) < 0.006) return
  emit('update', [...props.annotations, { ...d, id: newId() }])
}

function commitText(): void {
  if (!textDraft.value) return
  const pos = textDraft.value
  textDraft.value = null
  const content = textInput.value.trim()
  if (!content) return
  emit('update', [
    ...props.annotations,
    { id: newId(), type: 'text', x: pos.x, y: pos.y, w: 0, h: 0, text: content, color: props.color, createdAt: Date.now() },
  ])
}

function removeAnnotation(id: string): void {
  emit('update', props.annotations.filter((a) => a.id !== id))
}

function rectBox(a: Annotation): { x: number; y: number; w: number; h: number } {
  return { x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h), w: Math.abs(a.w), h: Math.abs(a.h) }
}

function circleBox(a: Annotation): { cx: number; cy: number; rx: number; ry: number } {
  return { cx: a.x + a.w / 2, cy: a.y + a.h / 2, rx: Math.abs(a.w) / 2, ry: Math.abs(a.h) / 2 }
}
</script>

<template>
  <div
    ref="containerRef"
    class="annotator"
    :class="{ 'is-active': tool !== null }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <svg class="annotator-svg" viewBox="0 0 1 1" preserveAspectRatio="none">
      <template v-for="a in shapes" :key="a.id">
        <rect
          v-if="a.type === 'rect'"
          class="ann-shape"
          :x="rectBox(a).x"
          :y="rectBox(a).y"
          :width="rectBox(a).w"
          :height="rectBox(a).h"
          :stroke="a.color"
          @click.stop="removeAnnotation(a.id)"
        />
        <ellipse
          v-else-if="a.type === 'circle'"
          class="ann-shape"
          :cx="circleBox(a).cx"
          :cy="circleBox(a).cy"
          :rx="circleBox(a).rx"
          :ry="circleBox(a).ry"
          :stroke="a.color"
          @click.stop="removeAnnotation(a.id)"
        />
        <g v-else-if="a.type === 'arrow'" class="ann-shape" @click.stop="removeAnnotation(a.id)">
          <line :x1="a.x" :y1="a.y" :x2="a.x + a.w" :y2="a.y + a.h" :stroke="a.color" />
          <circle :cx="a.x + a.w" :cy="a.y + a.h" r="0.012" :fill="a.color" stroke="none" />
        </g>
      </template>

      <template v-if="draft">
        <rect
          v-if="draft.type === 'rect'"
          class="ann-shape ann-draft"
          :x="rectBox(draft).x"
          :y="rectBox(draft).y"
          :width="rectBox(draft).w"
          :height="rectBox(draft).h"
          :stroke="draft.color"
        />
        <ellipse
          v-else-if="draft.type === 'circle'"
          class="ann-shape ann-draft"
          :cx="circleBox(draft).cx"
          :cy="circleBox(draft).cy"
          :rx="circleBox(draft).rx"
          :ry="circleBox(draft).ry"
          :stroke="draft.color"
        />
        <line
          v-else-if="draft.type === 'arrow'"
          class="ann-shape ann-draft"
          :x1="draft.x"
          :y1="draft.y"
          :x2="draft.x + draft.w"
          :y2="draft.y + draft.h"
          :stroke="draft.color"
        />
      </template>
    </svg>

    <span
      v-for="a in texts"
      :key="a.id"
      class="ann-text"
      :style="{ left: a.x * 100 + '%', top: a.y * 100 + '%', color: a.color, borderColor: a.color }"
      @click.stop="removeAnnotation(a.id)"
    >{{ a.text }}</span>

    <div v-if="textDraft" class="ann-text-input" :style="{ left: textDraft.x * 100 + '%', top: textDraft.y * 100 + '%' }">
      <input v-model="textInput" type="text" placeholder="输入批注文字" @keyup.enter="commitText" @keyup.esc="textDraft = null" @click.stop />
      <button type="button" @click.stop="commitText">✓</button>
    </div>
  </div>
</template>

<style scoped>
.annotator { position: absolute; inset: 0; cursor: crosshair; overflow: hidden; }
.annotator-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.ann-shape { fill: none; stroke-width: 2; vector-effect: non-scaling-stroke; pointer-events: stroke; cursor: pointer; }
.ann-draft { stroke-dasharray: 4 3; }
.ann-text {
  position: absolute; transform: translate(-50%, -50%); font-size: 13px; font-weight: 700;
  padding: 1px 5px; border: 1px solid; border-radius: 4px; background: rgba(0, 0, 0, 0.55);
  cursor: pointer; white-space: nowrap; pointer-events: auto;
}
.ann-text-input { position: absolute; transform: translate(0, -50%); display: flex; gap: 4px; z-index: 5; }
.ann-text-input input { width: 160px; background: rgba(10, 13, 20, 0.9); border: 1px solid #4f9cf9; border-radius: 6px; color: #e8eefc; padding: 4px 8px; font-size: 13px; }
.ann-text-input button { background: #4f9cf9; color: #04101f; border: none; border-radius: 6px; padding: 0 10px; font-weight: 700; }
</style>
