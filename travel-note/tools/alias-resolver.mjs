/**
 * 把 @/xxx 解析到 src/xxx.ts 或 src/xxx/index.ts（由 alias-hook.mjs 注册）
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '..')

export async function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith('@/')) return nextResolve(specifier, context)

  const base = path.join(ROOT, 'src', specifier.slice(2))
  const candidates = [base]
  if (!path.extname(base)) {
    candidates.push(base + '.ts', path.join(base, 'index.ts'))
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return nextResolve(pathToFileURL(candidate).href, context)
    }
  }
  return nextResolve(specifier, context)
}
