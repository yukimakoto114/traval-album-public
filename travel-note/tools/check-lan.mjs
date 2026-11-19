#!/usr/bin/env node
/**
 * 局域网自检脚本（阶段 0 排查工具）
 *
 * 用法：node tools/check-lan.mjs [port]
 *
 * 输出：默认路由出口地址、所有网卡 IPv4、首选访问地址、ASCII 二维码。
 * 当终端面板里「首选地址」看起来不对时，先跑这个确认。
 */
import { buildUrls, detectDefaultRouteIPv4, renderQrAscii } from '../server/lan.mjs'

const port = Number(process.argv[2] ?? 5173)
const route = await detectDefaultRouteIPv4()
const info = await buildUrls(port)

console.log('默认路由出口地址 :', route ?? '(未探测到)')
console.log('首选局域网地址   :', info.primary ?? '(无)')
console.log('')
console.log('全部网卡 IPv4：')
for (const a of info.addresses) {
  const flags = [a.isPrivate ? '内网' : '非内网', a.isVirtual ? '虚拟' : '物理'].join('/')
  console.log(`  ${a.address.padEnd(16)} ${flags.padEnd(10)} ${a.device}`)
}
console.log('')

const target = info.primaryUrl
if (target) {
  console.log('手机访问地址 :', target)
  console.log('')
  console.log(await renderQrAscii(target))
} else {
  console.log('未找到可用的局域网地址，只能本机访问。')
  console.log('排查：确认已连 WiFi；关闭 VPN；检查是否只连了虚拟网卡。')
}

process.exitCode = info.primaryUrl ? 0 : 1
