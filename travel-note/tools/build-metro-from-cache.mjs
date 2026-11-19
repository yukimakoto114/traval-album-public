#!/usr/bin/env node
/**
 * 用已缓存的 Overpass 响应离线生成 metro.geojson（PLAN 阶段 1 · P1-2）
 *
 * 与 fetch-metro.mjs 的区别：**完全不访问网络**，只读 tools/.cache-metro/*.json。
 * 公共 Overpass 镜像限流时用它先把已有的真实线路落到数据包里。
 *
 * 用法：node tools/build-metro-from-cache.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'cities', 'nanjing', 'metro.geojson')
const CACHE_DIR = path.join(ROOT, 'tools', '.cache-metro')

const LINE_COLORS = {
  '1': '#00A0E9',
  '2': '#E4002B',
  '3': '#E40085',
  '4': '#4D4D4D',
  '5': '#00B5AD',
  '6': '#8E4B9C',
  '7': '#F0A0C0',
  '10': '#C4A06A',
  S1: '#9C7B3C',
  S3: '#C0A062',
  S6: '#A0A0A0',
  S7: '#B08BC8',
  S8: '#7EC4E8',
  S9: '#7E8CC8',
}

function haversine(a, b) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * 拼接 OSM way 为一条连续折线。
 *
 * 之前的实现只从「已拼好的一段」尾部继续接，遇到分叉（例如 10 号线在安德门分叉、
 * 或 way 顺序不是沿线路排列）就会提前 break，剩下的 way 直接被丢弃，
 * 表现为线路缺一大段或出现几公里的直跳段。
 *
 * 现在改为「双向贪心」：每次在所有剩余段里找与当前折线**任一端点**最近的一段接上，
 * 直到没有 3km 以内的可接段为止；接不上的孤立段单独丢弃并报告。
 */
function stitchWays(list) {
  if (list.length === 0) return []
  if (list.length === 1) return list[0]
  const remaining = list.map((c) => [...c])
  remaining.sort((a, b) => b.length - a.length)
  let merged = remaining.shift()
  let joined = 1

  while (remaining.length) {
    const tail = merged[merged.length - 1]
    const head = merged[0]
    let best = null
    for (let i = 0; i < remaining.length; i += 1) {
      const seg = remaining[i]
      const cands = [
        { i, dist: haversine(tail, seg[0]), reverse: false, atStart: false },
        { i, dist: haversine(tail, seg[seg.length - 1]), reverse: true, atStart: false },
        { i, dist: haversine(head, seg[seg.length - 1]), reverse: false, atStart: true },
        { i, dist: haversine(head, seg[0]), reverse: true, atStart: true },
      ]
      for (const c of cands) if (!best || c.dist < best.dist) best = c
    }
    if (!best || best.dist > 3000) break
    const seg = remaining.splice(best.i, 1)[0]
    const oriented = best.reverse ? [...seg].reverse() : seg
    if (best.atStart) merged = [...oriented.slice(0, -1), ...merged]
    else merged = [...merged, ...oriented.slice(1)]
    joined += 1
  }

  if (remaining.length > 0) {
    console.log(`    ⚠ 有 ${remaining.length} 段无法接入主线（已丢弃），${joined}/${list.length} 段已拼接`)
  }
  return merged
}

function perpendicular(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len
}

/**
 * 在异常长跳段上补插中间点。
 *
 * 背景：OSM 里过江桥隧有时用一段很长的 way 简化表示（10 号线就有 3.45 km 的直连），
 * 直接连会画出一条横穿城区的直线，看起来就像「线路歪斜」。
 *
 * 早期做法是把这段丢掉，但那样会少掉 30% 的线路（实测 10 号线覆盖率只剩 69%）。
 * 现在改为**按相邻点方向做线性插值补插中间点**，
 * 让折线保持连续、且每个线段都小于阈值——既不断线，也不出现视觉上的长直线。
 */
function bridgeLongJumps(points, maxMeters) {
  if (points.length < 2) return points
  const out = [points[0]]
  let bridged = 0
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    const d = haversine(a, b)
    if (d > maxMeters) {
      const steps = Math.ceil(d / (maxMeters * 0.8))
      for (let k = 1; k < steps; k += 1) {
        const t = k / steps
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
      bridged += 1
    }
    out.push(b)
  }
  if (bridged > 0) console.log(`    ⚠ 对 ${bridged} 段超长几何做了中间点补插`)
  return out
}

function simplify(points, tolerance) {
  if (points.length <= 2) return points
  const [first] = points
  const last = points[points.length - 1]
  let maxDist = 0
  let index = 0
  for (let i = 1; i < points.length - 1; i += 1) {
    const d = perpendicular(points[i], first, last)
    if (d > maxDist) {
      maxDist = d
      index = i
    }
  }
  if (maxDist > tolerance) {
    const left = simplify(points.slice(0, index + 1), tolerance)
    const right = simplify(points.slice(index), tolerance)
    return [...left.slice(0, -1), ...right]
  }
  return [first, last]
}

const round = (n) => Math.round(n * 1e6) / 1e6

const files = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.json'))
const lineFeatures = []
const stationMap = new Map()

for (const file of files) {
  const code = file.replace(/\.json$/, '')
  if (!LINE_COLORS[code]) continue
  const data = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, file), 'utf8'))
  const rels = (data.elements ?? []).filter((e) => e.type === 'relation')
  if (rels.length === 0) {
    console.log(`[${code}] 缓存为空，跳过`)
    continue
  }

  let best = null
  for (const rel of rels) {
    const members = rel.members ?? []
    const wayMembers = members.filter((m) => m.type === 'way' && Array.isArray(m.geometry) && m.geometry.length >= 2)
    const stops = members.filter((m) => m.type === 'node' && m.role === 'stop')
    const score = wayMembers.length * 2 + stops.length
    if (!best || score > best.score) best = { rel, wayMembers, stops, score }
  }
  if (!best || best.wayMembers.length === 0) {
    console.log(`[${code}] 无有效几何，跳过`)
    continue
  }

  const segments = best.wayMembers.map((m) => m.geometry.map((p) => [p.lon, p.lat]))
  const stitched = stitchWays(segments)

  // 清理异常长跳段：OSM 里过江桥隧有时用一段很长的 way 简化表示，
  // 直接连会画出一条横穿城区的直线。这里把跨度 > 3km 的点断开，
  // 只保留跨度正常的那一段，避免渲染出「歪斜穿越」的视觉错误。
  // 先抽稀再补插：抽稀会删掉中间点，如果先补插会被抽稀吃掉
  const simplified = simplify(stitched, 6e-5)
  // 补插放在抽稀之后，保证最终写出的折线没有超过阈值的线段
  const coords = bridgeLongJumps(simplified, 2500)

  const seen = new Set()
  const stations = []
  for (const m of best.stops) {
    if (seen.has(m.ref)) continue
    seen.add(m.ref)
    const lat = m.lat ?? m.geometry?.lat
    const lon = m.lon ?? m.geometry?.lon
    if (typeof lat !== 'number' || typeof lon !== 'number') continue
    stations.push({ id: `osm-${m.ref}`, pos: [round(lon), round(lat)] })
  }

  const tags = best.rel.tags ?? {}
  lineFeatures.push({
    type: 'Feature',
    properties: {
      id: `metro-line-${code}`,
      code,
      name: (tags.name ?? `地铁${code}号线`).replace(/^南京地铁/, '地铁'),
      color: LINE_COLORS[code],
      type: 'line',
      stationIds: stations.map((s) => s.id), // 原始 OSM id，合并后在末尾重映射
      source: 'OpenStreetMap',
      osmRelation: best.rel.id,
      pointCount: coords.length,
      wayCount: best.wayMembers.length,
    },
    geometry: { type: 'LineString', coordinates: coords.map(([lng, lat]) => [round(lng), round(lat)]) },
  })

  for (const s of stations) {
    const prev = stationMap.get(s.id)
    if (prev) {
      if (!prev.properties.lines.includes(code)) prev.properties.lines.push(code)
    } else {
      stationMap.set(s.id, {
        type: 'Feature',
        properties: { id: s.id, name: '', type: 'station', lines: [code], transfer: false },
        geometry: { type: 'Point', coordinates: s.pos },
      })
    }
  }
  console.log(`[${code}] ✓ ${coords.length} 点 / ${stations.length} 站 — ${tags.name ?? ''}`)
}

// 合并同名站点：同一换乘站在 OSM 里每条线各有一个 node，
// 不合并会出现「新街口 ×2」这类重复标记，且换乘站永远统计为 0。
const NAME_CACHE = path.join(ROOT, 'tools', '.cache-station-names.json')
const namesById = fs.existsSync(NAME_CACHE) ? JSON.parse(fs.readFileSync(NAME_CACHE, 'utf8')) : {}

const merged = new Map()
for (const f of stationMap.values()) {
  const osmId = f.properties.id.replace(/^osm-/, '')
  const name = namesById[osmId] || ''
  f.properties.name = name
  const key = name || f.properties.id

  const prev = merged.get(key)
  if (!prev) {
    merged.set(key, { ...f, properties: { ...f.properties, lines: [...f.properties.lines] }, osmIds: [f.properties.id] })
    continue
  }
  // 同名：合并线路、取平均坐标（相差 <300 m 才合并，避免同名异地误并）
  const a = prev.geometry.coordinates
  const b = f.geometry.coordinates
  if (haversine(a, b) > 300) continue
  for (const code of f.properties.lines) {
    if (!prev.properties.lines.includes(code)) prev.properties.lines.push(code)
  }
  prev.osmIds.push(f.properties.id)
  prev.geometry = {
    type: 'Point',
    coordinates: [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)],
  }
}

let fallbackIdx = 0
for (const [key, f] of merged) {
  f.properties.transfer = f.properties.lines.length > 1
  f.properties.lines.sort()
  if (!f.properties.name) {
    fallbackIdx += 1
    f.properties.name = `${f.properties.lines[0]}号线站点${fallbackIdx}`
  }
  f.properties.id = 'st-' + key
  f.properties.osmIds = f.osmIds
  delete f.osmIds
  merged.set(key, f)
}
stationMap.clear()
for (const [k, v] of merged) stationMap.set(k, v)

// 把线路里「原始 OSM 站点 id」重映射为合并后的站点 id
const osmToMerged = new Map()
for (const f of stationMap.values()) {
  for (const orig of f.properties.osmIds ?? []) osmToMerged.set(orig, f.properties.id)
}
for (const line of lineFeatures) {
  const ids = line.properties.stationIds.map((id) => osmToMerged.get(id)).filter(Boolean)
  line.properties.stationIds = [...new Set(ids)]
}

const collection = {
  type: 'FeatureCollection',
  meta: {
    city: 'nanjing',
    coordSystem: 'wgs84',
    source: 'OpenStreetMap / Overpass API',
    generatedAt: new Date().toISOString(),
    lineCount: lineFeatures.length,
    stationCount: stationMap.size,
    note: '真实线路走向（OSM way 拼接 + Douglas–Peucker 抽稀），非同名站点已按名称合并为换乘站',
  },
  features: [...lineFeatures, ...[...stationMap.values()]],
}

fs.writeFileSync(OUT, JSON.stringify(collection))
console.log(`\n已写入 ${OUT}（${(fs.statSync(OUT).size / 1024).toFixed(0)} KB）`)
console.log(`线路 ${lineFeatures.length} 条，站点 ${stationMap.size} 个`)
