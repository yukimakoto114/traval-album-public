#!/usr/bin/env node
/**
 * 导入决策逻辑验证（PLAN 阶段 2 · P2-3）
 *
 * 覆盖需求 3.6 的吸附阈值与规则 1/6 的落点后果。
 */
import { decidePlacement, dedupeKey, dayKey } from '../src/modules/import.ts'

const pois = [
  { id: 'xuanwuhu', name: '玄武湖公园', pos: { lng: 118.795, lat: 32.075 }, type: 'scenic' },
  { id: 'fuzimiao', name: '夫子庙', pos: { lng: 118.7899, lat: 32.02 }, type: 'scenic' },
]

let fails = 0
const check = (label, actual, expected) => {
  const ok = actual === expected
  if (!ok) fails++
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + label + ': ' + actual + (ok ? '' : '  期望 ' + expected))
}

console.log('▌吸附阈值（需求 3.6）')
// 距玄武湖约 200m
const near = decidePlacement({ lng: 118.7968, lat: 32.0752 }, 'high', pois)
check('高精度 200m → archived', near.status, 'archived')
check('  归属景点', near.poi?.id, 'xuanwuhu')

// 距玄武湖约 1.2km
const mid = decidePlacement({ lng: 118.806, lat: 32.081 }, 'high', pois)
check('高精度 1.2km → pending', mid.status, 'pending')

// 距玄武湖约 5km（往南）
const far = decidePlacement({ lng: 118.80, lat: 32.03 }, 'high', pois)
check('高精度 5km → unplaced 或 pending', far.status, far.distance > 2000 ? 'unplaced' : 'pending')

console.log('')
console.log('▌规则 6：低精度不自动吸附')
const cellid = decidePlacement({ lng: 118.7968, lat: 32.0752 }, 'low', pois)
check('CELLID 即使很近也 pending', cellid.status, 'pending')

console.log('')
console.log('▌规则 1：无 GPS')
const noGps = decidePlacement(null, 'none', pois)
check('无坐标 → unplaced', noGps.status, 'unplaced')

console.log('')
console.log('▌去重三元组（需求 F-3.14）')
const a = dedupeKey({ sizeBytes: 100, takenAt: 1000, w: 4096, h: 3072 })
const b = dedupeKey({ sizeBytes: 100, takenAt: 1000, w: 4096, h: 3072 })
const c = dedupeKey({ sizeBytes: 101, takenAt: 1000, w: 4096, h: 3072 })
check('相同三元组 → 同键', a === b, true)
check('大小不同 → 不同键', a === c, false)

console.log('')
console.log('▌按天分日（需求 F-3.8）')
const d1 = dayKey(new Date(2026, 10, 18, 16, 5, 28).getTime())
const d2 = dayKey(new Date(2026, 10, 18, 19, 45, 11).getTime())
const d3 = dayKey(new Date(2026, 10, 19, 0, 5, 0).getTime())
check('同一天两时刻同日', d1 === d2, true)
check('  日期值', d1, '2026-11-18')
check('次日自动切分', d3, '2026-11-19')
check('无时间归 unknown', dayKey(null), 'unknown')

console.log('')
console.log(fails === 0 ? '✓ 导入决策逻辑全部通过' : '✗ ' + fails + ' 项未通过')
process.exitCode = fails === 0 ? 0 : 1
