/**
 * 城市数据包类型（PLAN 阶段 1 · P1-2 / P1-4）
 *
 * 设计目标：加城市 = 加目录。加载器完全配置驱动，不写死南京。
 */
import type { LngLat } from '@/types'

export interface CityBounds {
  southWest: LngLat
  northEast: LngLat
}

export interface CityOption {
  id: string
  name: string
  enabled: boolean
}

export interface CityMeta {
  note?: string
  poiCount?: number
  dataQuality?: 'approximate' | 'calibrated'
  source?: string
}

export interface CityConfig {
  id: string
  name: string
  nameEn?: string
  /** 中心点，WGS-84 */
  center: LngLat
  zoom: number
  minZoom?: number
  maxZoom?: number
  bounds: CityBounds
  enabled: boolean
  coordSystem: 'wgs84'
  meta?: CityMeta
  /** 下拉选项：只显示 enabled 的，其余置灰（需求 F-1.6） */
  cities?: CityOption[]
}

/** GeoJSON Point + 自定义属性 */
export interface PoiFeature {
  type: 'Feature'
  properties: {
    id: string
    name: string
    category?: string
    type: 'scenic' | 'custom'
    guideId?: string | null
    coverPhotoId?: string | null
    /** 景点层级（需求 F-12） */
    level?: 1 | 2
    parentId?: string | null
    recommended?: boolean
    description?: string
  }
  geometry: { type: 'Point'; coordinates: [number, number] }
}

/** 二级景点集合（需求 F-12.1） */
export interface PoiLevel2Collection {
  type: 'FeatureCollection'
  meta?: Record<string, unknown>
  features: PoiFeature[]
}

export interface PoiCollection {
  type: 'FeatureCollection'
  meta?: Record<string, unknown>
  features: PoiFeature[]
}

export interface MetroLineProps {
  id: string
  code: string
  name: string
  color: string
  type: 'line'
  stationIds?: string[]
}

export interface MetroStationProps {
  id: string
  name: string
  type: 'station'
  lines: string[]
  transfer?: boolean
}

export interface MetroLineFeature {
  type: 'Feature'
  properties: MetroLineProps
  geometry: { type: 'LineString'; coordinates: Array<[number, number]> }
}

export interface MetroStationFeature {
  type: 'Feature'
  properties: MetroStationProps
  geometry: { type: 'Point'; coordinates: [number, number] }
}

export interface MetroCollection {
  type: 'FeatureCollection'
  meta?: Record<string, unknown>
  features: Array<MetroLineFeature | MetroStationFeature>
}

export interface GuideSection {
  type: 'text' | 'list'
  heading?: string
  body?: string
  items?: string[]
}

export interface Guide {
  id: string
  poiId: string
  title: string
  subtitle?: string
  district?: string
  transit?: string
  hours?: string
  ticket?: string
  rating?: number
  /** 攻略封面图 URL（需求 F-13.1） */
  image?: string
  sections: GuideSection[]
  updatedAt?: string
}
