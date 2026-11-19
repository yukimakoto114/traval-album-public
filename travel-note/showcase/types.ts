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
  /** 照片说明（caption，需求 F-10.3） */
  caption?: string
  /** 图片批注（归一化 0–1，发布后大图可见） */
  annotations?: Array<{ type: string; x: number; y: number; w: number; h: number; color: string; text?: string }>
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
  /** 景点描述（需求 F-10.2） */
  description?: string
  /** 攻略封面图（需求 F-13.1），由发布链路透传 */
  image?: string
}

export interface ShowcaseManifest {
  version: number
  publishId: string
  tripTitle: string
  cityId: string
  createdAt: string
  /** 旅行描述（需求 F-10.1） */
  description?: string
  /** 封面图文件名（需求 F-14.1） */
  cover?: string
  dateRange: { start: string; end: string } | null
  photoCount: number
  noteCount: number
  days: ManifestDay[]
  photos: ManifestPhoto[]
  pois: ManifestPoi[]
}

export interface PoiFeature {
  type: 'Feature'
  properties: { id: string; name: string; category?: string | null; type?: string; description?: string }
  geometry: { type: 'Point'; coordinates: [number, number] }
}

export interface PoiCollection {
  type: 'FeatureCollection'
  features: PoiFeature[]
}
