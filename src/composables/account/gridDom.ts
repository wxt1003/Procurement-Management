/** 流水表格的键盘 / 焦点小工具（只操作 DOM） */


export function openSelectInRow(row: HTMLTableRowElement | null, field: 'entryType' | 'paymentMethod') {
  const selector = field === 'entryType' ? '.entry-type-split-trigger, .entry-type-control' : '.payment-method-dropdown-btn, .payment-control'
  const control = row?.querySelector(selector) as HTMLElement | null
  control?.click()
}

export function handleAmountFocus(event: Event) {
  const target = event.target as HTMLElement | null
  const input = target instanceof HTMLInputElement
    ? target
    : target?.querySelector?.('input') as HTMLInputElement | null
  input?.select()
}

export function findNextEditableRow(currentRow: HTMLTableRowElement) {
  let row = currentRow.nextElementSibling as HTMLTableRowElement | null
  while (row) {
    if (!row.classList.contains('row-add-entry') && !row.classList.contains('row-payment-group')) return row
    row = row.nextElementSibling as HTMLTableRowElement | null
  }
  return null
}

export function focusInputInRow(row: HTMLTableRowElement | null, field: 'type' | 'subject' | 'payment' | 'amount' | 'remark') {
  const selectorMap = {
    type: '.entry-type-split-main, .entry-type-control, .entry-type-control .p-select-label',
    subject: '.subject-control input, input.subject-control, button.subject-control',
    payment: '.payment-method-dropdown-btn, .payment-control, .payment-control .p-select-label',
    amount: '.amount-control input',
    remark: '.remark-control input, input.remark-control, .ledger-cell-view--remark',
  }
  const target = row?.querySelector(selectorMap[field]) as HTMLElement | null
  target?.focus({ preventScroll: true })
  if (target instanceof HTMLInputElement) target.select()
}

export function handlePaymentEnter(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.target as HTMLElement | null
  const row = target?.closest('tr') as HTMLTableRowElement | null
  target?.blur()
  requestAnimationFrame(() => focusInputInRow(row, 'amount'))
}

export function handleEntryTypeEnter(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.target as HTMLElement | null
  const row = target?.closest('tr') as HTMLTableRowElement | null
  target?.blur()
  requestAnimationFrame(() => focusInputInRow(row, 'subject'))
}
