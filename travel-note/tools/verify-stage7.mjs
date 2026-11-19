#!/usr/bin/env node
/**
 * 三层数据与汇聚检测验证（PLAN 阶段 7）
 *
 * 覆盖需求 6.2 的合并优先级、F-4.4 的汇聚阈值、F-4.7 的恢复逻辑。
 */
import { resolvePois, detectAggregate, isCalibrated, AGGREGATE_RADIUS_M } from '../src/modules/geoOverride.ts'
import { distanceMeters } from '../src/modules/geo.ts'

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }
const eq = (label, actual, expected) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) ok(label + ' = ' + a)
  else bad(label + ': ' + a + ' ≠ ' + b)
}

// ---- 三层数据合并 ----
console.log('▌三层数据合并（需求 6.2）')
const systemPois = [
  { id: 'xuanwuhu', name: '玄武湖公园', pos: { lng: 118.795, lat: 32.075 }, type: 'scenic' },
  { id: 'fuzimiao', name: '夫子庙', pos: { lng: 118.7899, lat: 32.02 }, type: 'scenic' },
]
const overrides = [
  { poiId: 'xuanwuhu', pos: { lng: 118.8, lat: 32.08 }, calibratedAt: 1, reason: 'manual' },
]
const customPois = [
  { id: 'custom-1', name: '我的秘密基地', pos: { lng: 118.81, lat: 32.03 }, type: 'custom' },
]

const merged = resolvePois(systemPois, overrides, customPois)
eq('合并后数量', merged.length, 3)
eq('玄武湖被 override 覆盖', merged[0].pos, { lng: 118.8, lat: 32.08 })
eq('夫子庙保持原样', merged[1].pos, { lng: 118.7899, lat: 32.02 })
eq('自建地点追加在后', merged[2].id, 'custom-1')
if (systemPois[0].pos.lng === 118.795) ok('原始数据包未被污染（F-4.5）')
else bad('原始数据包被修改了')

// ---- 恢复原始位置 ----
console.log('')
console.log('▌恢复原始位置（需求 F-4.7）')
const restored = resolvePois(systemPois, [], customPois)
eq('清空 override 后回到原坐标', restored[0].pos, { lng: 118.795, lat: 32.075 })
eq('isCalibrated 无覆盖时为 false', isCalibrated('xuanwuhu', []), false)
eq('isCalibrated 有覆盖时为 true', isCalibrated('xuanwuhu', overrides), true)

// ---- 汇聚检测 ----
console.log('')
console.log('▌多点汇聚检测（需求 F-4.4：≥3 张 100m 内）')
const base = { lng: 118.79, lat: 32.04 }
// 三个点相距约 30–60m
const close = [
  { lng: base.lng, lat: base.lat },
  { lng: base.lng + 0.0003, lat: base.lat + 0.0002 },
  { lng: base.lng + 0.0005, lat: base.lat - 0.0003 },
]
const agg = detectAggregate(close)
if (agg && agg.count === 3) ok('3 张聚集 → 触发汇聚（count=' + agg.count + '）')
else bad('应触发汇聚，实际 ' + JSON.stringify(agg))

const far = [
  { lng: base.lng, lat: base.lat },
  { lng: base.lng + 0.05, lat: base.lat },
  { lng: base.lng, lat: base.lat + 0.05 },
]
eq('3 张相距数公里 → 不触发', detectAggregate(far), null)

eq('仅 2 张 → 不触发', detectAggregate(close.slice(0, 2)), null)

// 检查阈值边界
const edge = [
  { lng: base.lng, lat: base.lat },
  { lng: base.lng + 0.0008, lat: base.lat },
  { lng: base.lng, lat: base.lat + 0.0008 },
]
const d = distanceMeters(edge[0], edge[1])
console.log('    · 边缘样本间距 ' + d.toFixed(0) + ' m（阈值 ' + AGGREGATE_RADIUS_M + ' m）')
const edgeAgg = detectAggregate(edge)
if (d <= AGGREGATE_RADIUS_M) {
  if (edgeAgg) ok('阈内样本正确触发')
  else bad('阈内样本未触发')
} else {
  if (!edgeAgg) ok('阈外样本正确不触发')
  else bad('阈外样本误触发')
}

// ---- 汇聚中心是质心 ----
console.log('')
console.log('▌汇聚中心计算')
const agg2 = detectAggregate(close)
if (agg2) {
  const cx = close.reduce((s, p) => s + p.lng, 0) / close.length
  const cy = close.reduce((s, p) => s + p.lat, 0) / close.length
  const diff = distanceMeters(agg2.center, { lng: cx, lat: cy })
  if (diff < 1) ok('汇聚中心 = 样本质心（偏差 ' + diff.toFixed(2) + ' m）')
  else bad('汇聚中心偏离质心 ' + diff.toFixed(1) + ' m')
}

console.log('')
console.log('='.repeat(56))
console.log(fails === 0 ? '✓ 三层数据与汇聚逻辑全部通过' : '✗ ' + fails + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = fails === 0 ? 0 : 1
