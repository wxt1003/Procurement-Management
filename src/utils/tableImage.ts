export interface TableImageOptions {
  headers: string[]
  /** 已经格式化好的文本矩阵，列数与 headers 对齐 */
  rows: string[][]
  /** 每列最小宽度，缺省 96 */
  minWidths?: number[]
}

/**
 * 把一张表画成 PNG。列宽按内容实测，最小宽度兜底。
 * 进货记录的「复制为图片」和采购单的「导出图片」共用这一份，
 * 两边出来的图必须长得一样，否则同一份数据换个入口就变了样。
 */
export function buildTableImageBlob({ headers, rows, minWidths = [] }: TableImageOptions): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('无法创建图片'))

  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const paddingX = 16
  const tablePadding = 18
  const headerHeight = 38
  const rowHeight = 36
  const font = "14px 'HarmonyOS Sans SC', 'Microsoft YaHei', Arial, sans-serif"
  const headerFont = "700 14px 'HarmonyOS Sans SC', 'Microsoft YaHei', Arial, sans-serif"

  ctx.font = font
  const colWidths = headers.map((header, index) => {
    const values = [header, ...rows.map(row => row[index] || '')]
    const measured = Math.ceil(Math.max(...values.map(value => ctx.measureText(value).width)) + paddingX * 2)
    return Math.max(minWidths[index] ?? 96, measured)
  })

  const width = tablePadding * 2 + colWidths.reduce((sum, colWidth) => sum + colWidth, 0)
  const height = tablePadding * 2 + headerHeight + rowHeight * Math.max(1, rows.length)
  canvas.width = Math.ceil(width * dpr)
  canvas.height = Math.ceil(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  ctx.scale(dpr, dpr)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#d1d5db'
  ctx.lineWidth = 1

  let x = tablePadding
  const y = tablePadding
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(tablePadding, y, width - tablePadding * 2, headerHeight)
  ctx.font = headerFont
  ctx.fillStyle = '#111827'
  headers.forEach((header, index) => {
    ctx.fillText(header, x + paddingX, y + 24)
    x += colWidths[index]
  })

  ctx.font = font
  rows.forEach((row, rowIndex) => {
    const rowY = y + headerHeight + rowIndex * rowHeight
    ctx.fillStyle = rowIndex % 2 === 0 ? '#ffffff' : '#f9fafb'
    ctx.fillRect(tablePadding, rowY, width - tablePadding * 2, rowHeight)
    ctx.fillStyle = '#1f2937'
    x = tablePadding
    row.forEach((value, index) => {
      ctx.fillText(value || '-', x + paddingX, rowY + 23)
      x += colWidths[index]
    })
  })

  x = tablePadding
  ctx.strokeStyle = '#d1d5db'
  ctx.strokeRect(tablePadding, y, width - tablePadding * 2, headerHeight + rowHeight * Math.max(1, rows.length))
  for (const colWidth of colWidths.slice(0, -1)) {
    x += colWidth
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x, y + headerHeight + rowHeight * Math.max(1, rows.length))
    ctx.stroke()
  }
  for (let i = 1; i <= rows.length; i += 1) {
    const lineY = y + headerHeight + rowHeight * i
    ctx.beginPath()
    ctx.moveTo(tablePadding, lineY)
    ctx.lineTo(width - tablePadding, lineY)
    ctx.stroke()
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('生成图片失败'))
    }, 'image/png')
  })
}
