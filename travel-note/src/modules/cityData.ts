/**
 * 城市数据包加载器（PLAN 阶段 1 · P1-3.4 / P1-4）
 *
 * 完全配置驱动：加一个城市 = 在 cities/ 下加一个目录，
 * 再在 city.json 的 cities[] 里加一项，代码零改动。
 *
 * 坐标口径：数据包内一律 WGS-84，转换只发生在渲染层。
 *
 * 为什么 GeoJSON 用 ?raw 再 JSON.parse：
 * Vite 只把 .json 当 JSON 模块解析，.geojson 会被当成脚本导入而报解析错误。
 * 用 raw 导入既保留 .geojson 扩展名（符合需求 4.3 的目录约定），
 * 又能在构建期被内联，不额外发请求。
 */
import type {
  CityConfig,
  Guide,
  MetroCollection,
  MetroLineFeature,
  MetroStationFeature,
  PoiCollection,
  PoiFeature,
  PoiLevel2Collection,
} from '@/types/city'
import type { LngLat, Poi } from '@/types'

const cityConfigModules = import.meta.glob('../../cities/*/city.json', { eager: true, import: 'default' })
const poisModules = import.meta.glob('../../cities/*/pois.geojson', { eager: true, query: '?raw', import: 'default' })
const poisLevel2Modules = import.meta.glob('../../cities/*/pois-level2.geojson', { eager: true, query: '?raw', import: 'default' })
const metroModules = import.meta.glob('../../cities/*/metro.geojson', { eager: true, query: '?raw', import: 'default' })
const guideModules = import.meta.glob('../../cities/*/guides/*.json', { eager: true, import: 'default' })
const guideImageModules = import.meta.glob('../../cities/*/guides/images/*', { eager: true, query: '?url', import: 'default' })

/** 从 glob 的 key 里取出城市 id：../../cities/<id>/xxx */
function cityIdOf(key: string): string {
  return key.split('/').slice(-2, -1)[0]
}

const cityIds = [...new Set(Object.keys(cityConfigModules).map(cityIdOf))]
const configCache = new Map<string, CityConfig>()
const poisCache = new Map<string, PoiCollection>()
const poisLevel2Cache = new Map<string, PoiLevel2Collection>()
const metroCache = new Map<string, MetroCollection>()

function findModule<T>(modules: Record<string, unknown>, cityId: string, file: string): T | null {
  const key = Object.keys(modules).find((k) => k.includes(`/${cityId}/${file}`))
  if (!key) return null
  return modules[key] as T
}

/** 城市是否已注册 */
export function listCityIds(): string[] {
  return [...cityIds]
}

/** 读取 city.json（配置驱动；未知城市直接抛错，避免静默空地图） */
export async function loadCityConfig(cityId: string): Promise<CityConfig> {
  const cached = configCache.get(cityId)
  if (cached) return cached
  const config = findModule<CityConfig>(cityConfigModules, cityId, 'city.json')
  if (!config) throw new Error(`未找到城市数据包：${cityId}`)
  configCache.set(cityId, config)
  return config
}

/** 读取景点 GeoJSON */
export async function loadPois(cityId: string): Promise<PoiCollection> {
  const cached = poisCache.get(cityId)
  if (cached) return cached
  const raw = findModule<string>(poisModules, cityId, 'pois.geojson')
  if (!raw) throw new Error(`未找到 ${cityId}/pois.geojson`)
  const parsed = JSON.parse(raw) as PoiCollection
  poisCache.set(cityId, parsed)
  return parsed
}

/** 读取二级景点 GeoJSON（需求 F-12.1）；缺失返回空集合，不阻塞 */
export async function loadPoisLevel2(cityId: string): Promise<PoiLevel2Collection> {
  const cached = poisLevel2Cache.get(cityId)
  if (cached) return cached
  const raw = findModule<string>(poisLevel2Modules, cityId, 'pois-level2.geojson')
  if (!raw) return { type: 'FeatureCollection', features: [] }
  try {
    const parsed = JSON.parse(raw) as PoiLevel2Collection
    poisLevel2Cache.set(cityId, parsed)
    return parsed
  } catch {
    return { type: 'FeatureCollection', features: [] }
  }
}

/** 该城市是否提供二级景点数据包 */
export function hasPoisLevel2(cityId: string): boolean {
  return Object.keys(poisLevel2Modules).some((k) => k.includes(`/${cityId}/pois-level2.geojson`))
}

/** 读取地铁 GeoJSON */
export async function loadMetro(cityId: string): Promise<MetroCollection> {
  const cached = metroCache.get(cityId)
  if (cached) return cached
  const raw = findModule<string>(metroModules, cityId, 'metro.geojson')
  if (!raw) throw new Error(`未找到 ${cityId}/metro.geojson`)
  const parsed = JSON.parse(raw) as MetroCollection
  metroCache.set(cityId, parsed)
  return parsed
}

/** 读取某景点的攻略；缺失返回 null，由 UI 显示「攻略完善中」占位（需求 F-2.1） */
export async function loadGuide(cityId: string, guideId: string): Promise<Guide | null> {
  const guide = findModule<Guide>(guideModules, cityId, `guides/${guideId}.json`)
  return guide ?? null
}

/** 把攻略里的相对图片路径（如 images/xuanwuhu.svg）解析成打包后的 URL（需求 F-13.1） */
export function resolveGuideImage(cityId: string, imagePath: string): string | null {
  if (!imagePath) return null
  const key = Object.keys(guideImageModules).find((k) => k.includes(`/${cityId}/guides/${imagePath}`))
  if (!key) return null
  const url = guideImageModules[key]
  return typeof url === 'string' ? url : null
}

/** 该城市已提供的攻略 id 列表 */
export function listGuideIds(cityId: string): string[] {
  return Object.keys(guideModules)
    .filter((k) => k.includes(`/${cityId}/guides/`))
    .map((k) => k.split('/').pop()?.replace('.json', '') ?? '')
    .filter(Boolean)
}

/** GeoJSON Feature → 领域对象 Poi（坐标保持 WGS-84） */
export function poiFromFeature(feature: PoiFeature): Poi {
  const [lng, lat] = feature.geometry.coordinates
  return {
    id: feature.properties.id,
    name: feature.properties.name,
    pos: { lng, lat } satisfies LngLat,
    type: feature.properties.type,
    category: feature.properties.category,
    guideId: feature.properties.guideId ?? undefined,
    coverPhotoId: feature.properties.coverPhotoId ?? undefined,
    level: feature.properties.level ?? 1,
    parentId: feature.properties.parentId ?? undefined,
    recommended: feature.properties.recommended ?? undefined,
    description: feature.properties.description ?? undefined,
  }
}

/** 拆分地铁集合为「线路」与「站点」 */
export function splitMetro(collection: MetroCollection): {
  lines: MetroLineFeature[]
  stations: MetroStationFeature[]
} {
  const lines: MetroLineFeature[] = []
  const stations: MetroStationFeature[] = []
  for (const feature of collection.features) {
    if (feature.properties.type === 'line') lines.push(feature as MetroLineFeature)
    else stations.push(feature as MetroStationFeature)
  }
  return { lines, stations }
}

/** 站点经纬度（WGS-84） */
export function stationPos(feature: MetroStationFeature): LngLat {
  const [lng, lat] = feature.geometry.coordinates
  return { lng, lat }
}

/** 线路经纬度串（WGS-84） */
export function lineCoords(feature: MetroLineFeature): LngLat[] {
  return feature.geometry.coordinates.map(([lng, lat]) => ({ lng, lat }))
}
