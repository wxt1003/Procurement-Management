/**
 * 「欠款入账」流水行关联地址账本：选账本弹窗、账本列表（含未关联的收款）、选中后回填行的摘要。
 */
import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { Ledger, UnlinkedLedgerPayment } from '../../types'
import { centsToMoney, moneyToCents } from '../../utils/money'
import { getLedgers, getUnlinkedLedgerPayments } from '../../services/debtService'
import { errMsg } from '../../utils/errors'
import { buildDebtEntrySubject, clearLinkedOrderRemark } from './entryRules'

import type { AccountSyncHandle, EntryRow } from './types'
import type { ToastServiceMethods } from 'primevue/toastservice'

export interface DebtOrderPickerDeps {
  accountSync: AccountSyncHandle
  activeDate: Ref<string, string>
  findRowBySyncKey: (syncKey: string | null) => EntryRow | null
  /** 只读（没有「编辑每日流水 / 定金」权限）：不打开选择弹窗 */
  readOnly: Readonly<Ref<boolean>>
  scheduleAutoSave: () => void
  toast: ToastServiceMethods
}

export function createDebtOrderPicker(deps: DebtOrderPickerDeps) {
  const { accountSync, activeDate, findRowBySyncKey, readOnly, scheduleAutoSave, toast } = deps
  const debtOrderDialogVisible = ref(false)
  const debtOrderLoading = ref(false)
  const debtOrderSearch = ref('')
  const debtLedgers = ref<Ledger[]>([])
  const debtUnlinkedPayments = ref<UnlinkedLedgerPayment[]>([])
  const debtLedgerSelectedId = ref<number | null>(null)
  const debtOrderTargetSyncKey = ref<string | null>(null)
  const debtOrderTargetRow = computed(() => findRowBySyncKey(debtOrderTargetSyncKey.value))
  const unlinkedPaymentByLedger = computed(() => {
    const map = new Map<number, UnlinkedLedgerPayment>()
    for (const item of debtUnlinkedPayments.value) map.set(item.ledgerId, item)
    return map
  })
  function ledgerUnlinkedPayment(ledger: Ledger) {
    return unlinkedPaymentByLedger.value.get(ledger.id) ?? null
  }
  /**
   * 冲抵前欠款 = 当前余额 + 账本里已记、但还没进资金流水的收款。
   *
   * `ledger.total` 是**冲抵后**的数：用户一旦先在地址账本里记了收款，这笔钱就已经从
   * total 里扣掉了，选地址时看到的是 ¥0，反而不知道这次该记多少。
   * 这里把那笔钱加回去，还原成「这笔收款登记之前，这个地址欠多少」。
   *
   * 走整数分相加，不直接加浮点：两个 .01 结尾的金额相加会飘出 0.000000001。
   */
  function ledgerGrossTotal(ledger: Ledger) {
    const pending = unlinkedPaymentByLedger.value.get(ledger.id)
    if (!pending) return Number(ledger.total || 0)
    return centsToMoney(moneyToCents(ledger.total) + moneyToCents(pending.amount))
  }
  /**
   * 一个地址值得出现在这个选择器里，有两个理由：**还欠着钱**，
   * 或者**账本里有钱还没进资金流水**。后者正是被自己冲平的那种地址——
   * 欠款显示 0，但这次要记的金额就躺在那笔未入流水的收款里。
   *
   * 真正结清的地址（收款是从资金流水同步过去的，早已关联）照旧不列，列表不会变脏。
   */
  const relevantDebtLedgers = computed(() =>
    debtLedgers.value.filter(ledger =>
      moneyToCents(ledger.total) > 0 || unlinkedPaymentByLedger.value.has(ledger.id)))
  const filteredDebtLedgers = computed(() => {
    const query = debtOrderSearch.value.trim().toLowerCase()
    // 搜索跨**全部**在用地址：默认不显示不等于找不到，输入地址名永远能把它捞出来
    const matchedLedgers = query
      ? debtLedgers.value.filter(ledger =>
          [ledger.customer, ledger.address, ledger.phone, ledger.remark]
            .some(value => String(value ?? '').toLowerCase().includes(query)),
      )
      : relevantDebtLedgers.value
    return [...matchedLedgers].sort((a, b) => {
      // 有钱没进流水的排最前：本次要记的多半就是它们
      const pending = Number(unlinkedPaymentByLedger.value.has(b.id)) - Number(unlinkedPaymentByLedger.value.has(a.id))
      // 按冲抵前的欠款排，否则刚被冲平的地址会掉到队尾 —— 而它恰恰是最该被看见的
      return pending || ledgerGrossTotal(b) - ledgerGrossTotal(a)
    })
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
   * 这个假设是前端单方面加的。
   *
   * 同时拉一份「账本记了但没进资金流水」的收款：那笔钱不是没了，
   * 只是从 total 挪进了这里，得让用户在选地址时看得见。
   */
  async function loadDebtLedgers(force = false) {
    if (debtLedgers.value.length && !force) return
    debtOrderLoading.value = true
    try {
      const [ledgers, unlinked] = await Promise.all([
        getLedgers(),
        getUnlinkedLedgerPayments(activeDate.value),
      ])
      debtLedgers.value = ledgers.filter(ledger => ledger.status === 'ACTIVE')
      debtUnlinkedPayments.value = unlinked
    } finally {
      debtOrderLoading.value = false
    }
  }
  async function openDebtOrderDialog(row: EntryRow) {
    if (readOnly.value) return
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
    const row = debtOrderTargetRow.value
    if (!row) return
    const ledger = selectedDebtLedger.value
    row.subject = ledger ? buildDebtEntrySubject(ledger) : ''
    row.debtLedgerId = ledger?.id ?? null
    row.remark = clearLinkedOrderRemark(row.remark)
    debtOrderDialogVisible.value = false
    scheduleAutoSave()
  }
  function handleDebtOrderDialogHide() {
    debtOrderTargetSyncKey.value = null
    accountSync.refreshIfNeeded()
  }

  return {
    debtOrderDialogVisible,
    debtOrderLoading,
    debtOrderSearch,
    debtLedgers,
    debtLedgerSelectedId,
    debtOrderTargetRow,
    ledgerUnlinkedPayment,
    ledgerGrossTotal,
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
