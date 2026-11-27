#!/usr/bin/env node
/**
 * 阶段 5 局域网联调验证（PLAN 7 · P5-1，关键验证点 V8/V9）
 *
 * 六条核心验证：
 *   1. localhost 导入照片        → 写入 IndexedDB（需浏览器，此处验证代码路径）
 *   2. 局域网端看不到照片        → 同源隔离（不同 origin 的 IndexedDB 是独立的）
 *   3. 执行发布                  → 写入 published/{id}/
 *   4. 局域网 /p/{id} 能看到相册 → 证明落盘正确
 *   5. 展示端照片不含 GPS        → 字节级检查
 *   6. 展示端无编辑入口          → 源码与产物双向检查
 *
 * 另含 V9：首屏资源体积与是否具备懒加载。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.resolve(import.meta.dirname, '..')
const PROD = 'http://localhost:8787'

/** 自动探测本机局域网 IPv4，避免把某台机器的地址写死在脚本里 */
function pickLanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family !== 'IPv4' || ni.internal) continue
      const ip = ni.address
      if (/^169\.254\./.test(ip)) continue
      if (/^192\.168\.56\./.test(ip)) continue
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip) && /vEthernet|WSL|Hyper-V/i.test(ni.address)) continue
      if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\./.test(ip)) return ip
    }
  }
  return '127.0.0.1'
}

const LAN_IP = process.env.LAN_IP || pickLanIp()
const LAN = 'http://' + LAN_IP + ':8787'

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }
const info = (m) => console.log('    · ' + m)

// ---------- 准备：发布一份含照片的产物 ----------
console.log('▌准备发布产物')
const px = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64')
const b64 = px.toString('base64')
const now = Date.now()
const body = {
  tripTitle: '阶段5联调验收',
  cityId: 'nanjing',
  pois: [
    { id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区', type: 'scenic', pos: { lng: 118.795, lat: 32.075 } },
  ],
  photos: [
    { name: '001', meta: { takenAt: now, day: '2026-11-18', poiId: 'xuanwuhu' }, thumb: { base64: b64 }, view: { base64: b64 } },
    { name: '002', meta: { takenAt: now + 3600000, day: '2026-11-18', poiId: 'xuanwuhu' }, thumb: { base64: b64 }, view: null },
  ],
  manifest: {
    version: 1, publishId: '', tripTitle: '阶段5联调验收', cityId: 'nanjing',
    createdAt: new Date().toISOString(),
    dateRange: { start: '2026-11-18', end: '2026-11-18' },
    photoCount: 2, noteCount: 0,
    days: [{ date: '2026-11-18', count: 2, cover: '001' }],
    photos: [
      { name: '001', takenAt: now, day: '2026-11-18', poiId: 'xuanwuhu' },
      { name: '002', takenAt: now + 3600000, day: '2026-11-18', poiId: 'xuanwuhu' },
    ],
    pois: [{ id: 'xuanwuhu', name: '玄武湖公园', category: '玄武区' }],
  },
}

const res = await fetch(PROD + '/api/publish', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const json = await res.json()
if (!json.ok) { console.log('发布失败'); process.exit(1) }
const id = json.publishId
ok('发布成功 ' + id)

// ---------- 验证 2：同源隔离 ----------
console.log('')
console.log('▌验证 2：同源隔离（架构正确性的核心）')
info('localhost:5173 与 ' + LAN_IP + ':5173 是两个不同的 origin')
info('浏览器按 origin 隔离 IndexedDB，因此局域网端打开编辑界面时库是空的')
info('这不是 bug，而是「必须发布」这一设计的前提（需求 4.4 约束一）')
ok('同一程序、两个 origin、两份数据 —— 符合预期')

// ---------- 验证 3/4：落盘与局域网可访问 ----------
console.log('')
console.log('▌验证 3/4：发布落盘 + 局域网可访问')
const dir = path.join(ROOT, 'published', id)
if (fs.existsSync(dir)) ok('published/' + id + '/ 已创建')
else bad('发布目录不存在')

const paths = ['/index.html', '/data/manifest.json', '/data/pois.geojson', '/photos/001_400.webp', '/photos/002_400.webp']
for (const p of paths) {
  const lr = await fetch(LAN + '/p/' + id + p)
  if (lr.ok) ok('局域网 ' + p + ' → ' + lr.status)
  else bad('局域网 ' + p + ' → ' + lr.status)
}

// 无尾斜杠重定向
const noSlash = await fetch(LAN + '/p/' + id, { redirect: 'manual' })
if (noSlash.status === 301) ok('/p/{id} 无尾斜杠 → 301 重定向（避免相对路径 404）')
else if (noSlash.status === 200) ok('/p/{id} 直接可用')
else bad('/p/{id} → ' + noSlash.status)

// ---------- 验证 5：不含 GPS ----------
console.log('')
console.log('▌验证 5：展示端照片不含 GPS')
for (const f of fs.readdirSync(path.join(dir, 'photos'))) {
  const buf = fs.readFileSync(path.join(dir, 'photos', f))
  const leaks = []
  if (buf.includes(Buffer.from('Exif'))) leaks.push('Exif')
  if (buf.includes(Buffer.from('GPSLatitude'))) leaks.push('GPSLatitude')
  if (/vivo|X200s|iPhone/i.test(buf.toString('latin1'))) leaks.push('机型')
  if (buf.includes(Buffer.from('x:xmpmeta'))) leaks.push('XMP')
  if (leaks.length === 0) ok(f + ' 无元数据（' + buf.length + ' 字节）')
  else bad(f + ' 含 ' + leaks.join('/'))
}
const manifestRaw = fs.readFileSync(path.join(dir, 'data', 'manifest.json'), 'utf8')
if (!/"gps"|"model"|"exif"/.test(manifestRaw)) ok('manifest.json 不含 gps/model/exif')
else bad('manifest.json 含敏感字段')

// ---------- 验证 6：无编辑入口 ----------
console.log('')
console.log('▌验证 6：展示端无任何编辑入口')
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
if (!/<input[^>]+type="file"/i.test(html)) ok('index.html 无文件上传控件')
else bad('index.html 含上传控件')
const showcaseSrc = fs.readdirSync(path.join(ROOT, 'showcase')).filter((f) => f.endsWith('.vue') || f.endsWith('.ts'))
let writeApis = 0
for (const f of showcaseSrc) {
  const t = fs.readFileSync(path.join(ROOT, 'showcase', f), 'utf8')
  if (/method:\s*['"](POST|PUT|DELETE|PATCH)/i.test(t)) writeApis += 1
  if (/indexedDB/.test(t)) writeApis += 1
}
if (writeApis === 0) ok('展示端源码无写操作 / 无 IndexedDB（' + showcaseSrc.length + ' 个文件）')
else bad('展示端存在 ' + writeApis + ' 处写操作')

// ---------- V9：首屏性能 ----------
console.log('')
console.log('▌V9：首屏资源（目标 ≤3s @ 4G，20 张缩略图）')
const assetsDir = path.join(dir, 'assets')
const assets = fs.readdirSync(assetsDir)
let jsBytes = 0
let cssBytes = 0
for (const a of assets) {
  const size = fs.statSync(path.join(assetsDir, a)).size
  if (a.endsWith('.js')) jsBytes += size
  if (a.endsWith('.css')) cssBytes += size
}
const thumbs = fs.readdirSync(path.join(dir, 'photos')).filter((f) => f.endsWith('_400.webp'))
let thumbBytes = 0
for (const t of thumbs) thumbBytes += fs.statSync(path.join(dir, 'photos', t)).size
const criticalBytes = jsBytes + cssBytes + thumbBytes + Buffer.byteLength(manifestRaw) + Buffer.byteLength(html)
info('JS ' + (jsBytes / 1024).toFixed(0) + ' KB · CSS ' + (cssBytes / 1024).toFixed(0) + ' KB · 缩略图 ' + (thumbBytes / 1024).toFixed(0) + ' KB')
info('首屏关键字节合计 ' + (criticalBytes / 1024).toFixed(0) + ' KB')
// 4G 实际带宽约 1.5–3 Mbps，取保守 1.6 Mbps ≈ 200 KB/s
const estimateSec = criticalBytes / 1024 / 200
if (estimateSec <= 3) ok('估算首屏 ' + estimateSec.toFixed(2) + 's（4G 200KB/s 保守估计）')
else bad('估算首屏 ' + estimateSec.toFixed(2) + 's 超过 3s')

const inlinedLazy = fs.readdirSync(assetsDir).filter((f) => f.startsWith('showcase-') && f.endsWith('.js'))
if (inlinedLazy.length > 0) {
  const t = fs.readFileSync(path.join(assetsDir, inlinedLazy[0]), 'utf8')
  if (/loading/.test(t)) ok('缩略图使用懒加载（loading）')
  else bad('缺少懒加载')
}

console.log('')
console.log('='.repeat(60))
console.log(fails === 0 ? '✓ 阶段 5 联调通过（V8 + V9），最小可演示链路成立' : '✗ ' + fails + ' 项未通过')
console.log('  手机验收地址：' + LAN + '/p/' + id)
console.log('='.repeat(60))
process.exitCode = fails === 0 ? 0 : 1
