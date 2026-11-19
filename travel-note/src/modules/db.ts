/**
 * IndexedDB 封装（PLAN 阶段 2 · P2-2.1）
 *
 * 表结构见需求 6.3。关键约定：
 *   - blobs 存**原始字节**，绝不重编码（重编码会丢 EXIF，也会伤画质）
 *   - thumbs 存 400px WebP 派生图，网格墙只读它，永不解码原图
 *   - 派生图与原图分表，是避免「网格墙解码 20 张大图 = 960MB」的根本手段
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Annotation, Note, NoteBlock, Photo, Poi, PoiOverride, Publish, Trip } from '@/types'
import { DB_NAME, DB_VERSION, STORES } from '@/types'

export interface TravelDB extends DBSchema {
  photos: { key: string; value: Photo; indexes: { 'by-trip': string; 'by-day': string } }
  blobs: { key: string; value: Blob }
  thumbs: { key: string; value: Blob }
  views: { key: string; value: Blob }
  motion: { key: string; value: Blob }
  'pois-sys': { key: string; value: Poi }
  poiOverrides: { key: string; value: PoiOverride }
  'pois-custom': { key: string; value: Poi }
  notes: { key: string; value: Note }
  trips: { key: string; value: Trip }
  publishes: { key: string; value: Publish }
  settings: { key: string; value: unknown }
}

let dbPromise: Promise<IDBPDatabase<TravelDB>> | null = null

/** 打开（并首次建表）数据库 */
export function getDb(): Promise<IDBPDatabase<TravelDB>> {
  if (!dbPromise) {
    dbPromise = openDB<TravelDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORES.photos)) {
          const s = db.createObjectStore(STORES.photos, { keyPath: 'id' })
          s.createIndex('by-trip', 'tripId')
          s.createIndex('by-day', 'takenAt')
        }
        for (const name of [
          STORES.blobs,
          STORES.thumbs,
          STORES.views,
          STORES.motion,
        ] as const) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
        }
        for (const name of [
          STORES.poisSys,
          STORES.poiOverrides,
          STORES.poisCustom,
          STORES.notes,
          STORES.trips,
          STORES.publishes,
        ] as const) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(STORES.settings)) db.createObjectStore(STORES.settings)
      },
    })
  }
  return dbPromise
}

/** 申请持久化存储（需求 F-8.2）；结果写进 settings 便于页面展示 */
export async function requestPersist(): Promise<{ granted: boolean; supported: boolean }> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return { granted: false, supported: false }
  }
  const already = await navigator.storage.persisted?.()
  const granted = already === true ? true : await navigator.storage.persist()
  const db = await getDb()
  await db.put(STORES.settings, { granted, at: Date.now() }, 'storage-persist')
  return { granted, supported: true }
}

/** 配额估算（需求 F-8.3） */
export async function estimateQuota(): Promise<{ usage: number; quota: number; ratio: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
  const est = await navigator.storage.estimate()
  const usage = est.usage ?? 0
  const quota = est.quota ?? 0
  return { usage, quota, ratio: quota > 0 ? usage / quota : 0 }
}

/** 保存一张照片（元数据 + 原图 + 缩略图，单事务保证一致） */
export async function savePhoto(photo: Photo, original: Blob, thumb: Blob, view?: Blob): Promise<void> {
  const db = await getDb()
  const tx = db.transaction([STORES.photos, STORES.blobs, STORES.thumbs, STORES.views], 'readwrite')
  await tx.objectStore(STORES.photos).put(photo)
  await tx.objectStore(STORES.blobs).put(original, photo.blobKey)
  await tx.objectStore(STORES.thumbs).put(thumb, photo.thumbKey ?? photo.blobKey)
  if (view) await tx.objectStore(STORES.views).put(view, photo.blobKey + ':view')
  await tx.done
}

/** 列全部照片，按拍摄时间升序 */
export async function listPhotos(): Promise<Photo[]> {
  const db = await getDb()
  const all = await db.getAll(STORES.photos)
  return all.sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0))
}

export async function getPhotoBlob(key: string): Promise<Blob | undefined> {
  const db = await getDb()
  return db.get(STORES.blobs, key)
}

export async function getThumbBlob(key: string): Promise<Blob | undefined> {
  const db = await getDb()
  return db.get(STORES.thumbs, key)
}

/** 取 2048px 展示图（派生图，已重编码，不含 EXIF） */
export async function getViewBlob(blobKey: string): Promise<Blob | undefined> {
  const db = await getDb()
  return db.get(STORES.views, blobKey + ':view')
}

/**
 * 把照片归到某个景点（PLAN 阶段 2 · P2-3.4 的手动版本）
 *
 * 两张样张一张无 GPS、一张 CELLID 低精度，都不会被自动吸附，
 * 所以「手动指定归属」不是兜底，而是主路径（需求 3.6 的设计意图）。
 *
 * poiId 传 null 表示清除归属。
 */
export async function assignPhotoToPoi(photoId: string, poiId: string | null): Promise<void> {
  const db = await getDb()
  const photo = await db.get(STORES.photos, photoId)
  if (!photo) throw new Error('照片不存在：' + photoId)
  const next: Photo = {
    ...photo,
    poiId: poiId ?? undefined,
    // 手动指定的归属要标记来源，区别于自动吸附
    gpsSource: poiId ? 'manual' : photo.gpsSource,
  }
  await db.put(STORES.photos, next)
}

/** 批量归属（选择多张一次指派） */
export async function assignPhotosToPoi(photoIds: string[], poiId: string | null): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(STORES.photos, 'readwrite')
  for (const id of photoIds) {
    const photo = await tx.store.get(id)
    if (!photo) continue
    await tx.store.put({ ...photo, poiId: poiId ?? undefined, gpsSource: poiId ? 'manual' : photo.gpsSource })
  }
  await tx.done
}

export async function countPhotos(): Promise<number> {
  const db = await getDb()
  return db.count(STORES.photos)
}

/** 读取任意表的全部记录（备份用） */
export async function dumpStore(store: string): Promise<unknown[]> {
  const db = await getDb()
  return (await db.getAll(store as never)) as unknown[]
}

/** 批量写入任意表（恢复用） */
export async function restoreStore(store: string, items: unknown[]): Promise<void> {
  if (items.length === 0) return
  const db = await getDb()
  const tx = db.transaction(store as never, 'readwrite')
  const os = tx.objectStore(store as never)
  for (const item of items) await os.put(item as never)
  await tx.done
}

/** 读取「无 keyPath 表」的键值对（blobs/thumbs/views/motion） */
export async function dumpKeyValueStore(store: string): Promise<Array<{ key: string; value: Blob }>> {
  const db = await getDb()
  const out: Array<{ key: string; value: Blob }> = []
  const tx = db.transaction(store as never, 'readonly')
  const os = tx.objectStore(store as never)
  let cursor = await os.openCursor()
  while (cursor) {
    out.push({ key: String(cursor.key), value: cursor.value as Blob })
    cursor = await cursor.continue()
  }
  await tx.done
  return out
}

/** 写入「无 keyPath 表」的键值对 */
export async function restoreKeyValueStore(
  store: string,
  entries: Array<{ key: string; value: Blob }>,
): Promise<void> {
  if (entries.length === 0) return
  const db = await getDb()
  const tx = db.transaction(store as never, 'readwrite')
  const os = tx.objectStore(store as never)
  for (const e of entries) await os.put(e.value as never, e.key as never)
  await tx.done
}

/** 读取单张照片 */
export async function getPhoto(id: string): Promise<Photo | undefined> {
  const db = await getDb()
  return db.get(STORES.photos, id)
}

/** 更新单张照片（批注、封面等） */
export async function updatePhoto(photo: Photo): Promise<void> {
  const db = await getDb()
  await db.put(STORES.photos, photo)
}

/** 保存某张照片的批注（归一化坐标由调用方保证） */
export async function saveAnnotations(photoId: string, annotations: Annotation[]): Promise<Photo | null> {
  const db = await getDb()
  const photo = await db.get(STORES.photos, photoId)
  if (!photo) return null
  const next: Photo = { ...photo, annotations }
  await db.put(STORES.photos, next)
  return next
}

/** 保存照片说明（caption，需求 F-10.3），文字在图片下方展示 */
export async function saveCaption(photoId: string, caption: string): Promise<Photo | null> {
  const db = await getDb()
  const photo = await db.get(STORES.photos, photoId)
  if (!photo) return null
  const next: Photo = { ...photo, caption: caption || undefined }
  await db.put(STORES.photos, next)
  return next
}

// ---- 日记（PLAN 阶段 6 · 相关日记） ----

/** 列出全部日记，按更新时间倒序 */
export async function listNotes(): Promise<Note[]> {
  const db = await getDb()
  const all = await db.getAll(STORES.notes)
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 新建一篇日记（生成 id 与时间戳） */
export async function createNote(title: string, blocks: NoteBlock[], tripId?: string): Promise<Note> {
  const db = await getDb()
  const now = Date.now()
  const note: Note = {
    id: 'note-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    title: title.trim() || '未命名日记',
    blocks,
    tripId,
    createdAt: now,
    updatedAt: now,
  }
  await db.put(STORES.notes, note)
  return note
}

/** 更新一篇日记 */
export async function updateNote(note: Note): Promise<void> {
  const db = await getDb()
  await db.put(STORES.notes, { ...note, updatedAt: Date.now() })
}

/** 删除一篇日记 */
export async function deleteNote(noteId: string): Promise<void> {
  const db = await getDb()
  await db.delete(STORES.notes, noteId)
}

export async function clearAll(): Promise<void> {
  const db = await getDb()
  // 用元组字面量而不是 Object.values：idb 的事务签名依赖字面量联合类型，
  // 推导成 string[] 会直接报「No overload matches」
  const names = [
    STORES.photos,
    STORES.blobs,
    STORES.thumbs,
    STORES.views,
    STORES.motion,
    STORES.poisSys,
    STORES.poiOverrides,
    STORES.poisCustom,
    STORES.notes,
    STORES.trips,
    STORES.publishes,
    STORES.settings,
  ] as const
  const tx = db.transaction(names, 'readwrite')
  await Promise.all(names.map((n) => tx.objectStore(n).clear()))
  await tx.done
}
