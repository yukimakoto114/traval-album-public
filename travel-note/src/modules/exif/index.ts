/**
 * EXIF 解析入口（PLAN 阶段 2 · P2-1）
 *
 * 完整复现 exif_check.py 的解析流程与七条规则。
 * 输入原始字节，输出可直接落库的照片元数据。
 */
import type { GpsAccuracy, PhotoExif, TakenAtSource } from '@/types'
import { containsAscii, indexOfAscii, lastIndexOfAscii, latin1, utf8 } from './bytes.ts'
import { sniff, type SniffedFormat } from './sniff.ts'
import { parseTiff, readIfd, tiffAscii, TAG } from './tiff.ts'
import { parseGps, type GpsResult } from './gps.ts'
import { detectMotion, hasBurnedWatermark, type MotionResult } from './motion.ts'

/** 规则 7：占位符与空值统一视作缺失 */
const PLACEHOLDERS = new Set(['--', '', 'n/a', 'undefined', 'null', 'unknown', '-'])

/** 规则 7 的对外实现 */
export function cleanStr(s: string | null | undefined): string | null {
  if (s == null) return null
  const t = s.trim()
  if (PLACEHOLDERS.has(t.toLowerCase())) return null
  return t
}

/** 查找 JPEG 的 EOI 标记（FF D9）。用字节比较而非字符串，避免转义歧义 */
export function findEoi(data: Uint8Array, from = 0): number {
  for (let i = Math.max(0, from); i < data.length - 1; i += 1) {
    if (data[i] === 0xff && data[i + 1] === 0xd9) return i
  }
  return -1
}

export interface JpegLayout {
  firstFFD9: number
  realSos: number
  bytesIfCutAtFirstEoi: number
  total: number
}

export interface ParsedExif {
  format: SniffedFormat
  fileSize: number
  jpeg?: JpegLayout
  model: string
  modelRaw: string
  makeRaw: string
  make: string | null
  software: string
  dateTimeOriginal: string
  dateTime: string
  orientation: number | null
  takenAt: number | null
  takenAtSource: TakenAtSource
  gps: GpsResult
  motion: MotionResult
  hasBurnedWatermark: boolean
  trailerJson: Record<string, unknown> | null
  exif: PhotoExif
  notes: string[]
}

/** 遍历 JPEG 段 */
export function* iterJpegSegments(data: Uint8Array): Generator<{
  marker: number
  offset: number
  length: number
  payload: Uint8Array
}> {
  const SOI = 0xd8
  const EOI = 0xd9
  const SOS = 0xda

  let i = 2
  while (i < data.length - 1) {
    if (data[i] !== 0xff) return
    const marker = data[i + 1]

    if (marker === SOI || marker === EOI || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2
      continue
    }
    if (marker === SOS) {
      yield { marker, offset: i, length: 0, payload: new Uint8Array(0) }
      return
    }
    if (i + 4 > data.length) return

    const segLen = (data[i + 2] << 8) | data[i + 3]
    if (segLen < 2) return
    yield { marker, offset: i, length: segLen, payload: data.subarray(i + 4, i + 2 + segLen) }
    i += 2 + segLen
  }
}

/** 规则 3：找到真实 SOS 位置 */
export function realSosOffset(data: Uint8Array): number {
  for (const seg of iterJpegSegments(data)) {
    if (seg.marker === 0xda) return seg.offset
  }
  return -1
}

/** 查找 vivo 等厂商写在尾部的私有 JSON */
export function findTrailerJson(data: Uint8Array): Record<string, unknown> | null {
  const idx = lastIndexOfAscii(data, '{"com.android')
  if (idx < 0) return null
  const endRel = indexOfAscii(data, '}', idx)
  if (endRel < 0) return null
  try {
    return JSON.parse(utf8(data, idx, endRel + 1)) as Record<string, unknown>
  } catch {
    return null
  }
}

/** EXIF 时间格式 "2026:11:18 16:05:28" → 毫秒时间戳 */
export function parseExifDate(s: string): number | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim())
  if (!m) return null
  const ts = new Date(
    Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4]), Number(m[5]), Number(m[6]),
  ).getTime()
  return Number.isFinite(ts) ? ts : null
}

/** 主解析入口 */
export function parseExif(data: Uint8Array): ParsedExif {
  const format = sniff(data)
  const notes: string[] = []

  const base: ParsedExif = {
    format,
    fileSize: data.length,
    model: '未知',
    modelRaw: '',
    makeRaw: '',
    make: null,
    software: '',
    dateTimeOriginal: '',
    dateTime: '',
    orientation: null,
    takenAt: null,
    takenAtSource: 'none',
    gps: { value: null, accuracy: 'none' as GpsAccuracy, note: '未解析' },
    motion: {
      hasContainer: false,
      semanticMotionPhoto: false,
      semanticGainMap: false,
      ftypOffset: -1,
      livephotoRef: null,
      isMotionPhoto: false,
      playable: false,
      badgeOnly: false,
    },
    hasBurnedWatermark: false,
    trailerJson: null,
    exif: {},
    notes,
  }

  if (format !== 'JPEG') {
    notes.push('格式为 ' + format + '，跳过 JPEG/EXIF 规则校验')
    base.exif = { sniffedType: 'unknown' }
    return base
  }

  // ---- 规则 3：JPEG 结尾判断 ----
  const firstFFD9 = findEoi(data)
  const realSos = realSosOffset(data)
  base.jpeg = {
    firstFFD9,
    realSos,
    bytesIfCutAtFirstEoi: firstFFD9 >= 0 ? firstFFD9 + 2 : 0,
    total: data.length,
  }

  // ---- 找 EXIF APP1 ----
  let exifPayload: Uint8Array | null = null
  for (const seg of iterJpegSegments(data)) {
    if (seg.marker === 0xe1 && latin1(seg.payload, 0, 4) === 'Exif') {
      exifPayload = seg.payload
      break
    }
  }
  if (!exifPayload) {
    notes.push('未找到 EXIF APP1 段')
    base.exif = { sniffedType: 'jpeg' }
    return base
  }

  const tiff = exifPayload.subarray(6)
  const header = parseTiff(tiff)
  if (!header) {
    notes.push('TIFF 头无效')
    base.exif = { sniffedType: 'jpeg' }
    return base
  }

  const { littleEndian, ifd0 } = header
  base.makeRaw = tiffAscii(tiff, ifd0.get(TAG.MAKE))
  base.modelRaw = tiffAscii(tiff, ifd0.get(TAG.MODEL))
  base.software = tiffAscii(tiff, ifd0.get(TAG.SOFTWARE))
  base.dateTime = tiffAscii(tiff, ifd0.get(TAG.DATETIME))

  const orientEntry = ifd0.get(TAG.ORIENTATION)
  base.orientation = orientEntry ? (orientEntry.raw[0] | (orientEntry.raw[1] << 8)) : null

  // ---- Exif 子 IFD ----
  const exifIfdEntry = ifd0.get(TAG.EXIF_IFD)
  if (exifIfdEntry) {
    const sub = readIfd(tiff, exifIfdEntry.valueOrOffset, littleEndian)
    base.dateTimeOriginal = tiffAscii(tiff, sub.entries.get(TAG.DATETIME_ORIGINAL))
  }

  // ---- 规则 7：占位符过滤 ----
  base.make = cleanStr(base.makeRaw)

  // ---- 规则 2：机型回退链 EXIF.Model → 尾部 JSON → '未知' ----
  base.trailerJson = findTrailerJson(data)
  const modelClean = cleanStr(base.modelRaw)
  let modelFinal = modelClean
  if (!modelFinal && base.trailerJson) {
    const t = base.trailerJson['com.android.camera.takenmodel']
    modelFinal = cleanStr(typeof t === 'string' ? t : null)
  }
  base.model = modelFinal ?? '未知'

  // ---- 时间：DateTimeOriginal → DateTime → null（不信文件名）----
  if (base.dateTimeOriginal) {
    base.takenAt = parseExifDate(base.dateTimeOriginal)
    base.takenAtSource = 'exif-original'
  } else if (base.dateTime) {
    base.takenAt = parseExifDate(base.dateTime)
    base.takenAtSource = 'exif-datetime'
  } else {
    base.takenAt = null
    base.takenAtSource = 'none'
  }

  // ---- 规则 1 + 6：GPS ----
  const gpsIfdEntry = ifd0.get(TAG.GPS_IFD)
  if (gpsIfdEntry) {
    const gpsSub = readIfd(tiff, gpsIfdEntry.valueOrOffset, littleEndian)
    base.gps = parseGps(gpsSub.entries, tiff, littleEndian)
  } else {
    base.gps = { value: null, accuracy: 'none', note: '无 GPS IFD' }
  }

  // ---- 规则 4 + 5：动态照片 ----
  base.motion = detectMotion(data, base.trailerJson)

  // ---- 水印 ----
  base.hasBurnedWatermark = hasBurnedWatermark(data)

  base.exif = {
    model: base.model,
    dateTimeOriginal: base.dateTimeOriginal || undefined,
    dateTime: base.dateTime || undefined,
    gpsProcessingMethod: base.gps.processing ?? undefined,
    sniffedType: 'jpeg',
  }

  return base
}

/** 判断按首个 EOI 截断是否会丢失大量数据 */
export function naiveTruncationRatio(data: Uint8Array): number {
  const first = findEoi(data)
  if (first < 0) return 1
  return (first + 2) / data.length
}

/** 数据里是否含某段 ASCII（对外暴露给自检脚本） */
export { containsAscii }
