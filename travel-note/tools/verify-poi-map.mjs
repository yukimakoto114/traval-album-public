#!/usr/bin/env node
/**
 * 地图落图链路验证（PLAN 阶段 4）
 *
 * 检查「照片归属景点 → 展示端地图出现该点」这条链路是否通：
 *   1. manifest.photos[].poiId 有值
 *   2. manifest.pois 含有对应景点
 *   3. data/pois.geojson 有对应坐标点
 */
import fs from 'node:fs'
import path from 'node:path'

const BASE = 'http://localhost:8787'
const ROOT = path.resolve(import.meta.dirname, '..')

// 最小合法 WebP
const px = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64')
const b64 = px.toString('base64')

const body = {
  tripTitle: '落图链路自检',
  cityId: 'nanjing',
  pois: [
    { id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区', type: 'scenic', pos: { lng: 118.795, lat: 32.075 } },
  ],
  photos: [
    { name: '001', meta: { takenAt: Date.now(), day: '2026-11-18', poiId: 'xuanwuhu' }, thumb: { base64: b64 }, view: { base64: b64 } },
  ],
  manifest: {
    version: 1,
    publishId: '',
    tripTitle: '落图链路自检',
    cityId: 'nanjing',
    createdAt: new Date().toISOString(),
    dateRange: { start: '2026-11-18', end: '2026-11-18' },
    photoCount: 1,
    noteCount: 0,
    days: [{ date: '2026-11-18', count: 1, cover: '001' }],
    photos: [{ name: '001', takenAt: Date.now(), day: '2026-11-18', poiId: 'xuanwuhu' }],
    pois: [{ id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区' }],
  },
}

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }

const res = await fetch(BASE + '/api/publish', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const json = await res.json()
if (!json.ok) { console.log('发布失败'); process.exit(1) }
const id = json.publishId
console.log('▌发布 ' + id)

const dir = path.join(ROOT, 'published', id)
const m = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'manifest.json'), 'utf8'))

console.log('')
console.log('▌地图落图数据')
const withPoi = m.photos.filter((p) => p.poiId)
if (withPoi.length === 1) ok('1 张照片有 poiId=' + withPoi[0].poiId)
else bad('有 poiId 的照片数=' + withPoi.length)
if (m.pois.length === 1) ok('manifest.pois 含 1 个景点')
else bad('manifest.pois=' + m.pois.length)

const geo = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'pois.geojson'), 'utf8'))
if (geo.features.length === 1) ok('pois.geojson 含 1 个点')
else bad('pois.geojson=' + geo.features.length)
const coords = geo.features[0]?.geometry?.coordinates
if (Array.isArray(coords) && Math.abs(coords[0] - 118.795) < 1e-6) ok('坐标正确 ' + JSON.stringify(coords))
else bad('坐标异常 ' + JSON.stringify(coords))

// 展示端构建产物里必须包含地图渲染逻辑
const bundle = fs.readdirSync(path.join(dir, 'assets')).find((f) => f.startsWith('showcase-') && f.endsWith('.js'))
const js = fs.readFileSync(path.join(dir, 'assets', bundle), 'utf8')
console.log('')
console.log('▌展示端地图能力')
if (js.includes('sc-marker')) ok('bundle 含景点 marker 渲染')
else bad('bundle 缺少 marker 渲染')
if (js.includes('autonavi')) ok('bundle 含高德瓦片地址')
else bad('bundle 缺少瓦片地址')

console.log('')
console.log(fails === 0 ? '✓ 落图链路通过：http://10.6.11.15:8787/p/' + id : '✗ ' + fails + ' 项未通过')
process.exitCode = fails === 0 ? 0 : 1
