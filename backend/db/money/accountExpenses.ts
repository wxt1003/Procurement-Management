import type { NormalizedAccountEntry } from './accountEntry'
import { type AppDatabase, createConflictError, createValidationError, incrementAccountDayRevision } from '../core'
import { assertPermission, currentUserId, PERMISSION_KEYS } from '../permission'
import { normalizeTrackingNumber } from '../../../src/domain/accountExpense'

function requirePurchaseAccountPermissions(db: AppDatabase) {
  const userId = currentUserId()
  if (userId === undefined) return // Direct calls in migrations/tests have no request context.
  assertPermission(db, userId, PERMISSION_KEYS.ACCOUNT_EDIT)
  assertPermission(db, userId, PERMISSION_KEYS.PURCHASE_EDIT)
}
export function readTrackingNumbers(db: AppDatabase, entryId: number): string[] {
  return (db.prepare('SELECT tracking_no FROM account_entry_logistics_numbers WHERE entry_id = ? ORDER BY position').all(entryId) as { tracking_no: string }[]).map(row => row.tracking_no)
}
export function getLogisticsPayments(db: AppDatabase, number: unknown, excludeSyncKey: unknown = '') {
  const normalized = normalizeTrackingNumber(String(number ?? ''))
  return (db.prepare(`SELECT e.sync_key AS syncKey, e.date, e.subject, e.payment_method AS paymentMethod, e.amount_cents AS cents
    FROM account_entry_logistics_numbers n JOIN account_entries e ON e.id = n.entry_id
    WHERE n.tracking_no = ? AND e.amount_cents < 0 AND e.entry_type = '费用' AND e.expense_subtype = 'LOGISTICS' AND e.sync_key <> ?
    ORDER BY e.date DESC, e.id DESC`).all(normalized, String(excludeSyncKey ?? '')) as Array<{syncKey: string, date: string, subject: string, paymentMethod: string, cents: number}>).map(row => ({ ...row, amount: row.cents / 100 }))
}
/** Runs inside every row/day save transaction, before writing the desired final day. */
export function reconcileAccountExpenses(db: AppDatabase, previous: Record<string, unknown>[], rows: NormalizedAccountEntry[]) {
  const desired = new Map(rows.map(row => [row.syncKey, row]))
  for (const old of previous) {
    if (!old.purchase_record_id) continue
    const next = desired.get(String(old.sync_key))
    if (next) {
      if (next.purchaseRecordId !== Number(old.purchase_record_id) || next.entryType !== '费用' || next.expenseSubtype !== 'PURCHASE'
        || next.subject !== old.subject || next.amountCents !== Number(old.amount_cents) || next.paymentMethod !== old.payment_method) {
        throw createValidationError('关联货款仅可修改备注；请先撤销付款再重新登记')
      }
    } else {
      requirePurchaseAccountPermissions(db)
      db.prepare('UPDATE purchase_records SET pay_status = 0, pay_amount = NULL, pay_date = NULL, pay_method = NULL WHERE id = ?').run(old.purchase_record_id)
    }
  }
  const previousKeys = new Set(previous.map(row => String(row.sync_key)))
  const seenPurchases = new Set<number>(), seenTracking = new Set<string>()
  for (const row of rows) {
    if (row.expenseSubtype === 'LOGISTICS' && row.amountCents < 0) {
      for (const number of row.trackingNumbers) {
        if (seenTracking.has(number)) throw createConflictError(`物流单号 ${number} 在本次流水中重复付款`, 'LOGISTICS_ALREADY_PAID')
        seenTracking.add(number)
        const conflict = getLogisticsPayments(db, number).find(item => !previousKeys.has(item.syncKey))
        if (conflict) throw createConflictError(`该物流单号已付款：${number}（${conflict.date} / ${conflict.paymentMethod}）`, 'LOGISTICS_ALREADY_PAID')
      }
    }
    if (!row.purchaseRecordId) continue
    if (seenPurchases.has(row.purchaseRecordId)) throw createValidationError('同一调货记录不能重复关联')
    seenPurchases.add(row.purchaseRecordId)
    if (previous.some(old => String(old.sync_key) === row.syncKey && Number(old.purchase_record_id) === row.purchaseRecordId)) continue
    requirePurchaseAccountPermissions(db)
    const source = db.prepare('SELECT * FROM purchase_records WHERE id = ?').get(row.purchaseRecordId) as Record<string, unknown> | undefined
    const payment = row.purchasePayment
    if (!source || source.order_id != null || !payment || Number(source.warehouse_id) !== payment.warehouseId
      || Number(source.payment_version) !== payment.expectedPaymentVersion || Number(source.pay_status) !== 0) {
      throw createConflictError('调货记录已变化或已付款，请重新选择', 'PURCHASE_PAYMENT_CONFLICT')
    }
    const existing = db.prepare('SELECT sync_key FROM account_entries WHERE purchase_record_id = ?').get(row.purchaseRecordId) as { sync_key: string } | undefined
    if (existing && !previousKeys.has(existing.sync_key)) throw createConflictError('该调货记录已有付款流水', 'PURCHASE_PAYMENT_CONFLICT')
    const sign = Number(source.qty) < 0 ? 1 : -1
    if (!Number(source.qty) || row.amountCents * sign <= 0 || !row.paymentMethod) throw createValidationError('货款金额或收付款方式无效')
    row.subject = `${String(source.supplier_name)} / ${String(source.code)} ${String(source.spec)}`
    db.prepare('UPDATE purchase_records SET pay_status = 1, pay_amount = ?, pay_date = ?, pay_method = ? WHERE id = ?')
      .run(-row.amountCents / 100, row.date, row.paymentMethod, row.purchaseRecordId)
  }
}
export function syncTrackingNumbers(db: AppDatabase, rows: NormalizedAccountEntry[]) {
  const insert = db.prepare('INSERT INTO account_entry_logistics_numbers(entry_id, position, tracking_no) VALUES (?, ?, ?)')
  for (const row of rows) {
    const saved = db.prepare('SELECT id FROM account_entries WHERE sync_key = ?').get(row.syncKey) as {id: number}
    db.prepare('DELETE FROM account_entry_logistics_numbers WHERE entry_id = ?').run(saved.id)
    row.trackingNumbers.forEach((number, index) => insert.run(saved.id, index, number))
  }
}
/** Protect the existing procurement edit/revoke/delete paths as well. */
export function guardLinkedPurchaseUpdate(db: AppDatabase, before: Record<string, unknown>, input: Record<string, unknown>) {
  const entry = db.prepare('SELECT id, date FROM account_entries WHERE purchase_record_id = ?').get(before.id) as {id: number, date: string} | undefined
  if (!entry) return
  const keys: Record<string,string> = { qty:'qty', price:'price', subtotal:'subtotal', supplierId:'supplier_id', supplierName:'supplier_name', warehouseId:'warehouse_id', code:'code', spec:'spec', date:'date', payStatus:'pay_status', payAmount:'pay_amount', payDate:'pay_date', payMethod:'pay_method' }
  const changes = Object.keys(keys).filter(key => input[key] !== undefined && String(input[key] ?? '') !== String(before[keys[key]] ?? ''))
  if (!changes.length) return
  if (Number(input.payStatus) === 0 && changes.every(key => ['payStatus','payAmount','payDate','payMethod'].includes(key))
    && ['payAmount','payDate','payMethod'].every(key => input[key] == null)) {
    requirePurchaseAccountPermissions(db)
    Object.assign(input, { payAmount: null, payDate: null, payMethod: null })
    db.prepare('DELETE FROM account_entries WHERE id = ?').run(entry.id)
    incrementAccountDayRevision(db, entry.date)
    return
  }
  throw createValidationError('此调货已关联货款流水，请先撤销付款再修改结算信息')
}
