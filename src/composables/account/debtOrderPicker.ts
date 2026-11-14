/**
 * 「欠款入账」流水行关联地址账本：选账本弹窗、账本列表、选中后回填行的摘要。
 */
import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { Ledger } from '../../types'
import { moneyToCents } from '../../utils/money'
import { getLedgers } from '../../services/debtService'
import { errMsg } from '../../utils/errors'
import { buildDebtEntrySubject, clearLinkedOrderRemark, cloneValue } from './entryRules'

import type { AccountSyncHandle, EntryDialogDraftOptions, EntryRow } from './types'
import type { ToastServiceMethods } from 'primevue/toastservice'

export interface DebtOrderPickerDeps {
  accountSync: AccountSyncHandle
  findRowBySyncKey: (syncKey: string | null) => EntryRow | null
  /** 只读（没有「编辑每日流水 / 定金」权限）：不打开选择弹窗 */
  readOnly: Readonly<Ref<boolean>>
  scheduleAutoSave: () => void
  toast: ToastServiceMethods
}

export function createDebtOrderPicker(deps: DebtOrderPickerDeps) {
  const { accountSync, findRowBySyncKey, readOnly, scheduleAutoSave, toast } = deps
  const debtOrderDialogVisible = ref(false)
  const debtOrderLoading = ref(false)
  const debtOrderSearch = ref('')
  const debtLedgers = ref<Ledger[]>([])
  const debtLedgerSelectedId = ref<number | null>(null)
  const debtOrderTargetSyncKey = ref<string | null>(null)
  const draftTarget = ref<EntryRow | null>(null)
  let draftOptions: EntryDialogDraftOptions | null = null
  const debtOrderTargetRow = computed(() => draftTarget.value ?? findRowBySyncKey(debtOrderTargetSyncKey.value))
  /** 默认只列还欠着钱的地址；已结清的靠搜索或「显示已结清地址」找回来 */
  const relevantDebtLedgers = computed(() =>
    debtLedgers.value.filter(ledger => moneyToCents(ledger.total) > 0))

  const filteredDebtLedgers = computed(() => {
    const query = debtOrderSearch.value.trim().toLowerCase()
    // 搜索跨**全部**在用地址：默认不显示不等于找不到，输入地址名永远能把它捞出来
    const matchedLedgers = query
      ? debtLedgers.value.filter(ledger =>
          [ledger.customer, ledger.address, ledger.phone, ledger.remark]
            .some(value => String(value ?? '').toLowerCase().includes(query)),
      )
      : relevantDebtLedgers.value
    return [...matchedLedgers].sort((a, b) => Number(b.total || 0) - Number(a.total || 0))
  })
  /** 默认视图下被收起的地址数——底部说明用，免得用户以为地址丢了 */
  const hiddenDebtLedgerCount = computed(() =>
    debtOrderSearch.value.trim() ? 0 : debtLedgers.value.length - relevantDebtLedgers.value.length)
  const selectedDebtLedger = computed(() =>
    debtLedgers.value.find(ledger => ledger.id === debtLedgerSelectedId.value) ?? null,
  )
  /**
   * 全量拉在用地址，**不再按「有欠款」筛掉**——筛选放到展示层。
   *
   * 原先在这里就砍掉 total <= 0 的地址，结果是一条死路：用户要是先在地址账本里
   * 记了这笔收款，欠款当场被冲平，回到资金流水页这个地址就从列表里消失了，
   * 连选都选不中。而后端从来没要求「欠款入账必须对着还欠钱的地址」，
   * 这个假设是前端单方面加的。已结清的地址默认收起，搜索或打开开关就能选到。
   */
  async function loadDebtLedgers(force = false) {
    if (debtLedgers.value.length && !force) return
    debtOrderLoading.value = true
    try {
      const ledgers = await getLedgers()
      debtLedgers.value = ledgers.filter(ledger => ledger.status === 'ACTIVE')
    } finally {
      debtOrderLoading.value = false
    }
  }
  async function openDebtOrderDialog(row: EntryRow, options?: EntryDialogDraftOptions) {
    if (readOnly.value) return
    draftTarget.value = options ? cloneValue(row) : null
    draftOptions = options ?? null
    debtOrderTargetSyncKey.value = row.syncKey || null
    debtOrderSearch.value = ''
    debtLedgerSelectedId.value = null
    debtOrderDialogVisible.value = true
    try {
      await loadDebtLedgers(true)
    } catch (error) {
      if (debtOrderTargetSyncKey.value === row.syncKey) {
        debtOrderDialogVisible.value = false
        toast.add({ severity: 'error', summary: '欠款地址加载失败', detail: errMsg(error), life: 3500 })
      }
      return
    }
    if (!debtOrderDialogVisible.value || debtOrderTargetSyncKey.value !== row.syncKey) return
    const currentRow = debtOrderTargetRow.value
    if (!currentRow) return
    const linkedLedger = debtLedgers.value.find(ledger => ledger.id === Number(currentRow.debtLedgerId || 0))
      ?? debtLedgers.value.find(ledger => currentRow.subject.startsWith(`${ledger.address} ·`))
    debtLedgerSelectedId.value = linkedLedger?.id ?? null
  }
  function selectDebtLedger(ledger: Ledger) {
    debtLedgerSelectedId.value = debtLedgerSelectedId.value === ledger.id ? null : ledger.id
  }
  function applyDebtOrderSelection() {
    if (readOnly.value) return
    const row = debtOrderTargetRow.value
    if (!row) return
    const ledger = selectedDebtLedger.value
    const target = draftOptions ? cloneValue(row) : row
    target.subject = ledger ? buildDebtEntrySubject(ledger) : ''
    target.debtLedgerId = ledger?.id ?? null
    target.remark = clearLinkedOrderRemark(target.remark)
    if (draftOptions) draftOptions.onSave(target)
    debtOrderDialogVisible.value = false
    if (!draftOptions) scheduleAutoSave()
  }
  function handleDebtOrderDialogHide() {
    const wasDraft = Boolean(draftOptions)
    draftTarget.value = null
    draftOptions = null
    debtOrderTargetSyncKey.value = null
    if (!wasDraft) accountSync.refreshIfNeeded()
  }

  return {
    debtOrderDialogVisible,
    debtOrderLoading,
    debtOrderSearch,
    debtLedgers,
    debtLedgerSelectedId,
    debtOrderTargetRow,
    filteredDebtLedgers,
    hiddenDebtLedgerCount,
    selectedDebtLedger,
    loadDebtLedgers,
    openDebtOrderDialog,
    selectDebtLedger,
    applyDebtOrderSelection,
    handleDebtOrderDialogHide,
  }
}
