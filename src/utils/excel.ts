export interface ExcelDownloadOptions<T> {
  filename: string
  headers: string[]
  rows: T[]
  mapRow: (row: T) => unknown[]
  cellClass?: (cell: unknown, index: number, row: T) => string
}

export function escapeExcel(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function downloadExcel<T>(options: ExcelDownloadOptions<T>) {
  const body = options.rows.map(row => {
    const cells = options.mapRow(row)
    return `<tr>${cells.map((cell, index) => {
      const className = options.cellClass?.(cell, index, row) || 'text'
      return `<td class="${className}">${escapeExcel(cell)}</td>`
    }).join('')}</tr>`
  }).join('')
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px;white-space:nowrap}.num{mso-number-format:"0.00"}.text{mso-number-format:"\\@"}</style>
</head><body><table>
<thead><tr>${options.headers.map(header => `<th>${escapeExcel(header)}</th>`).join('')}</tr></thead>
<tbody>${body}</tbody>
</table></body></html>`
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = options.filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function parseCsvLine(line: string) {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if ((ch === ',' || ch === '\t') && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

export function readDelimitedRows(text: string) {
  const lines = text.split(/\r?\n/).filter(line => line.trim())
  if (lines.length === 0) return { header: [] as string[], rows: [] as string[][] }
  const header = parseCsvLine(lines[0]).map(column => column.replace(/^["']|["']$/g, '').trim())
  const rows = lines.slice(1).map(parseCsvLine)
  return { header, rows }
}
