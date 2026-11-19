#!/usr/bin/env node
/**
 * 局域网连通性诊断（PLAN 阶段 5 · P5-2）
 *
 * 手机连不上时按这个脚本输出的顺序排查，避免瞎猜。
 * 覆盖三类现象：超时（AP 隔离）/ 拒绝（防火墙）/ 无法访问（不同网段）。
 *
 * 用法：node tools/diagnose-lan.mjs [port]
 */
import os from 'node:os'
import net from 'node:net'
import { listLanAddresses, buildUrls } from '../server/lan.mjs'

const PORT = Number(process.argv[2] ?? 8787)

console.log('='.repeat(62))
console.log('局域网连通性诊断  端口 ' + PORT)
console.log('='.repeat(62))
console.log('')

// ---- 1. 网卡与地址 ----
console.log('① 网卡与地址')
const info = await buildUrls(PORT)
for (const a of info.addresses) {
  const flags = [a.isPrivate ? '内网' : '非内网', a.isVirtual ? '虚拟' : '物理'].join('/')
  const mark = a.address === info.primary ? ' ← 手机应访问这个' : ''
  console.log('   ' + a.address.padEnd(16) + flags.padEnd(10) + a.device + mark)
}
if (!info.primary) {
  console.log('   ✗ 未找到可用内网地址，请确认已连 WiFi')
  process.exit(1)
}
console.log('')

// ---- 2. 本机监听检查 ----
console.log('② 服务是否在监听')
const listening = await new Promise((resolve) => {
  const socket = net.connect({ host: info.primary, port: PORT, timeout: 2000 })
  socket.on('connect', () => { socket.destroy(); resolve(true) })
  socket.on('error', () => resolve(false))
  socket.on('timeout', () => { socket.destroy(); resolve(false) })
})
if (listening) console.log('   ✓ 本机通过 ' + info.primary + ':' + PORT + ' 可连接')
else console.log('   ✗ 本机连不上 ' + info.primary + ':' + PORT + '（服务没起，或被防火墙拦）')
console.log('')

// ---- 3. HTTP 自检 ----
console.log('③ HTTP 接口自检')
try {
  const res = await fetch('http://' + info.primary + ':' + PORT + '/api/ping', { signal: AbortSignal.timeout(3000) })
  const json = await res.json()
  console.log('   ✓ /api/ping → ' + res.status + ' ' + JSON.stringify(json).slice(0, 90))
} catch (e) {
  console.log('   ✗ /api/ping 失败：' + e.message)
}
console.log('')

// ---- 4. 手机连不上时的判断表 ----
console.log('④ 手机连不上？按现象判断')
const table = [
  ['连接超时（一直转圈）', '大概率路由器开了 AP 隔离', '改用手机热点：手机开热点 → 电脑连上 → 重启服务，扫新二维码'],
  ['连接被拒绝', 'Windows 防火墙拦截', '控制面板 → Windows Defender 防火墙 → 允许应用，勾选 Node.js'],
  ['完全无法访问', '手机与电脑不在同一网段', '对比手机 WiFi 详情里的 IP 前三段与本机地址'],
  ['能打开但白屏', '访问了 5173 但路径不对', '用 http://IP:8787/p/{id}（Node 服务），不要用 5173'],
]
for (const [sign, cause, fix] of table) {
  console.log('   · ' + sign)
  console.log('     判断：' + cause)
  console.log('     处理：' + fix)
}
console.log('')

// ---- 5. 放行命令 ----
console.log('⑤ 防火墙放行（需以管理员身份运行 PowerShell）')
console.log('   netsh advfirewall firewall add rule name="travel-note ' + PORT + '" dir=in action=allow protocol=TCP localport=' + PORT)
console.log('')

// ---- 6. 备用方案 ----
console.log('⑥ 备用方案（现场网络不可控时）')
console.log('   · 手机开热点让电脑连上，二维码会变，重新扫')
console.log('   · 提前录 3 分钟演示视频')
console.log('   · 把 published/{id}/ 整个目录拷到 U 盘，用任意静态服务器打开')
console.log('')
console.log('='.repeat(62))
console.log('手机访问地址：http://' + info.primary + ':' + PORT + '/p/{publishId}')
console.log('='.repeat(62))
