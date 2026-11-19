/**
 * 字节读取工具（PLAN 阶段 2 · P2-1）
 *
 * 全部基于 Uint8Array 手工实现，不依赖任何 EXIF 库：
 * Pillow / exif-js 之类的库会吞掉边界情况（占位符、UNDEFINED 类型、
 * 全零 GPS），而这些问题正是需求 3.5 节七条规则要覆盖的对象。
 */

/** 把字节区间按 latin1 解成字符串（用于读标记名、ASCII 字段） */
export function latin1(data: Uint8Array, start: number, end: number): string {
  const from = Math.max(0, start)
  const to = Math.min(data.length, end)
  let out = ''
  for (let i = from; i < to; i += 1) out += String.fromCharCode(data[i])
  return out
}

/** 在字节流里查找一段 ASCII 模式，找不到返回 -1 */
export function indexOfAscii(data: Uint8Array, pattern: string, from = 0): number {
  const needle = pattern.split('').map((c) => c.charCodeAt(0) & 0xff)
  const limit = data.length - needle.length
  for (let i = Math.max(0, from); i <= limit; i += 1) {
    let hit = true
    for (let k = 0; k < needle.length; k += 1) {
      if (data[i + k] !== needle[k]) {
        hit = false
        break
      }
    }
    if (hit) return i
  }
  return -1
}

/** 从尾部向前查找 ASCII 模式（trailer JSON 用） */
export function lastIndexOfAscii(data: Uint8Array, pattern: string): number {
  const needle = pattern.split('').map((c) => c.charCodeAt(0) & 0xff)
  const limit = data.length - needle.length
  for (let i = limit; i >= 0; i -= 1) {
    let hit = true
    for (let k = 0; k < needle.length; k += 1) {
      if (data[i + k] !== needle[k]) {
        hit = false
        break
      }
    }
    if (hit) return i
  }
  return -1
}

/** 把字节区间解码为 UTF-8（XMP / JSON 用，需要正确处理中文） */
export function utf8(data: Uint8Array, start: number, end: number): string {
  const slice = data.subarray(Math.max(0, start), Math.min(data.length, end))
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: false }).decode(slice)
  return latin1(data, start, end)
}

/** 判断是否包含某段 ASCII（等价 Python 的 b"x" in data） */
export function containsAscii(data: Uint8Array, pattern: string): boolean {
  return indexOfAscii(data, pattern) >= 0
}

/** 读取大端/小端 16 位无符号整数 */
export function u16(data: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 2 > data.length) return 0
  return littleEndian
    ? data[offset] | (data[offset + 1] << 8)
    : (data[offset] << 8) | data[offset + 1]
}

/** 读取大端/小端 32 位无符号整数 */
export function u32(data: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 4 > data.length) return 0
  return littleEndian
    ? (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
    : ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0
}
