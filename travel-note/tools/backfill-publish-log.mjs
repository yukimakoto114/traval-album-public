#!/usr/bin/env node
/**
 * 回填 LOG_PUBLISH.md（一次性迁移脚本）
 *
 * 之前发布的目录没有记录，这里按目录名（含时间戳）与 manifest 补出完整历史。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PUB = path.join(ROOT, 'published')
const LOG = path.join(ROOT, 'LOG_PUBLISH.md')

function dirSize(dir) {
  let total = 0
  const walk = (p) => {
    for (const name of fs.readdirSync(p)) {
      const full = path.join(p, name)
      const st = fs.statSync(full)
      if (st.isDirectory()) walk(full)
      else total += st.size
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return total
}

const pad = (n) => String(n).padStart(2, '0')
const rows = []

if (fs.existsSync(PUB)) {
  for (const name of fs.readdirSync(PUB)) {
    const dir = path.join(PUB, name)
    if (!fs.statSync(dir).isDirectory()) continue
    const manifestPath = path.join(dir, 'data', 'manifest.json')
    let title = '(未知)'
    let createdAt = null
    let photoCount = 0
    if (fs.existsSync(manifestPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        title = m.tripTitle ?? title
        photoCount = m.photoCount ?? 0
        createdAt = m.createdAt ? new Date(m.createdAt) : null
      } catch {
        // 损坏则用目录名兜底
      }
    }
    if (!createdAt) {
      // 目录名形如 20261118-204331-xxxx，可还原时间
      const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name)
      if (m) createdAt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
    }
    rows.push({ name, title, createdAt, photoCount, size: dirSize(dir) })
  }
}

rows.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))

const lines = [
  '# 发布记录',
  '',
  '> 每次发布自动追加一行。**删除发布目录不会删掉这里的记录**，保留历史便于回溯。',
  '',
  '| 发布时间 | publishId | 标题 | 照片数 | 占用 | 链接 |',
  '|---|---|---|---|---|---|',
]

for (const r of rows) {
  const d = r.createdAt
  const stamp = d
    ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    : '未知'
  lines.push(
    '| ' + stamp + ' | `' + r.name + '` | ' + r.title + ' | ' + r.photoCount +
    ' | ' + (r.size / 1024 / 1024).toFixed(1) + ' MB | [打开](/p/' + r.name + ') |',
  )
}

fs.writeFileSync(LOG, lines.join('\n') + '\n')
console.log('已写入', LOG, '共', rows.length, '条记录')
console.log('总计占用', (rows.reduce((s, r) => s + r.size, 0) / 1024 / 1024).toFixed(1), 'MB')
