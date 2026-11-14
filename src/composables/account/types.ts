/** 每日流水表格的行类型（账户工作台各模块共用） */
import type { Ref } from 'vue'
import type { AccountEntryDraft, DepositRecordDraft } from '../../types'

export type EntryRow = AccountEntryDraft & { id: number | string }
/** Reuse the workspace dialogs while keeping edits in a caller-owned draft. */
export interface EntryDialogDraftOptions {
  onSave: (entry: EntryRow) => void
}
export type AddRowEntry = EntryRow & { isAddRowEntry: true }
export type PaymentGroupEntry = {
  id: string
  isPaymentGroupEntry: true
  paymentMethod: string
  count: number
  total: number
}
export type TableRow = EntryRow | AddRowEntry | PaymentGroupEntry
export type AccountSubView = 'entries' | 'deposits' | 'report'
export type DepositFormDraft = Omit<DepositRecordDraft, 'depositAmount'> & { depositAmount: number | null }
export type EntryCellField = 'entryType' | 'subject' | 'paymentMethod' | 'amount' | 'remark'

/** 子模块拿到的数据同步句柄（见 useAccountWorkspace 里的 accountSyncHandle） */
export interface AccountSyncHandle {
  readonly refreshing: Ref<boolean>
  refreshIfNeeded: (force?: boolean) => void
  markSynced: () => void
}
