import { ref, type Ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import { getPurchaseRecords } from '../../services/purchaseService'
import { downloadExcel as downloadExcelFile } from '../../utils/excel'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import {
  formatSignedNumber,
  formatPurchaseStockStatus,
  formatPurchasePayStatus,
} from '../../domain/purchasePresentation'
import type { PurchaseFilters, PurchaseRecord } from '../../types'

type Options = {
  showToast: (message: ToastMessageOptions) => void
  buildRecordFilters: (page?: number, pageSize?: number) => PurchaseFilters
  total: Ref<number>
  pageSize: Ref<number>
  formatSpecDisplay: (spec: string, unit?: string | null) => string
}

export function usePurchaseCopyExport({ showToast, buildRecordFilters, total, pageSize, formatSpecDisplay }: Options) {
  const exporting = ref(false)
  const selected = ref<PurchaseRecord[]>([])
  const purchaseCopyDialogVisible = ref(false)
  const purchaseCopyRows = ref<PurchaseRecord[]>([])

  function purchaseQuantityCopyText(row: PurchaseRecord) {
    const amount = formatSignedNumber(row.qty)
    const unit = String(row.unit || '').trim()
    return unit ? `${amount} ${unit}` : amount
  }

  function purchaseNoteCopyText(row: PurchaseRecord) {
    return [row.address, row.remark]
      .map(value => String(value || '').trim())
      .filter(Boolean)
      .join('\n')
  }

  async function copyPurchaseCell(value: unknown, label: string) {
    const text = String(value ?? '').trim()
    if (!text) return

    try {
      await copyTextToClipboard(text)
      showToast({ severity: 'success', summary: `${label}已复制`, detail: text })
    } catch (error) {
      showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error) })
    }
  }

  function downloadExcel(rows: PurchaseRecord[]) {
    downloadExcelFile({
      filename: `purchase-records-${new Date().toISOString().slice(0, 10)}.xls`,
      headers: ['进货日期', '编号', '规格', '数量', '单位', '供货商', '单价', '小计', '入库状态', '付款状态', '付款金额', '付款日期', '客户地址', '备注'],
      rows,
      mapRow: row => [
        row.date,
        row.code,
        row.spec,
        row.qty,
        row.unit,
        row.supplierName,
        row.price,
        row.subtotal.toFixed(2),
        formatPurchaseStockStatus(row.stockStatus, row.qty),
        formatPurchasePayStatus(row.payStatus, row.qty),
        row.payAmount != null ? row.payAmount.toFixed(2) : '',
        row.payDate ?? '',
        row.address,
        row.remark,
      ],
      cellClass: (_cell, index) => [6, 7, 10].includes(index) ? 'num' : 'text',
    })
  }

  async function exportExcel() {
    if (exporting.value) return
    exporting.value = true
    try {
      if (selected.value.length > 0) {
        downloadExcel(selected.value)
        showToast({ severity: 'success', summary: '导出成功', detail: `${selected.value.length} 条已选记录`, life: 2000 })
        return
      }
      const result = await getPurchaseRecords(buildRecordFilters(1, Math.max(total.value, pageSize.value)))
      if (result.rows.length === 0) {
        showToast({ severity: 'warn', summary: '没有可导出的进货记录', life: 2000 })
        return
      }
      downloadExcel(result.rows)
      showToast({ severity: 'success', summary: '导出成功', detail: `${result.rows.length} 条`, life: 2000 })
    } finally {
      exporting.value = false
    }
  }


  function formatPurchaseCopySpec(row: PurchaseRecord) {
    return formatSpecDisplay(row.spec, row.specUnit).replace(/\s*mm\b/gi, '').trim()
  }

  function formatPurchaseClipboardRow(row: PurchaseRecord) {
    return [
      row.supplierName || '',
      row.code,
      formatPurchaseCopySpec(row),
      formatSignedNumber(row.qty),
      row.unit || '',
      Number(row.price || 0).toFixed(2),
    ].join(' | ')
  }

  function getPurchaseCopyRows() {
    return purchaseCopyRows.value.length > 0 ? purchaseCopyRows.value : selected.value
  }

  async function copySelectedPurchaseRows() {
    const rows = getPurchaseCopyRows()
    if (rows.length === 0) {
      showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1600 })
      return
    }

    const text = rows.map(formatPurchaseClipboardRow).join('\n')
    try {
      await copyTextToClipboard(text)
      showToast({ severity: 'success', summary: '已复制为文本', detail: `${rows.length} 条记录`, life: 1800 })
    } catch (error) {
      showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2500 })
    }
  }

  function buildPurchaseCopyImageBlob(rows: PurchaseRecord[]) {
    const headers = ['供货商', '编号', '规格', '数量', '单位', '单价']
    const body = rows.map(row => [
      row.supplierName || '',
      row.code,
      formatPurchaseCopySpec(row),
      formatSignedNumber(row.qty),
      row.unit || '',
      Number(row.price || 0).toFixed(2),
    ])

    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.reject(new Error('无法创建图片'))

    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const paddingX = 16
    const tablePadding = 18
    const headerHeight = 38
    const rowHeight = 36
    const font = '14px Microsoft YaHei, PingFang SC, Arial, sans-serif'
    const headerFont = '700 14px Microsoft YaHei, PingFang SC, Arial, sans-serif'
    const minWidths = [160, 120, 220, 92, 82, 96]

    ctx.font = font
    const colWidths = headers.map((header, index) => {
      const values = [header, ...body.map(row => row[index] || '')]
      const measured = Math.ceil(Math.max(...values.map(value => ctx.measureText(value).width)) + paddingX * 2)
      return Math.max(minWidths[index], measured)
    })

    const width = tablePadding * 2 + colWidths.reduce((sum, width) => sum + width, 0)
    const height = tablePadding * 2 + headerHeight + rowHeight * Math.max(1, body.length)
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
    body.forEach((row, rowIndex) => {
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
    ctx.strokeRect(tablePadding, y, width - tablePadding * 2, headerHeight + rowHeight * Math.max(1, body.length))
    for (const colWidth of colWidths.slice(0, -1)) {
      x += colWidth
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x, y + headerHeight + rowHeight * Math.max(1, body.length))
      ctx.stroke()
    }
    for (let i = 1; i <= body.length; i += 1) {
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

  async function copyPurchaseRowsAsImage() {
    const rows = getPurchaseCopyRows()
    if (rows.length === 0) {
      showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1600 })
      return
    }
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      showToast({ severity: 'error', summary: '当前环境不支持复制图片', life: 2600 })
      return
    }

    try {
      const blob = await buildPurchaseCopyImageBlob(rows)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      showToast({ severity: 'success', summary: '已复制为图片', detail: `${rows.length} 条记录`, life: 1800 })
    } catch (error) {
      showToast({ severity: 'error', summary: '复制图片失败', detail: errMsg(error), life: 3000 })
    }
  }

  function openPurchaseCopyDialog(targetRow?: PurchaseRecord) {
    if (targetRow && !selected.value.some(r => r.id === targetRow.id)) {
      selected.value = [targetRow]
    }
    if (selected.value.length === 0) {
      showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1800 })
      return
    }
    purchaseCopyRows.value = selected.value.slice()
    purchaseCopyDialogVisible.value = true
  }

  function onPurchaseRowContextMenu(row: PurchaseRecord, event?: MouseEvent) {
    event?.preventDefault()
    openPurchaseCopyDialog(row)
  }

  return {
    exporting,
    selected,
    purchaseCopyDialogVisible,
    purchaseCopyRows,
    exportExcel,
    formatPurchaseCopySpec,
    copySelectedPurchaseRows,
    copyPurchaseRowsAsImage,
    openPurchaseCopyDialog,
    onPurchaseRowContextMenu,
    purchaseQuantityCopyText,
    purchaseNoteCopyText,
    copyPurchaseCell,
  }
}
