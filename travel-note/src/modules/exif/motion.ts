/**
 * 动态照片判定（PLAN 阶段 2 · P2-1.6）
 *
 * 规则 4：有 livephoto 引用但搜不到 ftyp ⇒ 只显示角标，不尝试播放
 * 规则 5：XMP Container:Directory 一律先当 HDR GainMap
 */
import { containsAscii, indexOfAscii } from './bytes.ts'

export interface MotionResult {
  hasContainer: boolean
  semanticMotionPhoto: boolean
  semanticGainMap: boolean
  ftypOffset: number
  livephotoRef: string | null
  isMotionPhoto: boolean
  playable: boolean
  badgeOnly: boolean
}

/** 提取 XMP 区块文本 */
export function extractXmp(data: Uint8Array): string {
  const start = indexOfAscii(data, '<x:xmpmeta')
  if (start < 0) return ''
  const end = indexOfAscii(data, '</x:xmpmeta>', start)
  const stop = end > 0 ? end + 12 : Math.min(data.length, start + 4096)
  let out = ''
  for (let i = start; i < stop; i += 1) out += String.fromCharCode(data[i])
  return out
}

/** 查找 MP4 视频盒；找不到返回 -1 */
export function findFtyp(data: Uint8Array): number {
  for (const kw of ['ftyp', 'moov', 'mvhd']) {
    const idx = indexOfAscii(data, kw)
    if (idx >= 0) return idx
  }
  return -1
}

/** 判定动态照片：必须 MotionPhoto 语义 + 存在 ftyp 同时成立 */
export function detectMotion(data: Uint8Array, trailerJson: Record<string, unknown> | null): MotionResult {
  const xmp = extractXmp(data)
  const hasContainer = xmp.includes('Container:Directory')
  const semanticMotionPhoto = xmp.includes('MotionPhoto') && xmp.includes('Semantic="MotionPhoto"')
  const semanticGainMap = xmp.includes('Semantic="GainMap"')
  const ftypOffset = findFtyp(data)
  const livephotoRef = (trailerJson?.['com.android.camera.livephoto'] as string | undefined) ?? null

  const isMotionPhoto = semanticMotionPhoto && ftypOffset >= 0
  const playable = isMotionPhoto
  const badgeOnly = Boolean(livephotoRef) && ftypOffset < 0

  return {
    hasContainer,
    semanticMotionPhoto,
    semanticGainMap,
    ftypOffset,
    livephotoRef,
    isMotionPhoto,
    playable,
    badgeOnly,
  }
}

/** 烧录水印检测（需求 F-3.16） */
export function hasBurnedWatermark(data: Uint8Array): boolean {
  return containsAscii(data, 'streamdata') && containsAscii(data, 'vivoSans')
}
