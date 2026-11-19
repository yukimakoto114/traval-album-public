#!/usr/bin/env node
/**
 * 终端面板宽度自检（开发期工具）
 *
 * 用法：node tools/check-banner.mjs [port]
 *
 * 截获 printLanBanner 的输出，逐行计算显示宽度，
 * 任何一行与上边框不等宽就报错——避免中文/方块字符把边框撑歪。
 */
import { printLanBanner, displayWidth } from '../server/lan.mjs'

const port = Number(process.argv[2] ?? 5173)

const captured = []
const originLog = console.log
console.log = (...args) => captured.push(args.join(' '))
await printLanBanner({ title: 'travel-note · 边框自检', port, showQr: true })
console.log = originLog

const rows = captured.join('\n').split('\n').filter((r) => r.trim().length > 0)
const widths = rows.map((r) => ({ row: r, width: displayWidth(r) }))
const expected = widths[0]?.width ?? 0

let bad = 0
for (const { row, width } of widths) {
  if (width !== expected) {
    bad += 1
    originLog(`✗ 宽度 ${width}（期望 ${expected}）：${row}`)
  }
}

originLog(`共 ${widths.length} 行，边框宽度 ${expected} 列，${bad === 0 ? '全部对齐 ✓' : `${bad} 行不对齐 ✗`}`)
process.exitCode = bad === 0 ? 0 : 1
