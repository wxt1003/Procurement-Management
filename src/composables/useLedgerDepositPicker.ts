import { ref, computed } from 'vue'
import type { DepositRecord, Ledger } from '../types'
import { normalizeText } from '../utils/text'

export function useLedgerDepositPicker(
  inlineLedger: { value: Ledger | null },
  depositRows: { value: DepositRecord[] }
) {
  const depositPickerVisible = ref(false)
  const depositPickerLoading = ref(false)
  const depositSearch = ref('')
  const selectedDeposit = ref<DepositRecord | null>(null)

  function depositMatchScore(row: DepositRecord, address: string, customer: string, phone: string) {
    let score = 0
    const rowAddress = normalizeText(row.address)
    const rowContact = normalizeText(row.contact)
    const rowPhone = normalizeText(row.contactPhone)
    if (address && rowAddress && (rowAddress.includes(address) || address.includes(rowAddress))) score += 4
    if (customer && rowContact && (rowContact.includes(customer) || customer.includes(rowContact))) score += 2
    if (phone && rowPhone && rowPhone.includes(phone)) score += 2
    return score
  }

  const matchedDepositRows = computed(() => {
    const ledger = inlineLedger.value
    const q = normalizeText(depositSearch.value)
    const rows = q
      ? depositRows.value.filter(row => {
        return normalizeText(row.orderNo).includes(q)
          || normalizeText(row.address).includes(q)
          || normalizeText(row.contact).includes(q)
          || normalizeText(row.contactPhone).includes(q)
          || normalizeText(row.paymentMethod).includes(q)
          || normalizeText(row.remark).includes(q)
          || normalizeText(row.date).includes(q)
      })
      : depositRows.value
    if (!ledger) return rows
    const address = normalizeText(ledger.address)
    const customer = normalizeText(ledger.customer)
    const phone = normalizeText(ledger.recipientPhone || ledger.phone)
    return rows.slice().sort((a, b) => depositMatchScore(b, address, customer, phone) - depositMatchScore(a, address, customer, phone))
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
