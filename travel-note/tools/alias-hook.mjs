/**
 * Node 端路径别名解析（仅供 tools/ 下的自检脚本使用）
 *
 * 浏览器构建由 Vite 解析 @/ 别名；node 直接跑 .ts 时需要注册一个 resolve hook，
 * 否则 src 里所有 `@/...` 导入都会 ERR_MODULE_NOT_FOUND。
 *
 * 用法：node --import ./tools/alias-hook.mjs tools/xxx.mjs
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

register('./alias-resolver.mjs', pathToFileURL(import.meta.filename))
