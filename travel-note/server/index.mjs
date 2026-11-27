#!/usr/bin/env node
/**
 * 本机 Node 服务（PLAN 阶段 0 · P0-3.1）
 *
 * 单一进程同时承担三件事：
 *   1. /api/*   —— 编辑端调用的接口
 *   2. /p/:id/* —— 发布产物静态托管（局域网只读展示端）
 *   3. 其余路径 —— 托管 dist/ 构建产物；未构建时给出明确提示
 *
 * 端口默认 8787，可用 PORT 环境变量覆盖。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  handlePing,
  handleLan,
  handlePublish,
  handleListPublishes,
  handleDeletePublish,
  handleCleanupPublishes,
  handleListTrash,
  handleRestoreTrash,
  handlePurgeTrash,
  servePublished,
  handleShutdown,
  sendJson,
  sendText,
  mimeOf,
} from './api.mjs'
import { printLanBanner } from './lan.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'

/** 托管 dist/ 静态文件 */
function serveDist(req, res, urlPath) {
  if (!fs.existsSync(DIST)) {
    sendText(
      res,
      200,
      [
        'travel-note 服务已启动，但尚未构建前端产物。',
        '',
        '开发模式：  pnpm dev      （Vite，端口 5173，带热更新）',
        '生产模式：  pnpm build && pnpm start',
        '',
        `接口自检：  http://localhost:${PORT}/api/ping`,
      ].join('\n'),
      'text/plain; charset=utf-8',
    )
    return true
  }

  let rel = decodeURIComponent(urlPath)
  if (rel.endsWith('/')) rel += 'index.html'
  let target = path.resolve(DIST, '.' + (rel.startsWith('/') ? rel : '/' + rel))

  const baseWithSep = path.resolve(DIST) + path.sep
  if (target !== DIST && !target.startsWith(baseWithSep)) {
    sendText(res, 403, '禁止访问')
    return true
  }

  // SPA 回退
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    target = path.join(DIST, 'index.html')
    if (!fs.existsSync(target)) {
      sendText(res, 404, '资源不存在')
      return true
    }
  }

  const stat = fs.statSync(target)
  res.writeHead(200, {
    'content-type': mimeOf(target),
    'content-length': stat.size,
    'cache-control': 'no-cache',
  })
  fs.createReadStream(target).pipe(res)
  return true
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const urlPath = url.pathname

  try {
    if (urlPath === '/api/ping' && req.method === 'GET') return handlePing(req, res)
    if (urlPath === '/api/shutdown' && req.method === 'POST') return handleShutdown(req, res, { server })
    if (urlPath === '/api/lan' && req.method === 'GET') return await handleLan(req, res, { port: PORT })
    if (urlPath === '/api/publish' && req.method === 'POST') return await handlePublish(req, res, { root: ROOT, port: PORT })
    if (urlPath === '/api/publishes' && req.method === 'GET') return await handleListPublishes(req, res, { root: ROOT, port: PORT })
    if (urlPath === '/api/publishes/cleanup' && req.method === 'POST') {
      return await handleCleanupPublishes(req, res, { root: ROOT })
    }
    if (urlPath === '/api/trash' && req.method === 'GET') return await handleListTrash(req, res, { root: ROOT })
    if (urlPath === '/api/trash' && req.method === 'DELETE') return await handlePurgeTrash(req, res, { root: ROOT })
    if (urlPath.startsWith('/api/trash/') && req.method === 'POST') {
      return await handleRestoreTrash(req, res, decodeURIComponent(urlPath.slice('/api/trash/'.length)), { root: ROOT })
    }
    if (urlPath.startsWith('/api/publishes/') && req.method === 'DELETE') {
      return await handleDeletePublish(req, res, decodeURIComponent(urlPath.slice('/api/publishes/'.length)), { root: ROOT })
    }
    if (urlPath.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: 'unknown_api', path: urlPath })

    const served = await servePublished(req, res, urlPath, { root: ROOT })
    if (served) return

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, '仅支持 GET / POST')
    return serveDist(req, res, urlPath)
  } catch (err) {
    const status = err?.statusCode ?? 500
    if (status >= 500) console.error('[travel-note] 请求处理失败：', err)
    sendJson(res, status, { ok: false, error: err?.message ?? 'internal_error' })
  }
})

server.listen(PORT, HOST, () => {
  void printLanBanner({ title: 'travel-note · Node 服务已启动', port: PORT })
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
