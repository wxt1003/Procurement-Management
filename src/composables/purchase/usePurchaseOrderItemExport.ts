import { computed, ref, type Ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import { downloadExcel } from '../../utils/excel'
import { buildTableImageBlob } from '../../utils/tableImage'
import { errMsg } from '../../utils/errors'
import type { PurchaseOrderDetail, PurchaseOrderItem } from '../../types'
import { colorLabel } from '../useColorLabel'

/**
 * 跨采购单选中的一个编号。
 *
 * 勾选当下就把单据信息快照进来：明细是展开时才拉的，收起后 expandedDetail 就没了，
 * 只存 id 的话另一张单展开时前面选的行就查无此人。
 *
 * 行级上车费跟着编号走，导出要带上；整单费用（送货费等）挂在单据上、不属于任何编号，
 * 跨单勾选时没法摊到某一行，所以不导出。
 * subtotal 是货款（qty × price），导出的「小计」= subtotal + 上车费，与明细表那一列口径一致。
 */
export interface PurchaseOrderExportRow {
  itemId: number
  orderId: number
  orderNo: string
  orderDate: string
  supplierName: string
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  pickedQty: number
  remainingQty: number
  price: number
  /** 行级上车费金额 = 开单量 × 上车费单价，开单时算死落库 */
  feeAmount: number
  /** 货款，不含上车费 */
  subtotal: number
}

const EXPORT_HEADERS = [
  '采购单号', '采购日期', '供货商', '商品编号', '规格', '色号',
  '单位', '开单量', '已提', '未提', '单价', '上车费', '小计',
]

type Options = {
  /** 当前展开的采购单，勾选时的单据上下文就从这里取 */
  expandedDetail: Ref<PurchaseOrderDetail | null>
  showToast: (message: ToastMessageOptions) => void
  formatSpecDisplay: (spec: string, unit?: string | null) => string
}

export function usePurchaseOrderItemExport({ expandedDetail, showToast, formatSpecDisplay }: Options) {
  const selectedItems = ref<PurchaseOrderExportRow[]>([])

  const selectedItemIds = computed(() => new Set(selectedItems.value.map(row => row.itemId)))
  const selectedCount = computed(() => selectedItems.value.length)
  /** 跨了几张单：工具栏上要让人一眼看出这次导出不止当前这张 */
  const selectedOrderCount = computed(() => new Set(selectedItems.value.map(row => row.orderId)).size)

  function isItemSelected(itemId: number) {
    return selectedItemIds.value.has(itemId)
  }

  function toExportRow(order: PurchaseOrderDetail, item: PurchaseOrderItem): PurchaseOrderExportRow {
    return {
      itemId: item.id,
      orderId: order.id,
      orderNo: order.orderNo,
      orderDate: order.date,
      supplierName: order.supplierName || '',
      code: item.code,
      spec: formatSpecDisplay(item.spec, item.specUnit),
      colorCode: item.colorCode || '',
      unit: item.unit || '',
      qty: item.qty,
      pickedQty: item.pickedQty,
      remainingQty: item.remainingQty,
      price: item.price,
      feeAmount: item.feeAmount ?? 0,
      subtotal: item.subtotal,
    }
  }

  /** 明细表那一列的口径：货款 + 上车费 */
  function rowTotal(row: PurchaseOrderExportRow) {
    return row.subtotal + row.feeAmount
  }

  function toggleItem(item: PurchaseOrderItem) {
    const order = expandedDetail.value
    if (!order) return
    if (isItemSelected(item.id)) {
      selectedItems.value = selectedItems.value.filter(row => row.itemId !== item.id)
    } else {
      selectedItems.value = [...selectedItems.value, toExportRow(order, item)]
    }
  }

  /** 当前展开这张单的全选 / 全不选，不碰其它单已经选上的行 */
  function toggleOrderItems(checked: boolean) {
    const order = expandedDetail.value
    if (!order) return
    const pageIds = new Set(order.items.map(item => item.id))
    const others = selectedItems.value.filter(row => !pageIds.has(row.itemId))
    selectedItems.value = checked
      ? [...others, ...order.items.map(item => toExportRow(order, item))]
      : others
  }

  function clearSelection() {
    selectedItems.value = []
  }

  /** 导出前按 单据日期 → 单号 → 编号 排好，图片和 Excel 的行序要一致 */
  const sortedRows = computed(() => [...selectedItems.value].sort((a, b) => (
    a.orderDate.localeCompare(b.orderDate)
    || a.orderNo.localeCompare(b.orderNo, 'zh-CN')
    || a.code.localeCompare(b.code, 'zh-CN')
  )))

  function ensureRows() {
    if (sortedRows.value.length === 0) {
      showToast({ severity: 'warn', summary: '请先勾选要导出的编号', life: 1800 })
      return null
    }
    return sortedRows.value
  }

  function exportExcel() {
    const rows = ensureRows()
    if (!rows) return
    downloadExcel<PurchaseOrderExportRow>({
      filename: `purchase-order-items-${new Date().toISOString().slice(0, 10)}.xls`,
      headers: EXPORT_HEADERS,
      rows,
      mapRow: row => [
        row.orderNo,
        row.orderDate,
        row.supplierName,
        row.code,
        row.spec,
        colorLabel(row.colorCode),
        row.unit,
        row.qty,
        row.pickedQty,
        row.remainingQty,
        row.price,
        row.feeAmount.toFixed(2),
        rowTotal(row).toFixed(2),
      ],
      cellClass: (_cell, index) => index >= 7 ? 'num' : 'text',
    })
    showToast({ severity: 'success', summary: '已导出 Excel', detail: `${rows.length} 个编号`, life: 2000 })
  }

  function formatQty(value: number) {
    return Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  }

  async function exportImage() {
    const rows = ensureRows()
    if (!rows) return
    try {
      const blob = await buildTableImageBlob({
        headers: EXPORT_HEADERS,
        rows: rows.map(row => [
          row.orderNo,
          row.orderDate,
          row.supplierName,
          row.code,
          row.spec,
          colorLabel(row.colorCode),
          row.unit,
          formatQty(row.qty),
          formatQty(row.pickedQty),
          formatQty(row.remainingQty),
          Number(row.price || 0).toFixed(2),
          row.feeAmount ? Number(row.feeAmount).toFixed(2) : '—',
          rowTotal(row).toFixed(2),
        ]),
        minWidths: [150, 110, 160, 130, 180, 90, 70, 90, 84, 84, 92, 92, 104],
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `purchase-order-items-${new Date().toISOString().slice(0, 10)}.png`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
      showToast({ severity: 'success', summary: '已导出图片', detail: `${rows.length} 个编号`, life: 2000 })
    } catch (error) {
      showToast({ severity: 'error', summary: '导出图片失败', detail: errMsg(error), life: 3000 })
    }
  }

  return {
    selectedItems,
    selectedItemIds,
    selectedCount,
    selectedOrderCount,
    isItemSelected,
    toggleItem,
    toggleOrderItems,
    clearSelection,
    exportExcel,
    exportImage,
  }
}
