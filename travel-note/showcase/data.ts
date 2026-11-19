/**
 * 展示端数据加载（PLAN 阶段 4）
 *
 * 展示端是纯静态产物：所有数据都从同目录的 data/ 读取，
 * 不依赖任何 API，因此把整个 published/{id}/ 拷到任意静态服务器都能跑。
 *
 * 路径约定（相对 index.html）：
 *   ./data/manifest.json
 *   ./data/pois.geojson
 *   ./photos/001_400.webp
 */
import type { PoiCollection, ShowcaseManifest } from '../types.ts'

/** 数据根路径：默认同目录下的 data/ */
export const DATA_ROOT = './data'
export const PHOTO_ROOT = './photos'

/** 读取 manifest */
export async function loadManifest(): Promise<ShowcaseManifest> {
  const res = await fetch(DATA_ROOT + '/manifest.json', { cache: 'no-cache' })
  if (!res.ok) throw new Error('无法读取 manifest.json（HTTP ' + res.status + '）')
  return (await res.json()) as ShowcaseManifest
}

/** 读取景点（缺失时返回空集合，不阻塞页面） */
export async function loadPois(): Promise<PoiCollection> {
  try {
    const res = await fetch(DATA_ROOT + '/pois.geojson', { cache: 'no-cache' })
    if (!res.ok) return { type: 'FeatureCollection', features: [] }
    return (await res.json()) as PoiCollection
  } catch {
    return { type: 'FeatureCollection', features: [] }
  }
}

/** 缩略图 URL */
export function thumbUrl(name: string): string {
  return PHOTO_ROOT + '/' + name + '_400.webp'
}

/** 展示图 URL（缺失时回退到缩略图） */
export function viewUrl(name: string): string {
  return PHOTO_ROOT + '/' + name + '_1080.webp'
}
