/**
 * 缩略图与展示图派生（PLAN 阶段 2 · P2-2.2 / P2-2.3）
 *
 * 为什么必须做这一步：
 * 样张 4096×3072 解码后约 48MB。网格墙若直接解码 20 张原图 = 960MB，浏览器必崩。
 * 400px WebP 通常 <30KB，20 张才 600KB 内存。
 *
 * 原图永远不重编码——重编码会丢 EXIF，也会二次损失画质。
 */

export interface DerivedImage {
  blob: Blob
  width: number
  height: number
}

/** 解码图片为 ImageBitmap；HEIC 等不支持的格式返回 null */
export async function decodeToBitmap(file: Blob): Promise<{ bitmap: ImageBitmap; width: number; height: number } | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file)
      return { bitmap, width: bitmap.width, height: bitmap.height }
    }
  } catch {
    // 落到 <img> 回退
  }
  try {
    const url = URL.createObjectURL(file)
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片解码失败'))
      el.src = url
    })
    URL.revokeObjectURL(url)
    const bitmap = await createImageBitmap(img)
    return { bitmap, width: img.naturalWidth, height: img.naturalHeight }
  } catch {
    return null
  }
}

/** 把图片缩放到指定最长边，输出 WebP */
export async function resizeToWebp(
  source: ImageBitmap,
  srcW: number,
  srcH: number,
  maxEdge: number,
  quality = 0.82,
): Promise<DerivedImage> {
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH))
  const width = Math.max(1, Math.round(srcW * scale))
  const height = Math.max(1, Math.round(srcH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 canvas 2d 上下文')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, width, height)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
  if (!blob) throw new Error('WebP 编码失败')
  return { blob, width, height }
}

export interface RenderedDerivatives {
  thumb: DerivedImage
  view: DerivedImage | null
  width: number
  height: number
}

/** 生成 400px 缩略图 + 2048px 展示图 */
export async function makeDerivatives(file: Blob, maxViewEdge = 2048): Promise<RenderedDerivatives | null> {
  const decoded = await decodeToBitmap(file)
  if (!decoded) return null
  try {
    const thumb = await resizeToWebp(decoded.bitmap, decoded.width, decoded.height, 400, 0.8)
    let view: DerivedImage | null = null
    if (Math.max(decoded.width, decoded.height) > 400) {
      view = await resizeToWebp(decoded.bitmap, decoded.width, decoded.height, maxViewEdge, 0.86)
    }
    return { thumb, view, width: decoded.width, height: decoded.height }
  } finally {
    decoded.bitmap.close?.()
  }
}
