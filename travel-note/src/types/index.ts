/**
 * 四张核心表 + 派生表类型定义（PLAN 阶段 0 · P0-1）
 * 依据：需求.md 6.1 节数据模型
 *
 * 坐标约定（需求.md 4.4 + PLAN 附录 A）：
 *   - 存储一律 WGS-84（EXIF 原始坐标）
 *   - 只在渲染层转 GCJ-02（高德瓦片），转换函数见阶段 1 的 src/utils/coord.ts
 */

export type Id = string

/** 经纬度，单位：度。存储层固定 WGS-84 */
export interface LngLat {
  lng: number
  lat: number
}

/** 拍摄时间来源可信度：exif-original > exif-datetime > fallback-mtime > none */
export type TakenAtSource = 'exif-original' | 'exif-datetime' | 'fallback-mtime' | 'none'

/** GPS 来源：区分自动解析与手动拖拽 */
export type GpsSource = 'exif' | 'manual' | 'none'

/** GPS 精度：CELLID 判为 low，不自动吸附（规则 6） */
export type GpsAccuracy = 'high' | 'low' | 'none'

/** 照片上的一处批注，坐标必须归一化到 0–1（PLAN 阶段 6） */
export interface Annotation {
  id: Id
  type: 'rect' | 'circle' | 'arrow' | 'text'
  /** 归一化坐标 0–1，与窗口尺寸解耦 */
  x: number
  y: number
  w: number
  h: number
  text?: string
  color: string
  createdAt: number
}

/** EXIF 解析结果快照，字段均为「已校验」后的值 */
export interface PhotoExif {
  /** 最终机型，已过占位符过滤（规则 2、7） */
  model?: string
  /** 原始 DateTimeOriginal 字符串 */
  dateTimeOriginal?: string
  /** 原始 DateTime 字符串 */
  dateTime?: string
  /** GPSProcessingMethod 原文，用于判定精度（规则 6） */
  gpsProcessingMethod?: string
  /** 宽 × 高，像素 */
  width?: number
  height?: number
  /** 文件头嗅探得到的真实类型 */
  sniffedType?: 'jpeg' | 'png' | 'heic' | 'unknown'
}

export interface Photo {
  id: Id
  /** 落到的景点；未落点为空 */
  poiId?: Id
  tripId?: Id
  /** 拍摄时间戳（ms）；null 表示完全无法确定 */
  takenAt: number | null
  takenAtSource: TakenAtSource
  /** WGS-84 坐标；无效 GPS 一律 null（规则 1） */
  gps: LngLat | null
  gpsSource: GpsSource
  gpsAccuracy: GpsAccuracy
  exif: PhotoExif
  /** 照片说明（caption），一句文字，发布后大图可见（需求 F-10.3，可空） */
  caption?: string
  /** 原图在 IndexedDB blobs 表中的键 */
  blobKey: string
  /** 动态照片视频键；非动态照片为空（规则 4、5） */
  motionKey?: string
  /** 缩略图键，400px WebP */
  thumbKey?: string
  w: number
  h: number
  annotations: Annotation[]
  published: boolean
  /** 原图上已烧录水印，发布预览需提示 */
  hasBurnedWatermark?: boolean
  /** 文件名，仅供排查，不参与去重判定 */
  fileName?: string
  /** 去重三元组：size + takenAt + dimensions */
  sizeBytes?: number
}

/** 三层数据分离中的「景点」：系统景点 / 自建地点（需求.md 6.2） */
export interface Poi {
  id: Id
  name: string
  /** 存储 WGS-84，渲染时转 GCJ-02 */
  pos: LngLat
  type: 'scenic' | 'custom'
  category?: string
  guideId?: Id
  coverPhotoId?: Id
  /** 景点层级：1 级主景点 / 2 级小景点（需求 F-12） */
  level?: 1 | 2
  /** 二级景点从属的主景点 id（从属小景点有，独立小景点无） */
  parentId?: Id
  /** 推荐景点：圆点更大更醒目（需求 F-17.3） */
  recommended?: boolean
  /** 景点描述（需求 F-10.2，可空） */
  description?: string
}

/** 位置校准覆盖层，写入 poiOverrides，可清除以恢复数据包坐标 */
export interface PoiOverride {
  poiId: Id
  pos: LngLat
  calibratedAt: number
  reason: 'manual' | 'aggregate'
  /** 汇聚建议时，参与汇聚的照片数 */
  sampleCount?: number
}

export type NoteBlock =
  | { type: 'text'; text: string }
  | { type: 'photo'; photoId: Id; caption?: string }
  | { type: 'poi'; poiId: Id }

export interface Note {
  id: Id
  title: string
  blocks: NoteBlock[]
  tripId?: Id
  createdAt: number
  updatedAt: number
}

export interface Trip {
  id: Id
  title: string
  cityId: Id
  /** YYYY-MM-DD */
  startDate: string
  /** YYYY-MM-DD */
  endDate: string
  /** 旅行（全局）描述（需求 F-10.1，可空） */
  description?: string
}

export interface Publish {
  id: Id
  tripId: Id
  createdAt: number
  photoIds: Id[]
  /** 局域网地址，形如 http://192.168.x.x:8787/p/{id} */
  url?: string
  noteCount: number
}

/** IndexedDB 表名集中定义，避免各处硬编码字符串（需求.md 6.3） */
export const DB_NAME = 'travel-book'
export const DB_VERSION = 1
export const STORES = {
  photos: 'photos',
  blobs: 'blobs',
  thumbs: 'thumbs',
  views: 'views',
  motion: 'motion',
  poisSys: 'pois-sys',
  poiOverrides: 'poiOverrides',
  poisCustom: 'pois-custom',
  notes: 'notes',
  trips: 'trips',
  publishes: 'publishes',
  settings: 'settings',
} as const
export type StoreName = (typeof STORES)[keyof typeof STORES]
