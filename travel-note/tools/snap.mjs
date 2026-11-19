#!/usr/bin/env node
/**
 * 页面自检（开发期工具）—— 连接已在运行的 Edge（remote debugging）
 *
 * 这样做的原因：本机沙箱不允许 node 直接 spawn 浏览器（EPERM），
 * 因此浏览器由 ops_bash 以外部进程启动，本脚本只通过 CDP 连接。
 *
 * 用法：node tools/snap.mjs [url] [outfile] [debugPort]
 */
import puppeteer from 'puppeteer-core'
import path from 'node:path'

const url = process.argv[2] ?? 'http://localhost:5173/'
const out = process.argv[3] ?? 'map-check.png'
const port = Number(process.argv[4] ?? 9333)

const browser = await puppeteer.connect({
  browserURL: `http://127.0.0.1:${port}`,
  defaultViewport: { width: 1400, height: 900 },
})

const page = await browser.newPage()
const consoleErrors = []
const failedRequests = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200))
})
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message.slice(0, 200)))
page.on('requestfailed', (r) => failedRequests.push(r.url().slice(0, 80) + ' :: ' + (r.failure()?.errorText ?? '')))

await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => consoleErrors.push('goto: ' + e.message))
await new Promise((r) => setTimeout(r, 4000))

const stats = await page.evaluate(() => ({
  leafletContainer: !!document.querySelector('.leaflet-container'),
  tilesLoaded: document.querySelectorAll('.leaflet-tile-loaded').length,
  poiMarkers: document.querySelectorAll('.poi-marker').length,
  clusters: document.querySelectorAll('.marker-cluster').length,
  metroPaths: document.querySelectorAll('.leaflet-overlay-pane path').length,
  mapBadge: document.querySelector('.map-badge')?.textContent?.trim() ?? null,
  sideText: (document.querySelector('.side-pane')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 320),
}))

await page.screenshot({ path: path.resolve(out) })
await page.close()
await browser.disconnect()

console.log(JSON.stringify({ url, stats, consoleErrors: consoleErrors.slice(0, 6), failedRequests: failedRequests.slice(0, 4) }, null, 1))
process.exitCode = consoleErrors.length ? 1 : 0
