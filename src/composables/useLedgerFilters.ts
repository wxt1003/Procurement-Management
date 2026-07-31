import { ref, computed } from 'vue'
import type { Ledger, LedgerStatus, CustomerType } from '../types'
import { moneyToCents } from '../utils/money'

type SortMode = 'lastTxDesc' | 'lastTxAsc' | 'amountDesc' | 'amountAsc' | 'createdDesc' | 'createdAsc'

export const TYPE_OPTIONS = [
  { label: '全部', value: '' as const },
  { label: '公司', value: 'COMPANY' as const },
  { label: '个人', value: 'INDIVIDUAL' as const },
  { label: '零售', value: 'RETAIL' as const },
]

export const SORT_OPTIONS = [
  { label: '最后流水最新', value: 'lastTxDesc' as const },
  { label: '最后流水最早', value: 'lastTxAsc' as const },
  { label: '金额由大到小', value: 'amountDesc' as const },
  { label: '金额由小到大', value: 'amountAsc' as const },
  { label: '建档时间最新', value: 'createdDesc' as const },
  { label: '建档时间最早', value: 'createdAsc' as const },
]

function compareDate(a: string, b: string, desc: boolean) {
  const result = (a || '').localeCompare(b || '')
  return desc ? -result : result
}

function isSettledAmount(v: number) {
  return moneyToCents(v) === 0
}

export function useLedgerFilters(ledgers: { value: Ledger[] }) {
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
    return rows.slice().sort((a, b) => {
      switch (sortMode.value) {
        case 'lastTxAsc':
          return compareDate(a.lastTx, b.lastTx, false) || compareDate(a.createdAt, b.createdAt, true)
        case 'amountDesc':
          return Math.abs(moneyToCents(b.total)) - Math.abs(moneyToCents(a.total)) || compareDate(a.lastTx, b.lastTx, true)
        case 'amountAsc':
          return Math.abs(moneyToCents(a.total)) - Math.abs(moneyToCents(b.total)) || compareDate(a.lastTx, b.lastTx, true)
        case 'createdDesc':
          return compareDate(a.createdAt, b.createdAt, true) || compareDate(a.lastTx, b.lastTx, true)
        case 'createdAsc':
          return compareDate(a.createdAt, b.createdAt, false) || compareDate(a.lastTx, b.lastTx, true)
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
