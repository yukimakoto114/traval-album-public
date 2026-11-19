/**
 * 局域网地址探测 + ASCII 二维码（PLAN 阶段 0 · P0-2.2 / P0-2.3）
 *
 * 设计要点：
 *   1. 只取 IPv4，排除 127.0.0.1 与 internal 接口
 *   2. 虚拟网卡（WSL / Hyper-V / VirtualBox / VMware / Docker）单独标记，不作为首选
 *   3. 首选「默认路由出口网卡」上的地址 —— 那才是手机能连到的那块网卡
 *      - 首选 UDP connect 技巧：不发送任何报文，只让内核按路由表选出出口地址
 *      - 拿不到再退回 `route print` / PowerShell / `ip route` 解析
 *   4. 探测不到时降级为 localhost，并给出可执行的排查提示（P0-2.4）
 */
import os from 'node:os'
import dgram from 'node:dgram'
import { execSync } from 'node:child_process'
import QRCode from 'qrcode'

const VIRTUAL_HINTS = [
  'vethernet',
  'hyper-v',
  'virtualbox',
  'vmware',
  'docker',
  'loopback',
  'tap',
  'tun',
  'vpn',
  'teredo',
  'bluetooth',
  'wsl',
]

/** 已知的虚拟网卡网段（VirtualBox Host-Only 默认段），仅在识别到名字特征时不可靠地兜底 */
const VIRTUAL_SUBNETS = ['192.168.56.']

/** 是否私有网段（RFC1918 + 链路本地） */
export function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false
  const [a, b] = parts
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  return false
}

export function isVirtualInterface(name) {
  const lower = String(name).toLowerCase()
  return VIRTUAL_HINTS.some((hint) => lower.includes(hint))
}

function isVirtualSubnet(ip) {
  return VIRTUAL_SUBNETS.some((prefix) => ip.startsWith(prefix))
}

/**
 * UDP connect 技巧：不发送任何报文，只让内核按路由表选出出口地址。
 * 无需管理员权限，也不依赖 CIM/WMI（某些受限环境会拒绝访问）。
 */
function detectViaUdp(timeoutMs = 1200) {
  return new Promise((resolve) => {
    let socket
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket?.close()
      } catch {
        /* 已关闭 */
      }
      resolve(value)
    }
    const timer = setTimeout(() => done(null), timeoutMs)

    try {
      socket = dgram.createSocket('udp4')
      socket.on('error', () => done(null))
      socket.connect(53, '223.5.5.5', () => {
        const addr = socket.address()
        done(addr?.address && !addr.address.startsWith('127.') ? addr.address : null)
      })
    } catch {
      done(null)
    }
  })
}

/** 解析 Windows `route print 0.0.0.0` 输出 */
function parseWindowsRoutePrint(text) {
  const candidates = []
  for (const raw of text.split(/\r?\n/)) {
    const cols = raw.trim().split(/\s+/)
    if (cols.length < 5) continue
    if (cols[0] !== '0.0.0.0' || cols[1] !== '0.0.0.0') continue
    const ip = cols[3]
    const metric = Number(cols[4])
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || ip.startsWith('127.')) continue
    candidates.push({ ip, metric: Number.isNaN(metric) ? 9999 : metric })
  }
  candidates.sort((a, b) => a.metric - b.metric)
  return candidates[0]?.ip ?? null
}

function detectViaCommands() {
  const commands = [
    'route print 0.0.0.0',
    "powershell -NoProfile -Command \"(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1 -ExpandProperty ifIndex) | ForEach-Object { (Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $_ -ErrorAction SilentlyContinue).IPAddress }\"",
    "ip route get 1.1.1.1 2>/dev/null | awk '{print $7; exit}'",
  ]
  for (const cmd of commands) {
    try {
      const text = execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000, windowsHide: true }).toString()
      if (cmd.startsWith('route print')) {
        const ip = parseWindowsRoutePrint(text)
        if (ip) return ip
        continue
      }
      const first = text.trim().split(/\r?\n/)[0].trim()
      if (first && /^\d{1,3}(\.\d{1,3}){3}$/.test(first) && !first.startsWith('127.')) return first
    } catch {
      // 换下一种方式
    }
  }
  return null
}

let routeCache = null
let routeResolved = false

/** 探测默认路由出口 IPv4（结果缓存，多次调用只算一次） */
export async function detectDefaultRouteIPv4() {
  if (routeResolved) return routeCache
  routeResolved = true
  routeCache = (await detectViaUdp()) ?? detectViaCommands()
  return routeCache
}

/**
 * 列出所有可用的局域网 IPv4 地址，首选地址置顶。
 * @param {string | null} [defaultRoute] 默认路由出口地址，用于给网卡打分
 */
export function listLanAddresses(defaultRoute = routeCache) {
  const addresses = []

  for (const [device, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      const family = typeof info.family === 'string' ? info.family : `IPv${info.family}`
      if (family !== 'IPv4' || info.internal) continue
      const byName = isVirtualInterface(device)
      addresses.push({
        address: info.address,
        device,
        isPrivate: isPrivateIPv4(info.address),
        isVirtual: byName || isVirtualSubnet(info.address),
      })
    }
  }

  const score = (item) => {
    let s = 0
    if (defaultRoute && item.address === defaultRoute) s += 100
    if (item.isPrivate) s += 20
    else s -= 20
    if (item.isVirtual) s -= 60
    return s
  }

  addresses.sort((a, b) => score(b) - score(a))

  return {
    addresses,
    // 首选必须是「非虚拟」的地址；找不到就返回 null，由调用方降级到 localhost
    primary: addresses.find((a) => !a.isVirtual)?.address ?? null,
    defaultRoute: defaultRoute ?? null,
  }
}

/** 组装对外可访问的 URL 列表 */
export async function buildUrls(port, protocol = 'http') {
  const defaultRoute = await detectDefaultRouteIPv4()
  const lan = listLanAddresses(defaultRoute)
  const urls = lan.addresses.filter((a) => !a.isVirtual).map((a) => `${protocol}://${a.address}:${port}`)
  return {
    ...lan,
    port,
    protocol,
    primaryUrl: lan.primary ? `${protocol}://${lan.primary}:${port}` : null,
    urls,
  }
}

/** 渲染 Unicode 二维码文本（utf8 渲染器，无 ANSI 颜色） */
export async function renderQrAscii(text) {
  return QRCode.toString(text, { type: 'utf8', errorCorrectionLevel: 'M' })
}

/** 方框内容区宽度（列）。左右边框之间的可用宽度 */
const BOX_WIDTH = 58

/** 终端显示宽度：CJK 与全角字符按 2 列算，方块元素（█▀▄）按 1 列算 */
export function displayWidth(text) {
  const stripped = String(text).replace(/\u001b\[[0-9;]*m/g, '')
  let width = 0
  for (const ch of stripped) {
    const code = ch.codePointAt(0) ?? 0
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      code >= 0x20000
    width += wide ? 2 : 1
  }
  return width
}

/** 超宽文本截断并补省略号，保证不撑破边框 */
function fitText(text, max) {
  const str = String(text)
  if (displayWidth(str) <= max) return str
  let out = ''
  let width = 0
  for (const ch of str) {
    const cw = displayWidth(ch)
    if (width + cw > max - 1) break
    out += ch
    width += cw
  }
  return `${out}…`
}

/** 一行内容：'  │ ' + 文本 + 补齐 + '│'，保证与 ┌┐ 边框等宽 */
function line(text = '') {
  const fitted = fitText(text, BOX_WIDTH - 1)
  const fill = Math.max(0, BOX_WIDTH - 1 - displayWidth(fitted))
  return `  │ ${fitted}${' '.repeat(fill)}│`
}

function divider() {
  return `  ├${'─'.repeat(BOX_WIDTH)}┤`
}

/**
 * 打印局域网访问面板（P0-2.3 + P0-2.4）
 */
export async function printLanBanner(options) {
  const { title = '局域网服务已启动', port, protocol = 'http', extraUrls = [], showQr = true } = options
  const info = await buildUrls(port, protocol)
  const target = info.primary ? `${protocol}://${info.primary}:${port}` : null

  const out = []
  out.push('')
  out.push(`  ┌${'─'.repeat(BOX_WIDTH)}┐`)
  out.push(line(title))
  out.push(divider())

  if (target) {
    out.push(line('手机扫码或直接访问：'))
    out.push(line(target))
    out.push(divider())

    if (showQr) {
      try {
        const ascii = await renderQrAscii(target)
        for (const row of ascii.split('\n')) {
          if (row.trim()) out.push(line(row))
        }
        out.push(divider())
      } catch (err) {
        out.push(line(`二维码生成失败：${err?.message ?? err}`))
        out.push(divider())
      }
    }
  } else {
    out.push(line('未探测到可用局域网 IPv4，当前仅能本机访问'))
    out.push(divider())
  }

  out.push(line('本机访问：'))
  out.push(line(`${protocol}://localhost:${port}`))
  for (const url of extraUrls) {
    if (url === `${protocol}://localhost:${port}`) continue
    out.push(line(url))
  }

  const ignored = info.addresses.filter((a) => a.isVirtual || !a.isPrivate)
  if (ignored.length) {
    out.push(divider())
    for (const a of ignored) {
      out.push(line(`忽略 ${a.address}（${a.device}·${a.isVirtual ? '虚拟网卡' : '非内网段'}）`))
    }
  }

  out.push(divider())
  if (!target) {
    out.push(line('⚠ 未找到可用内网网卡，请确认已连上 WiFi 或网线'))
  } else {
    out.push(line('打不开？① 确认手机与电脑同一 WiFi（关流量）'))
    out.push(line('        ② 超时 ⇒ 路由器 AP 隔离，改用手机热点'))
    out.push(line(`        ③ 被拒绝 ⇒ 放行防火墙端口 ${port}`))
  }
  out.push(`  └${'─'.repeat(BOX_WIDTH)}┘`)
  out.push('')

  console.log(out.join('\n'))
  return info
}
