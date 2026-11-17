import type { NormalizedAccountEntry } from './accountEntry'
import type { PurchasePaymentItem } from '../../../src/types'
import { type AppDatabase, centsToMoney, createConflictError, createValidationError, incrementAccountDayRevision, moneyToCents, nowLocal } from '../core'
import { assertPermission, currentUserId, PERMISSION_KEYS } from '../permission'
import { formatPurchaseSubject, normalizeTrackingNumber, purchasePaymentItemKey } from '../../../src/domain/accountExpense'
import { PURCHASE_PAYMENT_SOURCES_SQL, orderPaymentBaseline, writeOrderPayment } from './purchaseOrderPayments'

function requirePurchaseAccountPermissions(db: AppDatabase) {
  const userId = currentUserId()
  if (userId === undefined) return // Direct calls in migrations/tests have no request context.
  assertPermission(db, userId, PERMISSION_KEYS.ACCOUNT_EDIT)
  // Ledger-backed payments remain available without the direct-payment grant.
  assertPermission(db, userId, PERMISSION_KEYS.PURCHASE_EDIT)
}
export function readTrackingNumbers(db: AppDatabase, entryId: number): string[] {
  return (db.prepare('SELECT tracking_no FROM account_entry_logistics_numbers WHERE entry_id = ? ORDER BY position').all(entryId) as { tracking_no: string }[]).map(row => row.tracking_no)
}
export function readPurchaseItems(db: AppDatabase, entryId: number): PurchasePaymentItem[] {
  const rows = db.prepare(`
    SELECT i.position, i.purchase_record_id, i.amount_cents, pr.code, pr.spec, pr.date, pr.qty, pr.subtotal,
           pr.supplier_name, pr.price, pr.unit, pr.warehouse_id, pr.payment_version
    FROM account_entry_purchase_items i
    LEFT JOIN purchase_records pr ON pr.id = i.purchase_record_id
    WHERE i.entry_id = ?
    ORDER BY i.position ASC, i.purchase_record_id ASC
  `).all(entryId) as Array<Record<string, unknown>>
  const list = rows.length > 0 ? rows : (db.prepare(`
    SELECT 0 AS position, e.purchase_record_id, e.amount_cents, pr.code, pr.spec, pr.date, pr.qty, pr.subtotal,
           pr.supplier_name, pr.price, pr.unit, pr.warehouse_id, pr.payment_version
    FROM account_entries e
    LEFT JOIN purchase_records pr ON pr.id = e.purchase_record_id
    WHERE e.id = ? AND e.purchase_record_id IS NOT NULL
  `).all(entryId) as Array<Record<string, unknown>>)
  list.push(...db.prepare(`
    SELECT i.position, 0 AS purchase_record_id, i.purchase_order_id, i.amount_cents, pr.*
    FROM account_entry_purchase_order_items i
    JOIN (${PURCHASE_PAYMENT_SOURCES_SQL}) pr ON pr.purchase_order_id = i.purchase_order_id
    WHERE i.entry_id = ?`).all(entryId) as Array<Record<string, unknown>>)
  return list.sort((a, b) => Number(a.position) - Number(b.position)).map(r => ({
    purchaseRecordId: Number(r.purchase_record_id),
    ...(r.purchase_order_id == null ? {} : { purchaseOrderId: Number(r.purchase_order_id) }),
    amount: centsToMoney(Number(r.amount_cents ?? 0)),
    expectedPaymentVersion: r.payment_version == null ? undefined : Number(r.payment_version),
    warehouseId: r.warehouse_id == null ? undefined : Number(r.warehouse_id),
    code: String(r.code ?? ''),
    spec: String(r.spec ?? ''),
    date: String(r.date ?? ''),
    qty: Number(r.qty ?? 0),
    subtotal: Number(r.subtotal ?? 0),
    supplierName: String(r.supplier_name ?? ''),
    price: Number(r.price ?? 0),
    unit: String(r.unit ?? ''),
  }))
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
  const previousByKey = new Map(previous.map(row => [String(row.sync_key), row]))
  const oldItemsByKey = new Map<string, Array<{ purchaseRecordId: number; purchaseOrderId?: number; amountCents: number }>>()
  const oldOwnerByPurchaseId = new Map<string, string>()
  const oldSources = new Map<string, PurchasePaymentItem>()
  for (const old of previous) {
    const syncKey = String(old.sync_key)
    const items = readPurchaseItems(db, Number(old.id)).map(item => ({
      purchaseRecordId: item.purchaseRecordId,
      purchaseOrderId: item.purchaseOrderId,
      amountCents: moneyToCents(item.amount),
    }))
    oldItemsByKey.set(syncKey, items)
    for (const item of items) {
      const key = purchasePaymentItemKey(item)
      oldOwnerByPurchaseId.set(key, syncKey)
      oldSources.set(key, { ...item, amount: item.amountCents / 100 })
    }
    if (items.length > 0) {
      const next = desired.get(syncKey)
      if (next && (next.entryType !== '费用' || next.expenseSubtype !== 'PURCHASE')) {
        throw createValidationError('已关联调货的货款流水请先撤销付款后再更改类型')
      }
    }
  }

  const previousKeys = new Set(previous.map(row => String(row.sync_key)))
  const seenPurchases = new Set<string>(), seenTracking = new Set<string>()
  const pendingUpdates: Array<{ purchaseRecordId: number; purchaseOrderId?: number; payAmount: number; date: string; paymentMethod: string; skipIfUnchanged: boolean }> = []

  for (const row of rows) {
    if (row.expenseSubtype === 'LOGISTICS' && row.amountCents < 0) {
      for (const number of row.trackingNumbers) {
        if (seenTracking.has(number)) throw createConflictError(`物流单号 ${number} 在本次流水中重复付款`, 'LOGISTICS_ALREADY_PAID')
        seenTracking.add(number)
        const conflict = getLogisticsPayments(db, number).find(item => !previousKeys.has(item.syncKey))
        if (conflict) throw createConflictError(`该物流单号已付款：${number}（${conflict.date} / ${conflict.paymentMethod}）`, 'LOGISTICS_ALREADY_PAID')
      }
    }
    if (row.expenseSubtype !== 'PURCHASE' || !row.purchaseItems.length) continue
    for (const item of row.purchaseItems) {
      const key = purchasePaymentItemKey(item)
      if (seenPurchases.has(key)) throw createValidationError('同一调货记录或采购单不能重复关联')
      seenPurchases.add(key)
    }

    const old = previousByKey.get(row.syncKey)
    const oldItems = oldItemsByKey.get(row.syncKey) ?? []
    const itemsAndValuesUnchanged = Boolean(
      old
      && old.entry_type === '费用'
      && old.expense_subtype === 'PURCHASE'
      && String(old.date) === row.date
      && String(old.payment_method) === row.paymentMethod
      && Number(old.amount_cents) === row.amountCents
      && oldItems.length === row.purchaseItems.length
      && oldItems.every((it, idx) => purchasePaymentItemKey(it) === purchasePaymentItemKey(row.purchaseItems[idx]) && it.amountCents === row.purchaseItems[idx].amountCents)
    )
    if (itemsAndValuesUnchanged) {
      if (row.subject !== String(old!.subject ?? '')) {
        throw createValidationError('关联货款仅可修改备注；请通过「登记调货货款」弹窗调整调货明细')
      }
      continue
    }

    requirePurchaseAccountPermissions(db)
    if (!row.paymentMethod) throw createValidationError('货款金额或收付款方式无效')
    let expectedSupplier = ''
    let expectedWarehouse = 0
    const resolvedItems: Array<{ code: string; supplierName: string }> = []
    for (const item of row.purchaseItems) {
      const source = (item.purchaseOrderId
        ? db.prepare(`SELECT * FROM (${PURCHASE_PAYMENT_SOURCES_SQL}) WHERE purchase_order_id = ?`).get(item.purchaseOrderId)
        : db.prepare('SELECT * FROM purchase_records WHERE id = ?').get(item.purchaseRecordId)) as Record<string, unknown> | undefined
      const ownedByPreviousDay = oldOwnerByPurchaseId.has(purchasePaymentItemKey(item))
      const expectedPayStatus = ownedByPreviousDay ? 1 : 0
      if (
        !source
        || (!item.purchaseOrderId && source.order_id != null)
        || item.warehouseId == null
        || item.expectedPaymentVersion == null
        || Number(source.warehouse_id) !== item.warehouseId
        || Number(source.payment_version) !== item.expectedPaymentVersion
        || (item.purchaseOrderId ? !ownedByPreviousDay && Number(source.pay_status) !== 0 : Number(source.pay_status) !== expectedPayStatus)
      ) {
        throw createConflictError('调货记录已变化或已付款，请重新选择', 'PURCHASE_PAYMENT_CONFLICT')
      }
      if (!ownedByPreviousDay) {
        const existingItem = (item.purchaseOrderId ? db.prepare(`
          SELECT e.sync_key FROM account_entry_purchase_order_items i
          JOIN account_entries e ON e.id = i.entry_id WHERE i.purchase_order_id = ?
        `).get(item.purchaseOrderId) : db.prepare(`
          SELECT e.sync_key FROM account_entry_purchase_items i
          JOIN account_entries e ON e.id = i.entry_id
          WHERE i.purchase_record_id = ?
        `).get(item.purchaseRecordId)) as { sync_key: string } | undefined
        if (existingItem && !previousKeys.has(existingItem.sync_key)) {
          throw createConflictError('该调货记录已有付款流水', 'PURCHASE_PAYMENT_CONFLICT')
        }
      }
      const supplierName = String(source.supplier_name ?? '').trim()
      const warehouseId = Number(source.warehouse_id)
      if (!expectedSupplier) expectedSupplier = supplierName
      else if (supplierName !== expectedSupplier) throw createValidationError('同一笔合并货款流水只能选择同一供应商的调货记录')
      if (!expectedWarehouse) expectedWarehouse = warehouseId
      else if (warehouseId !== expectedWarehouse) throw createValidationError('同一笔合并货款流水只能选择同一仓库的调货记录')

      const sign = Number(source.qty) < 0 ? 1 : -1
      if (!Number(source.qty) || item.amountCents * sign <= 0) throw createValidationError('货款金额或收付款方式无效')
      resolvedItems.push({ code: String(source.code ?? ''), supplierName })
      if (item.purchaseOrderId) item.orderPaymentBaseline = orderPaymentBaseline(db, item.purchaseOrderId)
      const targetPayAmount = (item.orderPaymentBaseline?.amount ?? 0) - item.amountCents / 100
      const skipIfUnchanged = ownedByPreviousDay
        && Number(source.pay_status) === 1
        && moneyToCents(Number(source.pay_amount ?? 0)) === moneyToCents(targetPayAmount)
        && String(source.pay_date ?? '') === row.date
        && String(source.pay_method ?? '') === row.paymentMethod
      pendingUpdates.push({ purchaseRecordId: item.purchaseRecordId, purchaseOrderId: item.purchaseOrderId, payAmount: targetPayAmount, date: row.date, paymentMethod: row.paymentMethod, skipIfUnchanged })
    }
    row.subject = formatPurchaseSubject(expectedSupplier, resolvedItems)
  }

  for (const [key] of oldOwnerByPurchaseId) {
    if (!seenPurchases.has(key)) {
      requirePurchaseAccountPermissions(db)
      const source = oldSources.get(key)!
      if (source.purchaseOrderId) writeOrderPayment(db, source.purchaseOrderId, orderPaymentBaseline(db, source.purchaseOrderId))
      else db.prepare('UPDATE purchase_records SET pay_status = 0, pay_amount = NULL, pay_date = NULL, pay_method = NULL WHERE id = ?').run(source.purchaseRecordId)
    }
  }
  const updatePurchasePay = db.prepare('UPDATE purchase_records SET pay_status = 1, pay_amount = ?, pay_date = ?, pay_method = ? WHERE id = ?')
  for (const item of pendingUpdates) {
    if (item.skipIfUnchanged) continue
    if (item.purchaseOrderId) writeOrderPayment(db, item.purchaseOrderId, { amount: item.payAmount, date: item.date, method: item.paymentMethod })
    else updatePurchasePay.run(item.payAmount, item.date, item.paymentMethod, item.purchaseRecordId)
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
export function syncPurchaseItems(db: AppDatabase, rows: NormalizedAccountEntry[]) {
  const selectId = db.prepare('SELECT id FROM account_entries WHERE sync_key = ?')
  const del = db.prepare('DELETE FROM account_entry_purchase_items WHERE entry_id = ?')
  const insert = db.prepare(`
    INSERT INTO account_entry_purchase_items(entry_id, position, purchase_record_id, amount_cents)
    SELECT ?, ?, id, ? FROM purchase_records WHERE id = ?
  `)
  const savedIds: Array<{ id: number; items: NormalizedAccountEntry['purchaseItems'] }> = []
  for (const row of rows) {
    const saved = selectId.get(row.syncKey) as { id: number } | undefined
    if (!saved) continue
    savedIds.push({ id: saved.id, items: row.purchaseItems })
  }
  // Delete all items for surviving entries on this date first so reassigned records never hit UNIQUE mid-loop.
  // Baselines survive unchanged rows and reassignments on the same day.
  const baselines = new Map<number, ReturnType<typeof orderPaymentBaseline>>()
  for (const entry of savedIds) for (const item of entry.items) {
    if (item.purchaseOrderId) baselines.set(item.purchaseOrderId, item.orderPaymentBaseline ?? orderPaymentBaseline(db, item.purchaseOrderId))
  }
  for (const entry of savedIds) {
    del.run(entry.id)
    db.prepare('DELETE FROM account_entry_purchase_order_items WHERE entry_id = ?').run(entry.id)
  }
  for (const entry of savedIds) {
    entry.items.forEach((item, index) => {
      if (!item.purchaseOrderId) { insert.run(entry.id, index, item.amountCents, item.purchaseRecordId); return }
      const baseline = baselines.get(item.purchaseOrderId)!
      db.prepare(`INSERT INTO account_entry_purchase_order_items
        (entry_id, position, purchase_order_id, amount_cents, previous_pay_amount, previous_pay_date, previous_pay_method)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(entry.id, index, item.purchaseOrderId, item.amountCents, baseline.amount, baseline.date, baseline.method)
    })
  }
}
/** Protect the existing procurement edit/revoke/delete paths as well. */
export function guardLinkedPurchaseUpdate(db: AppDatabase, before: Record<string, unknown>, input: Record<string, unknown>) {
  const purchaseId = Number(before.id)
  const linked = (db.prepare(`
    SELECT e.id, e.date
    FROM account_entry_purchase_items i
    JOIN account_entries e ON e.id = i.entry_id
    WHERE i.purchase_record_id = ?
  `).get(purchaseId) ?? db.prepare('SELECT id, date FROM account_entries WHERE purchase_record_id = ?').get(purchaseId)) as { id: number; date: string } | undefined
  if (!linked) return
  const keys: Record<string,string> = { qty:'qty', price:'price', subtotal:'subtotal', supplierId:'supplier_id', supplierName:'supplier_name', warehouseId:'warehouse_id', code:'code', spec:'spec', date:'date', payStatus:'pay_status', payAmount:'pay_amount', payDate:'pay_date', payMethod:'pay_method' }
  const changes = Object.keys(keys).filter(key => input[key] !== undefined && String(input[key] ?? '') !== String(before[keys[key]] ?? ''))
  if (!changes.length) return
  if (Number(input.payStatus) === 0 && changes.every(key => ['payStatus','payAmount','payDate','payMethod'].includes(key))
    && ['payAmount','payDate','payMethod'].every(key => input[key] == null)) {
    requirePurchaseAccountPermissions(db)
    Object.assign(input, { payAmount: null, payDate: null, payMethod: null })
    const allItems = readPurchaseItems(db, linked.id)
    const remaining = allItems.filter(item => item.purchaseRecordId !== purchaseId)
    if (!remaining.length) {
      db.prepare('DELETE FROM account_entries WHERE id = ?').run(linked.id)
    } else {
      db.prepare('DELETE FROM account_entry_purchase_items WHERE entry_id = ? AND purchase_record_id = ?').run(linked.id, purchaseId)
      const totalCents = remaining.reduce((sum, item) => sum + moneyToCents(item.amount), 0)
      const supplierName = String(remaining.find(item => item.supplierName)?.supplierName ?? before.supplier_name ?? '')
      const subject = formatPurchaseSubject(supplierName, remaining)
      const direction = totalCents >= 0 ? 'INCOME' : 'EXPENSE'
      const singleId = remaining.length === 1 ? remaining[0].purchaseRecordId || null : null
      db.prepare(`
        UPDATE account_entries
        SET subject = ?, direction = ?, amount_cents = ?, purchase_record_id = ?, version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(subject, direction, totalCents, singleId, nowLocal(), linked.id)
    }
    incrementAccountDayRevision(db, linked.date)
    return
  }
  throw createValidationError('此调货已关联货款流水，请先撤销付款再修改结算信息')
}
