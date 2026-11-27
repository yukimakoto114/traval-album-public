/**
 * 地理计算（PLAN 阶段 1）
 *
 * 注意：距离一律基于 **WGS-84** 坐标计算（存储层口径），
 * 不要拿 GCJ-02 与 WGS-84 混算——两者差 300–700 米，混算会让吸附半径失真。
 */
import type { LngLat } from '@/types'
import { isValidLngLat } from '@/utils/coord'

const EARTH_RADIUS_M = 6371008.8

/** 球面距离（Haversine），单位：米 */
export function distanceMeters(a: LngLat, b: LngLat): number {
  const toRad = (d: number): number => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 吸附阈值（需求 F-3.6）：高精度 ≤800m 自动吸附，800m–2km 待确认 */
export const SNAP_RADIUS_M = 800
export const CONFIRM_RADIUS_M = 2000
/** 低精度（基站）图片的吸附半径：≤500m 自动归最近景点（需求 v6.1 反馈 42） */
export const LOW_ACCURACY_SNAP_M = 500

export interface NearbyCandidate<T> {
  item: T
  distance: number
}

/** 在候选点中找出距离最近的一个（用于自动吸附） */
export function nearest<T extends { pos: LngLat }>(target: LngLat, items: readonly T[]): NearbyCandidate<T> | null {
  if (!isValidLngLat(target.lng, target.lat)) return null
  let best: NearbyCandidate<T> | null = null
  for (const item of items) {
    const d = distanceMeters(target, item.pos)
    if (!best || d < best.distance) best = { item, distance: d }
  }
  return best
}

/** 把米换算成易读文案 */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`
  return `${(meters / 1000).toFixed(1)} km`
}
