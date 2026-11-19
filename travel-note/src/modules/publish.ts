/**
 * 发布器（PLAN 阶段 3 · P3-1 / P3-2）
 *
 * 隐私保护的核心机制：**重编码天然剥离 EXIF**。
 * 浏览器 canvas 重新编码 WebP 时不会携带任何元数据，
 * 因此 GPS、机型、拍摄参数在产物里根本不存在——这是结构保证，不是字段过滤。
 *
 * 产物结构（需求 4.3）：
 *   published/{publishId}/
 *   ├─ index.html
 *   ├─ assets/
 *   ├─ data/manifest.json   # 不含 GPS、不含机型
 *   ├─ data/pois.geojson    # 只含本次涉及的景点
 *   └─ photos/001_400.webp  001_1080.webp
 */
import type { Note, Photo, Poi, Trip } from '@/types'
import { getThumbBlob, getViewBlob } from './db.ts'

export interface PublishPhotoPayload {
  /** 产物内的文件名（不含扩展名），如 001 */
  name: string
  thumb: Blob
  view: Blob | null
  /** 仅用于排版，不含 GPS / 机型 */
  meta: {
    takenAt: number | null
    day: string
    poiId?: string
    caption?: string
    annotations?: Array<{ type: string; x: number; y: number; w: number; h: number; color: string; text?: string }>
    // 故意不含 gps / model / exif 字段
  }
}

export interface PublishManifest {
  version: 1
  publishId: string
  tripTitle: string
  cityId: string
  createdAt: string
  /** 旅行（全局）描述（需求 F-10.1，可空） */
  description?: string
  /** 封面图文件名（需求 F-14.1），默认第一张 */
  cover?: string
  /** 日期范围，用于封面展示 */
  dateRange: { start: string; end: string } | null
  photoCount: number
  noteCount: number
  days: Array<{ date: string; count: number; cover?: string }>
  /** 非致命问题（如个别照片缺缩略图被跳过），展示给用户 */
  warnings?: string[]
  photos: Array<{
    name: string
    takenAt: number | null
    day: string
    poiId?: string
    caption?: string
    annotations?: Array<{ type: string; x: number; y: number; w: number; h: number; color: string; text?: string }>
    w?: number
    h?: number
  }>
  pois: Array<{ id: string; name: string; category?: string; description?: string }>
}

export interface PublishPayload {
  tripTitle: string
  cityId: string
  photos: PublishPhotoPayload[]
  pois: Poi[]
  manifest: PublishManifest
}

/** 把 Blob 转 base64（不含 data: 前缀） */
async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** 生成三位序号文件名 */
export function photoName(index: number): string {
  return String(index + 1).padStart(3, '0')
}

/** 本地日期 → YYYY-MM-DD */
export function dateKey(takenAt: number | null): string {
  if (takenAt == null) return 'unknown'
  const d = new Date(takenAt)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + m + '-' + day
}

/**
 * 组装发布数据：从 IndexedDB 取派生图，生成 manifest。
 *
 * 注意这里只取 thumbs/views（已是重编码 WebP），**从不读原图**——
 * 原图含完整 EXIF，一旦流出去隐私就没了。
 */
export async function buildPublishPayload(
  photos: Photo[],
  allPois: Poi[],
  options: { tripTitle: string; cityId: string; trip?: Trip | null; notes?: Note[]; description?: string; coverName?: string },
): Promise<PublishPayload> {
  const selected = photos.slice().sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0))
  const payloadPhotos: PublishPhotoPayload[] = []

  const skipped: Array<{ name: string; reason: string }> = []

  for (let i = 0; i < selected.length; i += 1) {
    const photo = selected[i]
    const name = photoName(i)
    const thumb = await getThumbBlob(photo.thumbKey ?? photo.blobKey)
    if (!thumb) {
      // 缩略图缺失不能静默跳过：否则用户看到「发布成功 0 张」却不知道原因
      skipped.push({ name: photo.fileName ?? photo.id, reason: '缺少缩略图（可能未成功导入）' })
      continue
    }

    // ⚠️ view 只能取 2048px **派生图**，绝不能用原图。
    // 原图保留完整 EXIF（GPS、机型），一旦写进发布产物隐私就泄露了；
    // 派生图经 canvas 重编码，天然不含任何元数据。
    const view = (await getViewBlob(photo.blobKey)) ?? null

    payloadPhotos.push({
      name,
      thumb,
      view,
      meta: {
        takenAt: photo.takenAt,
        day: dateKey(photo.takenAt),
        poiId: photo.poiId,
        caption: photo.caption,
        annotations: photo.annotations?.map((a) => ({ type: a.type, x: a.x, y: a.y, w: a.w, h: a.h, color: a.color, text: a.text })),
      },
    })
  }

  // 封面图：coverName 传入的是照片 id，这里映射为发布产物里的文件名（需求 F-14.1）
  const idToName = new Map<string, string>()
  for (let i = 0; i < selected.length; i += 1) {
    idToName.set(selected[i].id, photoName(i))
  }
  const coverPublished = options.coverName ? idToName.get(options.coverName) : undefined

  const usedPoiIds = new Set(payloadPhotos.map((p) => p.meta.poiId).filter(Boolean) as string[])
  const pois = allPois.filter((p) => usedPoiIds.has(p.id))

  const dayMap = new Map<string, number>()
  for (const p of payloadPhotos) dayMap.set(p.meta.day, (dayMap.get(p.meta.day) ?? 0) + 1)
  const days = [...dayMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => {
      const cover = payloadPhotos.find((p) => p.meta.day === date)?.name
      return { date, count, cover }
    })

  const validDays = days.filter((d) => d.date !== 'unknown').map((d) => d.date)
  const dateRange = validDays.length
    ? { start: validDays[0], end: validDays[validDays.length - 1] }
    : null

  const manifest: PublishManifest = {
    version: 1,
    publishId: '',
    tripTitle: options.tripTitle,
    cityId: options.cityId,
    createdAt: new Date().toISOString(),
    description: options.description,
    cover: coverPublished ?? payloadPhotos[0]?.name,
    dateRange,
    photoCount: payloadPhotos.length,
    noteCount: options.notes?.length ?? 0,
    days,
    photos: payloadPhotos.map((p) => ({
      name: p.name,
      takenAt: p.meta.takenAt,
      day: p.meta.day,
      poiId: p.meta.poiId,
      caption: p.meta.caption,
      annotations: p.meta.annotations,
    })),
    pois: pois.map((p) => ({ id: p.id, name: p.name, category: p.category, description: p.description })),
  }

  if (skipped.length > 0) {
    manifest.warnings = skipped.map((s) => s.name + '：' + s.reason)
  }

  return { tripTitle: options.tripTitle, cityId: options.cityId, photos: payloadPhotos, pois, manifest }
}

/** 把 payload 里的 Blob 编码成可 POST 的 JSON */
export async function serializePayload(payload: PublishPayload): Promise<Record<string, unknown>> {
  const photos = []
  for (const p of payload.photos) {
    photos.push({
      name: p.name,
      meta: p.meta,
      thumb: { base64: await blobToBase64(p.thumb), type: p.thumb.type || 'image/webp' },
      view: p.view
        ? { base64: await blobToBase64(p.view), type: p.view.type || 'image/webp' }
        : null,
    })
  }
  return {
    tripTitle: payload.tripTitle,
    cityId: payload.cityId,
    pois: payload.pois,
    manifest: payload.manifest,
    photos,
  }
}

/** 调用后端发布接口 */
export interface PublishResponse {
  ok: boolean
  publishId: string
  url: string
  dir: string
  manifest: PublishManifest
  error?: string
}

export async function publishToServer(payload: PublishPayload): Promise<PublishResponse> {
  const body = await serializePayload(payload)
  const res = await fetch('/api/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = (await res.json()) as PublishResponse
  if (!res.ok || !json.ok) {
    throw new Error(json?.error ?? '发布失败：HTTP ' + res.status)
  }
  return json
}
