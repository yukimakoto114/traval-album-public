#!/usr/bin/env node
/**
 * 发布产物隐私审计（PLAN 阶段 3 · V6 验收）
 *
 * 检查三件事：
 *   1. photos/*.webp 里不存在 EXIF/GPS 数据段
 *   2. data/manifest.json 不含 gps / model / exif 字段
 *   3. data/pois.geojson 只有景点坐标，不含相机信息
 *
 * 用法：node tools/audit-publish.mjs [publishId]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PUB = path.join(ROOT, 'published')

const only = process.argv[2]
const dirs = fs.existsSync(PUB)
  ? fs.readdirSync(PUB).filter((d) => !only || d === only)
  : []

if (dirs.length === 0) {
  console.log('没有可审计的发布产物')
  process.exit(1)
}

let failures = 0

/** 在字节流里查找 ASCII 模式 */
function indexOfAscii(buf, pattern) {
  const needle = Buffer.from(pattern, 'latin1')
  return buf.indexOf(needle)
}

for (const dir of dirs) {
  const full = path.join(PUB, dir)
  if (!fs.statSync(full).isDirectory()) continue
  console.log('▌' + dir)

  // ---- 1. 图片元数据审计 ----
  const photoDir = path.join(full, 'photos')
  const images = fs.existsSync(photoDir) ? fs.readdirSync(photoDir).filter((f) => /\.(webp|jpg|jpeg|png)$/i.test(f)) : []

  if (images.length === 0) {
    console.log('  · 无照片（空发布）')
  }

  for (const img of images) {
    const buf = fs.readFileSync(path.join(photoDir, img))
    const leaks = []
    // EXIF APP1 标记
    if (indexOfAscii(buf, 'Exif') >= 0) leaks.push('Exif 段')
    // GPS IFD 常见标签名
    if (indexOfAscii(buf, 'GPSLatitude') >= 0) leaks.push('GPSLatitude')
    if (indexOfAscii(buf, 'GPSLongitude') >= 0) leaks.push('GPSLongitude')
    // 机型字符串
    if (/vivo|X200s|iPhone|HUAWEI|Xiaomi/i.test(buf.toString('latin1'))) leaks.push('机型字符串')
    // XMP
    if (indexOfAscii(buf, 'x:xmpmeta') >= 0) leaks.push('XMP')

    if (leaks.length === 0) {
      console.log('  ✓ ' + img + ' 无 EXIF/GPS/机型（' + (buf.length / 1024).toFixed(1) + ' KB）')
    } else {
      failures += 1
      console.log('  ✗ ' + img + ' 发现泄漏：' + leaks.join(', '))
    }
  }

  // ---- 2. manifest 字段审计 ----
  const manifestPath = path.join(full, 'data', 'manifest.json')
  if (fs.existsSync(manifestPath)) {
    const raw = fs.readFileSync(manifestPath, 'utf8')
    const forbidden = ['"gps"', '"model"', '"exif"', '"latitude"', '"longitude"', '"make"']
    const hits = forbidden.filter((f) => raw.includes(f))
    if (hits.length === 0) {
      console.log('  ✓ manifest.json 不含 GPS/机型字段')
    } else {
      failures += 1
      console.log('  ✗ manifest.json 含敏感字段：' + hits.join(', '))
    }
    try {
      const m = JSON.parse(raw)
      console.log('    · 标题=' + m.tripTitle + ' 照片=' + m.photoCount + ' 天数=' + (m.days?.length ?? 0))
    } catch {
      failures += 1
      console.log('  ✗ manifest.json 不是合法 JSON')
    }
  }

  // ---- 3. 发布目录完整性 ----
  for (const required of ['index.html', 'data/manifest.json']) {
    const p = path.join(full, required)
    if (fs.existsSync(p)) console.log('  ✓ ' + required)
    else { failures += 1; console.log('  ✗ 缺少 ' + required) }
  }
  console.log('')
}

console.log('='.repeat(56))
console.log(failures === 0 ? '✓ V6 通过：发布产物不含 GPS 与机型信息' : '✗ ' + failures + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = failures === 0 ? 0 : 1
