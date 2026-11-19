/**
 * 全量备份与恢复（PLAN 阶段 8 · P8-1 / P8-2）
 *
 * 为什么必须有备份：Safari / iOS 对非「已安装站点」会在 7 天不访问后清空 IndexedDB，
 * 而纯浏览器存储本质是「随时可能被系统回收的缓存」（需求 7）。备份是唯一真实保险。
 *
 * 备份内容（缺一不可）：
 *   - 原图字节（blobs）—— 不重编码，保证画质与可再加工
 *   - 缩略图与展示图（thumbs / views）—— 可选，但带上恢复更快
 *   - 全部 JSON 表：photos / pois-sys / poiOverrides / pois-custom / notes / trips / publishes / settings
 *
 * ⚠️ poiOverrides 与 pois-custom 是最容易被忽略的两张表：
 * 它们承载用户的手动校准与自建地点，丢了就全白做。
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { STORES } from '@/types'
import type { Note, Photo, Poi, PoiOverride, Publish, Trip } from '@/types'
import {
  dumpStore,
  dumpKeyValueStore,
  restoreStore,
  restoreKeyValueStore,
  clearAll,
  getDb,
} from './db'

/** 备份格式版本，将来结构变更时用于兼容处理 */
export const BACKUP_VERSION = 1

export interface BackupManifest {
  version: number
  createdAt: string
  appName: string
  counts: {
    photos: number
    blobs: number
    thumbs: number
    views: number
    overrides: number
    customPois: number
    notes: number
    trips: number
    publishes: number
  }
  /** 原图总字节，用于展示备份体积构成 */
  originalBytes: number
}

export interface BackupResult {
  blob: Blob
  filename: string
  manifest: BackupManifest
}

/** 生成备份文件名：travel-note-backup-20261119-1030.zip */
export function backupFilename(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    'travel-note-backup-' +
    now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' +
    pad(now.getHours()) + pad(now.getMinutes()) +
    '.zip'
  )
}

/** 把 Blob 读成字节 */
async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * 导出全量备份
 *
 * @param onProgress 进度回调（阶段名 + 百分比）
 */
export async function exportBackup(
  onProgress?: (stage: string, ratio: number) => void,
): Promise<BackupResult> {
  const zipEntries: Record<string, Uint8Array> = {}

  onProgress?.('读取元数据', 0.05)
  const photos = (await dumpStore(STORES.photos)) as Photo[]
  const poisSys = (await dumpStore(STORES.poisSys)) as Poi[]
  const overrides = (await dumpStore(STORES.poiOverrides)) as PoiOverride[]
  const customPois = (await dumpStore(STORES.poisCustom)) as Poi[]
  const notes = (await dumpStore(STORES.notes)) as Note[]
  const trips = (await dumpStore(STORES.trips)) as Trip[]
  const publishes = (await dumpStore(STORES.publishes)) as Publish[]

  // settings 是无 keyPath 表，单独按游标导出
  onProgress?.('读取设置', 0.1)
  const settingsEntries: Array<{ key: string; value: unknown }> = []
  {
    const db = await getDb()
    const tx = db.transaction(STORES.settings, 'readonly')
    let cursor = await tx.store.openCursor()
    while (cursor) {
      settingsEntries.push({ key: String(cursor.key), value: cursor.value })
      cursor = await cursor.continue()
    }
    await tx.done
  }

  onProgress?.('读取原图与派生图', 0.15)
  const blobs = await dumpKeyValueStore(STORES.blobs)
  const thumbs = await dumpKeyValueStore(STORES.thumbs)
  const views = await dumpKeyValueStore(STORES.views)

  let originalBytes = 0
  for (let i = 0; i < blobs.length; i += 1) {
    const entry = blobs[i]
    const bytes = await blobBytes(entry.value)
    originalBytes += bytes.length
    zipEntries['blobs/' + encodeURIComponent(entry.key)] = bytes
    onProgress?.('打包原图', 0.15 + (0.55 * (i + 1)) / Math.max(1, blobs.length))
  }

  for (const entry of thumbs) {
    zipEntries['thumbs/' + encodeURIComponent(entry.key)] = await blobBytes(entry.value)
  }
  for (const entry of views) {
    zipEntries['views/' + encodeURIComponent(entry.key)] = await blobBytes(entry.value)
  }

  onProgress?.('写入索引', 0.78)
  zipEntries['data/photos.json'] = strToU8(JSON.stringify(photos))
  zipEntries['data/pois-sys.json'] = strToU8(JSON.stringify(poisSys))
  zipEntries['data/poiOverrides.json'] = strToU8(JSON.stringify(overrides))
  zipEntries['data/pois-custom.json'] = strToU8(JSON.stringify(customPois))
  zipEntries['data/notes.json'] = strToU8(JSON.stringify(notes))
  zipEntries['data/trips.json'] = strToU8(JSON.stringify(trips))
  zipEntries['data/publishes.json'] = strToU8(JSON.stringify(publishes))
  zipEntries['data/settings.json'] = strToU8(JSON.stringify(settingsEntries))

  const manifest: BackupManifest = {
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appName: 'travel-note',
    counts: {
      photos: photos.length,
      blobs: blobs.length,
      thumbs: thumbs.length,
      views: views.length,
      overrides: overrides.length,
      customPois: customPois.length,
      notes: notes.length,
      trips: trips.length,
      publishes: publishes.length,
    },
    originalBytes,
  }
  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))

  onProgress?.('压缩', 0.85)
  // 图片已是压缩格式，再 deflate 收益极小，用 level 0 换取速度
  const zipped = zipSync(zipEntries, { level: 0 })
  onProgress?.('完成', 1)

  return {
    blob: new Blob([zipped as unknown as BlobPart], { type: 'application/zip' }),
    filename: backupFilename(),
    manifest,
  }
}

/** 触发浏览器下载 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // 给浏览器一点时间开始下载再释放
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export interface BackupInspection {
  manifest: BackupManifest
  ok: boolean
  problem?: string
}

/** 只读取备份的 manifest，用于导入前预检（不写库） */
export async function inspectBackup(file: Blob): Promise<BackupInspection> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const files = unzipSync(bytes, { filter: (f) => f.name === 'manifest.json' })
    const raw = files['manifest.json']
    if (!raw) {
      return {
        manifest: null as unknown as BackupManifest,
        ok: false,
        problem: '不是有效的备份包：缺少 manifest.json',
      }
    }
    const manifest = JSON.parse(strFromU8(raw)) as BackupManifest
    if (manifest.appName !== 'travel-note') {
      return { manifest, ok: false, problem: '备份包来源不属于本应用' }
    }
    if (manifest.version > BACKUP_VERSION) {
      return { manifest, ok: false, problem: '备份版本比当前应用更新（' + manifest.version + '）' }
    }
    return { manifest, ok: true }
  } catch (err) {
    return {
      manifest: null as unknown as BackupManifest,
      ok: false,
      problem: '备份包解析失败：' + (err instanceof Error ? err.message : String(err)),
    }
  }
}

export interface RestoreOptions {
  /** 是否先清空现有数据（推荐：备份恢复语义是「还原到那一刻」） */
  clearFirst: boolean
  /** 是否恢复原图与派生图（过大时可只恢复元数据） */
  includeBlobs: boolean
}

export interface RestoreResult {
  photos: number
  overrides: number
  customPois: number
  blobs: number
  notes: number
  trips: number
}

/** 从备份包恢复 */
export async function restoreBackup(
  file: Blob,
  options: RestoreOptions,
  onProgress?: (stage: string, ratio: number) => void,
): Promise<RestoreResult> {
  onProgress?.('解压', 0.05)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const files = unzipSync(bytes)

  const readJson = <T,>(name: string, fallback: T): T => {
    const raw = files[name]
    if (!raw) return fallback
    try {
      return JSON.parse(strFromU8(raw)) as T
    } catch {
      return fallback
    }
  }

  if (options.clearFirst) {
    onProgress?.('清空现有数据', 0.12)
    await clearAll()
  }

  onProgress?.('恢复元数据', 0.2)
  const photos = readJson<Photo[]>('data/photos.json', [])
  const poisSys = readJson<Poi[]>('data/pois-sys.json', [])
  const overrides = readJson<PoiOverride[]>('data/poiOverrides.json', [])
  const customPois = readJson<Poi[]>('data/pois-custom.json', [])
  const notes = readJson<Note[]>('data/notes.json', [])
  const trips = readJson<Trip[]>('data/trips.json', [])
  const publishes = readJson<Publish[]>('data/publishes.json', [])
  const settings = readJson<Array<{ key: string; value: unknown }>>('data/settings.json', [])

  await restoreStore(STORES.photos, photos)
  await restoreStore(STORES.poisSys, poisSys)
  await restoreStore(STORES.poiOverrides, overrides)
  await restoreStore(STORES.poisCustom, customPois)
  await restoreStore(STORES.notes, notes)
  await restoreStore(STORES.trips, trips)
  await restoreStore(STORES.publishes, publishes)

  if (settings.length > 0) {
    const db = await getDb()
    const tx = db.transaction(STORES.settings, 'readwrite')
    for (const s of settings) await tx.store.put(s.value as never, s.key as never)
    await tx.done
  }

  let blobCount = 0
  if (options.includeBlobs) {
    onProgress?.('恢复原图', 0.35)
    const collect = async (prefix: string, store: string): Promise<void> => {
      const names = Object.keys(files).filter((n) => n.startsWith(prefix + '/'))
      const entries = names.map((n) => ({
        key: decodeURIComponent(n.slice(prefix.length + 1)),
        value: new Blob([files[n] as unknown as BlobPart]),
      }))
      await restoreKeyValueStore(store, entries)
      if (store === STORES.blobs) blobCount = entries.length
    }
    await collect('blobs', STORES.blobs)
    onProgress?.('恢复缩略图', 0.7)
    await collect('thumbs', STORES.thumbs)
    await collect('views', STORES.views)
  }

  onProgress?.('完成', 1)
  return {
    photos: photos.length,
    overrides: overrides.length,
    customPois: customPois.length,
    blobs: blobCount,
    notes: notes.length,
    trips: trips.length,
  }
}
