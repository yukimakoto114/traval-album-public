#!/usr/bin/env node
/**
 * 阶段 6 静态审计（PLAN 阶段 6 · P6-1/P6-2/P6-3/P6-4 验收）
 *
 * 阶段 6 的 UI 依赖浏览器 IndexedDB 与 canvas，无法在 node 端直接跑，
 * 所以这里验证**数据契约与只读约束**（与 audit-showcase / audit-publish 同款思路）：
 *   1. 详情页接线：App.vue 引入并渲染 PoiDetailPanel，点击景点可打开
 *   2. 详情页读攻略 + 照片墙 + 相关日记（F-2.1 / F-2.2 / F-2.3）
 *   3. 大图浏览只读派生图，绝不读原图（隐私：原图含 EXIF）
 *   4. 批注归一化坐标 0–1（viewBox 0 0 1 1），四类形状齐全
 *   5. 日记 CRUD 落库
 *
 * 用法：node tools/verify-stage6.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }

const app = read('src/App.vue')
const detail = read('src/components/PoiDetailPanel.vue')
const lightbox = read('src/components/PhotoLightbox.vue')
const annotator = read('src/components/Annotator.vue')
const db = read('src/modules/db.ts')

console.log('▌详情页接线（P6-1）')
if (app.includes("import PoiDetailPanel")) ok('App.vue 引入 PoiDetailPanel')
else bad('App.vue 未引入 PoiDetailPanel')
if (app.includes('<PoiDetailPanel') && app.includes('openDetail')) ok('点击景点可打开详情抽屉')
else bad('缺少打开详情抽屉的入口')

console.log('')
console.log('▌详情页内容（F-2.1 / F-2.2 / F-2.3）')
if (detail.includes('loadGuide')) ok('攻略区读 guides/{poiId}.json')
else bad('详情页未读攻略')
if (detail.includes('listPhotos') && detail.includes('dateFilter')) ok('照片墙 + 日期筛选（按拍摄时间倒序）')
else bad('照片墙或日期筛选缺失')
if (detail.includes('listNotes') && detail.includes("b.type === 'poi'")) ok('相关日记：列出引用本景点的笔记')
else bad('相关日记缺失')

console.log('')
console.log('▌大图浏览只读派生图（P6-3，隐私关键）')
if (lightbox.includes('getViewBlob') && lightbox.includes('getThumbBlob')) ok('优先 2048px 展示图，回退缩略图')
else bad('大图浏览未读派生图')
if (!lightbox.includes('getPhotoBlob')) ok('绝不读原图（原图含 EXIF）')
else bad('大图浏览读了原图，隐私泄露风险')
if (lightbox.includes('exif.model') && lightbox.includes('dateTimeOriginal')) ok('EXIF 面板展示机型与时间')
else bad('EXIF 面板缺失')

console.log('')
console.log('▌图片批注归一化（P6-4，F-5.3）')
if (annotator.includes('viewBox="0 0 1 1"')) ok('批注坐标归一化 0–1（viewBox 0 0 1 1）')
else bad('批注坐标未归一化')
for (const t of ['rect', 'circle', 'arrow', 'text']) {
  if (annotator.includes("'" + t + "'")) ok('形状 ' + t + ' 已实现')
  else bad('形状 ' + t + ' 缺失')
}

console.log('')
console.log('▌日记 CRUD 落库（P6-1 相关日记）')
for (const fn of ['listNotes', 'createNote', 'updateNote', 'deleteNote', 'saveAnnotations']) {
  if (db.includes('export async function ' + fn)) ok(fn + ' 已实现')
  else bad(fn + ' 缺失')
}

console.log('')
console.log('='.repeat(56))
console.log(fails === 0 ? '✓ 阶段 6 静态审计全部通过' : '✗ ' + fails + ' 项未通过')
console.log('='.repeat(56))
process.exitCode = fails === 0 ? 0 : 1
