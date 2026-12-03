/**
 * 销售单 / 退货单收银台「已付款（已退款）」→ 每日流水（2026-10-15 用户定）。
 *
 * · 过账时已登记付款、或过账后补登付款，按收款明细每种付款方式写一条「销售单」流水：
 *   日期 = 登记当天（不是付款日期），科目 = 单号，出库单记收入、退货单记支出。
 *   补登时选了更早的付款日期，流水仍记在登记当天、备注写明付款日期：
 *   往日的流水各付款方式余额已和真实结余核对过，插进去会改掉那天的余额，事后也查不出原因。
 * · 这些流水用同步标识 `sales-pay:<单据 id>:<序号>` 认出来（不加列，不改表结构）。
 *   除备注外不许改；客户端也不能自己造这种标识的新行。
 * · 删掉其中任意一条 = 这笔钱没收到：同一张单的其余几条一起删，单据退回「未付款」。
 *
 * 只依赖 core、log 与 debt 常量，sales.ts 和 account.ts 都从这里取，不互相 import。
 */
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  incrementAccountDayRevision,
  nowLocal,
} from '../core'
import { writeLog } from '../log'
import type { NormalizedAccountEntry } from './accountEntry'
import { WALK_IN_LEDGER_ADDRESS } from './debt'

const SYNC_KEY_PREFIX = 'sales-pay:'
const SYNC_KEY_PATTERN = /^sales-pay:(\d+):\d+$/

export function salesPaymentSyncKey(orderId: number, seq: number) {
  return `${SYNC_KEY_PREFIX}${orderId}:${seq}`
}

/** 销售单收款流水的同步标识 → 单据 id；不是这种标识返回 0 */
export function salesOrderIdFromSyncKey(syncKey: unknown) {
  const match = SYNC_KEY_PATTERN.exec(String(syncKey ?? ''))
  return match ? Number(match[1]) : 0
}

function yuan(cents: number) {
  return `¥${(cents / 100).toFixed(2)}`
}

/** 这张单现有的收款流水，按日期分组带出来（删的时候要给这些日期加版本） */
function existingEntries(db: AppDatabase, orderId: number) {
  return db.prepare('SELECT id, sync_key, date FROM account_entries WHERE sync_key LIKE ?')
    .all(`${SYNC_KEY_PREFIX}${orderId}:%`) as Array<{ id: number; sync_key: string; date: string }>
}

/** 这张单的收款流水记在哪几天（红冲前核对用） */
export function salesPaymentEntryDates(db: AppDatabase, orderId: number) {
  return [...new Set(existingEntries(db, orderId).map(row => row.date))].sort()
}

/**
 * 按单据当前的收款登记重写它的每日流水。过账 / 补登付款的事务里调用，在写完 paid_date / paid_at 之后。
 * 返回动到的日期（路由拿去通知别的客户端刷新每日流水）。
 */
export function writeSalesPaymentEntries(db: AppDatabase, orderId: number): string[] {
  const order = db.prepare(`
    SELECT o.order_no, o.doc_type, o.status, o.address, o.recipient_phone,
           o.paid_date, o.paid_at, o.round_off_cents,
           COALESCE(c.is_walk_in, 0) AS is_walk_in
    FROM sales_orders o
    LEFT JOIN debt_customers c ON c.id = o.customer_id
    WHERE o.id = ?
  `).get(orderId) as Record<string, unknown> | undefined
  if (!order) return []
  const dates = new Set<string>()
  for (const row of existingEntries(db, orderId)) {
    db.prepare('DELETE FROM account_entries WHERE id = ?').run(row.id)
    dates.add(row.date)
  }

  const docType = String(order.doc_type ?? 'OUT')
  const payments = db.prepare('SELECT method, amount_cents FROM sales_order_payments WHERE order_id = ? ORDER BY seq, id')
    .all(orderId) as Array<{ method: string; amount_cents: number }>
  const paidDate = String(order.paid_date ?? '')
  // 流水日期 = 登记那一刻的日期（paid_at），没有就用今天
  const entryDate = String(order.paid_at ?? '').slice(0, 10) || nowLocal().slice(0, 10)
  if (String(order.status) === 'POSTED' && (docType === 'OUT' || docType === 'RETURN') && paidDate && payments.length) {
    const sign = docType === 'RETURN' ? -1 : 1
    const now = nowLocal()
    const isWalkIn = Number(order.is_walk_in ?? 0) === 1
    const rawAddress = String(order.address ?? '').trim()
    // 以前的老散客单地址会落成内置占位「零售（散客）」，按没有送货地址处理
    const address = isWalkIn && rawAddress === WALK_IN_LEDGER_ADDRESS ? '' : rawAddress
    const phone = String(order.recipient_phone ?? '').trim()
    const target = address || (isWalkIn ? phone : '')
    const roundOff = Number(order.round_off_cents ?? 0)
    let sortOrder = Number((db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM account_entries WHERE date = ?')
      .get(entryDate) as { m: number }).m) + 1
    const insert = db.prepare(`
      INSERT INTO account_entries
        (sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark,
         version, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, '销售单', ?, ?, ?, ?, 1, ?, ?, ?)
    `)
    payments.forEach((payment, index) => {
      // 备注只是初始内容，用户可以改：送货地址（散客没有送货地址时用联系电话）；付款日期不是登记当天的写明；抹零记在第一条上
      const remark = [
        target,
        paidDate !== entryDate ? `付款日期 ${paidDate}` : '',
        index === 0 && roundOff > 0
          ? `抹零 ${yuan(roundOff)}`
          : index === 0 && roundOff < 0
            ? `向上抹零 ${yuan(-roundOff)}`
            : '',
      ].filter(Boolean).join('；')
      insert.run(
        salesPaymentSyncKey(orderId, index), entryDate, sign > 0 ? 'INCOME' : 'EXPENSE',
        String(order.order_no ?? ''), String(payment.method), sign * Number(payment.amount_cents), remark,
        sortOrder, now, now,
      )
      sortOrder += 1
    })
    dates.add(entryDate)
  }
  for (const date of dates) incrementAccountDayRevision(db, date)
  return [...dates]
}

const LOCKED_MESSAGE = '这条流水是销售单 / 退货单付款后自动生成的，只能修改备注'

/**
 * 保存每日流水前把关：销售单收款流水除备注、排序外不许改，也不许客户端新造。
 * 返回这次被删掉的收款流水对应的单据 id（调用方在写库后交给 revertSalesPayments）。
 */
export function guardSalesPaymentEntries(
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
): number[] {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), row]))
  for (const row of rows) {
    if (!salesOrderIdFromSyncKey(row.syncKey)) continue
    const previous = previousByKey.get(row.syncKey)
    if (!previous) throw createValidationError(LOCKED_MESSAGE)
    const unchanged = String(previous.entry_type ?? '') === row.entryType
      && String(previous.subject ?? '') === row.subject
      && String(previous.payment_method ?? '') === row.paymentMethod
      && Number(previous.amount_cents ?? 0) === row.amountCents
      && row.depositId == null && row.debtLedgerId == null && !row.linkedDeposit
    if (!unchanged) throw createValidationError(LOCKED_MESSAGE)
  }
  const keptKeys = new Set(rows.map(row => row.syncKey))
  const removed = new Set<number>()
  for (const row of previousRows) {
    const key = String(row.sync_key ?? '')
    const orderId = salesOrderIdFromSyncKey(key)
    if (orderId && !keptKeys.has(key)) removed.add(orderId)
  }
  return [...removed]
}

/**
 * 收款流水被删了：单据退回「未付款」，同一张单剩下的收款流水一起删掉。
 * 红冲时也走这里（cause = 'reversal'）：单据不存在了，收款也不该存在。
 * 返回额外动到的日期和退回的单号。
 */
export function revertSalesPayments(db: AppDatabase, orderIds: number[], cause: 'entry-deleted' | 'reversal' = 'entry-deleted') {
  const dates = new Set<string>()
  const orderNos: string[] = []
  const now = nowLocal()
  for (const orderId of orderIds) {
    for (const row of existingEntries(db, orderId)) {
      db.prepare('DELETE FROM account_entries WHERE id = ?').run(row.id)
      dates.add(row.date)
    }
    const order = db.prepare('SELECT order_no, doc_type, payment_method FROM sales_orders WHERE id = ?')
      .get(orderId) as { order_no: string; doc_type: string; payment_method: string } | undefined
    if (!order || !order.payment_method) continue
    db.prepare('DELETE FROM sales_order_payments WHERE order_id = ?').run(orderId)
    db.prepare(`
      UPDATE sales_orders
      SET payment_method = '', paid_cents = 0, round_off_cents = 0, paid_date = '', paid_at = '', paid_by = 0, updated_at = ?
      WHERE id = ?
    `).run(now, orderId)
    orderNos.push(order.order_no)
    const isReturn = order.doc_type === 'RETURN'
    writeLog(
      db,
      cause === 'reversal'
        ? `红冲 <strong>${escapeHtml(order.order_no)}</strong>：删除它在每日流水里的${isReturn ? '退款' : '收款'}，清掉${isReturn ? '退款' : '付款'}登记`
        : `删除每日流水里的${isReturn ? '退款' : '收款'}：<strong>${escapeHtml(order.order_no)}</strong> 退回「${isReturn ? '未退款' : '未付款'}」`,
      cause === 'reversal' ? 'other' : 'account',
    )
  }
  for (const date of dates) incrementAccountDayRevision(db, date)
  return { dates: [...dates], orderNos }
}
