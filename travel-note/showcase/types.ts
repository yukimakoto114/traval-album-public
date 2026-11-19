/**
 * 展示端数据类型（PLAN 阶段 4）
 *
 * 与编辑端共用「阅读」所需的最小集合：不含 GPS、不含机型。
 */

export interface ManifestPhoto {
  name: string
  takenAt: number | null
  day: string
  poiId?: string
}

export interface ManifestDay {
  date: string
  count: number
  cover?: string
}

export interface ManifestPoi {
  id: string
  name: string
  category?: string
}

export interface ShowcaseManifest {
  version: number
  publishId: string
  tripTitle: string
  cityId: string
  createdAt: string
  dateRange: { start: string; end: string } | null
  photoCount: number
  noteCount: number
  days: ManifestDay[]
  photos: ManifestPhoto[]
  pois: ManifestPoi[]
}

export interface PoiFeature {
  type: 'Feature'
  properties: { id: string; name: string; category?: string | null; type?: string }
  geometry: { type: 'Point'; coordinates: [number, number] }
}

export interface PoiCollection {
  type: 'FeatureCollection'
  features: PoiFeature[]
}
