#!/usr/bin/env node
/**
 * 从 OpenStreetMap Overpass 拉取南京地铁真实走向（PLAN 阶段 1 · P1-2 数据修正）
 *
 * 为什么改用真实数据：手绘折线的拐点位置错误，会画出严重歪斜的线路（验收不通过）。
 *
 * 关键做法：用 `out geom` 让 Overpass 直接内联每段 way 的坐标，
 * 省掉 `>;out skel` 那种「先取 way 再取 node」的两段式查询——
 * 后者在公共镜像上会超时/502，前者单条线路约 40 秒就能返回。
 *
 * 输出：cities/nanjing/metro.geojson（WGS-84，与存储层口径一致）
 * 用法：node tools/fetch-metro.mjs [--dry] [--force]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'cities', 'nanjing', 'metro.geojson')
const CACHE_DIR = path.join(ROOT, 'tools', '.cache-metro')
const DRY = process.argv.includes('--dry')
const FORCE = process.argv.includes('--force')

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

/** 官方标志色（南京地铁公开配色） */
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

const CODES = Object.keys(LINE_COLORS)
fs.mkdirSync(CACHE_DIR, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function queryOverpass(query, label) {
  for (let round = 0; round < 10; round += 1) {
    const mirror = MIRRORS[round % MIRRORS.length]
    try {
      const res = await fetch(mirror, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'user-agent': 'travel-note/0.1 (course project)',
        },
        signal: AbortSignal.timeout(170000),
      })
      if (res.ok) {
        const text = await res.text()
        if (text.trim().startsWith('{')) return JSON.parse(text)
        console.log(`  [${label}] 非 JSON 响应`)
      } else {
        console.log(`  [${label}] HTTP ${res.status}`)
      }
    } catch (e) {
      console.log(`  [${label}] 网络错误 ${e.message.slice(0, 60)}`)
    }
    const wait = Math.min(40000, 5000 * 2 ** Math.min(round, 3))
    console.log(`  [${label}] 等待 ${Math.round(wait / 1000)}s 后重试（第 ${round + 1} 次）`)
    await sleep(wait)
  }
  return null
}

/** `out geom` 查询：直接把每段 way 的坐标带回来。
 *  用 bbox 而非 area：area 查询要额外解析行政区多边形，公共镜像上更容易 502；
 *  bbox 实测单条线路约 30 秒返回。 */
function buildQuery(code) {
  return `
[out:json][timeout:160];
relation["route"="subway"]["ref"="${code}"](31.4,118.4,32.5,119.3);
out geom;
`
}

function haversine(a, b) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 贪心拼接 way 折线：只接端点距离 < 3km 的片段，避免画出穿越城市的假直线 */
function stitchWays(wayCoordList) {
  if (wayCoordList.length === 0) return []
  if (wayCoordList.length === 1) return wayCoordList[0]

  const remaining = wayCoordList.map((c) => [...c])
  remaining.sort((a, b) => b.length - a.length)
  let merged = remaining.shift()

  while (remaining.length) {
    const tail = merged[merged.length - 1]
    const head = merged[0]
    let best = null
    for (let i = 0; i < remaining.length; i += 1) {
      const seg = remaining[i]
      const candidates = [
        { i, dist: haversine(tail, seg[0]), reverse: false, atStart: false },
        { i, dist: haversine(tail, seg[seg.length - 1]), reverse: true, atStart: false },
        { i, dist: haversine(head, seg[seg.length - 1]), reverse: false, atStart: true },
        { i, dist: haversine(head, seg[0]), reverse: true, atStart: true },
      ]
      for (const c of candidates) if (!best || c.dist < best.dist) best = c
    }
    if (!best || best.dist > 3000) break
    const seg = remaining.splice(best.i, 1)[0]
    const oriented = best.reverse ? [...seg].reverse() : seg
    if (best.atStart) merged = [...oriented.slice(0, -1), ...merged]
    else merged = [...merged, ...oriented.slice(1)]
  }
  return merged
}

/** Douglas–Peucker 抽稀；tolerance 单位为度（6e-5 ≈ 7 米） */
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

function perpendicular(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len
}

const round = (n) => Math.round(n * 1e6) / 1e6

function processLine(code, data) {
  const relations = (data.elements ?? []).filter((e) => e.type === 'relation')
  if (relations.length === 0) return null

  let best = null
  for (const rel of relations) {
    const members = rel.members ?? []
    const wayMembers = members.filter((m) => m.type === 'way' && Array.isArray(m.geometry) && m.geometry.length >= 2)
    const stops = members.filter((m) => m.type === 'node' && (m.role === 'stop' || m.role === 'stop_entry_only' || m.role === 'stop_exit_only'))
    const score = wayMembers.length * 2 + stops.length
    if (!best || score > best.score) best = { rel, wayMembers, stops, score }
  }
  if (!best || best.wayMembers.length === 0) return null

  const segments = best.wayMembers.map((m) => m.geometry.map((p) => [p.lon, p.lat]))
  const coords = stitchWays(segments)
  if (coords.length < 2) return null
  const simplified = simplify(coords, 6e-5)

  const seen = new Set()
  const stations = []
  for (const m of best.stops) {
    if (seen.has(m.ref)) continue
    seen.add(m.ref)
    const g = m.geometry ?? (Array.isArray(m.lat) ? null : null)
    // out geom 会为 node 成员内联 lat/lon
    const lat = m.lat ?? m.geometry?.lat
    const lon = m.lon ?? m.geometry?.lon
    if (typeof lat !== 'number' || typeof lon !== 'number') continue
    stations.push({ id: `osm-${m.ref}`, name: m.tags?.name ?? '', pos: [round(lon), round(lat)] })
  }

  const tags = best.rel.tags ?? {}
  return {
    lineFeature: {
      type: 'Feature',
      properties: {
        id: `metro-line-${code}`,
        code,
        name: (tags.name ?? `地铁${code}号线`).replace(/^南京地铁/, '地铁'),
        color: LINE_COLORS[code],
        type: 'line',
        stationIds: stations.map((s) => s.id),
        source: 'OpenStreetMap',
        osmRelation: best.rel.id,
        pointCount: simplified.length,
        wayCount: best.wayMembers.length,
      },
      geometry: { type: 'LineString', coordinates: simplified.map(([lng, lat]) => [round(lng), round(lat)]) },
    },
    stations,
    relationName: tags.name ?? '',
  }
}

const lineFeatures = []
const stationMap = new Map()

for (const code of CODES) {
  const cacheFile = path.join(CACHE_DIR, `${code}.json`)
  let data = null
  if (!FORCE && fs.existsSync(cacheFile)) {
    const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    if ((cached.elements ?? []).length > 0) {
      data = cached
      console.log(`[${code}] 使用缓存`)
    }
  }
  if (!data) {
    console.log(`[${code}] 请求 Overpass…`)
    data = await queryOverpass(buildQuery(code), code)
    // 只缓存「有实际内容」的响应，避免把 502/空结果写进缓存导致后续跳过
    if (data && (data.elements ?? []).length > 0) fs.writeFileSync(cacheFile, JSON.stringify(data))
    else if (data) console.log(`[${code}] 返回空结果，不写缓存`)
  }
  if (!data) {
    console.log(`[${code}] ✗ 拉取失败，跳过`)
    continue
  }

  const result = processLine(code, data)
  if (!result) {
    console.log(`[${code}] ✗ 无有效几何`)
    continue
  }

  lineFeatures.push(result.lineFeature)
  for (const s of result.stations) {
    const prev = stationMap.get(s.id)
    if (prev) {
      if (!prev.properties.lines.includes(code)) prev.properties.lines.push(code)
      if (!prev.properties.name && s.name) prev.properties.name = s.name
    } else {
      stationMap.set(s.id, {
        type: 'Feature',
        properties: { id: s.id, name: s.name, type: 'station', lines: [code], transfer: false },
        geometry: { type: 'Point', coordinates: s.pos },
      })
    }
  }
  console.log(
    `[${code}] ✓ ${result.lineFeature.geometry.coordinates.length} 点（${result.wayMembers ?? result.lineFeature.properties.wayCount} 段） / ${result.stations.length} 站 — ${result.relationName}`,
  )
  await sleep(2000)
}

for (const f of stationMap.values()) f.properties.transfer = f.properties.lines.length > 1

const collection = {
  type: 'FeatureCollection',
  meta: {
    city: 'nanjing',
    coordSystem: 'wgs84',
    source: 'OpenStreetMap / Overpass API',
    fetchedAt: new Date().toISOString(),
    lineCount: lineFeatures.length,
    stationCount: stationMap.size,
    note: '真实线路走向（OSM way 拼接 + Douglas–Peucker 抽稀），非手绘折线',
  },
  features: [...lineFeatures, ...[...stationMap.values()]],
}

if (DRY) {
  console.log(`\n[dry] 线路 ${lineFeatures.length}，站点 ${stationMap.size}`)
} else {
  fs.writeFileSync(OUT, JSON.stringify(collection))
  console.log(`\n已写入 ${OUT}（${(fs.statSync(OUT).size / 1024).toFixed(0)} KB）`)
}
