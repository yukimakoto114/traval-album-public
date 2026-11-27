/**
 * HTTP 接口（PLAN 阶段 0 · P0-3，阶段 3 扩展）
 *
 * 路由：
 *   GET  /api/ping            联通性探针
 *   GET  /api/lan             局域网地址信息
 *   POST /api/publish         写入发布产物
 *   GET  /p/:id/*             发布产物静态托管
 *   GET  /api/publishes       发布记录列表
 *   DELETE /api/publishes/:id 下线发布
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { buildUrls } from './lan.mjs'

export const SERVICE_NAME = 'travel-note'
export const SERVICE_PHASE = 'phase-3'

const MAX_BODY_BYTES = 512 * 1024 * 1024
const PUBLISH_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

export function mimeOf(file) {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
  res.end(text)
}

export function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (size === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400 }))
      }
    })
    req.on('error', reject)
  })
}

export function createPublishId(now = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  const stamp =
    now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
    '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
  const rand = Math.random().toString(36).slice(2, 6)
  return stamp + '-' + rand
}

export function handlePing(req, res) {
  sendJson(res, 200, {
    ok: true,
    service: SERVICE_NAME,
    phase: SERVICE_PHASE,
    pid: process.pid,
    node: process.version,
    platform: process.platform,
    serverTime: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  })
}

/**
 * 优雅停机（npm run stop 用）
 *
 * 为什么不让 stop 脚本去 taskkill：Windows 上按端口找 PID 要 netstat，
 * 且 taskkill 属于「结束别的进程」，容易被安全软件拦。
 * 反过来说，服务自己最清楚自己该什么时候停 —— 收到请求就体面地关掉。
 * 只允许本机回环地址调用：这个接口不能暴露给局域网里随便什么人。
 */
export function handleShutdown(req, res, { server } = {}) {
  const remote = req.socket?.remoteAddress ?? ''
  const isLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)
  if (!isLocal) {
    sendJson(res, 403, { ok: false, error: '只有本机可以调用停机接口' })
    return
  }
  sendJson(res, 200, { ok: true, stopping: true, pid: process.pid })
  const close = () => {
    try {
      server?.close?.(() => process.exit(0))
    } catch {
      process.exit(0)
    }
    // 兜底：有长连接没释放时也别赖着
    setTimeout(() => process.exit(0), 1500).unref?.()
  }
  setTimeout(close, 60).unref?.()
}

export async function handleLan(req, res, { port }) {
  const info = await buildUrls(port)
  sendJson(res, 200, {
    ok: true,
    port: info.port,
    protocol: info.protocol,
    primary: info.primary,
    defaultRoute: info.defaultRoute,
    addresses: info.addresses,
    urls: info.urls,
  })
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

/**
 * 把 dist/ 里的展示端产物复制进发布目录。
 *
 * dist/showcase.html 由 Vite 多页构建产出，引用 /assets/xxx.js。
 * 这里做两件事：
 *   1. showcase.html → published/{id}/index.html，并把绝对路径 /assets/ 改成相对 ./assets/
 *   2. dist/assets/* → published/{id}/assets/
 */
async function copyShowcase(root, dir) {
  const distDir = path.join(root, 'dist')
  const showcaseHtml = path.join(distDir, 'showcase.html')
  const assetsDir = path.join(distDir, 'assets')
  if (!fs.existsSync(showcaseHtml)) return false

  let html = await fsp.readFile(showcaseHtml, 'utf8')
  // 产物要被放在 /p/{id}/ 下，绝对路径 /assets/ 会指到站点根，必须改相对路径
  html = html.replaceAll('"/assets/', '"./assets/').replaceAll("'/assets/", "'./assets/")
  await fsp.writeFile(path.join(dir, 'index.html'), html, 'utf8')

  if (fs.existsSync(assetsDir)) {
    await fsp.cp(assetsDir, path.join(dir, 'assets'), { recursive: true, force: true })
  }
  return true
}

function protocolOf(req) {
  return req.socket?.encrypted ? 'https' : 'http'
}

function hostOf(req, port) {
  const host = String(req.headers.host ?? '')
  return host || 'localhost:' + port
}

/**
 * 追加一条发布记录到 LOG_PUBLISH.md（PLAN 阶段 3 增强）
 *
 * 为什么要落盘记录：发布产物是磁盘上的静态目录，时间一长会积累几十个，
 * 没有索引就无法判断哪个能删、哪个是演示要用的。
 * 用 Markdown 是因为它既机器可解析，也能直接当文档看。
 */
async function appendPublishLog(root, entry) {
  const logPath = path.join(root, 'LOG_PUBLISH.md')
  const header = [
    '# 发布记录',
    '',
    '> 每次发布自动追加一行。**删除发布目录不会删掉这里的记录**，保留历史便于回溯。',
    '',
    '| 发布时间 | publishId | 标题 | 照片数 | 占用 | 链接 |',
    '|---|---|---|---|---|---|',
    '',
  ].join('\n')

  let body = fs.existsSync(logPath) ? await fsp.readFile(logPath, 'utf8') : header
  if (!body.includes('| 发布时间 |')) body = header + body

  const d = new Date(entry.createdAt)
  const pad = (n) => String(n).padStart(2, '0')
  const stamp =
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())

  const safeTitle = String(entry.tripTitle).replace(/[|]/g, '/')
  const sizeText = entry.sizeKB != null ? (entry.sizeKB / 1024).toFixed(1) + ' MB' : '-'
  const row =
    '| ' + stamp +
    ' | `' + entry.publishId + '`' +
    ' | ' + safeTitle +
    ' | ' + entry.photoCount +
    ' | ' + sizeText +
    ' | [打开](/p/' + entry.publishId + ') |'

  // 插到表格最后一行的下面，保持时间正序
  const lines = body.split('\n')
  let insertAt = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith('|') && !lines[i].includes('发布时间')) insertAt = i
  }
  if (insertAt >= 0) lines.splice(insertAt + 1, 0, row)
  else lines.push(row)

  await fsp.writeFile(logPath, lines.join('\n'), 'utf8')
}

/** 计算目录占用（字节） */
async function dirSize(dir) {
  let total = 0
  const walk = async (p) => {
    for (const name of await fsp.readdir(p)) {
      const full = path.join(p, name)
      const s = await fsp.stat(full)
      if (s.isDirectory()) await walk(full)
      else total += s.size
    }
  }
  if (fs.existsSync(dir)) await walk(dir)
  return total
}

/** 发表记录列表 */
export async function handleListPublishes(req, res, { root, port }) {
  const base = path.join(root, 'published')
  if (!fs.existsSync(base)) return sendJson(res, 200, { ok: true, items: [] })
  const items = []
  for (const name of fs.readdirSync(base)) {
    if (!PUBLISH_ID_RE.test(name)) continue
    const manifestPath = path.join(base, name, 'data', 'manifest.json')
    if (!fs.existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      items.push({
        publishId: name,
        tripTitle: manifest.tripTitle,
        photoCount: manifest.photoCount,
        createdAt: manifest.createdAt,
        url: '/p/' + name,
      })
    } catch {
      // 跳过损坏的目录
    }
  }
  // 附带占用大小，便于用户判断该删哪个
  for (const item of items) {
    try {
      item.sizeBytes = await dirSize(path.join(base, item.publishId))
    } catch {
      item.sizeBytes = 0
    }
  }

  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  sendJson(res, 200, { ok: true, items })
}

/**
 * 批量清理发布（PLAN 阶段 3 增强）
 *
 * 三种模式：ids（指定）/ keepLatest（每个标题保留最新 N 个）/ olderThanDays（按天数）
 */
export async function handleCleanupPublishes(req, res, { root }) {
  const body = await readJsonBody(req)
  const base = path.join(root, 'published')
  if (!fs.existsSync(base)) return sendJson(res, 200, { ok: true, removed: [], freedBytes: 0 })

  const all = []
  for (const name of fs.readdirSync(base)) {
    if (!PUBLISH_ID_RE.test(name)) continue
    const manifestPath = path.join(base, name, 'data', 'manifest.json')
    let title = name
    let createdAt = 0
    if (fs.existsSync(manifestPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        title = m.tripTitle ?? name
        createdAt = Date.parse(m.createdAt) || 0
      } catch {
        // 忽略损坏的 manifest
      }
    }
    all.push({ publishId: name, title, createdAt, sizeBytes: await dirSize(path.join(base, name)) })
  }

  let targets = []
  if (Array.isArray(body.ids) && body.ids.length > 0) {
    targets = all.filter((a) => body.ids.includes(a.publishId))
  } else if (typeof body.keepLatest === 'number' && body.keepLatest >= 0) {
    const groups = new Map()
    for (const item of all) {
      if (!groups.has(item.title)) groups.set(item.title, [])
      groups.get(item.title).push(item)
    }
    for (const list of groups.values()) {
      list.sort((a, b) => b.createdAt - a.createdAt)
      targets.push(...list.slice(body.keepLatest))
    }
  } else if (typeof body.olderThanDays === 'number' && body.olderThanDays > 0) {
    const cutoff = Date.now() - body.olderThanDays * 86400000
    targets = all.filter((a) => a.createdAt > 0 && a.createdAt < cutoff)
  }

  // dryRun：只回报「会删哪些」，不真正删。
  // 破坏性操作必须先能预览，否则用户点一下就可能清空所有历史。
  const dryRun = body.dryRun === true
  const preview = targets.map((t) => ({
    publishId: t.publishId,
    title: t.title,
    sizeBytes: t.sizeBytes,
  }))

  if (dryRun) {
    return sendJson(res, 200, {
      ok: true,
      dryRun: true,
      wouldRemove: preview,
      freedBytes: preview.reduce((s, t) => s + t.sizeBytes, 0),
    })
  }

  let freedBytes = 0
  const removed = []
  const baseResolved = path.resolve(base) + path.sep
  const trashDir = path.join(root, '.trash')
  await fsp.mkdir(trashDir, { recursive: true })

  for (const t of targets) {
    const resolved = path.resolve(path.join(base, t.publishId))
    if (!resolved.startsWith(baseResolved)) continue
    freedBytes += t.sizeBytes
    // 软删除：先移到 .trash 而不是 rm，留出反悔窗口。
    // 磁盘上真正清理由用户手动删除 .trash 或调用 purge 接口完成。
    try {
      await fsp.rename(resolved, path.join(trashDir, t.publishId))
    } catch {
      await fsp.cp(resolved, path.join(trashDir, t.publishId), { recursive: true, force: true })
      await fsp.rm(resolved, { recursive: true, force: true })
    }
    removed.push(t.publishId)
  }

  sendJson(res, 200, { ok: true, removed, freedBytes, trashDir: '.trash' })
}

/** 回收站列表 */
export async function handleListTrash(req, res, { root }) {
  const trashDir = path.join(root, '.trash')
  if (!fs.existsSync(trashDir)) return sendJson(res, 200, { ok: true, items: [] })
  const items = []
  for (const name of await fsp.readdir(trashDir)) {
    const full = path.join(trashDir, name)
    try {
      const st = await fsp.stat(full)
      if (!st.isDirectory()) continue
      const manifestPath = path.join(full, 'data', 'manifest.json')
      let title = name
      let createdAt = null
      if (fs.existsSync(manifestPath)) {
        try {
          const m = JSON.parse(await fsp.readFile(manifestPath, 'utf8'))
          title = m.tripTitle ?? name
          createdAt = m.createdAt ?? null
        } catch {
          // 损坏则用目录名
        }
      }
      items.push({
        publishId: name,
        title,
        createdAt,
        removedAt: st.mtime.toISOString(),
        sizeBytes: await dirSize(full),
      })
    } catch {
      // 跳过
    }
  }
  items.sort((a, b) => String(b.removedAt).localeCompare(String(a.removedAt)))
  sendJson(res, 200, { ok: true, items })
}

/** 从回收站恢复 */
export async function handleRestoreTrash(req, res, publishId, { root }) {
  if (!PUBLISH_ID_RE.test(publishId)) return sendJson(res, 400, { ok: false, error: '非法 id' })
  const from = path.join(root, '.trash', publishId)
  const to = path.join(root, 'published', publishId)
  if (!fs.existsSync(from)) return sendJson(res, 404, { ok: false, error: '回收站中没有该发布' })
  await fsp.mkdir(path.join(root, 'published'), { recursive: true })
  await fsp.rename(from, to).catch(async () => {
    await fsp.cp(from, to, { recursive: true, force: true })
    await fsp.rm(from, { recursive: true, force: true })
  })
  sendJson(res, 200, { ok: true, publishId, restored: true })
}

/** 清空回收站（真正释放磁盘） */
export async function handlePurgeTrash(req, res, { root }) {
  const trashDir = path.join(root, '.trash')
  if (!fs.existsSync(trashDir)) return sendJson(res, 200, { ok: true, freedBytes: 0 })
  let freed = 0
  for (const name of await fsp.readdir(trashDir)) {
    const full = path.join(trashDir, name)
    freed += await dirSize(full)
  }
  await fsp.rm(trashDir, { recursive: true, force: true })
  sendJson(res, 200, { ok: true, freedBytes: freed })
}

/** 下线发布（删除目录） */
export async function handleDeletePublish(req, res, publishId, { root }) {
  if (!PUBLISH_ID_RE.test(publishId)) return sendJson(res, 400, { ok: false, error: '非法的发布 id' })
  const dir = path.join(root, 'published', publishId)
  const base = path.resolve(root, 'published')
  if (!path.resolve(dir).startsWith(base + path.sep)) {
    return sendJson(res, 403, { ok: false, error: '路径越界' })
  }
  if (!fs.existsSync(dir)) return sendJson(res, 404, { ok: false, error: '发布不存在' })
  // 同样走软删除，给用户反悔的机会
  const trashDir = path.join(root, '.trash')
  await fsp.mkdir(trashDir, { recursive: true })
  let moved = false
  try {
    await fsp.rename(dir, path.join(trashDir, publishId))
    moved = true
  } catch {
    await fsp.cp(dir, path.join(trashDir, publishId), { recursive: true, force: true })
    await fsp.rm(dir, { recursive: true, force: true })
    moved = true
  }
  sendJson(res, 200, { ok: true, publishId, movedToTrash: moved })
}

/**
 * POST /api/publish —— 写入发布产物（阶段 3）
 *
 * 客户端只上传**重编码后的 WebP**，服务端做纯落盘，不做图像处理：
 * 这样 EXIF 在源头就不存在，服务端也没有机会把原图写进产物。
 */
export async function handlePublish(req, res, { root, port }) {
  const body = await readJsonBody(req)
  const tripTitle = typeof body.tripTitle === 'string' && body.tripTitle.trim() ? body.tripTitle.trim() : '未命名旅行'
  const photos = Array.isArray(body.photos) ? body.photos : []
  const manifestIn = body.manifest ?? {}

  const publishId = typeof body.publishId === 'string' && PUBLISH_ID_RE.test(body.publishId) ? body.publishId : createPublishId()
  const dir = path.join(root, 'published', publishId)

  await fsp.mkdir(path.join(dir, 'photos'), { recursive: true })
  await fsp.mkdir(path.join(dir, 'data'), { recursive: true })
  await fsp.mkdir(path.join(dir, 'assets'), { recursive: true })

  let written = 0
  for (const p of photos) {
    const name = String(p?.name ?? '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!name) continue
    if (p.thumb?.base64) {
      await fsp.writeFile(path.join(dir, 'photos', name + '_400.webp'), Buffer.from(p.thumb.base64, 'base64'))
    }
    if (p.view?.base64) {
      await fsp.writeFile(path.join(dir, 'photos', name + '_1080.webp'), Buffer.from(p.view.base64, 'base64'))
    }
    written += 1
  }

  const manifest = {
    ...manifestIn,
    publishId,
    tripTitle,
    photoCount: written,
  }
  await fsp.writeFile(path.join(dir, 'data', 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

  const pois = Array.isArray(body.pois) ? body.pois : []
  const publishPois = {
    type: 'FeatureCollection',
    meta: { coordSystem: 'wgs84', generatedAt: new Date().toISOString() },
    features: pois
      .filter((p) => p && typeof p.pos?.lng === 'number' && typeof p.pos?.lat === 'number')
      .map((p) => ({
        type: 'Feature',
        properties: { id: p.id, name: p.name, category: p.category ?? null, type: p.type ?? 'scenic', description: p.description ?? null, level: p.level ?? 1, parentId: p.parentId ?? null },
        geometry: { type: 'Point', coordinates: [p.pos.lng, p.pos.lat] },
      })),
  }
  await fsp.writeFile(path.join(dir, 'data', 'pois.geojson'), JSON.stringify(publishPois), 'utf8')

  // 复制展示端产物（PLAN 阶段 4 · P4-1）
  // 把 dist/showcase.html 改写成产物目录的 index.html，并把 assets 一并拷过去，
  // 这样整个 published/{id}/ 拷到任意静态服务器都能独立运行。
  const copied = await copyShowcase(root, dir)
  if (!copied) {
    // 没构建过展示端时给出可读的降级页，而不是白屏
    await fsp.writeFile(
      path.join(dir, 'index.html'),
      '<!doctype html>\n<html lang="zh-CN">\n  <head><meta charset="utf-8" /><title>' +
        escapeHtml(tripTitle) +
        '</title></head>\n  <body style="font-family:system-ui;padding:40px;background:#0b0d12;color:#f2f5fa">\n    <h1>' +
        escapeHtml(tripTitle) +
        '</h1>\n    <p>共 ' +
        String(written) +
        ' 张照片。</p>\n    <p>展示端尚未构建：请先运行 <code>npm run build</code> 再发布。</p>\n    <p><a style="color:#6ba9ff" href="./data/manifest.json">manifest.json</a></p>\n  </body>\n</html>\n',
      'utf8',
    )
  }

  // 记录到 LOG_PUBLISH.md（失败不影响发布本身）
  try {
    await appendPublishLog(root, {
      publishId,
      tripTitle,
      photoCount: written,
      createdAt: manifest.createdAt ?? new Date().toISOString(),
      sizeKB: (await dirSize(dir)) / 1024,
    })
  } catch (err) {
    console.warn('[travel-note] 写发布日志失败：', err?.message ?? err)
  }

  const publishUrl = protocolOf(req) + '://' + hostOf(req, port) + '/p/' + publishId
  sendJson(res, 201, {
    ok: true,
    publishId,
    dir: path.relative(root, dir).replaceAll('\\', '/'),
    url: publishUrl,
    manifest,
  })
}

/** GET /p/:id/* —— 发布产物静态托管 */
export async function servePublished(req, res, urlPath, { root }) {
  const match = /^\/p\/([^/]+)(\/.*)?$/.exec(urlPath)
  if (!match) return false

  const publishId = decodeURIComponent(match[1])
  if (!PUBLISH_ID_RE.test(publishId)) {
    sendText(res, 400, '非法的发布 id')
    return true
  }

  const dir = path.join(root, 'published', publishId)
  if (!fs.existsSync(dir)) {
    sendText(res, 404, '发布产物不存在：' + publishId)
    return true
  }

  // ⚠️ 没有末尾斜杠时必须重定向。
  // 页面里用的是相对路径 ./assets/ 与 ./data/，
  // 浏览器按当前 URL 的「最后一个 / 之后」解析基准：
  //   /p/{id}   → 基准是 /p/       → ./assets/ 变成 /p/assets/      ❌ 404 白屏
  //   /p/{id}/  → 基准是 /p/{id}/  → ./assets/ 变成 /p/{id}/assets/ ✅
  // 手机扫码的地址通常不带结尾斜杠，所以这一步是必须的。
  if (!match[2]) {
    const location = '/p/' + encodeURIComponent(publishId) + '/'
    res.writeHead(301, { location, 'cache-control': 'no-store' })
    res.end()
    return true
  }

  let rel = decodeURIComponent(match[2] ?? '/')
  if (rel.endsWith('/') || rel === '') rel += 'index.html'

  const target = path.resolve(dir, '.' + (rel.startsWith('/') ? rel : '/' + rel))
  const baseWithSep = path.resolve(dir) + path.sep
  if (target !== path.resolve(dir, 'index.html') && !target.startsWith(baseWithSep)) {
    sendText(res, 403, '禁止访问发布目录之外的文件')
    return true
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    sendText(res, 404, '文件不存在')
    return true
  }

  const stat = await fsp.stat(target)
  res.writeHead(200, {
    'content-type': mimeOf(target),
    'content-length': stat.size,
    'cache-control': path.extname(target) === '.html' ? 'no-store' : 'public, max-age=300',
  })
  fs.createReadStream(target).pipe(res)
  return true
}
