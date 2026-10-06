/**
 * 销售单结算：在「销售单」流水行上挂定金抵扣、记一笔核销，算出实收与待收。
 * 弹层的状态、金额计算和保存都在这里；行本身的读写走 deps 里的 rows / flushAutoSave。
 */
import { computed, nextTick, ref } from 'vue'
import type { DepositRecord } from '../../types'
import { centsToMoney, moneyToCents } from '../../utils/money'
import { normalizeDepositStatus } from '../../domain/accountPresentation'
import { formatMoney } from './format'
import { getDeposits } from '../../services/depositService'
import { errMsg } from '../../utils/errors'
import type { AccountSyncHandle, EntryRow } from './types'
import type { ToastServiceMethods } from 'primevue/toastservice'
import { debtEntrySubjectAmount, salesSettlementWriteOff } from './entryRules'

export interface SalesSettlementDeps {
  accountSync: AccountSyncHandle
  findRowBySyncKey: (syncKey: string | null) => EntryRow | null
  flushAutoSave: (force?: boolean) => Promise<void>
  toast: ToastServiceMethods
}

export function createSalesSettlement(deps: SalesSettlementDeps) {
  const { accountSync, findRowBySyncKey, flushAutoSave, toast } = deps
  const salesSettlementPopover = ref()
  const salesSettlementTargetSyncKey = ref<string | null>(null)
  const salesSettlementLoading = ref(false)
  const salesSettlementSaving = ref(false)
  const salesSettlementVisible = ref(false)
  const salesSettlementAttention = ref(false)
  const salesSettlementDeposits = ref<DepositRecord[]>([])
  const salesSettlementDraft = ref<{ orderAmount: number | null, depositId: number | null, writeOffAmount: number }>({
    orderAmount: null,
    depositId: null,
    writeOffAmount: 0,
  })
  let salesSettlementAttentionTimer: ReturnType<typeof setTimeout> | null = null
  const salesSettlementTargetRow = computed(() => findRowBySyncKey(salesSettlementTargetSyncKey.value))
  const salesSettlementActualAmount = computed(() =>
    centsToMoney(Math.abs(moneyToCents(salesSettlementTargetRow.value?.amount))),
  )
  const salesSettlementDepositOptions = computed(() => {
    const currentId = Number(salesSettlementTargetRow.value?.settlementDepositId || 0)
    return salesSettlementDeposits.value
      .filter(record => normalizeDepositStatus(record.status) === 'PENDING_DEDUCTION' || record.id === currentId)
      .map(record => ({
        label: `${record.orderNo} · ￥${formatMoney(record.depositAmount)}${record.address ? ` · ${record.address}` : ''}`,
        value: record.id,
        amount: Number(record.depositAmount || 0),
        status: normalizeDepositStatus(record.status),
      }))
  })
  const selectedSalesSettlementDeposit = computed(() =>
    salesSettlementDeposits.value.find(record => record.id === salesSettlementDraft.value.depositId) ?? null,
  )
  const salesSettlementDepositAmount = computed(() => {
    if (!salesSettlementDraft.value.depositId) return 0
    if (selectedSalesSettlementDeposit.value) return Number(selectedSalesSettlementDeposit.value.depositAmount || 0)
    if (salesSettlementDraft.value.depositId === salesSettlementTargetRow.value?.settlementDepositId) {
      return Number(salesSettlementTargetRow.value?.depositDeduction || 0)
    }
    return 0
  })
  const salesSettlementGrossOutstanding = computed(() => centsToMoney(
    moneyToCents(salesSettlementDraft.value.orderAmount)
      - moneyToCents(salesSettlementActualAmount.value)
      - moneyToCents(salesSettlementDepositAmount.value),
  ))
  const salesSettlementWriteOffAmount = computed(() =>
    Math.max(0, Number(salesSettlementDraft.value.writeOffAmount || 0)),
  )
  const salesSettlementOutstanding = computed(() => centsToMoney(
    moneyToCents(salesSettlementGrossOutstanding.value) - moneyToCents(salesSettlementWriteOffAmount.value),
  ))
  const salesSettlementEditorTitle = computed(() =>
    salesSettlementTargetRow.value?.entryType === '欠款入账' ? '欠款入账结算' : '销售单结算',
  )
  const salesSettlementAmountLabel = computed(() =>
    salesSettlementTargetRow.value?.entryType === '欠款入账' ? '欠款金额' : '开单金额',
  )
  const salesSettlementAmountPlaceholder = computed(() =>
    salesSettlementTargetRow.value?.entryType === '欠款入账' ? '请输入本次欠款总额' : '请输入销售单总额',
  )
  async function loadSalesSettlementDeposits() {
    salesSettlementLoading.value = true
    try {
      salesSettlementDeposits.value = await getDeposits()
    } catch (error) {
      toast.add({ severity: 'error', summary: '定金列表加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      salesSettlementLoading.value = false
    }
  }
  function openSalesSettlement(event: MouseEvent, row: EntryRow) {
    if (Number(row.amount || 0) < 0) {
      toast.add({
        severity: 'info',
        summary: row.entryType === '销售单' ? '销售退货无需配置定金抵扣' : '支出记录无需配置定金抵扣',
        life: 2200,
      })
      return
    }
    salesSettlementTargetSyncKey.value = row.syncKey || null
    salesSettlementDraft.value = {
      orderAmount: Number(row.orderAmount || 0) || debtEntrySubjectAmount(row) || null,
      depositId: Number(row.settlementDepositId || 0) || null,
      writeOffAmount: salesSettlementWriteOff(row),
    }
    const trigger = event.currentTarget as HTMLElement | null
    salesSettlementPopover.value?.show(event, trigger)
    void nextTick(() => {
      salesSettlementPopover.value?.alignOverlay?.()
    })
    void loadSalesSettlementDeposits()
  }
  function clearSalesSettlementAttention() {
    if (salesSettlementAttentionTimer) {
      clearTimeout(salesSettlementAttentionTimer)
      salesSettlementAttentionTimer = null
    }
    salesSettlementAttention.value = false
  }
  function pulseSalesSettlementAttention() {
    clearSalesSettlementAttention()
    void nextTick(() => {
      salesSettlementAttention.value = true
      salesSettlementAttentionTimer = setTimeout(() => {
        salesSettlementAttention.value = false
        salesSettlementAttentionTimer = null
      }, 1000)
    })
  }
  function handleSalesSettlementShow() {
    salesSettlementVisible.value = true
  }
  function handleSalesSettlementHide() {
    salesSettlementVisible.value = false
    clearSalesSettlementAttention()
    salesSettlementTargetSyncKey.value = null
    accountSync.refreshIfNeeded()
  }
  function handleSalesSettlementOutsidePointerDown(event: PointerEvent) {
    if (!salesSettlementVisible.value || !(event.target instanceof Node)) return
    const popover = document.querySelector('.sales-settlement-popover.p-popover')
    if (!popover || popover.contains(event.target)) return
    pulseSalesSettlementAttention()
  }
  function toggleSalesSettlementWriteOff() {
    if (salesSettlementWriteOffAmount.value > 0 && moneyToCents(salesSettlementOutstanding.value) === 0) {
      salesSettlementDraft.value.writeOffAmount = 0
      return
    }
    salesSettlementDraft.value.writeOffAmount = Math.max(0, salesSettlementGrossOutstanding.value)
  }
  async function saveSalesSettlement() {
    const row = salesSettlementTargetRow.value
    if (!row) return
    const orderAmount = Number(salesSettlementDraft.value.orderAmount || 0)
    const depositId = salesSettlementDraft.value.depositId
    const deduction = salesSettlementDepositAmount.value
    const writeOffAmount = salesSettlementWriteOffAmount.value
    const settledAmount = salesSettlementActualAmount.value + deduction
    if (orderAmount <= 0) {
      toast.add({
        severity: 'warn',
        summary: row.entryType === '欠款入账' ? '请填写欠款金额' : '请填写开单金额',
        life: 2400,
      })
      return
    }
    if (depositId && !selectedSalesSettlementDeposit.value) {
      toast.add({ severity: 'warn', summary: '所选定金不可用', detail: '请重新选择一笔待抵扣定金。', life: 3200 })
      return
    }
    if (moneyToCents(orderAmount) < moneyToCents(settledAmount)) {
      toast.add({
        severity: 'warn',
        summary: row.entryType === '欠款入账' ? '结算金额超过欠款金额' : '结算金额超过开单金额',
        detail: `实收与定金抵扣合计 ￥${formatMoney(settledAmount)}`,
        life: 3500,
      })
      return
    }
    if (moneyToCents(writeOffAmount) > moneyToCents(salesSettlementGrossOutstanding.value)) {
      toast.add({
        severity: 'warn',
        summary: '抹零金额超过本单未收',
        detail: '请点击“重新抹零”按当前结算金额更新。',
        life: 3200,
      })
      return
    }

    salesSettlementSaving.value = true
    try {
      row.orderAmount = orderAmount
      row.settlementDepositId = depositId
      row.depositDeduction = deduction
      row.writeOffAmount = writeOffAmount
      await flushAutoSave(true)
      salesSettlementPopover.value?.hide()
      toast.add({ severity: 'success', summary: `${row.entryType}结算已更新`, life: 1800 })
    } catch (error) {
      toast.add({ severity: 'error', summary: '结算保存失败', detail: errMsg(error), life: 3500 })
    } finally {
      salesSettlementSaving.value = false
      accountSync.refreshIfNeeded()
    }
  }
  async function clearSalesSettlement() {
    const row = salesSettlementTargetRow.value
    if (!row) return
    salesSettlementSaving.value = true
    try {
      row.orderAmount = null
      row.settlementDepositId = null
      row.depositDeduction = 0
      row.writeOffAmount = 0
      await flushAutoSave(true)
      salesSettlementPopover.value?.hide()
      toast.add({ severity: 'success', summary: '结算拆分已清除', life: 1800 })
    } catch (error) {
      toast.add({ severity: 'error', summary: '清除失败', detail: errMsg(error), life: 3500 })
    } finally {
      salesSettlementSaving.value = false
      accountSync.refreshIfNeeded()
    }
  }

  return {
    salesSettlementPopover,
    salesSettlementLoading,
    salesSettlementSaving,
    salesSettlementVisible,
    salesSettlementAttention,
    salesSettlementDraft,
    salesSettlementTargetRow,
    salesSettlementActualAmount,
    salesSettlementDepositOptions,
    salesSettlementDepositAmount,
    salesSettlementGrossOutstanding,
    salesSettlementWriteOffAmount,
    salesSettlementOutstanding,
    salesSettlementEditorTitle,
    salesSettlementAmountLabel,
    salesSettlementAmountPlaceholder,
    openSalesSettlement,
    clearSalesSettlementAttention,
    handleSalesSettlementShow,
    handleSalesSettlementHide,
    handleSalesSettlementOutsidePointerDown,
    toggleSalesSettlementWriteOff,
    saveSalesSettlement,
    clearSalesSettlement,
  }
}
