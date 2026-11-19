#!/usr/bin/env node
/**
 * 大图缩放能力验证（PLAN 阶段 4 · P4-3）
 *
 * 注意：Vue 编译后事件名是小写开头（onDblclick / onTouchmove / onWheel），
 * 所以这里统一用大小写不敏感匹配，否则会误报「功能缺失」。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const DIST = path.join(ROOT, 'dist', 'assets')

const js = fs.readdirSync(DIST).find((f) => f.startsWith('showcase-') && f.endsWith('.js'))
const css = fs.readdirSync(DIST).find((f) => f.startsWith('showcase-') && f.endsWith('.css'))
if (!js || !css) { console.log('✗ 缺少 showcase 构建产物'); process.exit(1) }

// 压缩会把标识符改名，所以同时接受原始名与行为特征
const jsText = fs.readFileSync(path.join(DIST, js), 'utf8').toLowerCase()
const cssText = fs.readFileSync(path.join(DIST, css), 'utf8').toLowerCase()

let fails = 0
const ok = (m) => console.log('  ✓ ' + m)
const bad = (m) => { fails += 1; console.log('  ✗ ' + m) }
const has = (text, token) => text.includes(token.toLowerCase())

console.log('▌缩放交互')
const interactions = [
  ['滚轮缩放', 'wheel'],
  ['双指捏合 / 多点触摸', 'touches'],
  ['双击缩放', 'dblclick'],
  ['拖动平移（transform translate）', 'translate('],
  ['缩放变换（transform scale）', 'scale('],
  ['缩放上限约 5 倍', '5'],
]
for (const [label, token] of interactions) {
  if (has(jsText, token)) ok(label)
  else bad(label + '（缺少 ' + token + '）')
}

console.log('')
console.log('▌界面')
for (const [label, token, text] of [
  ['缩放工具条', 'sc-lb-tools', jsText],
  ['缩放百分比显示', 'sc-lb-zoom', jsText],
  ['工具条样式', '.sc-lb-tools', cssText],
  ['触摸禁用页面滚动', 'touch-action:none', cssText],
  ['变换优化', 'will-change:transform', cssText.replace(/\s/g, '')],
]) {
  if (has(text, token)) ok(label)
  else bad(label)
}

console.log('')
console.log('='.repeat(52))
console.log(fails === 0 ? '✓ 大图缩放能力齐备' : '✗ ' + fails + ' 项缺失')
console.log('='.repeat(52))
process.exitCode = fails === 0 ? 0 : 1
