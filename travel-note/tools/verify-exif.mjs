#!/usr/bin/env node
/**
 * EXIF 移植验证（PLAN 阶段 2 · P2-1 验收，对应关键验证点 V4）
 *
 * 把 TypeScript 版解析结果与 exif_check.py 的基准值逐字段比对。
 * 基准值来自实际运行 Python 脚本的输出。
 *
 * 用法：node tools/verify-exif.mjs [图片路径...]
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseExif, naiveTruncationRatio } from '../src/modules/exif/index.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const WORKSPACE = path.resolve(ROOT, '..')

const samples = process.argv.slice(2)
if (samples.length === 0) {
  samples.push(
    path.join(WORKSPACE, 'IMG_20261118_155426.jpg'),
    path.join(WORKSPACE, 'IMG_20261118_160528.jpg'),
  )
}

/**
 * Python 基准值（来自 exif_check.py 实跑结果）
 * 注意：155426 = 样张 A（无 GPS、Model 为占位符 --），160528 = 样张 B（有 GPS、CELLID 低精度）
 */
const EXPECTED = {
  'IMG_20261118_155426.jpg': {
    format: 'JPEG', modelFinal: 'vivo X200s', modelRaw: '--', makeRaw: '--', makeClean: null,
    gps: null, accuracy: 'none',
    takenAt: '2026:11:18 19:45:11', takenAtSource: 'exif-original',
    isMotionPhoto: false, gainMap: true, motionphotoSemantic: false, ftypOffset: -1,
    firstFFD9: 10348, realSos: 715421, watermark: true,
  },
  'IMG_20261118_160528.jpg': {
    format: 'JPEG', modelFinal: 'vivo X200s', modelRaw: 'vivo X200s', makeRaw: 'vivo', makeClean: 'vivo',
    gps: { lat: 32.057111, lon: 118.7741 }, accuracy: 'low',
    takenAt: '2026:11:18 16:05:28', takenAtSource: 'exif-original',
    isMotionPhoto: false, gainMap: true, motionphotoSemantic: false, ftypOffset: -1,
    firstFFD9: 10282, realSos: 698822, watermark: true,
  },
}

let failures = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  const suffix = ok ? '' : '  期望 ' + JSON.stringify(expected)
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + label + ': ' + JSON.stringify(actual) + suffix)
}

for (const file of samples) {
  const base = path.basename(file)
  if (!fs.existsSync(file)) {
    console.log('✗ 文件不存在：' + file)
    failures += 1
    continue
  }

  const buf = fs.readFileSync(file)
  const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  const r = parseExif(data)
  const exp = EXPECTED[base]

  console.log('')
  console.log('▌' + base + '  (' + data.length.toLocaleString() + ' bytes)')
  console.log('  格式=' + r.format + '  机型=' + r.model + '  精度=' + r.gps.accuracy + '  动态=' + r.motion.isMotionPhoto)
  if (!exp) { console.log('  （无基准值，仅输出解析结果）'); continue }

  check('format', r.format, exp.format)
  check('Model 最终值', r.model, exp.modelFinal)
  check('Model 原始值', r.modelRaw, exp.modelRaw)
  check('Make 原始值', r.makeRaw, exp.makeRaw)
  check('Make 过滤后', r.make, exp.makeClean)
  check('DateTimeOriginal', r.dateTimeOriginal, exp.takenAt)
  check('takenAtSource', r.takenAtSource, exp.takenAtSource)
  check('GPS 精度', r.gps.accuracy, exp.accuracy)

  if (exp.gps === null) {
    check('GPS 坐标', r.gps.value, null)
  } else {
    const got = r.gps.value
    const ok = Boolean(got && Math.abs(got.lat - exp.gps.lat) < 1e-6 && Math.abs(got.lng - exp.gps.lon) < 1e-6)
    if (!ok) failures += 1
    const shown = got ? got.lat.toFixed(6) + ', ' + got.lng.toFixed(6) : 'null'
    console.log('  ' + (ok ? '✓' : '✗') + ' GPS 坐标: ' + shown + '  期望 ' + exp.gps.lat + ', ' + exp.gps.lon)
  }

  check('判定为动态照片', r.motion.isMotionPhoto, exp.isMotionPhoto)
  check('XMP GainMap', r.motion.semanticGainMap, exp.gainMap)
  check('XMP MotionPhoto 语义', r.motion.semanticMotionPhoto, exp.motionphotoSemantic)
  check('ftyp 偏移', r.motion.ftypOffset, exp.ftypOffset)
  check('第一个 FFD9', r.jpeg?.firstFFD9, exp.firstFFD9)
  check('真实 SOS', r.jpeg?.realSos, exp.realSos)
  check('烧录水印', r.hasBurnedWatermark, exp.watermark)

  const ratio = naiveTruncationRatio(data)
  const rule3 = ratio < 0.5
  if (!rule3) failures += 1
  console.log('  ' + (rule3 ? '✓' : '✗') + ' 规则3 不做朴素截断: 按首个 EOI 只剩 ' + (ratio * 100).toFixed(1) + '%')
}

console.log('')
console.log('='.repeat(64))
console.log(failures === 0 ? '✓ 全部字段与 Python 基准一致（V4 通过）' : '✗ ' + failures + ' 个字段与基准不符')
console.log('='.repeat(64))
process.exitCode = failures === 0 ? 0 : 1
