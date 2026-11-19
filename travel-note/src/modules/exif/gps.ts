/**
 * GPS 解析与精度分级（PLAN 阶段 2 · P2-1.3 / P2-1.5）
 *
 * 规则 1：GPS 全零 ≠ 坐标在 (0,0)
 *   —— 很多机型未定位时写入 0/0/0，直接当坐标用照片会落到几内亚湾。
 * 规则 6：GPSProcessingMethod 含 CELLID ⇒ 低精度，**不自动吸附**
 */
import type { GpsAccuracy } from '@/types'
import { tiffAscii, tiffNumbers, TAG, type Ifd } from './tiff.ts'

export interface GpsResult {
  /** 有效坐标，统一用 LngLat（lng/lat），与存储层口径一致 */
  value: { lng: number; lat: number } | null
  accuracy: GpsAccuracy
  note: string
  ref?: { lat: string; lon: string }
  processing?: string | null
}

export function parseGps(gpsIfd: Ifd, tiff: Uint8Array, littleEndian: boolean): GpsResult {
  if (gpsIfd.size === 0) {
    return { value: null, accuracy: 'none', note: '无 GPS IFD' }
  }

  const latEntry = gpsIfd.get(TAG.GPS_LAT)
  const lonEntry = gpsIfd.get(TAG.GPS_LON)
  if (!latEntry || !lonEntry) {
    return { value: null, accuracy: 'none', note: '缺少经纬度字段' }
  }

  const latParts = tiffNumbers(tiff, latEntry, littleEndian)
  const lonParts = tiffNumbers(tiff, lonEntry, littleEndian)

  // 规则 1：全部为 0 ⇒ 无效
  const allZero = latParts.every((v) => v === 0) && lonParts.every((v) => v === 0)

  const latRef = tiffAscii(tiff, gpsIfd.get(TAG.GPS_LAT_REF)).trim()
  const lonRef = tiffAscii(tiff, gpsIfd.get(TAG.GPS_LON_REF)).trim()
  const noRef = !latRef || !lonRef

  const latShown = JSON.stringify(latParts)
  const lonShown = JSON.stringify(lonParts)

  if (allZero && noRef) {
    return {
      value: null,
      accuracy: 'none',
      note: '经纬度全零 (' + latShown + ', ' + lonShown + ') 且方向 Ref 为空 -> 视为无 GPS',
      ref: { lat: latRef, lon: lonRef },
    }
  }
  if (allZero) {
    return {
      value: null,
      accuracy: 'none',
      note: '经纬度全零 (' + latShown + ', ' + lonShown + ') -> 视为无 GPS',
      ref: { lat: latRef, lon: lonRef },
    }
  }
  if (noRef) {
    return {
      value: null,
      accuracy: 'none',
      note: '方向 Ref 为空 (lat=' + JSON.stringify(latRef) + ', lon=' + JSON.stringify(lonRef) + ') -> 视为无 GPS',
      ref: { lat: latRef, lon: lonRef },
    }
  }

  const dms = (v: number[]): number => {
    const d = v[0] ?? 0
    const m = v[1] ?? 0
    const s = v[2] ?? 0
    return d + m / 60 + s / 3600
  }

  let lat = dms(latParts)
  let lon = dms(lonParts)
  if (latRef.toUpperCase().startsWith('S')) lat = -lat
  if (lonRef.toUpperCase().startsWith('W')) lon = -lon

  // 规则 6：CELLID ⇒ 低精度
  const processing = tiffAscii(tiff, gpsIfd.get(TAG.GPS_PROCESSING)) || null
  const accuracy: GpsAccuracy = (processing ?? '').toUpperCase().includes('CELLID') ? 'low' : 'high'

  return {
    value: { lng: lon, lat },
    accuracy,
    note: '有效坐标，定位方式=' + (processing ?? '未知'),
    ref: { lat: latRef, lon: lonRef },
    processing,
  }
}
