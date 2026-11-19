/**
 * 坐标系转换（PLAN 阶段 1 · P1-1）
 *
 * 背景：底图改用高德瓦片后，瓦片内容是 GCJ-02；而照片 EXIF 里的 GPS 是 WGS-84。
 * 两者在南京相差约 300–700 米且非线性偏移，必须转换，否则每张照片偏半个街区。
 *
 * 约定（全站唯一口径）：
 *   - 存储层（IndexedDB / 数据包 / manifest）**一律 WGS-84**
 *   - 渲染层（Leaflet 的 marker / polyline / 视口）**一律 GCJ-02**
 *   - 只在 src/modules/geo.ts 与组件挂载处调用本模块，禁止散落各处
 */

const PI = Math.PI
/** 克拉索夫斯基椭球长半轴 */
const A = 6378245.0
/** 第一偏心率平方 */
const EE = 0.00669342162296594323

export interface LngLatLike {
  lng: number
  lat: number
}

/** 是否在中国境外（境外不做偏移） */
export function outOfChina(lng: number, lat: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0
  return ret
}

/** 计算某点在 WGS-84 下的偏移量（度） */
function delta(lng: number, lat: number): [number, number] {
  let dLat = transformLat(lng - 105.0, lat - 35.0)
  let dLng = transformLng(lng - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI)
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI)
  return [dLng, dLat]
}

/**
 * WGS-84 → GCJ-02（EXIF 原始坐标 → 高德瓦片坐标）
 * @returns [经度, 纬度]
 */
export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat]
  const [dLng, dLat] = delta(lng, lat)
  return [lng + dLng, lat + dLat]
}

/**
 * GCJ-02 → WGS-84（高德坐标 → 存储用坐标）
 *
 * 正向变换没有解析逆，用不动点迭代反解：每轮把残差补回输入，
 * 3–5 轮后误差远小于实际需要。
 */
export function gcj02ToWgs84(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat]
  let wLng = lng
  let wLat = lat
  for (let i = 0; i < 5; i += 1) {
    const [gLng, gLat] = wgs84ToGcj02(wLng, wLat)
    const errLng = gLng - lng
    const errLat = gLat - lat
    if (Math.abs(errLng) < 1e-10 && Math.abs(errLat) < 1e-10) break
    wLng -= errLng
    wLat -= errLat
  }
  return [wLng, wLat]
}

/** 对象形式的便捷封装：WGS-84 → GCJ-02 */
export function toGcj02(pos: LngLatLike): LngLatLike {
  const [lng, lat] = wgs84ToGcj02(pos.lng, pos.lat)
  return { lng, lat }
}

/** 对象形式的便捷封装：GCJ-02 → WGS-84 */
export function toWgs84(pos: LngLatLike): LngLatLike {
  const [lng, lat] = gcj02ToWgs84(pos.lng, pos.lat)
  return { lng, lat }
}

/** WGS-84 坐标对是否可用（拒绝 NaN / 越界 / 0,0） */
export function isValidLngLat(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false
  if (lng === 0 && lat === 0) return false
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90
}
