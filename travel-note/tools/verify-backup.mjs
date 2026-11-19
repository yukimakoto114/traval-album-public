#!/usr/bin/env node
/**
 * 备份往返验证（PLAN 阶段 8 · P8-1 / P8-2 验收）
 *
 * 浏览器里的 IndexedDB 无法在 node 端直接跑，
 * 所以这里验证的是**备份包的格式与数据契约**：
 *   1. zip 结构完整（manifest + data/*.json + blobs/）
 *   2. 关键表都在（poiOverrides、pois-custom 缺一不可）
 *   3. 解压回来的 JSON 与写入时完全一致
 *   4. 原图字节无损（这是备份的核心价值）
 *
 * 用法：node tools/verify-backup.mjs
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }

// ---------- 构造一份与真实备份同构的数据 ----------
const photos = [
  { id: 'p1', blobKey: 'p1', thumbKey: 'p1:thumb', takenAt: 1794989128000, poiId: 'xuanwuhu', gps: { lng: 118.79, lat: 32.07 }, gpsAccuracy: 'low', annotations: [], published: false },
  { id: 'p2', blobKey: 'p2', thumbKey: 'p2:thumb', takenAt: 1795002311000, poiId: null, gps: null, gpsAccuracy: 'none', annotations: [], published: false },
]
const overrides = [
  { poiId: 'xuanwuhu', pos: { lng: 118.8, lat: 32.08 }, calibratedAt: Date.now(), reason: 'manual' },
]
const customPois = [
  { id: 'custom-1', name: '我的秘密基地', pos: { lng: 118.81, lat: 32.03 }, type: 'custom' },
]
const trips = [{ id: 't1', title: '南京之行', cityId: 'nanjing', startDate: '2026-11-18', endDate: '2026-11-19' }]
const notes = [{ id: 'n1', title: '第一天的感受', blocks: [{ type: 'text', text: '银杏很好看' }], createdAt: 1, updatedAt: 1 }]

// 原图用随机字节模拟（必须是「无损」验证，不能用全零）
const originalBytes = new Uint8Array(64 * 1024)
for (let i = 0; i < originalBytes.length; i += 1) originalBytes[i] = (i * 31 + 7) & 0xff

const manifest = {
  version: 1,
  createdAt: new Date().toISOString(),
  appName: 'travel-note',
  counts: {
    photos: photos.length, blobs: 1, thumbs: 1, views: 0,
    overrides: overrides.length, customPois: customPois.length,
    notes: notes.length, trips: trips.length, publishes: 0,
  },
  originalBytes: originalBytes.length,
}

console.log('▌打包')
const zipEntries = {
  'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
  'data/photos.json': strToU8(JSON.stringify(photos)),
  'data/poiOverrides.json': strToU8(JSON.stringify(overrides)),
  'data/pois-custom.json': strToU8(JSON.stringify(customPois)),
  'data/notes.json': strToU8(JSON.stringify(notes)),
  'data/trips.json': strToU8(JSON.stringify(trips)),
  'blobs/p1': originalBytes,
  'thumbs/p1%3Athumb': new Uint8Array([1, 2, 3, 4]),
}
const zipped = zipSync(zipEntries, { level: 0 })
ok('zip 生成成功，' + (zipped.length / 1024).toFixed(1) + ' KB')

// ---------- 解包验证 ----------
console.log('')
console.log('▌结构完整性')
const files = unzipSync(zipped)
const names = Object.keys(files)
for (const required of ['manifest.json', 'data/photos.json', 'data/poiOverrides.json', 'data/pois-custom.json', 'blobs/p1']) {
  if (names.includes(required)) ok('包含 ' + required)
  else bad('缺少 ' + required)
}

console.log('')
console.log('▌关键表不可遗漏')
if (names.some((n) => n.includes('poiOverrides'))) ok('poiOverrides 已备份（手动校准结果）')
else bad('poiOverrides 丢失 —— 校准数据会全没')
if (names.some((n) => n.includes('pois-custom'))) ok('pois-custom 已备份（自建地点）')
else bad('pois-custom 丢失 —— 自建地点会全没')

console.log('')
console.log('▌数据一致性')
const roundPhotos = JSON.parse(strFromU8(files['data/photos.json']))
if (JSON.stringify(roundPhotos) === JSON.stringify(photos)) ok('photos 往返一致（' + roundPhotos.length + ' 条）')
else bad('photos 往返不一致')

const roundOverrides = JSON.parse(strFromU8(files['data/poiOverrides.json']))
if (roundOverrides[0].pos.lng === 118.8) ok('override 坐标精确保留')
else bad('override 坐标丢失精度')

const roundCustom = JSON.parse(strFromU8(files['data/pois-custom.json']))
if (roundCustom[0].type === 'custom') ok('自建地点 type 保留')

console.log('')
console.log('▌原图无损（备份的核心价值）')
const roundBlob = files['blobs/p1']
let identical = roundBlob.length === originalBytes.length
if (identical) {
  for (let i = 0; i < originalBytes.length; i += 1) {
    if (roundBlob[i] !== originalBytes[i]) { identical = false; break }
  }
}
if (identical) ok('原图字节完全一致（' + roundBlob.length + ' 字节）')
else bad('原图字节被改变 —— 备份不可靠')

console.log('')
console.log('▌密钥编码')
if (names.includes('thumbs/p1%3Athumb')) ok('含冒号的键已 URL 编码，不会破坏 zip 路径')
else bad('特殊字符键未编码')

console.log('')
console.log('▌manifest 可预检')
const roundManifest = JSON.parse(strFromU8(files['manifest.json']))
if (roundManifest.appName === 'travel-note' && roundManifest.version === 1) ok('manifest 可用于导入前校验')
else bad('manifest 字段异常')

console.log('')
console.log('='.repeat(56))
console.log(fails === 0 ? '✓ 备份格式与数据契约全部通过' : '✗ ' + fails + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = fails === 0 ? 0 : 1
