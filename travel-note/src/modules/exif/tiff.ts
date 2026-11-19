/**
 * TIFF / EXIF IFD 解析（PLAN 阶段 2 · P2-1.2）
 *
 * 直接按 EXIF 规范手工解析 IFD0 与子 IFD（Exif / GPS）。
 *
 * 两个已知陷阱（Python 版踩过，移植必须保留）：
 *   1. GPSProcessingMethod 是 **UNDEFINED(7)** 类型，不是 ASCII(2)，
 *      且带 8 字节字符集前缀（如 b"ASCII\0\0\0"）。
 *      只判断 type === 2 会让规则 6 永远不生效。
 *   2. 值长度 ≤ 4 字节时值内联在条目的 value 字段里，不是偏移量。
 */
import { latin1, u16, u32 } from './bytes.ts'

/** IFD 条目 */
export interface IfdEntry {
  type: number
  count: number
  /** count*size<=4 时是内联值，否则是 TIFF 内偏移 */
  valueOrOffset: number
  raw: Uint8Array
}

export type Ifd = Map<number, IfdEntry>

export interface TiffHeader {
  littleEndian: boolean
  ifd0: Ifd
  nextIfdOffset: number
}

/** EXIF tag 常量 */
export const TAG = {
  MAKE: 0x010f,
  MODEL: 0x0110,
  SOFTWARE: 0x0131,
  DATETIME: 0x0132,
  ORIENTATION: 0x0112,
  EXIF_IFD: 0x8769,
  GPS_IFD: 0x8825,
  DATETIME_ORIGINAL: 0x9003,
  GPS_LAT_REF: 0x0001,
  GPS_LAT: 0x0002,
  GPS_LON_REF: 0x0003,
  GPS_LON: 0x0004,
  GPS_PROCESSING: 0x001b,
} as const

/** TIFF 类型 → 单元素字节数 */
const TYPE_SIZE: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
}

/** 解析 TIFF 头与 IFD0；字节序非法返回 null */
export function parseTiff(tiff: Uint8Array): TiffHeader | null {
  if (tiff.length < 8) return null

  let littleEndian: boolean
  if (tiff[0] === 0x49 && tiff[1] === 0x49 && tiff[2] === 0x2a && tiff[3] === 0x00) littleEndian = true
  else if (tiff[0] === 0x4d && tiff[1] === 0x4d && tiff[2] === 0x00 && tiff[3] === 0x2a) littleEndian = false
  else return null

  const ifd0Offset = u32(tiff, 4, littleEndian)
  const { entries, next } = readIfd(tiff, ifd0Offset, littleEndian)
  return { littleEndian, ifd0: entries, nextIfdOffset: next }
}

/** 读取一个 IFD */
export function readIfd(
  tiff: Uint8Array,
  offset: number,
  littleEndian: boolean,
): { entries: Ifd; next: number } {
  const entries: Ifd = new Map()
  if (offset <= 0 || offset + 2 > tiff.length) return { entries, next: 0 }

  const count = u16(tiff, offset, littleEndian)
  for (let k = 0; k < count; k += 1) {
    const e = offset + 2 + k * 12
    if (e + 12 > tiff.length) break
    entries.set(u16(tiff, e, littleEndian), {
      type: u16(tiff, e + 2, littleEndian),
      count: u32(tiff, e + 4, littleEndian),
      valueOrOffset: u32(tiff, e + 8, littleEndian),
      raw: tiff.subarray(e + 8, Math.min(e + 12, tiff.length)),
    })
  }

  const nextOff = offset + 2 + count * 12
  const next = nextOff + 4 <= tiff.length ? u32(tiff, nextOff, littleEndian) : 0
  return { entries, next }
}

/** 从 IFD 条目取原始字节（处理「内联 vs 偏移」） */
function entryBytes(tiff: Uint8Array, entry: IfdEntry): Uint8Array {
  const unit = TYPE_SIZE[entry.type] ?? 1
  const total = unit * entry.count
  if (total <= 4) return entry.raw.subarray(0, Math.min(entry.count, entry.raw.length))
  const start = entry.valueOrOffset
  return tiff.subarray(start, Math.min(tiff.length, start + total))
}

/**
 * 读取 ASCII / UNDEFINED 字符串
 *
 * UNDEFINED(7) 带 8 字节字符集前缀，必须剥掉；
 * 且**必须同时接受 type 2 和 7**，否则 GPSProcessingMethod 读不到，规则 6 失效。
 */
export function tiffAscii(tiff: Uint8Array, entry: IfdEntry | undefined): string {
  if (!entry) return ''
  if (entry.type !== 2 && entry.type !== 7) return ''

  let buf = entryBytes(tiff, entry)

  if (entry.type === 7 && buf.length > 8) {
    const prefix = latin1(buf, 0, 8)
    if (
      prefix === 'ASCII\u0000\u0000\u0000' ||
      prefix === 'UNICODE\u0000' ||
      prefix === 'JIS\u0000\u0000\u0000\u0000\u0000'
    ) {
      buf = buf.subarray(8)
    }
  }

  let out = ''
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) break
    out += String.fromCharCode(buf[i])
  }
  return out
}

/**
 * 读取数值数组（RATIONAL / SRATIONAL / SHORT / LONG）
 *
 * 字节序必须按 TIFF 头的 littleEndian 解释；
 * 早期实现里写死大端，导致 vivo 的小端文件 GPS 全变 0。
 */
export function tiffNumbers(tiff: Uint8Array, entry: IfdEntry | undefined, littleEndian: boolean): number[] {
  if (!entry) return []
  const unit = TYPE_SIZE[entry.type] ?? 1
  const buf = entryBytes(tiff, entry)
  const out: number[] = []

  for (let i = 0; i < entry.count; i += 1) {
    const at = i * unit
    if (at + unit > buf.length) break
    out.push(readOne(buf, at, entry.type, littleEndian))
  }
  return out
}

function readOne(buf: Uint8Array, at: number, type: number, le: boolean): number {
  const r16 = (o: number): number => (le ? buf[o] | (buf[o + 1] << 8) : (buf[o] << 8) | buf[o + 1])
  const r32 = (o: number): number =>
    le
      ? (buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24)) >>> 0
      : ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0
  const toSigned = (v: number): number => (v > 0x7fffffff ? v - 0x100000000 : v)

  switch (type) {
    case 3:
      return r16(at)
    case 4:
      return r32(at)
    case 5: {
      const den = r32(at + 4)
      return den === 0 ? 0 : r32(at) / den
    }
    case 9:
      return toSigned(r32(at))
    case 10: {
      const d = toSigned(r32(at + 4))
      return d === 0 ? 0 : toSigned(r32(at)) / d
    }
    default:
      return buf[at]
  }
}
