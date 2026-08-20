import type { Ref } from 'vue'
import { useConfirm } from 'primevue/useconfirm'
import type { ToastMessageOptions } from 'primevue/toast'
import { deletePurchaseRecord, updatePurchaseRecord } from '../../services/purchaseService'
import { errMsg } from '../../utils/errors'
import type { PurchaseRecord, StockStatus } from '../../types'

type Options = {
  selected: Ref<PurchaseRecord[]>
  editingRecord: Ref<PurchaseRecord | null>
  resetForm: () => void
  loadRecords: () => Promise<void>
  showToast: (message: ToastMessageOptions) => void
}

export function usePurchaseRecordActions({ selected, editingRecord, resetForm, loadRecords, showToast }: Options) {
  const confirm = useConfirm()

  function removeRecord(record: PurchaseRecord) {
    confirm.require({
      message: `确认删除进货记录「${record.code} ${record.spec}」？`,
      header: '删除确认',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '取消',
      acceptLabel: '删除',
      acceptClass: 'p-button-danger',
      accept: async () => {
        try {
          await deletePurchaseRecord(record.id)
          selected.value = selected.value.filter(item => item.id !== record.id)
          if (editingRecord.value?.id === record.id) resetForm()
          showToast({ severity: 'info', summary: '已删除', detail: record.code, life: 2000 })
          await loadRecords()
        } catch (error) {
          showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 4000 })
        }
      },
    })
  }

  async function cycleStockStatus(record: PurchaseRecord) {
    let next: StockStatus
    if (record.qty < 0) {
      // 退货记录入库状态在「已入库」(1) 与「已退单」(2) 两个状态之间切换
      next = record.stockStatus === 1 ? 2 : 1
    } else {
      next = ((record.stockStatus + 1) % 3) as StockStatus
    }
    await updatePurchaseRecord(record.id, { stockStatus: next })
    await loadRecords()
  }

  return { removeRecord, cycleStockStatus }
}
