/**
 * 文件头嗅探（PLAN 阶段 2 · P2-1.1 / 需求 F-3.2）
 *
 * 铁律：**不看扩展名、不信 MIME，只认 magic number**。
 * 手机上 HEIC 常被改名成 .jpg，靠扩展名判断会直接解析失败。
 */
import { latin1 } from './bytes.ts'

export type SniffedFormat = 'JPEG' | 'PNG' | 'WEBP' | 'HEIC' | 'AVIF' | 'MP4' | 'UNKNOWN'

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1']
const AVIF_BRANDS = ['avif', 'avis']
const MP4_BRANDS = ['isom', 'iso2', 'mp41', 'mp42', 'qt  ']

/**
 * 判定真实格式
 *
 * - JPEG：SOI = FFD8
 * - PNG ：89504E47 0D0A1A0A
 * - WEBP：RIFF....WEBP
 * - HEIC/AVIF/MP4：ISO-BMFF 容器，第 4–8 字节为 'ftyp'，再按 brand 细分
 */
export function sniff(data: Uint8Array): SniffedFormat {
  if (data.length < 12) return 'UNKNOWN'

  if (data[0] === 0xff && data[1] === 0xd8) return 'JPEG'

  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return 'PNG'
  }

  if (latin1(data, 0, 4) === 'RIFF' && latin1(data, 8, 12) === 'WEBP') return 'WEBP'

  if (latin1(data, 4, 8) === 'ftyp') {
    const brand = latin1(data, 8, 12)
    // 'qt  ' 带两个空格，必须精确比较
    if (HEIC_BRANDS.includes(brand)) return 'HEIC'
    if (AVIF_BRANDS.includes(brand)) return 'AVIF'
    if (MP4_BRANDS.includes(brand)) return 'MP4'
  }

  return 'UNKNOWN'
}

/** 是否是需要转码才能进 canvas 的格式 */
export function needsTranscode(format: SniffedFormat): boolean {
  return format === 'HEIC' || format === 'AVIF'
}
