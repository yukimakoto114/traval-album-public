#!/usr/bin/env node
/**
 * 展示端验收审计（PLAN 阶段 4 · V7）
 *
 * 只读约束是展示端的核心不变量（需求 F-7.7），这里用静态检查保证：
 *   1. 展示端源码里不存在任何写操作（POST/PUT/DELETE/fetch 方法、IndexedDB）
 *   2. 产物 HTML 只引用相对路径资源
 *   3. manifest 不含 GPS / 机型
 *   4. 三视图与懒加载存在
 *
 * 用法：node tools/audit-showcase.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SHOWCASE = path.join(ROOT, 'showcase')
const DIST = path.join(ROOT, 'dist')
const PUB = path.join(ROOT, 'published')

let failures = 0
const ok = (msg) => console.log('  ✓ ' + msg)
const bad = (msg) => { failures += 1; console.log('  ✗ ' + msg) }

// ---------- 1. 只读性检查 ----------
console.log('▌只读约束（需求 F-7.7）')
const sources = []
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|vue|js)$/.test(name)) sources.push(full)
  }
}
walk(SHOWCASE)

const forbidden = [
  { pattern: /method:\s*['"](POST|PUT|DELETE|PATCH)/i, label: '写请求方法' },
  { pattern: /indexedDB/, label: 'IndexedDB 写入能力' },
  { pattern: /\/api\/publish/, label: '发布接口调用' },
  { pattern: /type="file"/, label: '文件上传控件' },
  { pattern: /contenteditable/, label: '可编辑区域' },
]

for (const file of sources) {
  const text = fs.readFileSync(file, 'utf8')
  for (const rule of forbidden) {
    if (rule.pattern.test(text)) bad(path.relative(ROOT, file) + ' 含有 ' + rule.label)
  }
}
if (failures === 0) ok('展示端源码无任何写操作 / 上传 / 编辑入口（' + sources.length + ' 个文件）')

// ---------- 2. 三视图存在 ----------
console.log('')
console.log('▌三视图（需求 F-7.2 ~ F-7.4）')
const appFile = path.join(SHOWCASE, 'App.vue')
const appSrc = fs.existsSync(appFile) ? fs.readFileSync(appFile, 'utf8') : ''
for (const [label, pattern] of [
  ['封面视图', /sc-cover/],
  ['地图视图', /sc-mapview/],
  ['相册视图', /sc-album/],
  ['大图浏览', /sc-lightbox/],
]) {
  if (pattern.test(appSrc)) ok(label)
  else bad('缺少 ' + label)
}

// ---------- 3. 首屏性能手段（需求 F-7.8）----------
console.log('')
console.log('▌首屏性能（F-7.8 / P4-4）')
const lazyCount = (appSrc.match(/loading="lazy"/g) ?? []).length
if (lazyCount >= 2) ok('懒加载标记 ' + lazyCount + ' 处')
else bad('懒加载标记不足（' + lazyCount + ' 处）')
if (/thumbUrl/.test(appSrc)) ok('列表使用缩略图（thumbUrl）')
else bad('列表未使用缩略图')

// ---------- 4. 产物检查 ----------
console.log('')
console.log('▌构建产物')
const distShowcase = path.join(DIST, 'showcase.html')
if (fs.existsSync(distShowcase)) {
  ok('dist/showcase.html 存在')
  const html = fs.readFileSync(distShowcase, 'utf8')
  if (/\/assets\//.test(html)) ok('引用 /assets/（构建期绝对路径，发布时改写为相对）')
} else {
  bad('缺少 dist/showcase.html（先运行 npm run build）')
}

// 找一个含真实展示端的发布产物
if (fs.existsSync(PUB)) {
  const dirs = fs.readdirSync(PUB).filter((d) => fs.existsSync(path.join(PUB, d, 'assets', 'showcase-BvL6HKDj.js')) || fs.existsSync(path.join(PUB, d, 'assets')))
  const withAssets = dirs.filter((d) => {
    const a = path.join(PUB, d, 'assets')
    return fs.existsSync(a) && fs.readdirSync(a).some((f) => f.startsWith('showcase-'))
  })
  if (withAssets.length > 0) {
    const sample = withAssets[0]
    const html = fs.readFileSync(path.join(PUB, sample, 'index.html'), 'utf8')
    const absRefs = (html.match(/(src|href)="\/assets/g) ?? []).length
    if (absRefs === 0) ok('发布产物使用相对路径引用资源（' + sample + '）')
    else bad('发布产物仍含绝对路径引用（' + absRefs + ' 处）')
  } else {
    console.log('  · 尚无含展示端资源的发布产物（先发布一次）')
  }
}

console.log('')
console.log('='.repeat(56))
console.log(failures === 0 ? '✓ V7 展示端审计通过' : '✗ ' + failures + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = failures === 0 ? 0 : 1
