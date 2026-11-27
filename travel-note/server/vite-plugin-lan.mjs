/**
 * Vite 开发服务器插件（PLAN 阶段 0 · P0-2.3 + P0-3.1）
 *
 * 两件事：
 *   1. 把 server/api.mjs 的接口挂到 dev server 上（同端口，前端 fetch('/api/ping') 直接可达）
 *   2. 启动完成后打印局域网地址 + ASCII 二维码
 *
 * 只作用于 serve，不影响构建产物。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { printLanBanner } from './lan.mjs'
import {
  handlePing,
  handleLan,
  handlePublish,
  handleListPublishes,
  handleCleanupPublishes,
  handleDeletePublish,
  handleListTrash,
  handleRestoreTrash,
  handlePurgeTrash,
  servePublished,
  handleShutdown,
  sendJson,
} from './api.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

export function lanPlugin() {
  let printed = false

  return {
    name: 'travel-note-lan-banner',
    apply: 'serve',
    configureServer(server) {
      // 在 Vite 内建中间件之前挂载，避免 SPA fallback 抢占 /api/*
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const urlPath = url.pathname
        const address = server.httpServer?.address()
        const port = typeof address === 'object' && address ? address.port : 5173

        try {
          if (urlPath === '/api/ping' && req.method === 'GET') return handlePing(req, res)
          // 停机：dev 由 Vite 持有 httpServer，传进去让它整体关闭
          if (urlPath === '/api/shutdown' && req.method === 'POST') {
            handleShutdown(req, res, { server: server.httpServer })
            return
          }
          if (urlPath === '/api/lan' && req.method === 'GET') {
            handleLan(req, res, { port }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath === '/api/publish' && req.method === 'POST') {
            handlePublish(req, res, { root: ROOT, port }).catch((err) => {
              sendJson(res, err?.statusCode ?? 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          // 以下三条与生产服务保持一致：
          // 之前只在 server/index.mjs 里注册，导致编辑界面（5173）拿不到发布列表、
          // 「发布链接管理」永远是空的 —— 这是 dev/prod 路由不同步的典型问题。
          if (urlPath === '/api/publishes' && req.method === 'GET') {
            handleListPublishes(req, res, { root: ROOT, port }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath === '/api/publishes/cleanup' && req.method === 'POST') {
            handleCleanupPublishes(req, res, { root: ROOT }).catch((err) => {
              sendJson(res, err?.statusCode ?? 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath === '/api/trash' && req.method === 'GET') {
            handleListTrash(req, res, { root: ROOT }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath === '/api/trash' && req.method === 'DELETE') {
            handlePurgeTrash(req, res, { root: ROOT }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath.startsWith('/api/trash/') && req.method === 'POST') {
            handleRestoreTrash(req, res, decodeURIComponent(urlPath.slice('/api/trash/'.length)), { root: ROOT }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath.startsWith('/api/publishes/') && req.method === 'DELETE') {
            const id = decodeURIComponent(urlPath.slice('/api/publishes/'.length))
            handleDeletePublish(req, res, id, { root: ROOT }).catch((err) => {
              sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
            })
            return
          }
          if (urlPath.startsWith('/api/')) {
            return sendJson(res, 404, { ok: false, error: 'unknown_api', path: urlPath })
          }
          // 开发模式下也能预览发布产物，方便验证 /p/:id
          if (urlPath.startsWith('/p/')) {
            // dev 下同样要保证 /p/{id} 重定向到 /p/{id}/，
            // 否则相对路径 ./assets/ 会被解析到 /p/assets/ 而 404（与生产行为一致）
            const m = /^\/p\/([^/]+)$/.exec(urlPath)
            if (m) {
              res.writeHead(301, { location: '/p/' + encodeURIComponent(m[1]) + '/', 'cache-control': 'no-store' })
              res.end()
              return
            }
            servePublished(req, res, urlPath, { root: ROOT })
              .then((served) => {
                if (!served) next()
              })
              .catch((err) => {
                sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
              })
            return
          }
          next()
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? 'internal_error' })
        }
      })

      server.httpServer?.once('listening', () => {
        if (printed) return
        printed = true
        const address = server.httpServer?.address()
        const port = typeof address === 'object' && address ? address.port : 5173
        setTimeout(() => {
          void printLanBanner({ title: 'travel-note · 开发服务器已启动', port })
        }, 30)
      })
    },
  }
}
