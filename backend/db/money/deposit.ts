/**
 * 定金单（deposit_records）。
 *
 * 定金是账目与欠款之间的「共用货币」：一笔定金要么被资金流水认领（account），
 * 要么被欠款流水认领（debt），不能同时。本模块是 money/ 里最底层的一个，
 * 不引用 account / debt / reconcile 的任何符号——反向依赖会立刻把环带回来。
 */
import {
  type DepositRecordFilters,
  type DepositRecordInput,
  type DepositStatus,
} from '../../models'
import {
  type AppDatabase,
  centsToMoney,
  createConflictError,
  createValidationError,
  incrementAccountDayRevision,
  moneyToCents,
  nowLocal,
  parseJsonObject,
  requireIsoDate,
  requirePositiveVersion,
} from '../core'
import { assertCanEditAccountDate } from '../permission'

export function getDepositRecord(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT * FROM deposit_records
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('定金记录不存在')
  return attachDepositBalances(db, attachDepositStatusChangeReasons(db, [rowToDepositRecord(row)]))[0]
}

export function getDepositSourceDates(db: AppDatabase, id: number) {
  return (db.prepare('SELECT DISTINCT date FROM account_entries WHERE deposit_id = ? ORDER BY date')
    .all(id) as Array<{ date?: string }>).map(row => String(row.date ?? '')).filter(Boolean)
}

export function getDepositRecords(db: AppDatabase, filters: DepositRecordFilters = {}) {
  const params: unknown[] = []
  let where = "WHERE COALESCE(deleted_at, '') = ''"
  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ` AND (
      order_no LIKE ?
      OR address LIKE ?
      OR contact LIKE ?
      OR contact_phone LIKE ?
      OR remark LIKE ?
    )`
    const like = `%${search}%`
    params.push(like, like, like, like, like)
  }
  const status = normalizeOptionalDepositStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  const records = (db.prepare(`
    SELECT * FROM deposit_records
    ${where}
    ORDER BY
      CASE status
        WHEN 'PENDING_DEDUCTION' THEN 0
        WHEN 'PARTIALLY_DEDUCTED' THEN 0
        WHEN 'DEDUCTED' THEN 1
        WHEN 'REFUNDED' THEN 2
        ELSE 0
      END ASC,
      date DESC,
      id DESC
  `).all(...params) as Record<string, unknown>[]).map(rowToDepositRecord)
  return attachDepositBalances(db, attachDepositStatusChangeReasons(db, records))
}

export function createDepositRecord(db: AppDatabase, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  assertManualDepositStatus(clean.status)
  if (clean.depositAmountCents <= 0) throw createValidationError('定金金额必须大于 0')
  if (!clean.paymentMethod) throw createValidationError('定金付款方式不能为空')
  if (clean.status !== 'PENDING_DEDUCTION' && !clean.statusChangeReason) {
    throw createValidationError('手工设置定金状态时必须填写原因', { field: 'statusChangeReason' })
  }
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO deposit_records
      (date, order_no, deposit_amount_cents, payment_method, address, contact, contact_phone, remark,
       status, origin, version, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', 1, ?, ?, '')
  `).run(clean.date, clean.orderNo, clean.depositAmountCents, clean.paymentMethod, clean.address, clean.contact, clean.contactPhone, clean.remark, clean.status, now, now)
  return {
    ...getDepositRecord(db, Number(result.lastInsertRowid)),
    statusChangeReason: clean.status === 'PENDING_DEDUCTION' ? '' : clean.statusChangeReason,
  }
}

export function updateDepositRecord(db: AppDatabase, id: number, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  assertManualDepositStatus(clean.status)
  if (clean.depositAmountCents <= 0) throw createValidationError('定金金额必须大于 0')
  if (!clean.paymentMethod) throw createValidationError('定金付款方式不能为空')
  const expectedVersion = requirePositiveVersion(data.expectedVersion, '定金版本')
  return db.transaction(() => {
    const existing = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown> | undefined
    if (!existing) throw createValidationError('定金记录不存在')
    const existingStatus = normalizeDepositStatus(existing.status)
    if (existingStatus !== 'PENDING_DEDUCTION') {
      throw createValidationError('只有待抵扣状态的定金才能编辑')
    }
    if (clean.status !== existingStatus && !clean.statusChangeReason) {
      throw createValidationError('手工修改定金状态时必须填写原因', { field: 'statusChangeReason' })
    }

    const sourceEntry = db.prepare(`
      SELECT sync_key, date, subject, payment_method, amount_cents
      FROM account_entries
      WHERE deposit_id = ?
      LIMIT 1
    `).get(id) as { sync_key?: string, date?: string, subject?: string, payment_method?: string, amount_cents?: number } | undefined
    const nextSubject = buildDepositEntrySubject(clean.orderNo, clean.address)
    const modifiesAccountEntry = Boolean(
      sourceEntry && (
        String(sourceEntry.date ?? '') !== clean.date
        || String(sourceEntry.subject ?? '') !== nextSubject
        || String(sourceEntry.payment_method ?? '') !== clean.paymentMethod
        || Number(sourceEntry.amount_cents ?? 0) !== clean.depositAmountCents
      ),
    )
    if (sourceEntry && modifiesAccountEntry) {
      assertCanEditAccountDate(db, String(sourceEntry.date ?? ''))
      assertCanEditAccountDate(db, clean.date)
    }
    const settlementOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
      .get(id)
    const debtOwner = db.prepare(`
      SELECT id FROM debt_transactions
      WHERE deposit_id = ? AND COALESCE(deleted_at, '') = ''
      LIMIT 1
    `).get(id)
    if (settlementOwner || debtOwner) {
      throw createConflictError('该定金已被结算流水占用，不能直接编辑', 'DEPOSIT_ALREADY_USED')
    }
    const now = nowLocal()
    const result = db.prepare(`
      UPDATE deposit_records
      SET date = ?, order_no = ?, deposit_amount_cents = ?, payment_method = ?, address = ?, contact = ?,
          contact_phone = ?, remark = ?, status = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
    `).run(
      clean.date,
      clean.orderNo,
      clean.depositAmountCents,
      clean.paymentMethod,
      clean.address,
      clean.contact,
      clean.contactPhone,
      clean.remark,
      clean.status,
      now,
      id,
      expectedVersion,
    )
    if (result.changes !== 1) throw createConflictError('定金已被其他客户端修改，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')

    if (sourceEntry && modifiesAccountEntry) {
      db.prepare(`
        UPDATE account_entries
        SET date = ?, subject = ?, payment_method = ?, amount_cents = ?, direction = 'INCOME', updated_at = ?
        WHERE deposit_id = ?
      `).run(clean.date, nextSubject, clean.paymentMethod, clean.depositAmountCents, now, id)
      const affectedDates = new Set([String(sourceEntry.date ?? ''), clean.date])
      for (const affectedDate of affectedDates) {
        if (affectedDate) incrementAccountDayRevision(db, affectedDate)
      }
    }

    const row = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown>
    return {
      ...rowToDepositRecord(row),
      statusChangeReason: clean.status === 'PENDING_DEDUCTION' ? '' : clean.statusChangeReason,
    }
  })()
}

export function deleteDepositRecord(db: AppDatabase, id: number, expectedVersion: unknown) {
  const version = requirePositiveVersion(expectedVersion, '定金版本')
  return db.transaction(() => {
    const row = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown> | undefined
    if (!row) throw createValidationError('定金记录不存在')
    if (normalizeDepositStatus(row.status) !== 'PENDING_DEDUCTION') {
      throw createValidationError('只有待抵扣状态的定金才能删除')
    }
    const settlementOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
      .get(id)
    if (settlementOwner) throw createConflictError('定金已被流水使用，不能删除', 'DEPOSIT_ALREADY_USED')
    const debtOwner = db.prepare(`
      SELECT id FROM debt_transactions
      WHERE deposit_id = ? AND COALESCE(deleted_at, '') = ''
      LIMIT 1
    `).get(id)
    if (debtOwner) throw createConflictError('定金已被欠款流水使用，不能删除', 'DEPOSIT_ALREADY_USED')

    const sourceEntry = db.prepare('SELECT sync_key, date FROM account_entries WHERE deposit_id = ? LIMIT 1')
      .get(id) as { sync_key?: string, date?: string } | undefined
    if (sourceEntry?.date) {
      assertCanEditAccountDate(db, sourceEntry.date)
    }
    if (sourceEntry) db.prepare('DELETE FROM account_entries WHERE deposit_id = ?').run(id)

    const now = nowLocal()
    const result = db.prepare(`
      UPDATE deposit_records
      SET deleted_at = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
    `).run(now, now, id, version)
    if (result.changes !== 1) throw createConflictError('定金已被其他客户端修改，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
    if (sourceEntry?.date) incrementAccountDayRevision(db, sourceEntry.date)
    return null
  })()
}

export function getActiveDepositRecords(db: AppDatabase, ids: number[]) {
  const records = Array.from(new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0)))
    .map(id => db.prepare(`
      SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `).get(id) as Record<string, unknown> | undefined)
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .map(rowToDepositRecord)
  return attachDepositBalances(db, attachDepositStatusChangeReasons(db, records))
}

export function buildDepositEntrySubject(orderNo: string, address: string) {
  return [`订单号：${orderNo}`, address ? `地址：${address}` : ''].filter(Boolean).join('，')
}

export function rowToDepositRecord(row: Record<string, unknown>) {
  const status = normalizeDepositStatus(row.status)
  const updatedAt = String(row.updated_at ?? '')
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    orderNo: String(row.order_no ?? ''),
    depositAmount: centsToMoney(Number(row.deposit_amount_cents ?? 0)),
    paymentMethod: String(row.payment_method ?? ''),
    address: String(row.address ?? ''),
    contact: String(row.contact ?? ''),
    contactPhone: String(row.contact_phone ?? ''),
    remark: String(row.remark ?? ''),
    status,
    origin: String(row.origin ?? 'MANUAL') === 'ACCOUNT_ENTRY' ? 'ACCOUNT_ENTRY' : 'MANUAL',
    version: Math.max(1, Number(row.version ?? 1)),
    createdAt: String(row.created_at ?? ''),
    updatedAt,
    statusChangedAt: status === 'PENDING_DEDUCTION' ? '' : updatedAt,
  }
}

export function attachDepositStatusChangeReasons<T extends { id: number, status: DepositStatus }>(
  db: AppDatabase,
  records: T[],
) {
  const targets = new Map(records
    .filter(record => record.status !== 'PENDING_DEDUCTION')
    .map(record => [record.id, record.status] as const))
  const reasons = new Map<number, string>()
  if (targets.size > 0) {
    const rows = db.prepare(`
      SELECT details_json
      FROM api_request_events
      WHERE outcome = 'SUCCESS'
        AND details_json LIKE '%"entity":"deposit"%'
        AND details_json LIKE '%"action":"STATUS_CHANGE"%'
      ORDER BY id DESC
    `).all() as Array<{ details_json?: string }>
    for (const row of rows) {
      const details = parseJsonObject(row.details_json)
      const entityId = Math.trunc(Number(details.entityId))
      const targetStatus = targets.get(entityId)
      if (!targetStatus || reasons.has(entityId)) continue
      if (normalizeDepositStatus(details.afterStatus) !== targetStatus) continue
      const reason = String(details.reason ?? '').trim()
      if (reason) reasons.set(entityId, reason)
      if (reasons.size === targets.size) break
    }
  }
  return records.map(record => ({
    ...record,
    statusChangeReason: record.status === 'PENDING_DEDUCTION' ? '' : (reasons.get(record.id) ?? ''),
  }))
}

export function normalizeDepositRecordInput(data: DepositRecordInput) {
  const date = requireIsoDate(data.date, '定金日期')
  const orderNo = String(data.orderNo ?? '').trim()
  if (!orderNo) throw createValidationError('订单号不能为空')
  const depositAmountCents = moneyToCents(data.depositAmount)
  return {
    date,
    orderNo,
    depositAmount: centsToMoney(depositAmountCents),
    depositAmountCents,
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    address: String(data.address ?? '').trim(),
    contact: String(data.contact ?? '').trim(),
    contactPhone: String(data.contactPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    status: normalizeDepositStatus(data.status),
    statusChangeReason: String(data.statusChangeReason ?? '').trim(),
  }
}

function assertManualDepositStatus(status: DepositStatus) {
  if (status === 'PARTIALLY_DEDUCTED') {
    throw createValidationError('部分抵扣状态由账本抵扣明细自动计算，不能手工设置')
  }
}


export function normalizeDepositStatus(status: unknown): DepositStatus {
  const value = String(status ?? '').trim()
  if (value === 'PARTIALLY_DEDUCTED') return 'PARTIALLY_DEDUCTED'
  if (value === 'DEDUCTED') return 'DEDUCTED'
  if (value === 'REFUNDED') return 'REFUNDED'
  return 'PENDING_DEDUCTION'
}

/** 账本可分次使用；其他模块及手工已抵扣状态仍按整笔占用。 */
function attachDepositBalances<T extends { id: number, depositAmount: number, status: DepositStatus }>(db: AppDatabase, records: T[]) {
  const used = new Map((db.prepare(`
    SELECT deposit_id, SUM(amount_cents) AS cents FROM debt_transactions
    WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = ''
    GROUP BY deposit_id
  `).all() as Array<{ deposit_id: number, cents: number }>).map(row => [row.deposit_id, row.cents]))
  return records.map(record => {
    const total = moneyToCents(record.depositAmount)
    const deducted = used.get(record.id) ?? (record.status === 'DEDUCTED' ? total : 0)
    const available = record.status === 'PENDING_DEDUCTION' || record.status === 'PARTIALLY_DEDUCTED'
    return { ...record, deductedAmount: centsToMoney(deducted), remainingAmount: available ? centsToMoney(Math.max(0, total - deducted)) : 0 }
  })
}

export function normalizeOptionalDepositStatus(status: unknown): DepositStatus | '' {
  const value = String(status ?? '').trim()
  if (!value) return ''
  return normalizeDepositStatus(value)
}
