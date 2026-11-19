#!/usr/bin/env node
/**
 * 坐标系转换交叉验证（PLAN 阶段 1 · P1-1 的验收脚本）
 *
 * 用第三方实现 gcoord 作为参照，逐点比对自研版的 wgs84ToGcj02 / gcj02ToWgs84。
 * 同时报告偏移量与距离，确认落在「300–700 米」这一南京地区的经验区间内。
 *
 * 用法：node tools/check-coord.mjs
 */
import { wgs84ToGcj02, gcj02ToWgs84, outOfChina } from '../src/utils/coord.ts'
import gcoord from 'gcoord'

const EARTH_RADIUS_M = 6371008.8
function distanceMeters(a, b) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** [说明, lng, lat] */
const samples = [
  ['样张 B / 南京大学鼓楼校区（需求 3.4 基准点）', 118.7741, 32.057111],
  ['中山陵', 118.8536, 32.06],
  ['夫子庙', 118.7899, 32.02],
  ['新街口', 118.784, 32.0415],
  ['南京南站', 118.7969, 31.9684],
  ['北京 天安门（区域抽查）', 116.3912, 39.9062],
  ['境外 东京（不应偏移）', 139.7671, 35.6812],
]

let maxDelta = 0
let failed = 0

for (const [label, lng, lat] of samples) {
  const [myLng, myLat] = wgs84ToGcj02(lng, lat)
  const [refLng, refLat] = gcoord.transform([lng, lat], gcoord.WGS84, gcoord.GCJ02)
  const deltaM = distanceMeters([myLng, myLat], [refLng, refLat])

  const [backLng, backLat] = gcj02ToWgs84(myLng, myLat)
  const roundTripM = distanceMeters([backLng, backLat], [lng, lat])

  const shiftM = outOfChina(lng, lat) ? 0 : distanceMeters([lng, lat], [myLng, myLat])
  maxDelta = Math.max(maxDelta, deltaM)

  console.log(`${label}`)
  console.log(`  WGS-84  ${lng.toFixed(6)}, ${lat.toFixed(6)}`)
  console.log(`  自研    ${myLng.toFixed(6)}, ${myLat.toFixed(6)}`)
  console.log(`  gcoord  ${refLng.toFixed(6)}, ${refLat.toFixed(6)}`)
  console.log(`  与参照差 ${(deltaM * 100).toFixed(2)} cm ；偏移量 ${shiftM.toFixed(1)} m ；往返误差 ${(roundTripM * 100).toFixed(2)} cm`)
  console.log('')

  if (deltaM > 1) failed += 1
  if (roundTripM > 1) failed += 1
}

// 南京基准点单独断言：偏移量必须落在 300–700 米
const base = samples[0]
const [bLng, bLat] = wgs84ToGcj02(base[1], base[2])
const baseShift = distanceMeters([base[1], base[2]], [bLng, bLat])
console.log(`南京基准点偏移量 = ${baseShift.toFixed(1)} m（经验区间 300–700 m）`)

if (baseShift < 300 || baseShift > 700) {
  console.log('✗ 偏移量不在经验区间，转换可能有问题')
  failed += 1
}

console.log(failed === 0 ? `\n✓ 全部通过（与 gcoord 最大偏差 ${(maxDelta * 100).toFixed(2)} cm）` : `\n✗ ${failed} 项未通过`)
process.exitCode = failed === 0 ? 0 : 1
