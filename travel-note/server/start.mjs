#!/usr/bin/env node
/**
 * travel-note 一键启动（快捷启动入口）
 *
 * 解决四个麻烦：
 *   1. Windows cmd 不支持 `npm run build && npm start` —— 现在只要 `npm start`
 *   2. 首次使用要 install → build → start 三步 —— 现在一步到位
 *   3. 产物是否过期要靠人记 —— 现在按 mtime 自动判断，源码没变就跳过构建
 *   4. 启动后还要手动把地址粘到浏览器 —— 现在自动打开
 *
 * 用法：
 *   npm start                    按需构建 → 启动 8787 → 自动打开浏览器
 *   npm start -- --no-open       只启动，不开浏览器
 *   npm start -- --rebuild       强制重新构建
 *   npm start -- --port 9000     换端口
 *   npm start -- --no-build      完全不构建（直接用现有 dist）
 *   node server/start.mjs --dev  开发模式（Vite 5173 + 热更新 + 自动开浏览器）
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
const IS_WIN = process.platform === 'win32'

const argv = process.argv.slice(2)
const flag = (name) => argv.indexOf('--' + name) >= 0
const valueOf = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

const DEV = flag('dev')
const OPEN = !flag('no-open')
const FORCE_BUILD = flag('rebuild') || flag('build')
const SKIP_BUILD = flag('no-build')
const PORT = Number(valueOf('port', process.env.PORT || (DEV ? 5173 : 8787)))

const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR
const paint = (code, text) => (COLOR ? '\u001b[' + code + 'm' + text + '\u001b[0m' : String(text))
const dim = (t) => paint('2', t)
const green = (t) => paint('32', t)
const yellow = (t) => paint('33', t)
const red = (t) => paint('31', t)
const bold = (t) => paint('1', t)

let steps = 0
const T0 = Date.now()
function step(text) {
  steps += 1
  console.log('  ' + dim('[' + steps + ']') + ' ' + text + ' …')
}
function ok(text, t0) {
  const ms = t0 ? Date.now() - t0 : 0
  console.log('      ' + green('✓') + ' ' + text + (ms ? dim('  ' + ms + 'ms') : ''))
}
function warn(text) {
  console.log('      ' + yellow('!') + ' ' + text)
}
function fail(text) {
  console.log('      ' + red('✗') + ' ' + text)
}

/** 跑一个子进程，resolve 退出码；stdio 直接继承，构建日志照常可见 */
function run(cmd, cmdArgs, extra) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, Object.assign({ cwd: ROOT, stdio: 'inherit' }, extra || {}))
    child.on('error', () => resolve(1))
    child.on('exit', (code) => resolve(code === null ? 1 : code))
  })
}

function hasDeps() {
  return fs.existsSync(VITE_BIN)
}

/** 目录树里最新的 mtime（跳过 node_modules / dist / .git / 隐藏目录） */
function newestMtime(target) {
  let max = 0
  const stack = [target]
  while (stack.length) {
    const current = stack.pop()
    let stat = null
    try {
      stat = fs.statSync(current)
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      const name = path.basename(current)
      if (name === 'node_modules' || name === 'dist' || name === '.git' || name.startsWith('.')) continue
      let entries = []
      try {
        entries = fs.readdirSync(current)
      } catch {
        continue
      }
      for (const entry of entries) stack.push(path.join(current, entry))
      continue
    }
    if (stat.mtimeMs > max) max = stat.mtimeMs
  }
  return max
}

const SOURCES = ['src', 'public', 'index.html', 'showcase.html', 'vite.config.ts', 'tsconfig.json', 'package.json']

/** dist 是否缺失或落后于源码 */
function needsBuild() {
  const builtAt = path.join(DIST, 'index.html')
  if (!fs.existsSync(builtAt)) return { needed: true, reason: '还没有构建产物' }
  let builtTime = 0
  try {
    builtTime = fs.statSync(builtAt).mtimeMs
  } catch {
    return { needed: true, reason: '构建产物不可读' }
  }
  let sourceTime = 0
  for (const name of SOURCES) {
    const full = path.join(ROOT, name)
    if (!fs.existsSync(full)) continue
    const stat = fs.statSync(full)
    const t = stat.isDirectory() ? newestMtime(full) : stat.mtimeMs
    if (t > sourceTime) sourceTime = t
  }
  if (sourceTime > builtTime) return { needed: true, reason: '源码比产物更新' }
  return { needed: false, reason: '产物已是最新' }
}

async function ensureDeps() {
  if (hasDeps()) return
  const t = Date.now()
  step('未检测到依赖，正在安装（只需一次）')
  const code = await run('npm', ['install'], { shell: IS_WIN })
  if (code !== 0) {
    fail('依赖安装失败，请检查网络或改用 npm install --registry=https://registry.npmmirror.com')
    process.exit(1)
  }
  ok('依赖安装完成', t)
}

async function buildIfNeeded() {
  if (SKIP_BUILD) {
    warn('按参数跳过构建，直接使用现有 dist')
    return
  }
  const verdict = FORCE_BUILD ? { needed: true, reason: '按参数强制重建' } : needsBuild()
  if (!verdict.needed) {
    ok(verdict.reason + '，跳过构建')
    return
  }
  const t = Date.now()
  step('构建前端产物（' + verdict.reason + '）')
  const code = await run(process.execPath, [VITE_BIN, 'build'])
  if (code !== 0) {
    fail('构建失败，请先修复上方报错')
    process.exit(1)
  }
  ok('构建完成', t)
}

async function waitForPing(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/api/ping')
      if (res.ok) return true
    } catch {
      // 还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  return false
}

function openBrowser(url) {
  if (!OPEN) return
  const platform = process.platform
  const cmd = platform === 'win32' ? 'cmd' : platform === 'darwin' ? 'open' : 'xdg-open'
  const cmdArgs = platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    child.unref()
  } catch {
    // 没有图形界面就算了，地址已经打印在面板里
  }
}

function footer(port, mode) {
  const url = 'http://localhost:' + port
  console.log('')
  console.log('  ' + green('●') + ' ' + bold('已就绪') + '  ' + url)
  if (mode === 'dev') {
    console.log('  ' + dim('开发模式：改 src/ 下的文件会立即热更新'))
  } else {
    console.log('  ' + dim('生产模式：改代码后重新运行 npm start 即可（自动重建）'))
    console.log('  ' + dim('开发调试请用：npm run dev'))
  }
  console.log('  ' + dim('按 Ctrl+C 停止服务'))
  console.log('')
}

/** 端口是否空闲（能监听 = 没被占） */
function portFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer()
    tester.once('error', () => resolve(false))
    tester.once('listening', () => tester.close(() => resolve(true)))
    tester.listen(port, '0.0.0.0')
  })
}

/** 占用者是不是本项目（用 /api/ping 的 service 字段认领） */
async function isOurService(port) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/api/ping')
    if (!res.ok) return false
    const body = await res.json()
    return Boolean(body) && body.service === 'travel-note'
  } catch {
    return false
  }
}

/** 端口被占：是自己的服务就复用，是别人的就报错并给出下一步 */
async function reuseOrExit(port) {
  if (await isOurService(port)) {
    warn('端口 ' + port + ' 上已有 travel-note 在运行，直接复用（不再启动第二个）')
    footer(port, DEV ? 'dev' : 'prod')
    openBrowser('http://localhost:' + port)
    return true
  }
  fail('端口 ' + port + ' 被其他程序占用，换个端口：npm start -- --port ' + (port + 1))
  console.log('  ' + dim('查看占用进程：netstat -ano | findstr :' + port))
  return false
}

async function startDev() {
  await ensureDeps()
  if (!(await portFree(PORT))) {
    if (await reuseOrExit(PORT)) return
    process.exit(1)
  }
  const t = Date.now()
  step('启动 Vite 开发服务器')
  const child = spawn(process.execPath, [VITE_BIN], { cwd: ROOT, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code === null ? 0 : code))
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      try {
        child.kill()
      } catch {
        // 已退出
      }
    })
  }
  if (await waitForPing(PORT, 20000)) {
    ok('开发服务器已响应', t)
    footer(PORT, 'dev')
    openBrowser('http://localhost:' + PORT)
  } else {
    warn('20 秒内没等到 /api/ping，可能端口被占用或插件未加载')
  }
}

async function startProd() {
  const major = Number(String(process.versions.node).split('.')[0])
  if (Number.isFinite(major) && major < 20) {
    warn('Node ' + process.versions.node + ' 版本偏低，建议 20.19+（或 22/24）')
  }
  await ensureDeps()
  await buildIfNeeded()
  if (!(await portFree(PORT))) {
    if (await reuseOrExit(PORT)) return
    process.exit(1)
  }
  const t = Date.now()
  step('启动本机服务（端口 ' + PORT + '）')
  process.env.PORT = String(PORT)
  await import(new URL('./index.mjs', import.meta.url).href)
  if (await waitForPing(PORT, 20000)) {
    ok('服务已响应 /api/ping', t)
    footer(PORT, 'prod')
    openBrowser('http://localhost:' + PORT)
  } else {
    warn('20 秒内没等到 /api/ping，请查看上方日志')
  }
}

function printHelp() {
  const rows = [
    ['npm start', '生产模式：按需构建 + 8787 + 自动开浏览器'],
    ['npm run dev', '开发模式：Vite 5173 + 热更新 + 自动开浏览器'],
    ['npm start -- --rebuild', '强制重新构建（怀疑产物过期时）'],
    ['npm start -- --no-build', '完全不构建，直接用现有 dist（最快）'],
    ['npm start -- --no-open', '不自动打开浏览器（远程 / 无头环境）'],
    ['npm start -- --port 9000', '换端口'],
    ['npm start -- --help', '显示这份说明'],
  ]
  console.log('')
  console.log('  ' + bold('travel-note') + dim(' · 城市旅行手账  启动说明'))
  console.log('')
  for (const [cmd, desc] of rows) {
    console.log('    ' + green(cmd.padEnd(26)) + dim(desc))
  }
  console.log('')
  console.log('  ' + dim('Windows 也可直接双击根目录的 start.cmd'))
  console.log('')
}

async function main() {
  if (flag('help')) {
    printHelp()
    return
  }
  console.log('')
  console.log('  ' + bold('travel-note') + dim(' · 城市旅行手账'))
  if (DEV) await startDev()
  else await startProd()
}

main().catch((err) => {
  fail(String((err && err.message) || err))
  process.exit(1)
})
