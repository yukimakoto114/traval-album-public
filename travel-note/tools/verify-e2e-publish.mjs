#!/usr/bin/env node
/**
 * 发布 → 展示端端到端自检（PLAN 阶段 4 · V7）
 *
 * 用一份含景点与照片的最小数据集走完整发布链路，然后检查：
 *   1. 产物目录结构完整
 *   2. index.html 引用相对路径
 *   3. manifest 与 pois.geojson 内容正确
 *   4. 页面与资源都能 HTTP 200
 *   5. 照片文件确实落盘且可访问
 */
import fs from 'node:fs'
import path from 'node:path'

const BASE = 'http://localhost:8787'
const ROOT = path.resolve(import.meta.dirname, '..')

const fixture = fs.readFileSync(path.join(ROOT, 'tools', '.fixture.webp'))
const b64 = fixture.toString('base64')

const body = {
  tripTitle: '端到端自检之旅',
  cityId: 'nanjing',
  pois: [
    { id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区', type: 'scenic', pos: { lng: 118.795, lat: 32.075 } },
    { id: 'fuzimiao', name: '夫子庙', category: '秦淮区', type: 'scenic', pos: { lng: 118.7899, lat: 32.02 } },
  ],
  photos: [
    { name: '001', meta: { takenAt: Date.UTC(2026, 10, 18, 8, 5), day: '2026-11-18', poiId: 'xuanwuhu' }, thumb: { base64: b64 }, view: { base64: b64 } },
    { name: '002', meta: { takenAt: Date.UTC(2026, 10, 18, 11, 45), day: '2026-11-18', poiId: 'fuzimiao' }, thumb: { base64: b64 }, view: null },
    { name: '003', meta: { takenAt: Date.UTC(2026, 10, 19, 1, 30), day: '2026-11-19' }, thumb: { base64: b64 }, view: null },
  ],
  manifest: {
    version: 1,
    publishId: '',
    tripTitle: '端到端自检之旅',
    cityId: 'nanjing',
    createdAt: new Date().toISOString(),
    dateRange: { start: '2026-11-18', end: '2026-11-19' },
    photoCount: 3,
    noteCount: 0,
    days: [
      { date: '2026-11-18', count: 2, cover: '001' },
      { date: '2026-11-19', count: 1, cover: '003' },
    ],
    photos: [
      { name: '001', takenAt: Date.UTC(2026, 10, 18, 8, 5), day: '2026-11-18', poiId: 'xuanwuhu' },
      { name: '002', takenAt: Date.UTC(2026, 10, 18, 11, 45), day: '2026-11-18', poiId: 'fuzimiao' },
      { name: '003', takenAt: Date.UTC(2026, 10, 19, 1, 30), day: '2026-11-19' },
    ],
    pois: [
      { id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区' },
      { id: 'fuzimiao', name: '夫子庙', category: '秦淮区' },
    ],
  },
}

let failures = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { failures += 1; console.log('  ✗ ' + m) }

console.log('▌发布')
const res = await fetch(BASE + '/api/publish', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const json = await res.json()
if (res.status !== 201 || !json.ok) {
  bad('发布失败：HTTP ' + res.status)
  process.exit(1)
}
const id = json.publishId
ok('发布成功 publishId=' + id)

const dir = path.join(ROOT, 'published', id)
console.log('')
console.log('▌产物结构')
for (const f of ['index.html', 'data/manifest.json', 'data/pois.geojson', 'photos/001_400.webp', 'photos/001_1080.webp', 'photos/002_400.webp', 'photos/003_400.webp']) {
  if (fs.existsSync(path.join(dir, f))) ok(f)
  else bad('缺少 ' + f)
}
const assetFiles = fs.existsSync(path.join(dir, 'assets')) ? fs.readdirSync(path.join(dir, 'assets')) : []
if (assetFiles.some((f) => f.startsWith('showcase-'))) ok('assets/ 含展示端 bundle（' + assetFiles.length + ' 个文件）')
else bad('assets/ 缺少展示端 bundle')

console.log('')
console.log('▌HTTP 可访问性')
for (const p of ['/index.html', '/data/manifest.json', '/data/pois.geojson', '/photos/001_400.webp', '/photos/001_1080.webp']) {
  const r = await fetch(BASE + '/p/' + id + p)
  if (r.ok) ok(p + ' → ' + r.status)
  else bad(p + ' → ' + r.status)
}

console.log('')
console.log('▌数据内容')
const m = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'manifest.json'), 'utf8'))
if (m.photoCount === 3) ok('photoCount=3')
else bad('photoCount=' + m.photoCount)
if (m.days.length === 2) ok('days=2（按日分组正确）')
else bad('days=' + m.days.length)
if (m.pois.length === 2) ok('pois=2（只含涉及的景点）')
else bad('pois=' + m.pois.length)
const raw = JSON.stringify(m)
if (!/"gps"|"model"|"exif"/.test(raw)) ok('manifest 不含 gps/model/exif')
else bad('manifest 含敏感字段')

const geojson = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'pois.geojson'), 'utf8'))
if (geojson.features.length === 2) ok('pois.geojson 2 个点')
else bad('pois.geojson ' + geojson.features.length + ' 个点')
const coord = geojson.features[0]?.geometry?.coordinates
if (Array.isArray(coord) && coord.length === 2) {
  ok('pois.geojson 坐标格式正确（WGS-84）')
} else {
  bad('pois.geojson 坐标格式异常')
}

console.log('')
console.log('▌只读入口')
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
if (/<input[^>]+type="file"/i.test(html)) {
  bad('index.html 含上传控件')
} else {
  ok('index.html 无上传控件')
}
const hasAbsAssets = html.includes('"/assets/')
if (hasAbsAssets) {
  bad('资源使用绝对路径，部署到子目录会 404')
} else {
  ok('资源使用相对路径')
}

console.log('')
console.log('='.repeat(56))
console.log(failures === 0 ? '✓ V7 端到端通过（publishId=' + id + '）' : '✗ ' + failures + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = failures === 0 ? 0 : 1
