/**
 * 底图配置（PLAN 阶段 0.2 / 阶段 1 · P1-3.1）
 *
 * 实测结论（2026-11-18，本机网络）：
 *   - 高德瓦片  HTTP 200 / 145ms  ✅ 主用
 *   - OSM 瓦片  全部超时 / reset   ❌ 不可用
 * 因此主用高德，OSM 仅作为「换网络后可切」的备选保留。
 *
 * 坐标系：高德瓦片是 GCJ-02，所有写入图层的坐标必须先转（src/utils/coord.ts）。
 */
import type { TileLayerOptions } from 'leaflet'

export type BaseMapId = 'amap-road' | 'amap-satellite' | 'osm'

export interface BaseMapDef {
  id: BaseMapId
  name: string
  url: string
  options: TileLayerOptions & {
    subdomains?: string | string[]
    maxZoom?: number
    attribution?: string
  }
  /** 该底图使用的坐标系，渲染前据此决定是否转换 */
  coordSystem: 'gcj02' | 'wgs84'
  available: boolean
  note?: string
}

const AMAP_ATTR = '© 高德地图 AutoNavi'

export const BASE_MAPS: BaseMapDef[] = [
  {
    id: 'amap-road',
    name: '高德 · 路网',
    url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    options: { subdomains: ['1', '2', '3', '4'], maxZoom: 18, attribution: AMAP_ATTR },
    coordSystem: 'gcj02',
    available: true,
  },
  {
    id: 'amap-satellite',
    name: '高德 · 卫星',
    url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    options: { subdomains: ['1', '2', '3', '4'], maxZoom: 18, attribution: AMAP_ATTR },
    coordSystem: 'gcj02',
    available: true,
  },
  {
    id: 'osm',
    name: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { maxZoom: 19, attribution: '© OpenStreetMap contributors' },
    coordSystem: 'wgs84',
    available: false,
    note: '本机网络下不可达（PLAN 0.1 实测），仅作换网络后的备选',
  },
]

export const DEFAULT_BASE_MAP: BaseMapId = 'amap-road'

export function baseMapById(id: BaseMapId): BaseMapDef {
  return BASE_MAPS.find((m) => m.id === id) ?? BASE_MAPS[0]
}
