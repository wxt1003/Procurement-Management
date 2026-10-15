import { ref, computed } from 'vue'
import type { DepositRecord, Ledger } from '../types'
import { depositMatchScore, depositMatchesSearch } from '../domain/depositMatch'

export function useLedgerDepositPicker(
  inlineLedger: { value: Ledger | null },
  depositRows: { value: DepositRecord[] }
) {
  const depositPickerVisible = ref(false)
  const depositPickerLoading = ref(false)
  const depositSearch = ref('')
  const selectedDeposit = ref<DepositRecord | null>(null)

  const matchedDepositRows = computed(() => {
    const ledger = inlineLedger.value
    const rows = depositRows.value.filter(row => depositMatchesSearch(row, depositSearch.value))
    if (!ledger) return rows
    const target = { address: ledger.address, contact: ledger.customer, phone: ledger.recipientPhone || ledger.phone }
    return rows.slice().sort((a, b) => depositMatchScore(b, target) - depositMatchScore(a, target))
  })

  function openDepositPicker() {
    depositPickerVisible.value = true
    selectedDeposit.value = null
    depositSearch.value = ''
  }

  function closeDepositPicker() {
    depositPickerVisible.value = false
  }

  return {
    depositPickerVisible,
    depositPickerLoading,
    depositSearch,
    selectedDeposit,
    matchedDepositRows,
    openDepositPicker,
    closeDepositPicker,
  }
}
