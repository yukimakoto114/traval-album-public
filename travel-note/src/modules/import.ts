/**
 * 照片导入流水线（PLAN 阶段 2 · P2-3）
 *
 * 逐张处理、单张失败不阻塞批次（需求 F-3.13）。
 * 去重三元组：大小 + 拍摄时间 + 尺寸（需求 F-3.14）。
 * 自动吸附阈值见需求 3.6：高精度 ≤800m 吸附，800m–2km 待确认，其它待归档。
 */
import type { LngLat, Photo, Poi } from '@/types'
import { parseExif } from './exif/index.ts'
import { makeDerivatives } from './thumbnail.ts'
import { distanceMeters, SNAP_RADIUS_M, CONFIRM_RADIUS_M, LOW_ACCURACY_SNAP_M } from './geo.ts'
import { savePhoto } from './db.ts'

/** 单张照片的处理结果分类 */
export type ImportStatus = 'archived' | 'pending' | 'unplaced' | 'failed' | 'duplicate'

export interface ImportItem {
  file: File
  status: ImportStatus
  photo?: Photo
  /** 吸附到的景点 */
  matchedPoi?: Poi
  /** 到最近景点的距离（米） */
  distance?: number
  /** 失败原因 / 说明 */
  reason?: string
}

export interface ImportProgress {
  total: number
  done: number
  current?: string
}

export interface ImportResult {
  archived: ImportItem[]
  pending: ImportItem[]
  unplaced: ImportItem[]
  duplicates: ImportItem[]
  failed: ImportItem[]
  /** 按天分组的照片数 */
  byDay: Map<string, number>
}

/** 生成去重键：大小 + 拍摄时间 + 尺寸 */
export function dedupeKey(input: { sizeBytes?: number; takenAt: number | null; w: number; h: number }): string {
  return [input.sizeBytes ?? 0, input.takenAt ?? 0, input.w + 'x' + input.h].join('|')
}

/** 日期分组键（本地时区 YYYY-MM-DD） */
export function dayKey(takenAt: number | null): string {
  if (takenAt == null) return 'unknown'
  const d = new Date(takenAt)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + m + '-' + day
}

/** 生成稳定 id */
export function makeId(prefix = 'photo'): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

/**
 * 根据 GPS 与景点列表决定归属（需求 3.6）
 *
 * 注意：低精度（CELLID）一律不自动吸附——基站定位误差可达数公里，
 * 自动吸附会把照片挂到错误景点，反而比不吸附更糟。
 */
export function decidePlacement(
  gps: LngLat | null,
  accuracy: 'high' | 'low' | 'none',
  pois: readonly Poi[],
): { status: ImportStatus; poi?: Poi; distance?: number; reason?: string } {
  if (!gps) return { status: 'unplaced', reason: '无 GPS 坐标' }

  let bestPoi: Poi | undefined
  let bestDist = Infinity
  for (const poi of pois) {
    const d = distanceMeters(gps, poi.pos)
    if (d < bestDist) {
      bestDist = d
      bestPoi = poi
    }
  }

  if (!bestPoi) return { status: 'unplaced', reason: '数据包中没有景点' }
  // 低精度（基站）图片：仅 ≤500m 才自动吸附，超过则待确认（需求 v6.1 反馈 42）
  if (accuracy === 'low') {
    if (bestDist <= LOW_ACCURACY_SNAP_M) return { status: 'archived', poi: bestPoi, distance: bestDist }
    return { status: 'pending', poi: bestPoi, distance: bestDist, reason: '基站定位（低精度），距离较远待确认' }
  }
  if (bestDist <= SNAP_RADIUS_M) return { status: 'archived', poi: bestPoi, distance: bestDist }
  if (bestDist <= CONFIRM_RADIUS_M) return { status: 'pending', poi: bestPoi, distance: bestDist, reason: '距离较远，待确认' }
  return { status: 'unplaced', poi: bestPoi, distance: bestDist, reason: '超出 2km，待归档' }
}

/** 读取 File 为 Uint8Array（只哨探前若干字节 + 全文，图片文件一次性读入） */
async function readBytes(file: File): Promise<Uint8Array> {
  const buf = await file.arrayBuffer()
  return new Uint8Array(buf)
}

/**
 * 导入一批文件
 *
 * @param files   用户选择的文件
 * @param pois    当前城市景点（用于自动吸附）
 * @param existing 已入库照片（用于去重）
 * @param onProgress 进度回调
 */
export async function importPhotos(
  files: File[],
  pois: readonly Poi[],
  existing: readonly Photo[],
  onProgress?: (p: ImportProgress) => void,
  tripId?: string,
): Promise<ImportResult> {
  const archived: ImportItem[] = []
  const pending: ImportItem[] = []
  const unplaced: ImportItem[] = []
  const duplicates: ImportItem[] = []
  const failed: ImportItem[] = []
  const byDay = new Map<string, number>()

  const seen = new Set(existing.map((p) => dedupeKey(p)))
  const total = files.length

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]
    onProgress?.({ total, done: i, current: file.name })

    try {
      const bytes = await readBytes(file)
      const parsed = parseExif(bytes)

      // 派生图：解码失败（如 HEIC 无解码器）归入失败清单，可重试
      const derived = await makeDerivatives(file)
      if (!derived) {
        failed.push({ file, status: 'failed', reason: '图片解码失败（可能是 HEIC，浏览器不支持）' })
        continue
      }

      const key = dedupeKey({ sizeBytes: file.size, takenAt: parsed.takenAt, w: derived.width, h: derived.height })
      if (seen.has(key)) {
        duplicates.push({ file, status: 'duplicate', reason: '与已导入照片重复（大小+时间+尺寸一致）' })
        continue
      }
      seen.add(key)

      const placement = decidePlacement(parsed.gps.value, parsed.gps.accuracy, pois)

      const id = makeId()
      const photo: Photo = {
        id,
        poiId: placement.poi?.id,
        tripId,
        takenAt: parsed.takenAt,
        takenAtSource: parsed.takenAtSource,
        gps: parsed.gps.value as LngLat | null,
        gpsSource: parsed.gps.value ? 'exif' : 'none',
        gpsAccuracy: parsed.gps.accuracy,
        exif: parsed.exif,
        blobKey: id,
        thumbKey: id + ':thumb',
        w: derived.width,
        h: derived.height,
        annotations: [],
        published: false,
        hasBurnedWatermark: parsed.hasBurnedWatermark,
        fileName: file.name,
        sizeBytes: file.size,
      }

      await savePhoto(photo, file, derived.thumb.blob, derived.view?.blob)

      const item: ImportItem = {
        file,
        status: placement.status,
        photo,
        matchedPoi: placement.poi,
        distance: placement.distance,
        reason: placement.reason,
      }

      if (placement.status === 'archived') archived.push(item)
      else if (placement.status === 'pending') pending.push(item)
      else unplaced.push(item)

      const day = dayKey(parsed.takenAt)
      byDay.set(day, (byDay.get(day) ?? 0) + 1)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      failed.push({ file, status: 'failed', reason })
    }
  }

  onProgress?.({ total, done: total })
  return { archived, pending, unplaced, duplicates, failed, byDay }
}
