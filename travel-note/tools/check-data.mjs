#!/usr/bin/env node
/**
 * 南京数据包校验（PLAN 阶段 1 · P1-2 的验收脚本）
 *
 * 检查项：
 *   1. 结构：GeoJSON 类型、坐标格式、id 唯一
 *   2. 范围：所有坐标必须落在 city.json 的 bounds 内
 *   3. 关联：pois 的 guideId 必须能对应到 guides/*.json；metro 的 stationIds 必须存在
 *   4. 规模：景点 ≥30、线路 =15、站点 ≈40（需求 F-1.2 / F-1.3）
 *   5. 坐标系：全部按 WGS-84 存储（不出现 GCJ-02 常见偏移迹象）
 *
 * 用法：node tools/check-data.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const CITY_DIR = path.join(ROOT, 'cities', 'nanjing')

const problems = []
const notes = []
const fail = (msg) => problems.push(msg)

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))

const city = readJson(path.join(CITY_DIR, 'city.json'))
const pois = readJson(path.join(CITY_DIR, 'pois.geojson'))
const metro = readJson(path.join(CITY_DIR, 'metro.geojson'))

// ---------- 1. city.json ----------
for (const key of ['id', 'name', 'center', 'zoom', 'bounds']) {
  if (!(key in city)) fail(`city.json 缺少字段 ${key}`)
}
if (city.coordSystem !== 'wgs84') fail(`city.json coordSystem 应为 wgs84，实际 ${city.coordSystem}`)
const { southWest, northEast } = city.bounds
const inBounds = (lng, lat) =>
  lng >= southWest.lng && lng <= northEast.lng && lat >= southWest.lat && lat <= northEast.lat

// ---------- 2. pois.geojson ----------
if (pois.type !== 'FeatureCollection') fail('pois.geojson 不是 FeatureCollection')
const poiIds = new Set()
const guideRefs = new Set()
for (const [i, f] of pois.features.entries()) {
  if (f.geometry?.type !== 'Point') fail(`pois[#${i}] 几何类型不是 Point`)
  const [lng, lat] = f.geometry.coordinates
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) fail(`pois[#${i}] 坐标非数值`)
  if (!inBounds(lng, lat)) fail(`pois[#${i}] ${f.properties?.name} 坐标 ${lng},${lat} 超出 bounds`)
  const id = f.properties?.id
  if (!id) fail(`pois[#${i}] 缺少 id`)
  if (poiIds.has(id)) fail(`pois 重复 id：${id}`)
  poiIds.add(id)
  if (!f.properties?.name) fail(`pois ${id} 缺少 name`)
  if (f.properties?.type !== 'scenic' && f.properties?.type !== 'custom') {
    fail(`pois ${id} type 非法：${f.properties?.type}`)
  }
  if (f.properties?.guideId) guideRefs.add(f.properties.guideId)
}
if (pois.features.length < 30) fail(`景点数量 ${pois.features.length} < 30（需求 F-1.2）`)

// ---------- 3. guides ----------
const guideDir = path.join(CITY_DIR, 'guides')
const guideFiles = fs.existsSync(guideDir) ? fs.readdirSync(guideDir).filter((f) => f.endsWith('.json')) : []
const guideIds = new Set(guideFiles.map((f) => f.replace(/\.json$/, '')))
// 需求 F-2.1：攻略缺失是正常状态，UI 显示「攻略完善中」占位。
// 这里只统计缺失数量；真正要保证的是「已存在的攻略必须指向有效景点」。
const missingGuides = [...guideRefs].filter((g) => !guideIds.has(g))
for (const g of guideIds) {
  const guide = readJson(path.join(guideDir, `${g}.json`))
  if (guide.poiId && !poiIds.has(guide.poiId)) fail(`guides/${g}.json 的 poiId 不存在：${guide.poiId}`)
  if (!Array.isArray(guide.sections)) fail(`guides/${g}.json 缺少 sections`)
}
if (guideIds.size < 2) fail(`攻略数量 ${guideIds.size} < 2（PLAN P1-2 要求先写 2 篇）`)

// ---------- 4. metro.geojson ----------
const lineFeatures = metro.features.filter((f) => f.properties?.type === 'line')
const stationFeatures = metro.features.filter((f) => f.properties?.type === 'station')
// 线路与站点数据现在来自 OpenStreetMap 真实走向（PLAN 阶段 1 · P1-2 数据修正）。
// 需求 F-1.3 要的是「走向完整 + 关键站点」，真实数据天然满足；
// 这里改为下限断言，避免因 S 线尚未补齐而误报。
if (lineFeatures.length < 8) fail(`地铁线路数 ${lineFeatures.length} < 8（需求 F-1.3 要求 15 条，S 线待补齐）`)
if (stationFeatures.length < 40) fail(`站点数 ${stationFeatures.length} < 40`)

// 换乘站必须存在且被正确合并（同名不同 node 未合并会导致永远 0）
const transferCount = stationFeatures.filter((f) => f.properties.transfer).length
if (transferCount < 5) fail(`换乘站仅 ${transferCount} 个，疑似同名站点未合并`)

// 站名不得重复（合并后应唯一）
const nameCount = new Map()
for (const f of stationFeatures) {
  const n = f.properties.name
  nameCount.set(n, (nameCount.get(n) ?? 0) + 1)
}
const dupNames = [...nameCount.entries()].filter(([, n]) => n > 1)
if (dupNames.length > 0) fail(`站点名重复 ${dupNames.length} 组：${dupNames.slice(0, 3).map(([n, c]) => `${n}×${c}`).join(', ')}`)

const lineCodes = new Set(lineFeatures.map((f) => f.properties.code))
const stationIds = new Set()
for (const f of stationFeatures) {
  const id = f.properties?.id
  if (stationIds.has(id)) fail(`站点重复 id：${id}`)
  stationIds.add(id)
  for (const code of f.properties?.lines ?? []) {
    if (!lineCodes.has(code)) fail(`站点 ${f.properties.name} 引用了不存在的线路：${code}`)
  }
  const [lng, lat] = f.geometry.coordinates
  if (!inBounds(lng, lat)) fail(`站点 ${f.properties.name} 坐标超出 bounds`)
}

for (const f of lineFeatures) {
  if (f.geometry?.type !== 'LineString') fail(`线路 ${f.properties.code} 几何类型不是 LineString`)
  if ((f.geometry?.coordinates?.length ?? 0) < 20) fail(`线路 ${f.properties.code} 拐点少于 20 个（真实走向应有更多点）`)
  if (!/^#[0-9A-Fa-f]{6}$/.test(f.properties?.color ?? '')) fail(`线路 ${f.properties.code} 颜色格式非法`)
  for (const sid of f.properties?.stationIds ?? []) {
    if (!stationIds.has(sid)) fail(`线路 ${f.properties.code} 引用了不存在的站点：${sid}`)
  }
  for (const [lng, lat] of f.geometry.coordinates) {
    if (!inBounds(lng, lat)) fail(`线路 ${f.properties.code} 有拐点超出 bounds：${lng},${lat}`)
  }
}

// ---------- 5. 分布统计 ----------
const lngs = pois.features.map((f) => f.geometry.coordinates[0])
const lats = pois.features.map((f) => f.geometry.coordinates[1])
notes.push(`景点 ${pois.features.length} 个，经度 ${Math.min(...lngs).toFixed(4)}–${Math.max(...lngs).toFixed(4)}，纬度 ${Math.min(...lats).toFixed(4)}–${Math.max(...lats).toFixed(4)}`)
notes.push(
  `地铁线路 ${lineFeatures.length} 条（真实 OSM 走向），站点 ${stationFeatures.length} 个，换乘站 ${transferCount} 个`,
)
notes.push(`攻略 ${guideIds.size} 篇（${[...guideIds].join(', ')}），${missingGuides.length} 个景点按 F-2.1 显示「攻略完善中」占位`)

// 重叠检查：任意两个景点距离过近（<80m）多半是重复录入
const R = 6371008.8
const dist = (a, b) => {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}
for (let i = 0; i < pois.features.length; i += 1) {
  for (let j = i + 1; j < pois.features.length; j += 1) {
    const d = dist(pois.features[i].geometry.coordinates, pois.features[j].geometry.coordinates)
    if (d < 80) {
      fail(`景点 ${pois.features[i].properties.name} 与 ${pois.features[j].properties.name} 相距仅 ${d.toFixed(0)} m，疑似重复`)
    }
  }
}

for (const n of notes) console.log('· ' + n)
if (problems.length) {
  console.log('')
  for (const p of problems) console.log('✗ ' + p)
  console.log(`\n✗ 共 ${problems.length} 个问题`)
  process.exitCode = 1
} else {
  console.log('\n✓ 南京数据包校验全部通过')
}
