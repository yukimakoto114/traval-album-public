#!/usr/bin/env node
/**
 * 补全地铁站点名称（PLAN 阶段 1 · P1-2 数据修正）
 *
 * 背景：`out geom` 只内联 way 几何与 node 坐标，**不返回 node 的标签**，
 * 所以线路抓取完成后站点全是空名。这里按 node id 批量回查名称。
 *
 * 做法：把所有站点 id 分批（每批 120 个）用 `node(id:...)` 查询，
 * 拿到 name / name:zh，写回 metro.geojson。
 *
 * 用法：node tools/fetch-station-names.mjs [--force]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const METRO = path.join(ROOT, 'cities', 'nanjing', 'metro.geojson')
const CACHE = path.join(ROOT, 'tools', '.cache-station-names.json')
const FORCE = process.argv.includes('--force')

const ENDPOINT = 'https://overpass-api.de/api/interpreter'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!fs.existsSync(METRO)) {
  console.error('缺少 metro.geojson，请先运行 node tools/fetch-metro.mjs')
  process.exit(1)
}

const collection = JSON.parse(fs.readFileSync(METRO, 'utf8'))
const stations = collection.features.filter((f) => f.properties?.type === 'station')
const ids = stations.map((f) => f.properties.id.replace(/^osm-/, ''))
console.log(`站点 ${stations.length} 个，开始补名称…`)

const names = fs.existsSync(CACHE) && !FORCE ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {}
const missing = ids.filter((id) => !names[id])
console.log(`已有名称 ${Object.keys(names).length} 个，待查 ${missing.length} 个`)

const BATCH = 120
for (let i = 0; i < missing.length; i += BATCH) {
  const batch = missing.slice(i, i + BATCH)
  const q = `[out:json][timeout:120];node(id:${batch.join(',')});out tags;`
  let ok = false
  for (let round = 0; round < 8 && !ok; round += 1) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        body: new URLSearchParams({ data: q }),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'travel-note/0.1' },
        signal: AbortSignal.timeout(150000),
      })
      if (!res.ok) {
        console.log(`  批次 ${i / BATCH + 1}: HTTP ${res.status}，重试`)
      } else {
        const text = await res.text()
        if (text.trim().startsWith('{')) {
          const data = JSON.parse(text)
          for (const el of data.elements ?? []) {
            const name = el.tags?.['name:zh'] ?? el.tags?.name ?? ''
            if (name) names[el.id] = name
          }
          ok = true
          console.log(`  批次 ${i / BATCH + 1}: 取到 ${(data.elements ?? []).length} 条`)
        }
      }
    } catch (e) {
      console.log(`  批次 ${i / BATCH + 1}: ${e.message.slice(0, 50)}，重试`)
    }
    if (!ok) await sleep(Math.min(30000, 4000 * 2 ** round))
  }
  fs.writeFileSync(CACHE, JSON.stringify(names))
  await sleep(2000)
}

let renamed = 0
for (const f of stations) {
  const id = f.properties.id.replace(/^osm-/, '')
  const name = names[id]
  if (name && f.properties.name !== name) {
    f.properties.name = name
    renamed += 1
  }
}
// 还没查到的，用线路+序号兜底，避免 UI 显示空
let fallback = 0
for (const f of stations) {
  if (!f.properties.name) {
    fallback += 1
    f.properties.name = `${f.properties.lines[0]}号线站点${fallback}`
  }
}

fs.writeFileSync(METRO, JSON.stringify(collection))
console.log(`完成：重命名 ${renamed} 个，兜底命名 ${fallback} 个`)
const named = stations.filter((f) => !/站点\d+$/.test(f.properties.name)).length
console.log(`有真实站名的站点：${named} / ${stations.length}`)
