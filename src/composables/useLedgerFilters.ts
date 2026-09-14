import { ref, computed } from 'vue'
import type { Ledger, LedgerStatus, CustomerType } from '../types'
import { moneyToCents } from '../utils/money'

/** 排序只保留「默认（最后流水最新）」与金额升/降，由列表头栏的循环排序按钮切换。 */
export type SortMode = 'lastTxDesc' | 'amountDesc' | 'amountAsc'

/** 排序按钮的点击顺序：默认 → 金额由大到小 → 金额由小到大 → 默认。 */
export const SORT_CYCLE: SortMode[] = ['lastTxDesc', 'amountDesc', 'amountAsc']

export const TYPE_OPTIONS = [
  { label: '全部', value: '' as const },
  { label: '公司', value: 'COMPANY' as const },
  { label: '个人', value: 'INDIVIDUAL' as const },
  { label: '零售', value: 'RETAIL' as const },
]

function compareDate(a: string, b: string, desc: boolean) {
  const result = (a || '').localeCompare(b || '')
  return desc ? -result : result
}

function isSettledAmount(v: number) {
  return moneyToCents(v) === 0
}

/**
 * @param reminderCountByLedger 账本 id → 待办笔数。传了就把有待办的地址置顶，
 *   不传（或为空）时排序行为和以前完全一致。
 */
export function useLedgerFilters(
  ledgers: { value: Ledger[] },
  reminderCountByLedger?: { value: Map<number, number> },
) {
  const filters = ref<{ status: LedgerStatus | ''; type: CustomerType | ''; search: string }>({
    status: 'ACTIVE',
    type: '',
    search: ''
  })
  const hideSettledActiveLedgers = ref(false)
  const sortMode = ref<SortMode>('lastTxDesc')

  const filtered = computed(() => {
    const q = filters.value.search.trim().toLowerCase()
    const rows = ledgers.value.filter(l => {
      if (filters.value.status && l.status !== filters.value.status) return false
      if (filters.value.type && l.type !== filters.value.type) return false
      if (hideSettledActiveLedgers.value && l.status !== 'ARCHIVED' && isSettledAmount(l.total)) return false
      if (!q) return true
      return l.address.toLowerCase().includes(q)
        || l.customer.toLowerCase().includes(q)
        || (l.phone || '').includes(q)
        || (l.recipient || '').toLowerCase().includes(q)
        || (l.recipientPhone || '').includes(q)
    })
    const reminders = reminderCountByLedger?.value
    return rows.slice().sort((a, b) => {
      // 有待同步流水的地址一律置顶：这是要动手处理的活儿，不该被金额/时间排序埋到列表中段。
      // 组内仍按下面选中的排序规则走，所以置顶只影响分组先后，不打乱各自的次序。
      if (reminders) {
        const pinned = (reminders.get(b.id) ? 1 : 0) - (reminders.get(a.id) ? 1 : 0)
        if (pinned) return pinned
      }
      switch (sortMode.value) {
        case 'amountDesc':
          return Math.abs(moneyToCents(b.total)) - Math.abs(moneyToCents(a.total)) || compareDate(a.lastTx, b.lastTx, true)
        case 'amountAsc':
          return Math.abs(moneyToCents(a.total)) - Math.abs(moneyToCents(b.total)) || compareDate(a.lastTx, b.lastTx, true)
        case 'lastTxDesc':
        default:
          return compareDate(a.lastTx, b.lastTx, true) || compareDate(a.createdAt, b.createdAt, true)
      }
    })
  })

  return {
    filters,
    hideSettledActiveLedgers,
    sortMode,
    filtered,
  }
}
