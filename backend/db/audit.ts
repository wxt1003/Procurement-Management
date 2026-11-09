/**
 * 资金流水 / 定金 / 欠款流水的一致性审计。只读，不改任何数据。
 * 由 backend/account-consistency-report.ts 与对账测试调用，不参与 openAppDatabase 流程。
 */
import {
  type AppDatabase,
} from './core'

export interface AccountDepositConsistencyAudit {
  duplicateSourceDeposits: number
  duplicateSettlementDeposits: number
  orphanSourceDeposits: number
  orphanSettlementDeposits: number
  deletedSourceDeposits: number
  deletedSettlementDeposits: number
  invalidSourceRelations: number
  invalidSourceValues: number
  invalidSettlementFields: number
  invalidSettlementRelations: number
  negativeSettlementAmounts: number
  invalidDepositRecords: number
  duplicateDebtDepositApplications: number
  orphanDebtTransactionDeposits: number
  crossModuleDepositApplications: number
  debtDepositStatusMismatches: number
  foreignKeyViolations: number
}

// 保留报告字段名以兼容现有报告；分次抵扣后检查超额/无效明细，不再按条数判重复。
export const INVALID_DEBT_DEPOSIT_APPLICATIONS_SQL = `
  SELECT t.deposit_id, GROUP_CONCAT(t.id) AS debt_transaction_ids, SUM(t.amount_cents) AS used_cents
  FROM debt_transactions t JOIN deposit_records d ON d.id = t.deposit_id
  WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
  GROUP BY t.deposit_id HAVING SUM(t.amount_cents) > MAX(d.deposit_amount_cents)
    OR MIN(t.amount_cents) <= 0 OR MIN(t.type) <> 'PAYMENT' OR MAX(t.type) <> 'PAYMENT'
`

export const DEBT_DEPOSIT_STATUS_MISMATCHES_SQL = `
  SELECT d.id AS deposit_id, d.status AS deposit_status, d.deleted_at AS deposit_deleted_at,
    GROUP_CONCAT(t.id) AS debt_transaction_ids, COALESCE(SUM(t.amount_cents), 0) AS used_cents
  FROM deposit_records d LEFT JOIN debt_transactions t
    ON t.deposit_id = d.id AND COALESCE(t.deleted_at, '') = ''
  GROUP BY d.id
  HAVING (COUNT(t.id) > 0 OR d.status = 'PARTIALLY_DEDUCTED') AND (
    COALESCE(d.deleted_at, '') <> '' OR COALESCE(SUM(t.amount_cents), 0) <= 0
    OR SUM(t.amount_cents) > d.deposit_amount_cents
    OR d.status <> CASE WHEN SUM(t.amount_cents) = d.deposit_amount_cents THEN 'DEDUCTED' ELSE 'PARTIALLY_DEDUCTED' END)
`

export function auditAccountDepositConsistency(db: AppDatabase): AccountDepositConsistencyAudit {
  const count = (sql: string) => Number((db.prepare(sql).get() as { count?: number } | undefined)?.count ?? 0)
  return {
    duplicateSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM (
        SELECT deposit_id FROM account_entries
        WHERE deposit_id IS NOT NULL GROUP BY deposit_id HAVING COUNT(*) > 1
      )
    `),
    duplicateSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM (
        SELECT settlement_deposit_id FROM account_entries
        WHERE settlement_deposit_id IS NOT NULL GROUP BY settlement_deposit_id HAVING COUNT(*) > 1
      )
    `),
    orphanSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    orphanSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE a.settlement_deposit_id IS NOT NULL AND d.id IS NULL
    `),
    deletedSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    deletedSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    invalidSourceRelations: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE (entry_type = '定金' AND deposit_id IS NULL)
         OR (entry_type <> '定金' AND deposit_id IS NOT NULL)
    `),
    invalidSourceValues: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.entry_type = '定金'
        AND (a.amount_cents <= 0 OR a.date <> d.date OR a.amount_cents <> d.deposit_amount_cents
          OR a.payment_method <> d.payment_method)
    `),
    invalidSettlementFields: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE entry_type NOT IN ('销售单', '欠款入账')
        AND (order_amount_cents IS NOT NULL OR settlement_deposit_id IS NOT NULL
          OR COALESCE(deposit_deduction_cents, 0) <> 0 OR COALESCE(write_off_amount_cents, 0) <> 0)
    `),
    invalidSettlementRelations: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE (settlement_deposit_id IS NULL AND COALESCE(deposit_deduction_cents, 0) <> 0)
         OR (settlement_deposit_id IS NOT NULL AND COALESCE(deposit_deduction_cents, 0) <= 0)
    `),
    negativeSettlementAmounts: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE COALESCE(deposit_deduction_cents, 0) < 0 OR COALESCE(write_off_amount_cents, 0) < 0
    `),
    invalidDepositRecords: count(`
      SELECT COUNT(*) AS count
      FROM deposit_records
      WHERE date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
         OR TRIM(order_no) = ''
         OR typeof(deposit_amount_cents) <> 'integer' OR deposit_amount_cents <= 0
         OR TRIM(payment_method) = ''
         OR status NOT IN ('PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED', 'DEDUCTED', 'REFUNDED')
         OR origin NOT IN ('MANUAL', 'ACCOUNT_ENTRY')
         OR typeof(version) <> 'integer' OR version < 1
    `),
    duplicateDebtDepositApplications: count(`
      SELECT COUNT(*) AS count FROM (${INVALID_DEBT_DEPOSIT_APPLICATIONS_SQL})
    `),
    orphanDebtTransactionDeposits: count(`
      SELECT COUNT(*) AS count
      FROM debt_transactions t
      LEFT JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    crossModuleDepositApplications: count(`
      SELECT COUNT(*) AS count
      FROM debt_transactions t
      JOIN account_entries a ON a.settlement_deposit_id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
    `),
    debtDepositStatusMismatches: count(`
      SELECT COUNT(*) AS count FROM (${DEBT_DEPOSIT_STATUS_MISMATCHES_SQL})
    `),
    foreignKeyViolations: (db.pragma('foreign_key_check') as unknown[]).length,
  }
}
