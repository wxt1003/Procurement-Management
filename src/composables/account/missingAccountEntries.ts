/**
 * 每日流水页的「账本有收款、流水里没有」提醒：地址账本记了收款，每日流水里却找不到对应的
 * 「欠款入账」（同地址、同金额、前后 7 天内）。横幅报事，工具栏通知图标里逐条处理。
 *
 * 以前这类收款在地址账本页打感叹号、等有复核权限的人放行（2026-10-16 用户改掉）：
 * 钱进没进公司，要在每日流水这一侧补上才算数，所以提醒挪到这里。
 *   · 去补记 —— 切到收款那天、预填一条欠款入账，保存后后端自动接上，提醒随之消失；
 *   · 忽略 —— 确实不用记的（钱走了别的账等），能编辑每日流水的人都能点，留痕、可恢复。
 */
import { computed, onActivated, ref } from 'vue'
import type { Ref } from 'vue'
import type { ToastServiceMethods } from 'primevue/toastservice'
import { getMissingAccountEntries, ignoreMissingAccountEntry, restoreMissingAccountEntry } from '../../services/debtService'
import { useDataSyncRefresh } from '../useDataSyncRefresh'
import { errMsg } from '../../utils/errors'
import type { DebtReceiptAccountMatch, MissingAccountEntry } from '../../types'

export interface MissingAccountEntriesDeps {
  readOnly: Readonly<Ref<boolean>>
  toast: ToastServiceMethods
  fillEntry: (item: MissingAccountEntry, match?: DebtReceiptAccountMatch) => Promise<boolean>
}

export function createMissingAccountEntries(deps: MissingAccountEntriesDeps) {
  const { readOnly, toast, fillEntry } = deps
  const missingEntries = ref<MissingAccountEntry[]>([])
  const ignoredMissingEntries = ref<MissingAccountEntry[]>([])
  const missingEntriesLoading = ref(false)
  /** 正在处理的那一条（防连点补出两条一样的流水） */
  const missingEntryBusyId = ref<number | null>(null)
  /** 横幅点「查看」时递增，通知图标那边监听后弹出 Popover */
  const missingPanelOpenRequest = ref(0)
  const missingEntriesTotal = computed(() =>
    missingEntries.value.reduce((sum, item) => sum + (item.amount || 0), 0))

  let loadSeq = 0
  async function loadMissingEntries() {
    const seq = ++loadSeq
    missingEntriesLoading.value = true
    try {
      const result = await getMissingAccountEntries()
      if (seq !== loadSeq) return
      missingEntries.value = result.pending
      ignoredMissingEntries.value = result.ignored
    } catch (error) {
      if (seq === loadSeq) toast.add({ severity: 'error', summary: '流水缺失提醒加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      if (seq === loadSeq) missingEntriesLoading.value = false
    }
  }

  async function recordMissingEntry(item: MissingAccountEntry, match?: DebtReceiptAccountMatch) {
    if (readOnly.value || missingEntryBusyId.value) return
    missingEntryBusyId.value = item.transactionId
    try {
      if (await fillEntry(item, match)) await loadMissingEntries()
    } finally {
      missingEntryBusyId.value = null
    }
  }

  async function ignoreMissingEntry(item: MissingAccountEntry) {
    if (readOnly.value || missingEntryBusyId.value) return
    missingEntryBusyId.value = item.transactionId
    try {
      await ignoreMissingAccountEntry(item.transactionId)
      toast.add({ severity: 'success', summary: '已忽略', detail: `${item.ledgerAddress} ¥${item.amount.toLocaleString()}，可在通知里恢复`, life: 2500 })
    } catch (error) {
      toast.add({ severity: 'error', summary: '忽略失败', detail: errMsg(error), life: 3500 })
    } finally {
      missingEntryBusyId.value = null
      await loadMissingEntries()
    }
  }

  async function restoreMissingEntry(item: MissingAccountEntry) {
    if (readOnly.value || missingEntryBusyId.value) return
    missingEntryBusyId.value = item.transactionId
    try {
      await restoreMissingAccountEntry(item.transactionId)
      toast.add({ severity: 'success', summary: '已恢复提醒', detail: `${item.ledgerAddress} ¥${item.amount.toLocaleString()}`, life: 2000 })
    } catch (error) {
      toast.add({ severity: 'error', summary: '恢复失败', detail: errMsg(error), life: 3500 })
    } finally {
      missingEntryBusyId.value = null
      await loadMissingEntries()
    }
  }

  function openMissingPanel() {
    missingPanelOpenRequest.value += 1
  }

  // 每日流水保存（自动接上）、账本记收款 / 改金额 / 删除，都会让清单变化
  // 自己发的改动收不到同步事件：在地址账本页记完收款再切回来时，靠 onActivated 重新拉一次
  useDataSyncRefresh(['account', 'debt-ledgers'], loadMissingEntries)
  let activatedOnce = false
  onActivated(() => {
    if (activatedOnce) void loadMissingEntries()
    activatedOnce = true
  })
  void loadMissingEntries()

  return {
    missingEntries,
    ignoredMissingEntries,
    missingEntriesLoading,
    missingEntryBusyId,
    missingPanelOpenRequest,
    missingEntriesTotal,
    loadMissingEntries,
    recordMissingEntry,
    ignoreMissingEntry,
    restoreMissingEntry,
    openMissingPanel,
  }
}
