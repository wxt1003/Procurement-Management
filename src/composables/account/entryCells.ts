/**
 * 流水表格的单元格交互：选中 / 进入编辑 / 退出编辑，回车跳到下一格、下一行（没有就新增一行）。
 */
import { nextTick, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type { EntryCellField, EntryRow } from './types'
import { expenseSubtypeOf } from '../../domain/accountExpense'
import { hasEntryCellData, isSalesPaymentRow, isPurchasePaymentRow } from './entryRules'
import { findNextEditableRow, focusInputInRow, openSelectInRow } from './gridDom'

export interface EntryCellsDeps {
  openExpenseEditor: (row: EntryRow, subtype: 'PURCHASE' | 'LOGISTICS') => Promise<void>
  addRow: () => void
  hasPendingChanges: ComputedRef<boolean>
  openDebtOrderDialog: (row: EntryRow) => Promise<void>
  openDepositDialog: (row: EntryRow) => Promise<void>
  /** 只读：格子只能选中、不进编辑 */
  readOnly: Readonly<Ref<boolean>>
  rows: Ref<EntryRow[]>
  scheduleAutoSave: () => void
}

export function createEntryCells(deps: EntryCellsDeps) {
  const { addRow, hasPendingChanges, openDebtOrderDialog, openDepositDialog, readOnly, rows, scheduleAutoSave } = deps
  const activeEntryCell = ref<{ rowId: EntryRow['id'], field: EntryCellField, editing: boolean } | null>(null)
  function rowNumber(row: EntryRow) {
    const index = rows.value.findIndex(item => item.id === row.id)
    return index >= 0 ? `#${String(index + 1).padStart(3, '0')}` : ''
  }
  function isEntryCellSelected(row: EntryRow, field: EntryCellField) {
    return activeEntryCell.value?.rowId === row.id && activeEntryCell.value.field === field
  }
  function isEntryCellEditing(row: EntryRow, field: EntryCellField) {
    return isEntryCellSelected(row, field) && activeEntryCell.value?.editing === true
  }
  /** 销售单收款流水：除备注外的格子只能选中 */
  function isLockedCell(row: EntryRow, field: EntryCellField) {
    return field !== 'remark' && (isSalesPaymentRow(row) || isPurchasePaymentRow(row))
  }
  function shouldShowEntryCellEditor(row: EntryRow, field: EntryCellField) {
    if (readOnly.value || isLockedCell(row, field)) return false
    if (field === 'remark') {
      return isEntryCellEditing(row, field)
    }
    return isEntryCellEditing(row, field) || !hasEntryCellData(row, field)
  }
  function selectEntryCell(row: EntryRow, field: EntryCellField) {
    activeEntryCell.value = { rowId: row.id, field, editing: false }
  }
  // 进入编辑不再取消已排的自动保存：否则连续跨行录入时定时器会被反复清掉，永远等不到 800ms
  function markEntryCellEditing(row: EntryRow, field: EntryCellField) {
    if (readOnly.value || isLockedCell(row, field)) return
    activeEntryCell.value = { rowId: row.id, field, editing: true }
  }
  function beginEntryCellEdit(row: EntryRow, field: EntryCellField, event?: MouseEvent) {
    if (readOnly.value || isLockedCell(row, field)) {
      selectEntryCell(row, field)
      return
    }
    activeEntryCell.value = { rowId: row.id, field, editing: true }
    const targetRow = (event?.currentTarget as HTMLElement | null)?.closest('tr') as HTMLTableRowElement | null
    nextTick(() => {
      const focusField = field === 'entryType' ? 'type' : field === 'paymentMethod' ? 'payment' : field
      focusInputInRow(targetRow, focusField)
      if (field === 'entryType' || field === 'paymentMethod') openSelectInRow(targetRow, field)
    })
  }
  function finishEntryCellEdit(row: EntryRow, field: EntryCellField) {
    if (!isEntryCellEditing(row, field)) return
    activeEntryCell.value = hasEntryCellData(row, field)
      ? { rowId: row.id, field, editing: false }
      : null
    if (hasPendingChanges.value) scheduleAutoSave()
  }
  function handleRemarkCellClick(row: EntryRow, event: MouseEvent) {
    if (!hasEntryCellData(row, 'remark')) {
      beginEntryCellEdit(row, 'remark', event)
    } else {
      selectEntryCell(row, 'remark')
    }
  }
  function handleSubjectCellDblClick(row: EntryRow, event: MouseEvent) {
    if (readOnly.value) {
      selectEntryCell(row, 'subject')
      return
    }
    const subtype = expenseSubtypeOf(row)
    if (subtype === 'LOGISTICS' || subtype === 'PURCHASE') { void deps.openExpenseEditor(row, subtype); return }
    if (row.entryType === '欠款入账') {
      selectEntryCell(row, 'subject')
      void openDebtOrderDialog(row)
      return
    }
    if (row.entryType === '定金') {
      selectEntryCell(row, 'subject')
      void openDepositDialog(row)
      return
    }
    beginEntryCellEdit(row, 'subject', event)
  }
  function focusRowRemark(event: KeyboardEvent) {
    focusEntryCell(event, 'remark')
  }
  function focusEntryCell(event: Event | { target: EventTarget | null }, next: 'type' | 'subject' | 'payment' | 'amount' | 'remark' | 'next-subject') {
    const target = event.target as HTMLElement | null
    const currentRow = target?.closest('tr')
    if (!currentRow) return

    if (next === 'next-subject') {
      ensureNextEditableRow(currentRow)
      requestAnimationFrame(() => {
        const nextRow = findNextEditableRow(currentRow)
        focusInputInRow(nextRow, 'subject')
      })
      return
    }

    focusInputInRow(currentRow, next)
  }
  function ensureNextEditableRow(currentRow: HTMLTableRowElement) {
    if (findNextEditableRow(currentRow)) return
    addRow()
  }

  return {
    activeEntryCell,
    rowNumber,
    isEntryCellSelected,
    shouldShowEntryCellEditor,
    selectEntryCell,
    markEntryCellEditing,
    beginEntryCellEdit,
    finishEntryCellEdit,
    handleRemarkCellClick,
    handleSubjectCellDblClick,
    focusRowRemark,
    focusEntryCell,
  }
}
