import { ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import { downloadExcel } from '../../utils/excel'
import { errMsg } from '../../utils/errors'
import { getPurchaseOrderItemsForExport } from '../../services/purchaseOrderService'
import type { PurchaseOrderExportRow, PurchaseOrderFilters } from '../../types'
import { colorLabel } from '../useColorLabel'

/**
 * 采购单列表顶部筛选栏的「导出明细」（2026-10-11）：按当前筛选条件导出所有已开单采购单的明细行，草稿不导出。
 * 以前是在行展开里跨单勾选编号再导出，展开去掉后改成这样；只导 Excel——按筛选导出的行数可能很多，图片看不清。
 *
 * 行级上车费跟着编号走，导出要带上；整单费用（送货费等）挂在单据上、不属于任何编号，不导出。
 * 「小计」= 货款（qty × price）+ 上车费，与单据页明细「金额」一列口径一致。
 */
const EXPORT_HEADERS = [
  '采购单号', '采购日期', '供货商', '商品编号', '规格', '色号',
  '单位', '开单量', '已提', '未提', '单价', '上车费', '小计', '备注',
]

type Options = {
  /** 列表当前的筛选条件（不含分页） */
  buildFilters: () => PurchaseOrderFilters
  showToast: (message: ToastMessageOptions) => void
  formatSpecDisplay: (spec: string, unit?: string | null) => string
}

export function usePurchaseOrderItemExport({ buildFilters, showToast, formatSpecDisplay }: Options) {
  const exporting = ref(false)

  async function exportExcel() {
    if (exporting.value) return
    exporting.value = true
    try {
      const { rows, truncated } = await getPurchaseOrderItemsForExport(buildFilters())
      if (!rows.length) {
        showToast({ severity: 'warn', summary: '没有可导出的明细', detail: '当前筛选条件下没有已开单的采购单（草稿不导出）', life: 2500 })
        return
      }
      downloadExcel<PurchaseOrderExportRow>({
        filename: `purchase-order-items-${new Date().toISOString().slice(0, 10)}.xls`,
        headers: EXPORT_HEADERS,
        rows,
        mapRow: row => [
          row.orderNo,
          row.orderDate,
          row.supplierName,
          row.code,
          formatSpecDisplay(row.spec, row.specUnit),
          colorLabel(row.colorCode ?? ''),
          row.unit,
          row.qty,
          row.pickedQty,
          row.remainingQty,
          row.price,
          Number(row.feeAmount ?? 0).toFixed(2),
          (row.subtotal + Number(row.feeAmount ?? 0)).toFixed(2),
          row.remark ?? '',
        ],
        cellClass: (_cell, index) => index >= 7 && index <= 12 ? 'num' : 'text',
      })
      showToast({
        severity: truncated ? 'warn' : 'success',
        summary: '已导出明细',
        detail: truncated ? `只导出了前 ${rows.length} 行，请缩小筛选范围后分批导出` : `${rows.length} 个编号`,
        life: truncated ? 5000 : 2000,
      })
    } catch (error) {
      showToast({ severity: 'error', summary: '导出失败', detail: errMsg(error), life: 3000 })
    } finally {
      exporting.value = false
    }
  }

  return { exporting, exportExcel }
}
