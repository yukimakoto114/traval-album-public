/**
 * 三层数据分离与位置校准（PLAN 阶段 7 · P7-3 / P7-5）
 *
 * 需求 6.2 的三层结构：
 *   系统景点（只读）  cities/nanjing/pois.geojson
 *        ⊕ 校准覆盖（可写）  IndexedDB: poiOverrides
 *        ⊕ 自建地点（可写）  IndexedDB: pois-custom
 *        ↓ resolvePoi(id) 得到运行时景点
 *
 * 这样保证数据包永不被污染：数据包升级时清空 poiOverrides 即可回到新坐标。
 */
import type { LngLat, Poi, PoiOverride } from '@/types'
import { getDb } from './db.ts'
import { STORES } from '@/types'
import { distanceMeters } from './geo.ts'

/** 汇聚提示阈值：≥3 张照片落到彼此 100m 内（需求 F-4.4） */
export const AGGREGATE_RADIUS_M = 100
export const AGGREGATE_MIN_SAMPLES = 3

/** 读取全部校准覆盖 */
export async function loadOverrides(): Promise<PoiOverride[]> {
  const db = await getDb()
  return db.getAll(STORES.poiOverrides)
}

/** 读取全部自建地点 */
export async function loadCustomPois(): Promise<Poi[]> {
  const db = await getDb()
  return db.getAll(STORES.poisCustom)
}

/** 保存一条校准覆盖 */
export async function saveOverride(override: PoiOverride): Promise<void> {
  const db = await getDb()
  await db.put(STORES.poiOverrides, override)
}

/** 清除某景点的校准（需求 F-4.7：恢复原始位置） */
export async function clearOverride(poiId: string): Promise<void> {
  const db = await getDb()
  await db.delete(STORES.poiOverrides, poiId)
}

/** 新建自建地点（需求 F-4.1 / F-12.4：可指定 level 与 parentId 作为二级景点） */
export async function createCustomPoi(
  name: string,
  pos: LngLat,
  opts: { level?: 1 | 2; parentId?: string; description?: string } = {},
): Promise<Poi> {
  const db = await getDb()
  const poi: Poi = {
    id: 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    name: name.trim() || '未命名地点',
    pos,
    type: 'custom',
    level: opts.level ?? 1,
    parentId: opts.parentId ?? undefined,
    description: opts.description ?? undefined,
  }
  await db.put(STORES.poisCustom, poi)
  return poi
}

/** 更新自建地点（名称/位置/层级/从属/描述，需求 F-12） */
export async function updateCustomPoi(poi: Poi): Promise<void> {
  const db = await getDb()
  await db.put(STORES.poisCustom, poi)
}

/** 删除自建地点（需求 F-4.9：被引用时需二次确认，确认由 UI 负责） */
export async function deleteCustomPoi(poiId: string): Promise<void> {
  const db = await getDb()
  await db.delete(STORES.poisCustom, poiId)
  // 同时清掉可能存在的校准记录
  await db.delete(STORES.poiOverrides, poiId)
}

/**
 * 合并三层数据，得到运行时景点列表
 *
 * 优先级：自建地点 > 校准覆盖 > 系统数据包
 * 系统景点被 override 覆盖后位置改变，但 id / name / category 保持原样。
 */
export function resolvePois(
  systemPois: readonly Poi[],
  overrides: readonly PoiOverride[],
  customPois: readonly Poi[],
): Poi[] {
  const overrideMap = new Map(overrides.map((o) => [o.poiId, o]))
  const resolved: Poi[] = []

  for (const poi of systemPois) {
    const ov = overrideMap.get(poi.id)
    resolved.push(ov ? { ...poi, pos: ov.pos } : poi)
  }
  // 自建地点追加在后面，与系统景点同构
  for (const poi of customPois) {
    if (!resolved.some((p) => p.id === poi.id)) resolved.push(poi)
  }
  return resolved
}

/** 某景点是否已被校准（用于 Marker 上的 ⟳ 角标，需求 F-4.6） */
export function isCalibrated(poiId: string, overrides: readonly PoiOverride[]): boolean {
  return overrides.some((o) => o.poiId === poiId)
}

/**
 * 多点汇聚检测（需求 F-4.4）
 *
 * 用户在整理照片时，若把 ≥3 张拖到彼此 100m 内，
 * 说明这些点很可能才是真实位置，提示是否用它校准景点。
 *
 * @param positions 用户落点（WGS-84）
 * @returns 建议的聚中心点与样本数；不满足条件返回 null
 */
export function detectAggregate(
  positions: readonly LngLat[],
  radiusM = AGGREGATE_RADIUS_M,
  minSamples = AGGREGATE_MIN_SAMPLES,
): { center: LngLat; count: number } | null {
  if (positions.length < minSamples) return null

  // 以每个点为圆心试一次，找覆盖样本最多的那个圆
  let best: { center: LngLat; count: number } | null = null
  for (const center of positions) {
    const count = positions.filter((p) => distanceMeters(center, p) <= radiusM).length
    if (!best || count > best.count) best = { center, count }
  }
  if (!best || best.count < minSamples) return null

  // 用被覆盖点的质心作为更稳的中心
  const members = positions.filter((p) => distanceMeters(best!.center, p) <= radiusM)
  const lng = members.reduce((s, p) => s + p.lng, 0) / members.length
  const lat = members.reduce((s, p) => s + p.lat, 0) / members.length
  return { center: { lng, lat }, count: members.length }
}
