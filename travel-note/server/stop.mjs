#!/usr/bin/env node
/**
 * 停止 travel-note 服务（npm run stop）
 *
 * 不靠 netstat 找 PID、不靠 taskkill 杀进程 —— 那套在 Windows 上既容易被安全软件拦，
 * 也容易误杀同名进程。这里改成「让服务自己停」：
 *   1. 先探 /api/ping，确认该端口上确实跑着本项目（service === 'travel-note'）
 *   2. POST /api/shutdown，服务自己 close() 后 exit(0)
 *   3. 再探一次，确认端口真的空出来了
 *
 * 用法：
 *   npm run stop            停 5173 和 8787
 *   npm run stop -- 8787    只停指定端口
 */
const PORTS = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number)
const ports = PORTS.length ? PORTS : [5173, 8787]

async function ping(port) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/api/ping', { signal: AbortSignal.timeout(2000) })
    if (!res.ok) return null
    const body = await res.json()
    return body && body.service === 'travel-note' ? body : null
  } catch {
    return null
  }
}

async function shutdown(port) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/api/shutdown', { method: 'POST', signal: AbortSignal.timeout(4000) })
    return res.ok
  } catch {
    return false
  }
}

async function waitGone(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await ping(port))) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

let stopped = 0
for (const port of ports) {
  const info = await ping(port)
  if (!info) {
    console.log('  ' + port + ' 上没有 travel-note 在运行')
    continue
  }
  console.log('  正在停止端口 ' + port + '（PID ' + info.pid + '，已运行 ' + info.uptimeSeconds + 's）…')
  if (!(await shutdown(port))) {
    console.log('    停机接口调用失败，请手动结束该进程')
    continue
  }
  if (await waitGone(port)) {
    console.log('    ✓ 已停止')
    stopped += 1
  } else {
    console.log('    ✗ 6 秒内没有退出，请用任务管理器结束该进程')
  }
}

console.log(stopped ? '\n  完成：停止 ' + stopped + ' 个服务\n' : '\n  没有需要停止的服务\n')
