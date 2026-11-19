import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'
import path from 'node:path'

// Leaflet 在模块顶层就访问 window/document；SSR 环境需要最小桩，
// 否则「导入即崩」，根本走不到模板渲染那一步。
const noop = () => {}
const stubEl = () => ({
  style: {},
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  appendChild: noop,
  removeChild: noop,
  setAttribute: noop,
  getAttribute: () => null,
  addEventListener: noop,
  removeEventListener: noop,
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
})
if (typeof globalThis.window === 'undefined') {
  globalThis.window = /** @type {any} */ ({
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: noop,
    removeEventListener: noop,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    navigator: { userAgent: 'node' },
  })
  globalThis.document = /** @type {any} */ ({
    documentElement: stubEl(),
    body: stubEl(),
    createElement: stubEl,
    createElementNS: stubEl,
    createTextNode: stubEl,
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    getElementById: () => null,
  })
  globalThis.localStorage = /** @type {any} */ ({ getItem: () => null, setItem: noop, removeItem: noop })
}

/**
 * 用 Vite 的 SSR 能力真正渲染一次页面，捕获模板/运行时错误。
 * 浏览器在沙箱内起不来，这是唯一能验证「页面能不能渲染」的办法。
 */
const ROOT = path.resolve(import.meta.dirname, '../..')

const vite = await createServer({
  root: ROOT,
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
})

try {
  // markercluster 是 UMD 插件，源码直接用裸全局 L。
  // 与浏览器端同样的约束：必须先让 window.L 存在，插件才能求值。
  // 这里通过 Vite 的 SSR 加载 leaflet，再挂到桩 window 上。
  try {
    const leafletMod = await vite.ssrLoadModule('leaflet')
    globalThis.window.L = leafletMod.default ?? leafletMod
  } catch {
    globalThis.window.L = {}
  }

  const mod = await vite.ssrLoadModule('/src/App.vue')
  const App = mod.default
  const app = createSSRApp(App)

  // 打桩浏览器 API，避免 SSR 阶段报错
  const warnings = []
  app.config.warnHandler = (msg) => warnings.push(msg)

  const html = await renderToString(app)
  console.log('SSR_OK')
  console.log('HTML_LENGTH=' + html.length)
  for (const token of ['照片导入', '发布', '数据包', '已选']) {
    console.log((html.includes(token) ? 'FOUND   ' : 'MISSING ') + token)
  }
  if (warnings.length) {
    console.log('--- warnings ---')
    for (const w of warnings.slice(0, 10)) console.log(w)
  }
} catch (err) {
  console.log('SSR_FAIL')
  console.log(err && err.stack ? err.stack.slice(0, 2000) : String(err))
  process.exitCode = 1
} finally {
  await vite.close()
}
