/**
 * 销售单的「定金抵扣」（2026-10-15）。
 *
 * 出库单在「添加费用」里选内置的「定金抵扣」，挑一笔待抵扣的定金，记成一行负数费用
 * （sales_order_fees.deposit_id 指向那笔定金，金额 = −定金金额），单据合计跟着扣掉。
 *
 * 规则（用户定）：
 * · **整笔抵扣**，和资金流水、欠款台账同一口径；定金比单据金额大就不能用（合计会变负，recalcTotals 拦）。
 * · **存草稿时就占用**：定金状态改成「已抵扣」，别处（每日流水结算、欠款台账、其他销售单）选不到；
 *   从草稿里去掉这一行、删除草稿、作废草稿时释放回「待抵扣」。
 * · 已过账的单被红冲时释放：冲销单照抄金额让合计对得上，但不带定金关联。
 * · 退货单不能挂定金。
 *
 * 「这笔定金被哪张单占着」：费用行所在的单是草稿或已过账、且没有被红冲。红冲后原单的费用行仍留着
 * deposit_id 作为历史记录，所以 deposit_id 上不加唯一索引，占用关系由这里的查询判断。
 */
import { createConflictError, createValidationError, nowLocal, type AppDatabase } from './core'

/** 内置费用名，不进「单据费用名称」字典 */
export const SALES_DEPOSIT_FEE_NAME = '定金抵扣'

/** 当前占用这笔定金的销售单（草稿或已过账、未红冲）。excludeOrderId：不算这张单自己 */
export function activeSalesDepositOwner(db: AppDatabase, depositId: number, excludeOrderId = 0) {
  return db.prepare(`
    SELECT o.id, o.order_no, o.status
    FROM sales_order_fees f
    JOIN sales_orders o ON o.id = f.order_id
    WHERE f.deposit_id = ? AND o.id <> ? AND o.status IN ('DRAFT', 'POSTED') AND o.reversed_by_id = 0
    LIMIT 1
  `).get(depositId, excludeOrderId) as { id: number; order_no: string; status: string } | undefined
}

/** 这张单费用行上挂着的定金 id */
export function orderDepositIds(db: AppDatabase, orderId: number): number[] {
  return (db.prepare('SELECT deposit_id FROM sales_order_fees WHERE order_id = ? AND deposit_id IS NOT NULL')
    .all(orderId) as Array<{ deposit_id: number }>).map(row => Number(row.deposit_id))
}

/** 定金金额（分）。不存在、已删除的报错；状态由调用方判断 */
export function requireDepositForSales(db: AppDatabase, depositId: number) {
  const row = db.prepare(`
    SELECT id, order_no, deposit_amount_cents, status, deleted_at
    FROM deposit_records WHERE id = ?
  `).get(depositId) as Record<string, unknown> | undefined
  if (!row || String(row.deleted_at ?? '') !== '') throw createValidationError('所选定金不存在或已删除，请重新选择')
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    amountCents: Number(row.deposit_amount_cents ?? 0),
    status: String(row.status ?? ''),
  }
}

function claimDeposit(db: AppDatabase, orderId: number, depositId: number) {
  const deposit = requireDepositForSales(db, depositId)
  const owner = activeSalesDepositOwner(db, depositId, orderId)
  if (owner) {
    throw createConflictError(
      `定金 ${deposit.orderNo} 已被销售单 ${owner.order_no || '（草稿）'} 抵扣，请重新选择`, 'DEPOSIT_ALREADY_USED')
  }
  const result = db.prepare(`
    UPDATE deposit_records
    SET status = 'DEDUCTED', version = version + 1, updated_at = ?
    WHERE id = ? AND status = 'PENDING_DEDUCTION' AND COALESCE(deleted_at, '') = ''
  `).run(nowLocal(), depositId)
  if (result.changes !== 1) {
    throw createConflictError(`定金 ${deposit.orderNo} 已被其他流水使用或已退还，请重新选择`, 'DEPOSIT_ALREADY_USED')
  }
}

function releaseDeposit(db: AppDatabase, depositId: number) {
  // 只放自己占着的：同一笔定金要是同时挂在资金流水或欠款流水上，说明数据已经乱了，不能悄悄放掉
  const accountOwner = db.prepare('SELECT 1 FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1').get(depositId)
  const debtOwner = db.prepare(`
    SELECT 1 FROM debt_transactions WHERE deposit_id = ? AND COALESCE(deleted_at, '') = '' LIMIT 1
  `).get(depositId)
  if (accountOwner || debtOwner) {
    throw createConflictError('该定金同时被资金流水或欠款流水占用，不能从销售单释放，请先核对定金记录', 'DEPOSIT_EDIT_CONFLICT')
  }
  db.prepare(`
    UPDATE deposit_records
    SET status = 'PENDING_DEDUCTION', version = version + 1, updated_at = ?
    WHERE id = ? AND status = 'DEDUCTED' AND COALESCE(deleted_at, '') = ''
  `).run(nowLocal(), depositId)
}

/**
 * 费用行换过之后对账：before 里有、现在没有的释放，新挂上的占用。
 * 必须在 replaceOrderFees 之后、同一个事务里调用。
 */
export function syncOrderDeposits(db: AppDatabase, orderId: number, before: number[]) {
  const after = orderDepositIds(db, orderId)
  const kept = new Set(after)
  const previous = new Set(before)
  for (const depositId of previous) {
    if (!kept.has(depositId)) releaseDeposit(db, depositId)
  }
  for (const depositId of kept) {
    if (!previous.has(depositId)) claimDeposit(db, orderId, depositId)
  }
}

/** 删除 / 作废草稿、红冲已过账的单：把这张单占着的定金全部放回「待抵扣」 */
export function releaseOrderDeposits(db: AppDatabase, orderId: number) {
  for (const depositId of orderDepositIds(db, orderId)) releaseDeposit(db, depositId)
}

/** 过账前复核：挂着的定金还是「已抵扣」、没被别的单占着、金额没变 */
export function assertOrderDepositsHeld(db: AppDatabase, orderId: number) {
  const rows = db.prepare(`
    SELECT deposit_id, amount_cents FROM sales_order_fees WHERE order_id = ? AND deposit_id IS NOT NULL
  `).all(orderId) as Array<{ deposit_id: number; amount_cents: number }>
  for (const row of rows) {
    const deposit = requireDepositForSales(db, Number(row.deposit_id))
    if (deposit.status !== 'DEDUCTED' || activeSalesDepositOwner(db, deposit.id, orderId)) {
      throw createConflictError(`定金 ${deposit.orderNo} 的状态已变化，请在定金抵扣行重新选择后再过账`, 'DEPOSIT_EDIT_CONFLICT')
    }
    if (deposit.amountCents !== -Number(row.amount_cents)) {
      throw createConflictError(`定金 ${deposit.orderNo} 的金额已变化，请重新选择后再过账`, 'DEPOSIT_EDIT_CONFLICT')
    }
  }
}
