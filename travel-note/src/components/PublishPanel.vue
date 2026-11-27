<script setup lang="ts">
/**
 * 发布面板（PLAN 阶段 3 · P3-3）
 *
 * 逐张勾选（默认全选）→ 生成派生图 → POST 落盘 → 显示二维码与发布记录。
 * 二维码指向 **局域网地址** http://{IP}:{port}/p/{id}（需求 F-6.7）。
 */
import { computed, onMounted, ref } from 'vue'
import QRCode from 'qrcode'
import type { Annotation, LngLat, Photo, Poi } from '@/types'
import { listPhotos, getThumbBlob, assignPhotoToPoi, saveAnnotations, saveCaption } from '@/modules/db'
import { buildPublishPayload, publishToServer } from '@/modules/publish'
import { dayKey } from '@/modules/import'
import PhotoLightbox from './PhotoLightbox.vue'

const props = defineProps<{ pois: Poi[]; cityId: string }>()

interface PublishRecord {
  publishId: string
  tripTitle: string
  photoCount: number
  createdAt: string
  url: string
  /** 目录占用字节数，服务端返回 */
  sizeBytes?: number
}

function formatSize(bytes?: number): string {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

const photos = ref<Photo[]>([])
const selected = ref<Set<string>>(new Set())
const tripTitle = ref('我的南京之行')
const tripDescription = ref('')
const coverName = ref<string | null>(null)
const busy = ref(false)
const progressText = ref('')
const errorMessage = ref<string | null>(null)
const qrDataUrl = ref<string | null>(null)
const qrTarget = ref('')
const records = ref<PublishRecord[]>([])
const trashItems = ref<CleanupTarget[]>([])
const recordsTotalBytes = computed(() =>
  records.value.reduce((sum, r) => sum + (r.sizeBytes ?? 0), 0),
)
const cleaning = ref(false)
const recordQuery = ref('')
const checkedIds = ref<Set<string>>(new Set())
const copiedId = ref<string | null>(null)
/** 内嵌预览：不离开编辑界面即可看到发布效果 */
const previewRecord = ref<PublishRecord | null>(null)
const previewNonce = ref(0)

/**
 * 预览地址一律用**同源相对路径** /p/{id}
 *
 * 服务端返回的 url 可能是绝对地址（含 8787 端口）。
 * 若在 5173 的编辑界面里内嵌 8787 的 iframe，就是跨源——
 * 虽然能显示，但一旦将来加了 frame-ancestors 策略就会被拦。
 * 用相对路径则天然同源，dev/prod 都能直接用。
 */
function previewSrc(r: PublishRecord): string {
  return '/p/' + encodeURIComponent(r.publishId) + '/'
}

function openPreview(r: PublishRecord): void {
  previewRecord.value = r
  previewNonce.value += 1
}

function closePreview(): void {
  previewRecord.value = null
}

const filteredRecords = computed(() => {
  const q = recordQuery.value.trim().toLowerCase()
  if (!q) return records.value
  return records.value.filter(
    (r) => r.tripTitle.toLowerCase().includes(q) || r.publishId.toLowerCase().includes(q),
  )
})

function toggleChecked(id: string): void {
  const next = new Set(checkedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  checkedIds.value = next
}

/** 删除勾选的若干条（逐条走 DELETE 接口，失败不影响其他） */
async function cleanupSelected(): Promise<void> {
  if (checkedIds.value.size === 0 || cleaning.value) return
  cleaning.value = true
  errorMessage.value = null
  const ids = [...checkedIds.value]
  let ok = 0
  try {
    for (const id of ids) {
      const res = await fetch('/api/publishes/' + encodeURIComponent(id), { method: 'DELETE' })
      if (res.ok) ok += 1
    }
    checkedIds.value = new Set()
    await loadRecords()
    progressText.value = '已删除 ' + ok + ' 个发布'
    if (qrTarget.value && ids.some((id) => qrTarget.value.includes(id))) {
      qrTarget.value = ''
      qrDataUrl.value = null
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    cleaning.value = false
  }
}

/** 复制单条链接（同样要兼容 HTTP 非安全上下文） */
async function copyRecordLink(publishId: string): Promise<void> {
  const host = window.location.hostname
  const port = window.location.port || '8787'
  const text = 'http://' + host + ':' + port + '/p/' + publishId
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    copiedId.value = publishId
    window.setTimeout(() => {
      if (copiedId.value === publishId) copiedId.value = null
    }, 1600)
  } catch {
    errorMessage.value = '复制失败，请点「打开」后复制地址栏'
  }
}

interface CleanupTarget {
  publishId: string
  title: string
  sizeBytes: number
}

/** 待确认的清理动作（破坏性操作必须先预览） */
const pendingCleanup = ref<{ keep: number; targets: CleanupTarget[]; freedBytes: number } | null>(null)

/** 第一步：dryRun 预检，把「会删哪些」摆给用户看 */
async function cleanupKeepLatest(keep: number): Promise<void> {
  if (cleaning.value) return
  cleaning.value = true
  errorMessage.value = null
  try {
    const res = await fetch('/api/publishes/cleanup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keepLatest: keep, dryRun: true }),
    })
    const json = (await res.json()) as {
      ok: boolean
      wouldRemove?: CleanupTarget[]
      freedBytes?: number
      error?: string
    }
    if (!json.ok) throw new Error(json.error ?? '预检失败')
    const targets = json.wouldRemove ?? []
    if (targets.length === 0) {
      progressText.value = '没有需要清理的旧版本'
      return
    }
    pendingCleanup.value = { keep, targets, freedBytes: json.freedBytes ?? 0 }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    cleaning.value = false
  }
}

/** 第二步：用户确认后才真正执行 */
async function confirmCleanup(): Promise<void> {
  const p = pendingCleanup.value
  if (!p || cleaning.value) return
  cleaning.value = true
  try {
    const res = await fetch('/api/publishes/cleanup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keepLatest: p.keep }),
    })
    const json = (await res.json()) as { ok: boolean; removed: string[]; freedBytes: number }
    if (!json.ok) throw new Error('清理失败')
    await loadRecords()
    progressText.value =
      '已把 ' + json.removed.length + ' 个旧版本移到回收站（可恢复），释放 ' + formatSize(json.freedBytes)
    if (qrTarget.value && json.removed.some((id) => qrTarget.value.includes(id))) {
      qrTarget.value = ''
      qrDataUrl.value = null
    }
    pendingCleanup.value = null
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    cleaning.value = false
  }
}
const thumbUrls = ref<Map<string, string>>(new Map())
const assigning = ref<string | null>(null)
const assignNotice = ref<string | null>(null)
/** 从发布面板打开的照片编辑（批注 + 说明），编辑入口放在发布流程内 */
const editPhoto = ref<Photo | null>(null)

/** 保存照片批注 + 说明，然后刷新缩略图列表，发布时即同步到产物 */
async function onEditPhotoSave(annotations: Annotation[], caption: string): Promise<void> {
  if (!editPhoto.value) return
  await saveAnnotations(editPhoto.value.id, annotations)
  await saveCaption(editPhoto.value.id, caption)
  editPhoto.value = null
  await loadPhotos()
}
const publishWarnings = ref<string[]>([])
let copiedTimer: number | undefined

/** 当前选中的照片里，有多少还没有归属景点 —— 没归属就不会出现在展示端地图上 */
const unassignedCount = computed(
  () => photos.value.filter((p) => selected.value.has(p.id) && !p.poiId).length,
)

/** 手动把某张照片归到景点（两张样张都靠这个落图） */
async function assign(photoId: string, poiId: string): Promise<void> {
  assigning.value = photoId
  assignNotice.value = null
  try {
    await assignPhotoToPoi(photoId, poiId || null)
    await loadPhotos()
    const poi = props.pois.find((p) => p.id === poiId)
    assignNotice.value = poiId ? '已归到「' + poi?.name + '」' : '已清除归属'
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  } finally {
    assigning.value = null
  }
}

const selectedCount = computed(() => selected.value.size)
const allSelected = computed(() => photos.value.length > 0 && selected.value.size === photos.value.length)

async function loadPhotos(): Promise<void> {
  photos.value = await listPhotos()
  selected.value = new Set(photos.value.map((p) => p.id))
  // 生成缩略图预览 URL（只在内存里，用完不回收会泄漏，故只对前 60 张生成）
  const map = new Map<string, string>()
  for (const p of photos.value.slice(0, 60)) {
    const blob = await getThumbBlob(p.thumbKey ?? p.blobKey)
    if (blob) map.set(p.id, URL.createObjectURL(blob))
  }
  thumbUrls.value = map
}

async function loadRecords(): Promise<void> {
  try {
    const res = await fetch('/api/publishes')
    const json = (await res.json()) as { ok: boolean; items: PublishRecord[] }
    records.value = json.items ?? []
  } catch {
    records.value = []
  }
  try {
    const res = await fetch('/api/trash')
    const json = (await res.json()) as { ok: boolean; items: CleanupTarget[] }
    trashItems.value = json.items ?? []
  } catch {
    trashItems.value = []
  }
}

/** 从回收站恢复 */
async function restoreFromTrash(publishId: string): Promise<void> {
  try {
    await fetch('/api/trash/' + encodeURIComponent(publishId), { method: 'POST' })
    await loadRecords()
    progressText.value = '已从回收站恢复：' + publishId
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  }
}

/** 清空回收站（真正释放磁盘） */
async function purgeTrash(): Promise<void> {
  if (!window.confirm('清空回收站将永久删除其中的发布产物，无法恢复。确定继续？')) return
  try {
    const res = await fetch('/api/trash', { method: 'DELETE' })
    const json = (await res.json()) as { ok: boolean; freedBytes: number }
    await loadRecords()
    progressText.value = '回收站已清空，释放 ' + formatSize(json.freedBytes)
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  }
}

function toggle(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

function toggleAll(): void {
  selected.value = allSelected.value ? new Set() : new Set(photos.value.map((p) => p.id))
}

/** 发布阶段：idle → preparing → uploading → qr → done / error */
type PublishStage = 'idle' | 'preparing' | 'uploading' | 'qr' | 'done' | 'error'
const stage = ref<PublishStage>('idle')

const stageLabel = computed(() => {
  switch (stage.value) {
    case 'preparing': return '正在生成派生图…'
    case 'uploading': return '正在上传并写入磁盘…'
    case 'qr': return '正在生成二维码…'
    case 'done': return '发布完成'
    case 'error': return '发布失败'
    default: return ''
  }
})

const canPublish = computed(() => selectedCount.value > 0 && !busy.value)

/** 步骤顺序，用于高亮当前所处阶段 */
const STAGE_ORDER: PublishStage[] = ['preparing', 'uploading', 'qr', 'done']

function stepClass(step: PublishStage): string {
  const current = STAGE_ORDER.indexOf(stage.value)
  const mine = STAGE_ORDER.indexOf(step)
  if (current < 0) return ''
  if (mine < current) return 'is-done'
  if (mine === current) return 'is-active'
  return ''
}

async function doPublish(): Promise<void> {
  if (selected.value.size === 0) {
    errorMessage.value = '请至少选择一张照片再发布'
    stage.value = 'error'
    return
  }
  if (busy.value) return

  busy.value = true
  errorMessage.value = null
  qrDataUrl.value = null
  qrTarget.value = ''
  publishWarnings.value = []

  const chosen = photos.value.filter((p) => selected.value.has(p.id))
  let currentStep = '准备'

  try {
    currentStep = '生成派生图'
    stage.value = 'preparing'
    progressText.value = '正在从 IndexedDB 读取缩略图与展示图（已重编码，不含 EXIF）…'
    const payload = await buildPublishPayload(chosen, props.pois, {
      tripTitle: tripTitle.value.trim() || '未命名旅行',
      cityId: props.cityId,
      description: tripDescription.value.trim() || undefined,
      coverName: coverName.value ?? undefined,
    })

    if (payload.manifest.photoCount === 0) {
      throw new Error('没有可发布的照片：缩略图读取失败，请重新导入照片')
    }
    publishWarnings.value = payload.manifest.warnings ?? []

    currentStep = '写入磁盘'
    stage.value = 'uploading'
    // 真实体积：thumb + view 派生图字节之和（不压缩原图，展示图本就按 2048px 派生）
    let realBytes = 0
    for (const p of payload.photos) {
      realBytes += p.thumb.size + (p.view?.size ?? 0)
    }
    const sizeMb = (realBytes / 1024 / 1024).toFixed(1)
    progressText.value = '正在上传 ' + payload.manifest.photoCount + ' 张照片（约 ' + sizeMb + ' MB，派生图不压缩原图）…'
    const result = await publishToServer(payload)

    currentStep = '生成二维码'
    stage.value = 'qr'
    progressText.value = '正在生成局域网二维码…'

    // 二维码指向局域网地址，而不是 localhost（需求 F-6.7）
    let host = window.location.hostname
    let port = window.location.port || '5173'
    try {
      const lanRes = await fetch('/api/lan')
      if (lanRes.ok) {
        const lan = (await lanRes.json()) as { primary: string | null; port: number }
        if (lan.primary) host = lan.primary
        if (!window.location.port) port = String(lan.port ?? port)
      }
    } catch {
      // 拿不到局域网信息就退回当前 host，不让发布因为二维码失败而前功尽弃
    }
    const target = 'http://' + host + ':' + port + '/p/' + result.publishId

    qrTarget.value = target
    qrDataUrl.value = await QRCode.toDataURL(target, {
      width: 300,
      margin: 1,
      errorCorrectionLevel: 'M',
    })

    stage.value = 'done'
    progressText.value =
      '发布完成：' + payload.manifest.photoCount + ' 张照片 · ' + (payload.manifest.days?.length ?? 0) + ' 天'
    await loadRecords()
  } catch (err) {
    stage.value = 'error'
    const raw = err instanceof Error ? err.message : String(err)
    // 把失败发生在哪一步带上，避免只看到一句笼统的报错
    errorMessage.value = '【' + currentStep + '失败】' + raw
    progressText.value = ''
  } finally {
    busy.value = false
  }
}

async function removeRecord(publishId: string): Promise<void> {
  try {
    await fetch('/api/publishes/' + publishId, { method: 'DELETE' })
    await loadRecords()
    if (qrTarget.value.includes(publishId)) {
      qrTarget.value = ''
      qrDataUrl.value = null
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err)
  }
}

/**
 * 复制链接（多级降级）
 *
 * ⚠️ 关键约束：局域网访问 http://192.168.x.x 不是**安全上下文**，
 * 浏览器根本不存在 navigator.clipboard（需求 4.4 约束二）。
 * 所以只写 clipboard.writeText 在手机上必然静默失败——
 * 必须退回 execCommand，再退回「选中文本让用户手动复制」。
 */
const copyState = ref<'idle' | 'ok' | 'manual'>('idle')
const linkInput = ref<HTMLInputElement | null>(null)

async function copyLink(): Promise<void> {
  const text = qrTarget.value

  // 1) 现代 Clipboard API（仅安全上下文可用）
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      showCopied('ok')
      return
    }
  } catch {
    // 继续降级
  }

  // 2) 老式 execCommand（HTTP 下仍可用）
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    if (ok) {
      showCopied('ok')
      return
    }
  } catch {
    // 继续降级
  }

  // 3) 都不行：选中输入框内容，提示用户长按复制
  showCopied('manual')
  requestAnimationFrame(() => {
    linkInput.value?.focus()
    linkInput.value?.select()
  })
}

function showCopied(kind: 'ok' | 'manual'): void {
  copyState.value = kind
  window.clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copyState.value = 'idle'
  }, kind === 'ok' ? 1800 : 6000)
}

function shortCoord(gps: LngLat | null): string {
  if (!gps) return '无 GPS'
  return gps.lng.toFixed(4) + ',' + gps.lat.toFixed(4)
}

onMounted(() => {
  void loadPhotos()
  void loadRecords()
})
</script>

<template>
  <section class="card">
    <div class="card-head">
      <h2>发布</h2>
      <span class="tag">{{ selectedCount }} / {{ photos.length }} 已选</span>
    </div>

    <p v-if="photos.length === 0" class="muted small">还没有照片，先在下方导入。</p>

    <template v-else>
      <label class="title-row">
        <span class="muted small">标题</span>
        <input v-model="tripTitle" type="text" placeholder="旅行标题" />
      </label>

      <label class="title-row">
        <span class="muted small">描述</span>
        <input v-model="tripDescription" type="text" placeholder="一句旅行说明（可空，发布后大图/封面可见）" />
      </label>

      <div class="cover-row">
        <span class="muted small">封面</span>
        <select v-model="coverName" class="cover-select">
          <option :value="null">默认（第一张）</option>
          <option v-for="p in photos" :key="p.id" :value="p.id">{{ p.fileName ?? p.id.slice(0, 8) }}</option>
        </select>
      </div>

      <div class="sel-head">
        <button class="btn btn-sm" type="button" @click="toggleAll">
          {{ allSelected ? '取消全选' : '全选' }}
        </button>
        <span class="muted small">发布产物不含 GPS 与机型</span>
      </div>

      <div class="thumbs">
        <button
          v-for="p in photos"
          :key="p.id"
          type="button"
          class="thumb"
          :class="{ 'is-on': selected.has(p.id) }"
          :title="p.fileName + ' · ' + shortCoord(p.gps) + ' · ' + (p.gpsAccuracy || 'none')"
          @click="toggle(p.id)"
        >
          <img v-if="thumbUrls.get(p.id)" :src="thumbUrls.get(p.id)" alt="" loading="lazy" />
          <span v-else class="thumb-ph" />
          <span class="thumb-day">{{ dayKey(p.takenAt) }}</span>
          <span v-if="!p.gps" class="thumb-flag">无定位</span>
          <span v-if="p.gpsAccuracy === 'low'" class="thumb-flag warn">低精度</span>
        </button>
      </div>

      <p v-if="unassignedCount > 0" class="assign-warn">
        有 {{ unassignedCount }} 张未归属景点，展示端地图上不会出现它们。
        在缩略图下方选择景点即可落图。
      </p>

      <details v-if="photos.length" class="assign-box">
        <summary>设置照片归属景点（{{ photos.filter((p) => p.poiId).length }} / {{ photos.length }} 已归属）</summary>
        <div class="assign-list">
          <div v-for="p in photos" :key="p.id" class="assign-row">
            <img v-if="thumbUrls.get(p.id)" :src="thumbUrls.get(p.id)" alt="" class="assign-thumb" />
            <span v-else class="assign-thumb assign-thumb-ph" />
            <span class="assign-name">{{ p.fileName ?? p.id.slice(0, 8) }}</span>
            <select
              :value="p.poiId ?? ''"
              :disabled="assigning === p.id"
              @change="assign(p.id, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">（未归属）</option>
              <option v-for="poi in props.pois" :key="poi.id" :value="poi.id">{{ poi.name }}</option>
            </select>
            <button class="btn btn-sm edit-photo-btn" type="button" @click="editPhoto = p">✎ 编辑</button>
          </div>
        </div>
        <p v-if="assignNotice" class="muted small">{{ assignNotice }}</p>
      </details>

      <div class="actions">
        <button
          class="btn btn-primary"
          :class="{ 'is-busy': busy, 'is-done': stage === 'done' }"
          type="button"
          :disabled="!canPublish"
          @click="doPublish"
        >
          <span v-if="busy" class="spinner" aria-hidden="true"></span>
          <template v-if="busy">{{ stageLabel }}</template>
          <template v-else-if="stage === 'done'">✓ 发布成功（可再次发布）</template>
          <template v-else-if="selectedCount === 0">请先选择照片</template>
          <template v-else>发布并生成二维码（{{ selectedCount }} 张）</template>
        </button>
      </div>

      <!-- 分步进度：让用户看到卡在哪一步，而不是一个转圈的按钮 -->
      <ol v-if="busy || stage === 'done'" class="steps">
        <li :class="stepClass('preparing')">生成派生图</li>
        <li :class="stepClass('uploading')">写入磁盘</li>
        <li :class="stepClass('qr')">生成二维码</li>
        <li :class="stepClass('done')">完成</li>
      </ol>

      <p v-if="progressText" class="muted small">{{ progressText }}</p>
      <p v-if="errorMessage" class="err small">{{ errorMessage }}</p>

      <div v-if="qrDataUrl" class="qr-block">
        <img :src="qrDataUrl" alt="发布二维码" width="150" height="150" />
        <div class="qr-info">
          <p class="muted small">手机扫码查看</p>
          <input
            ref="linkInput"
            class="mono small url-input"
            :value="qrTarget"
            readonly
            @focus="($event.target as HTMLInputElement).select()"
          />
          <button
            class="btn btn-sm copy-btn"
            :class="{ 'is-ok': copyState === 'ok' }"
            type="button"
            @click="copyLink"
          >
            <template v-if="copyState === 'ok'">✓ 已复制</template>
            <template v-else-if="copyState === 'manual'">请长按上方链接复制</template>
            <template v-else>复制链接</template>
          </button>
          <p v-if="copyState === 'manual'" class="muted small copy-hint">
            局域网地址不是 HTTPS，浏览器禁用了自动复制。已选中链接，长按即可复制。
          </p>
        </div>
      </div>
    </template>

  </section>

  <!-- 发布管理：独立成卡，不折叠，随时可看到所有链接与占用 -->
  <section class="card manage-card">
    <div class="card-head">
      <h2>发布链接管理</h2>
      <span class="tag" :class="recordsTotalBytes > 50 * 1024 * 1024 ? 'tag-warn' : 'tag-ok'">
        {{ records.length }} 个 · {{ formatSize(recordsTotalBytes) }}
      </span>
    </div>

    <p v-if="records.length === 0" class="muted small">还没有发布记录。发布一次后会在这里出现。</p>

    <template v-else>
      <p class="muted small manage-tip">
        每次发布都会在磁盘上新建一份静态目录（含照片副本）。
        同一趟旅行多次发布会重复占用空间，建议定期清理旧版本。
      </p>

      <div class="manage-bar">
        <button class="btn btn-sm" type="button" :disabled="cleaning" @click="cleanupKeepLatest(1)">
          {{ cleaning ? '清理中…' : '每个标题留最新 1 个' }}
        </button>
        <button class="btn btn-sm" type="button" :disabled="cleaning" @click="cleanupKeepLatest(3)">
          保留最新 3 个
        </button>
        <button
          v-if="checkedIds.size > 0"
          class="btn btn-sm btn-danger"
          type="button"
          :disabled="cleaning"
          @click="cleanupSelected"
        >
          删除选中（{{ checkedIds.size }}）
        </button>
      </div>

      <input v-model="recordQuery" class="rec-search" type="search" placeholder="按标题筛选…" />

      <ul class="rec-list">
        <li v-for="r in filteredRecords" :key="r.publishId">
          <input
            type="checkbox"
            :checked="checkedIds.has(r.publishId)"
            @change="toggleChecked(r.publishId)"
          />
          <div class="rec-main">
            <div class="rec-line1">
              <span class="rec-title">{{ r.tripTitle }}</span>
              <span class="rec-size" :class="{ 'is-heavy': (r.sizeBytes ?? 0) > 5 * 1024 * 1024 }">
                {{ formatSize(r.sizeBytes) }}
              </span>
            </div>
            <div class="rec-line2 muted small">
              {{ r.photoCount }} 张 · {{ new Date(r.createdAt).toLocaleString('zh-CN') }}
            </div>
            <code class="rec-url">/p/{{ r.publishId }}</code>
          </div>
          <div class="rec-actions">
            <button class="rec-preview" type="button" @click="openPreview(r)">预览</button>
            <a :href="previewSrc(r)" target="_blank" class="rec-link">新窗口</a>
            <button class="rec-copy" type="button" @click="copyRecordLink(r.publishId)">
              {{ copiedId === r.publishId ? '已复制' : '复制' }}
            </button>
            <button class="link-danger" type="button" @click="removeRecord(r.publishId)">删除</button>
          </div>
        </li>
      </ul>
      <p v-if="filteredRecords.length === 0" class="muted small">没有匹配的记录。</p>

      <!-- 清理确认：破坏性操作先看清单再执行 -->
      <div v-if="pendingCleanup" class="confirm-box">
        <p class="small">
          将把 <strong>{{ pendingCleanup.targets.length }}</strong> 个旧版本移到回收站，
          释放约 {{ formatSize(pendingCleanup.freedBytes) }}（可恢复）。
        </p>
        <ul class="confirm-list">
          <li v-for="t in pendingCleanup.targets" :key="t.publishId">
            <span class="small">{{ t.title }}</span>
            <span class="muted small"> · {{ formatSize(t.sizeBytes) }} · {{ t.publishId }}</span>
          </li>
        </ul>
        <div class="manage-bar">
          <button class="btn btn-sm btn-danger" type="button" :disabled="cleaning" @click="confirmCleanup">
            {{ cleaning ? '处理中…' : '确认移到回收站' }}
          </button>
          <button class="btn btn-sm" type="button" @click="pendingCleanup = null">取消</button>
        </div>
      </div>

      <!-- 回收站 -->
      <details v-if="trashItems.length" class="trash-box">
        <summary>回收站（{{ trashItems.length }} 个，可恢复）</summary>
        <ul class="rec-list">
          <li v-for="t in trashItems" :key="t.publishId">
            <div class="rec-main">
              <div class="rec-line1">
                <span class="rec-title">{{ t.title }}</span>
                <span class="rec-size">{{ formatSize(t.sizeBytes) }}</span>
              </div>
              <code class="rec-url">{{ t.publishId }}</code>
            </div>
            <div class="rec-actions">
              <button class="rec-preview" type="button" @click="restoreFromTrash(t.publishId)">恢复</button>
            </div>
          </li>
        </ul>
        <button class="btn btn-sm btn-danger" type="button" @click="purgeTrash">清空回收站</button>
      </details>
    </template>
  </section>

  <!-- 照片编辑（批注 + 说明）：入口放在发布面板内，编辑后可立即发布同步到产物 -->
  <PhotoLightbox
    v-if="editPhoto"
    :photo="editPhoto"
    @close="editPhoto = null"
    @save="onEditPhotoSave"
  />

  <!-- 内嵌预览：用 iframe 直接渲染发布产物，方便调试时反复对比 -->
  <Teleport to="body">
    <div v-if="previewRecord" class="preview-mask" @click.self="closePreview">
      <div class="preview-panel">
        <header class="preview-head">
          <div class="preview-title">
            <strong>{{ previewRecord.tripTitle }}</strong>
            <code>{{ previewRecord.publishId }}</code>
          </div>
          <div class="preview-actions">
            <button type="button" class="btn btn-sm" @click="previewNonce += 1">重新加载</button>
            <a :href="previewSrc(previewRecord)" target="_blank" class="btn btn-sm">新窗口打开</a>
            <button type="button" class="preview-close" @click="closePreview" aria-label="关闭">×</button>
          </div>
        </header>
        <div class="preview-body">
          <iframe
            :key="previewRecord.publishId + '-' + previewNonce"
            :src="previewSrc(previewRecord)"
            class="preview-frame"
            title="发布预览"
          />
          <aside class="preview-side">
            <p class="preview-side-title">移动端预览</p>
            <iframe
              :key="'m-' + previewRecord.publishId + '-' + previewNonce"
              :src="previewSrc(previewRecord)"
              class="preview-phone"
              title="手机预览"
            />
          </aside>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-dim); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; color: var(--accent); background: var(--accent-soft); }
.title-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.title-row input { flex: 1; min-width: 0; background: var(--bg-soft); border: 1px solid var(--card-border); border-radius: 8px; color: var(--text); padding: 5px 9px; font-size: 13px; }
.sel-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(58px, 1fr)); gap: 5px; max-height: 220px; overflow-y: auto; }
.thumb { position: relative; aspect-ratio: 1; border-radius: 7px; overflow: hidden; border: 2px solid transparent; padding: 0; background: var(--bg-soft); cursor: pointer; opacity: .45; transition: .12s; }
.thumb.is-on { border-color: var(--accent); opacity: 1; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb-ph { display: block; width: 100%; height: 100%; background: var(--card-border); }
.thumb-day { position: absolute; left: 2px; bottom: 2px; font-size: 8px; color: #fff; text-shadow: 0 1px 2px #000; }
.thumb-flag { position: absolute; right: 2px; top: 2px; font-size: 8px; background: rgba(0,0,0,.6); color: #fff; padding: 0 3px; border-radius: 3px; }
.thumb-flag.warn { background: rgba(242,169,59,.9); color: #222; }
.actions { margin-top: 12px; }
.btn { background: var(--accent-soft); border: 1px solid rgba(79,156,249,.35); color: var(--accent); border-radius: 9px; padding: 6px 12px; font-size: 13px; }
.btn-sm { padding: 3px 9px; font-size: 12px; }
.btn-primary { width: 100%; padding: 9px; font-weight: 600; background: var(--accent); color: #04101f; border: none; }
.btn:disabled { opacity: .55; cursor: default; }
.btn-primary { display: flex; align-items: center; justify-content: center; gap: 8px; transition: background .15s ease, transform .1s ease; }
.btn-primary:not(:disabled):active { transform: scale(.985); }
.btn-primary.is-done { background: var(--ok); }

/* 按钮内旋转指示器 */
.spinner {
  width: 13px;
  height: 13px;
  border: 2px solid rgba(4, 16, 31, .3);
  border-top-color: #04101f;
  border-radius: 50%;
  animation: spin .7s linear infinite;
  flex: none;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* 分步进度 */
.steps { list-style: none; counter-reset: step; display: flex; gap: 6px; margin: 10px 0 0; padding: 0; }
.steps li {
  flex: 1;
  font-size: 11px;
  text-align: center;
  color: var(--text-faint);
  padding: 4px 2px;
  border-radius: 6px;
  background: var(--bg-soft);
  border: 1px solid var(--card-border);
  transition: .2s ease;
}
.steps li.is-active { color: var(--accent); border-color: rgba(79,156,249,.45); background: var(--accent-soft); }
.steps li.is-done { color: var(--ok); border-color: rgba(53,196,139,.35); background: var(--ok-soft); }
.qr-block { display: flex; gap: 12px; align-items: center; margin-top: 12px; padding: 10px; background: var(--bg-soft); border: 1px solid var(--card-border); border-radius: 10px; }
.qr-block img { border-radius: 8px; background: #fff; padding: 4px; flex: none; }
.qr-info { min-width: 0; }
.qr-info p { margin: 0 0 6px; }
.url-input {
  width: 100%;
  background: var(--bg);
  border: 1px solid var(--card-border);
  border-radius: 7px;
  color: var(--text);
  padding: 5px 8px;
  margin-bottom: 8px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.url-input:focus { outline: 1px solid var(--accent); }
.copy-btn { transition: background .15s ease, color .15s ease; }
.copy-btn.is-ok { background: var(--ok-soft); border-color: rgba(53,196,139,.4); color: var(--ok); }
.copy-hint { margin-top: 6px; line-height: 1.5; }
.manage-card { margin-top: 12px; }
.tag-warn { color: var(--warn); background: var(--warn-soft); border: 1px solid rgba(242,169,59,.35); }
.rec-search {
  width: 100%;
  background: var(--bg-soft);
  border: 1px solid var(--card-border);
  border-radius: 8px;
  color: var(--text);
  padding: 5px 9px;
  font-size: 12.5px;
  margin-bottom: 8px;
}
.rec-search:focus { outline: 1px solid var(--accent); }
.rec-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; max-height: 320px; overflow-y: auto; }
.rec-list li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 8px;
  background: var(--bg-soft);
  border: 1px solid var(--card-border);
  border-radius: 9px;
}
.rec-list input[type='checkbox'] { margin-top: 3px; flex: none; accent-color: var(--accent); }
.rec-main { flex: 1; min-width: 0; }
.rec-line1 { display: flex; align-items: baseline; gap: 8px; }
.rec-title { font-size: 12.5px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rec-size { font-size: 11px; color: var(--text-faint); flex: none; }
.rec-size.is-heavy { color: var(--warn); }
.rec-line2 { margin-top: 1px; }
.rec-url { display: block; margin-top: 2px; font-size: 10.5px; color: var(--text-faint); overflow-wrap: anywhere; }
.rec-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; flex: none; }
.rec-link, .rec-copy, .rec-preview { font-size: 11.5px; color: var(--accent); background: none; border: none; padding: 0; }
.rec-preview { color: var(--ok); font-weight: 600; }

/* 内嵌预览：整屏遮罩 + 桌面/手机双视口 */
.preview-mask {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: rgba(4, 7, 12, 0.86);
  backdrop-filter: blur(6px);
  display: flex;
  padding: 18px;
}
.preview-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--bg);
  border: 1px solid var(--card-border);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
}
.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--card-border);
  background: var(--bg-soft);
  flex: none;
}
.preview-title { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.preview-title strong { font-size: 13.5px; }
.preview-title code { font-size: 11px; color: var(--text-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.preview-close { background: none; border: none; color: var(--text-dim); font-size: 22px; line-height: 1; padding: 0 4px; }
.preview-body { flex: 1; min-height: 0; display: flex; }
.preview-frame { flex: 1; min-width: 0; border: none; background: #0b0d12; }
.preview-side {
  width: 320px;
  flex: none;
  border-left: 1px solid var(--card-border);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--bg-soft);
}
.preview-side-title { margin: 0; font-size: 11px; color: var(--text-faint); text-align: center; }
.preview-phone {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: 1px solid var(--card-border);
  border-radius: 12px;
  background: #0b0d12;
}

@media (max-width: 1100px) {
  .preview-side { display: none; }
}
.rec-copy { color: var(--text-dim); }
.btn-danger { color: var(--danger); border-color: rgba(244,102,126,.4); background: var(--danger-soft); }
.records { margin-top: 12px; font-size: 12.5px; }
.records summary { cursor: pointer; color: var(--accent); }
.records ul { list-style: none; padding: 0; margin: 6px 0 0; display: grid; gap: 5px; }
.records li { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 3px 0; border-bottom: 1px dashed rgba(34,48,74,.7); }
.records li:last-child { border-bottom: none; }
.rec-title { font-size: 12.5px; color: var(--text); }
.rec-time { color: var(--text-faint); }
.manage-bar { display: flex; gap: 6px; margin: 8px 0 6px; flex-wrap: wrap; }
.confirm-box { margin-top: 10px; padding: 10px; border-radius: 10px; background: var(--danger-soft); border: 1px solid rgba(244,102,126,.4); display: grid; gap: 8px; }
.confirm-box p { margin: 0; line-height: 1.5; }
.confirm-list { list-style: none; margin: 0; padding: 0; max-height: 140px; overflow-y: auto; display: grid; gap: 3px; }
.trash-box { margin-top: 12px; font-size: 12.5px; }
.trash-box summary { cursor: pointer; color: var(--warn); }
.trash-box .rec-list { max-height: 200px; margin-top: 8px; }
.trash-box > .btn { margin-top: 8px; }
.manage-tip { margin: 0 0 8px; line-height: 1.5; }
.link-danger { background: none; border: none; color: var(--danger); font-size: 12px; padding: 0; text-decoration: underline; }
.err { color: var(--danger); margin-top: 8px; }
.assign-warn { margin: 10px 0 0; font-size: 12px; color: var(--warn); background: var(--warn-soft); border: 1px solid rgba(242,169,59,.3); border-radius: 8px; padding: 7px 9px; }
.assign-box { margin-top: 10px; font-size: 12.5px; }
.assign-box summary { cursor: pointer; color: var(--accent); }
.assign-list { display: grid; gap: 6px; margin-top: 8px; max-height: 200px; overflow-y: auto; }
.assign-row { display: flex; align-items: center; gap: 8px; }
.assign-thumb { width: 30px; height: 30px; border-radius: 5px; object-fit: cover; flex: none; background: var(--bg-soft); }
.assign-thumb-ph { display: block; }
.assign-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-dim); font-size: 11.5px; }
.assign-row select { background: var(--bg-soft); color: var(--text); border: 1px solid var(--card-border); border-radius: 7px; padding: 3px 6px; font-size: 12px; max-width: 130px; }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>
