#!/usr/bin/env node
/**
 * 阶段验收记录自动追加（写进 DONE.md 的「验收日志」区）
 *
 * 设计目标：每完成一个阶段的大验收，跑一次这个脚本，
 * 它会自动采集**当前真实状态**（不靠人手抄），追加一条带时间戳的记录。
 *
 * 用法：
 *   node tools/append-acceptance.mjs --stage 8 --title "备份与配额" \
 *        --checks "备份往返=通过;配额告警=通过" --notes "zip 含 poiOverrides"
 *
 * 不带参数时，只生成一条状态快照。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const DONE = path.join(ROOT, 'DONE.md')
const SECTION_HEAD = '## 八、验收日志'

function arg(name, fallback = '') {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const stage = arg('stage', '快照')
const title = arg('title', '项目状态快照')
const checksRaw = arg('checks', '')
const notesRaw = arg('notes', '')

// ---------- 采集真实状态 ----------
function countFeatures(file, type) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))
    if (!type) return d.features.length
    return d.features.filter((f) => f.properties && f.properties.type === type).length
  } catch {
    return null
  }
}

function countFiles(dir, filter) {
  try {
    return fs.readdirSync(path.join(ROOT, dir)).filter(filter).length
  } catch {
    return null
  }
}

function codeLines(dirs, exts) {
  let total = 0
  const walk = (p) => {
    if (!fs.existsSync(p)) return
    for (const name of fs.readdirSync(p)) {
      const full = path.join(p, name)
      const st = fs.statSync(full)
      if (st.isDirectory()) walk(full)
      else if (exts.some((e) => name.endsWith(e))) {
        total += fs.readFileSync(full, 'utf8').split('\n').length
      }
    }
  }
  for (const d of dirs) walk(path.join(ROOT, d))
  return total
}

const snapshot = {
  景点: countFeatures('cities/nanjing/pois.geojson'),
  地铁线路: countFeatures('cities/nanjing/metro.geojson', 'line'),
  地铁站点: countFeatures('cities/nanjing/metro.geojson', 'station'),
  攻略: countFiles('cities/nanjing/guides', (f) => f.endsWith('.json')),
  发布记录: countFiles('published', () => true),
  前端代码行: codeLines(['src', 'showcase'], ['.ts', '.vue']),
  服务代码行: codeLines(['server'], ['.mjs']),
  自检脚本: countFiles('tools', (f) => f.endsWith('.mjs')),
}

// ---------- 组装条目 ----------
const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const stamp =
  now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' +
  pad(now.getHours()) + ':' + pad(now.getMinutes())

const lines = ['', '### ' + stamp + ' · 阶段 ' + stage + '：' + title, '']

if (checksRaw) {
  lines.push('**验收项**', '', '| 项 | 结果 |', '|---|---|')
  for (const item of checksRaw.split(';')) {
    const [k, v] = item.split('=')
    if (k) lines.push('| ' + k.trim() + ' | ' + (v || '').trim() + ' |')
  }
  lines.push('')
}

if (notesRaw) {
  lines.push('**说明**：' + notesRaw, '')
}

lines.push(
  '**当时状态**：' +
    Object.entries(snapshot)
      .filter(([, v]) => v != null)
      .map(([k, v]) => k + ' ' + v)
      .join(' · '),
  '',
)

// ---------- 插入到 DONE.md ----------
let body = fs.existsSync(DONE) ? fs.readFileSync(DONE, 'utf8') : '# 开发记录 DONE\n'

if (!body.includes(SECTION_HEAD)) {
  body =
    body.trimEnd() +
    '\n\n---\n\n' + SECTION_HEAD + '\n\n' +
    '> 每完成一个阶段的大验收，运行 `node tools/append-acceptance.mjs` 自动追加一条。\n' +
    '> 记录里的状态数字取自当时磁盘上的真实数据，不是手抄。\n'
}

// 新记录插在「区标题 + 说明引用块」之后，保证说明始终在最上面（时间倒序）
const idx = body.indexOf(SECTION_HEAD)
let insertAt = body.indexOf('\n', idx) + 1
// 跳过紧随其后的空行与 > 引用行
for (;;) {
  const rest = body.slice(insertAt)
  if (rest.startsWith('\n')) {
    insertAt += 1
    continue
  }
  if (rest.startsWith('>')) {
    const nl = rest.indexOf('\n')
    if (nl < 0) break
    insertAt += nl + 1
    continue
  }
  break
}

const updated = body.slice(0, insertAt) + lines.join('\n') + body.slice(insertAt)

fs.writeFileSync(DONE, updated, 'utf8')

console.log('已追加验收记录到 DONE.md')
console.log('  阶段：' + stage + ' · ' + title)
console.log(
  '  状态：' +
    Object.entries(snapshot)
      .filter(([, v]) => v != null)
      .map(([k, v]) => k + '=' + v)
      .join(' '),
)
