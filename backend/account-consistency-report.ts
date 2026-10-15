import {
  auditAccountDepositConsistency,
  getAccountMoneyMigrationReport,
  type AccountDepositConsistencyAudit,
  type AccountMoneyMigrationReport,
  type AppDatabase,
} from './db'
import { centsToMoney } from '../src/utils/money'

export type AccountConsistencyIssueCode = keyof AccountDepositConsistencyAudit

export interface AccountConsistencyRecordRefs {
  accountEntryIds: number[]
  accountSyncKeys: string[]
  depositIds: number[]
  debtTransactionIds: number[]
}

export interface AccountConsistencyIssueDetail {
  code: AccountConsistencyIssueCode
  title: string
  recordRefs: AccountConsistencyRecordRefs
  evidence: Record<string, unknown>
}

export interface DeductedDepositReviewItem {
  deposit: {
    id: number
    date: string
    orderNo: string
    depositAmount: number
    paymentMethod: string
    address: string
    contact: string
    contactPhone: string
    remark: string
    status: string
    origin: string
    version: number
    createdAt: string
    updatedAt: string
  }
  sourceEntries: Array<Record<string, unknown>>
  settlementEntries: Array<Record<string, unknown>>
  debtTransactions: Array<Record<string, unknown>>
  legacyDebtCandidates: Array<Record<string, unknown>>
  reviewReason: string
  suggestedActions: string[]
}

export interface AccountConsistencyReport {
  schemaVersion: 1
  generatedAt: string
  execution: {
    mode: 'READ_ONLY_SOURCE_COPY'
    sourceDatabase: string
    sourceModified: false
  }
  consistency: AccountDepositConsistencyAudit
  deterministicIssues: AccountConsistencyIssueDetail[]
  manualReview: {
    untraceableDeductedDeposits: DeductedDepositReviewItem[]
  }
  summary: {
    deterministicIssueCount: number
    untraceableDeductedDepositCount: number
    manualReviewBreakdown: {
      withLegacyDebtCandidates: number
      withoutLegacyDebtCandidates: number
    }
    deductedDepositTraceability: {
      total: number
      accountSettlement: number
      debtTransaction: number
      /** 销售出库单的定金抵扣行（db/salesDeposit.ts） */
      salesOrder: number
      crossModule: number
      untraceable: number
    }
    constraintMigrationStatus: 'DATA_READY' | 'DATA_READY_REVIEW_REQUIRED' | 'BLOCKED_BY_DATA'
  }
  migrationExecution: AccountMoneyMigrationReport | {
    status: 'NOT_RUN'
    affectedRecordIds: number[]
    changes: Array<Record<string, unknown>>
    rollbackStatus: 'NOT_REQUIRED'
  }
}

type AuditRow = Record<string, unknown>

const ISSUE_TITLES: Record<AccountConsistencyIssueCode, string> = {
  duplicateSourceDeposits: '同一笔定金被多条来源流水引用',
  duplicateSettlementDeposits: '同一笔定金被多条账户结算流水抵扣',
  orphanSourceDeposits: '来源流水引用不存在的定金',
  orphanSettlementDeposits: '账户结算流水引用不存在的定金',
  deletedSourceDeposits: '来源流水引用已删除的定金',
  deletedSettlementDeposits: '账户结算流水引用已删除的定金',
  invalidSourceRelations: '流水类型与来源定金关系不一致',
  invalidSourceValues: '来源定金与流水的日期、金额或付款方式不一致',
  invalidSettlementFields: '非结算流水携带结算字段',
  invalidSettlementRelations: '抵扣定金 ID 与抵扣金额关系不一致',
  negativeSettlementAmounts: '抵扣或抹零金额为负数',
  invalidDepositRecords: '定金基础字段或约束值无效',
  duplicateDebtDepositApplications: '同一笔定金被多条欠款交易抵扣',
  orphanDebtTransactionDeposits: '欠款交易引用不存在的定金',
  crossModuleDepositApplications: '同一笔定金同时被账户流水和欠款交易抵扣',
  debtDepositStatusMismatches: '欠款抵扣关系与定金状态不一致',
  foreignKeyViolations: '数据库外键校验失败',
}

function positiveInteger(value: unknown) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function uniqueNumbers(values: Array<number | null>) {
  return [...new Set(values.filter((value): value is number => value !== null))]
}

function csvNumbers(value: unknown) {
  return uniqueNumbers(String(value ?? '').split(',').map(positiveInteger))
}

function csvStrings(value: unknown) {
  return [...new Set(String(value ?? '').split(',').map(item => item.trim()).filter(Boolean))]
}

function recordRefs(row: AuditRow): AccountConsistencyRecordRefs {
  const table = String(row.table ?? '')
  const foreignKeyRowId = positiveInteger(row.rowid)
  return {
    accountEntryIds: uniqueNumbers([
      positiveInteger(row.account_entry_id),
      ...csvNumbers(row.account_entry_ids),
      table === 'account_entries' ? foreignKeyRowId : null,
    ]),
    accountSyncKeys: [...new Set([
      String(row.account_sync_key ?? '').trim(),
      ...csvStrings(row.account_sync_keys),
    ].filter(Boolean))],
    depositIds: uniqueNumbers([
      positiveInteger(row.deposit_id),
      ...csvNumbers(row.deposit_ids),
      table === 'deposit_records' ? foreignKeyRowId : null,
    ]),
    debtTransactionIds: uniqueNumbers([
      positiveInteger(row.debt_transaction_id),
      ...csvNumbers(row.debt_transaction_ids),
      table === 'debt_transactions' ? foreignKeyRowId : null,
    ]),
  }
}

function issueRows(
  db: AppDatabase,
  code: AccountConsistencyIssueCode,
  sql: string,
): AccountConsistencyIssueDetail[] {
  return (db.prepare(sql).all() as AuditRow[]).map(row => ({
    code,
    title: ISSUE_TITLES[code],
    recordRefs: recordRefs(row),
    evidence: row,
  }))
}

export function collectAccountConsistencyIssueDetails(db: AppDatabase) {
  return [
    ...issueRows(db, 'duplicateSourceDeposits', `
      SELECT deposit_id, GROUP_CONCAT(id) AS account_entry_ids,
             GROUP_CONCAT(sync_key) AS account_sync_keys, COUNT(*) AS reference_count
      FROM account_entries
      WHERE deposit_id IS NOT NULL
      GROUP BY deposit_id HAVING COUNT(*) > 1
    `),
    ...issueRows(db, 'duplicateSettlementDeposits', `
      SELECT settlement_deposit_id AS deposit_id, GROUP_CONCAT(id) AS account_entry_ids,
             GROUP_CONCAT(sync_key) AS account_sync_keys, COUNT(*) AS reference_count
      FROM account_entries
      WHERE settlement_deposit_id IS NOT NULL
      GROUP BY settlement_deposit_id HAVING COUNT(*) > 1
    `),
    ...issueRows(db, 'orphanSourceDeposits', `
      SELECT a.id AS account_entry_id, a.sync_key AS account_sync_key, a.deposit_id,
             a.date, a.entry_type, a.subject
      FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    ...issueRows(db, 'orphanSettlementDeposits', `
      SELECT a.id AS account_entry_id, a.sync_key AS account_sync_key,
             a.settlement_deposit_id AS deposit_id, a.date, a.entry_type, a.subject
      FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE a.settlement_deposit_id IS NOT NULL AND d.id IS NULL
    `),
    ...issueRows(db, 'deletedSourceDeposits', `
      SELECT a.id AS account_entry_id, a.sync_key AS account_sync_key, d.id AS deposit_id,
             a.date AS entry_date, d.date AS deposit_date, d.deleted_at
      FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    ...issueRows(db, 'deletedSettlementDeposits', `
      SELECT a.id AS account_entry_id, a.sync_key AS account_sync_key, d.id AS deposit_id,
             a.date AS entry_date, d.date AS deposit_date, d.deleted_at
      FROM account_entries a
      JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    ...issueRows(db, 'invalidSourceRelations', `
      SELECT id AS account_entry_id, sync_key AS account_sync_key, deposit_id,
             date, entry_type, subject, amount_cents, payment_method
      FROM account_entries
      WHERE (entry_type = '定金' AND deposit_id IS NULL)
         OR (entry_type <> '定金' AND deposit_id IS NOT NULL)
    `),
    ...issueRows(db, 'invalidSourceValues', `
      SELECT a.id AS account_entry_id, a.sync_key AS account_sync_key, d.id AS deposit_id,
             a.date AS entry_date, d.date AS deposit_date,
             a.amount_cents AS entry_amount_cents, d.deposit_amount_cents,
             a.payment_method AS entry_payment_method, d.payment_method AS deposit_payment_method
      FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.entry_type = '定金'
        AND (a.amount_cents <= 0 OR a.date <> d.date
          OR a.amount_cents <> d.deposit_amount_cents
          OR a.payment_method <> d.payment_method)
    `),
    ...issueRows(db, 'invalidSettlementFields', `
      SELECT id AS account_entry_id, sync_key AS account_sync_key,
             settlement_deposit_id AS deposit_id, date, entry_type,
             order_amount_cents, deposit_deduction_cents, write_off_amount_cents
      FROM account_entries
      WHERE entry_type NOT IN ('销售单', '欠款入账')
        AND (order_amount_cents IS NOT NULL OR settlement_deposit_id IS NOT NULL
          OR COALESCE(deposit_deduction_cents, 0) <> 0 OR COALESCE(write_off_amount_cents, 0) <> 0)
    `),
    ...issueRows(db, 'invalidSettlementRelations', `
      SELECT id AS account_entry_id, sync_key AS account_sync_key,
             settlement_deposit_id AS deposit_id, date, entry_type, deposit_deduction_cents
      FROM account_entries
      WHERE (settlement_deposit_id IS NULL AND COALESCE(deposit_deduction_cents, 0) <> 0)
         OR (settlement_deposit_id IS NOT NULL AND COALESCE(deposit_deduction_cents, 0) <= 0)
    `),
    ...issueRows(db, 'negativeSettlementAmounts', `
      SELECT id AS account_entry_id, sync_key AS account_sync_key,
             settlement_deposit_id AS deposit_id, date, entry_type,
             deposit_deduction_cents, write_off_amount_cents
      FROM account_entries
      WHERE COALESCE(deposit_deduction_cents, 0) < 0 OR COALESCE(write_off_amount_cents, 0) < 0
    `),
    ...issueRows(db, 'invalidDepositRecords', `
      SELECT id AS deposit_id, date, order_no, deposit_amount_cents, payment_method,
             status, origin, version, deleted_at
      FROM deposit_records
      WHERE date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
         OR TRIM(order_no) = ''
         OR typeof(deposit_amount_cents) <> 'integer' OR deposit_amount_cents <= 0
         OR TRIM(payment_method) = ''
         OR status NOT IN ('PENDING_DEDUCTION', 'DEDUCTED', 'REFUNDED')
         OR origin NOT IN ('MANUAL', 'ACCOUNT_ENTRY')
         OR typeof(version) <> 'integer' OR version < 1
    `),
    ...issueRows(db, 'duplicateDebtDepositApplications', `
      SELECT deposit_id, GROUP_CONCAT(id) AS debt_transaction_ids, COUNT(*) AS reference_count
      FROM debt_transactions
      WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = ''
      GROUP BY deposit_id HAVING COUNT(*) > 1
    `),
    ...issueRows(db, 'orphanDebtTransactionDeposits', `
      SELECT t.id AS debt_transaction_id, t.deposit_id, t.ledger_id, t.date,
             t.type, t.amount_cents, t.deleted_at
      FROM debt_transactions t
      LEFT JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    ...issueRows(db, 'crossModuleDepositApplications', `
      SELECT t.id AS debt_transaction_id, a.id AS account_entry_id,
             a.sync_key AS account_sync_key, t.deposit_id,
             t.ledger_id, t.date AS debt_date, a.date AS account_date
      FROM debt_transactions t
      JOIN account_entries a ON a.settlement_deposit_id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
    `),
    ...issueRows(db, 'debtDepositStatusMismatches', `
      SELECT t.id AS debt_transaction_id, t.deposit_id, t.ledger_id, t.date,
             t.deposit_order_no, d.status AS deposit_status, d.deleted_at AS deposit_deleted_at
      FROM debt_transactions t
      LEFT JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
        AND (d.id IS NULL OR COALESCE(d.deleted_at, '') <> '' OR d.status <> 'DEDUCTED')
    `),
    ...(db.pragma('foreign_key_check') as AuditRow[]).map(row => ({
      code: 'foreignKeyViolations' as const,
      title: ISSUE_TITLES.foreignKeyViolations,
      recordRefs: recordRefs(row),
      evidence: row,
    })),
  ]
}

function inspectDeductedDepositTraceability(db: AppDatabase) {
  const deposits = db.prepare(`
    SELECT id, date, order_no, deposit_amount_cents, payment_method, address, contact,
           contact_phone, remark, status, origin, version, created_at, updated_at
    FROM deposit_records
    WHERE status = 'DEDUCTED' AND COALESCE(deleted_at, '') = ''
    ORDER BY date, id
  `).all() as AuditRow[]

  const sourceEntries = db.prepare(`
    SELECT id, sync_key, date, entry_type, subject, payment_method, amount_cents, remark
    FROM account_entries WHERE deposit_id = ? ORDER BY date, id
  `)
  const settlementEntries = db.prepare(`
    SELECT id, sync_key, date, entry_type, subject, payment_method, amount_cents,
           order_amount_cents, deposit_deduction_cents, write_off_amount_cents, remark
    FROM account_entries WHERE settlement_deposit_id = ? ORDER BY date, id
  `)
  const debtTransactions = db.prepare(`
    SELECT id, ledger_id, type, amount_cents, date, order_no, method, deposit_order_no,
           source_type, source_key, remark, created_at
    FROM debt_transactions
    WHERE deposit_id = ? AND COALESCE(deleted_at, '') = ''
    ORDER BY date, id
  `)
  // 销售单的定金抵扣（2026-10-15）：占用方 = 草稿或已过账、未红冲的单。老库还没有这一列时不算
  const hasSalesDepositColumn = (db.pragma('table_info(sales_order_fees)') as Array<{ name: string }>)
    .some(column => column.name === 'deposit_id')
  const salesOrderOwners = hasSalesDepositColumn ? db.prepare(`
    SELECT o.id FROM sales_order_fees f JOIN sales_orders o ON o.id = f.order_id
    WHERE f.deposit_id = ? AND o.status IN ('DRAFT', 'POSTED') AND o.reversed_by_id = 0
  `) : null
  const legacyDebtCandidates = db.prepare(`
    SELECT id, ledger_id, type, amount_cents, date, order_no, method, deposit_order_no,
           source_type, source_key, remark, created_at
    FROM debt_transactions
    WHERE deposit_id IS NULL AND COALESCE(deleted_at, '') = ''
      AND TRIM(COALESCE(deposit_order_no, '')) = ?
    ORDER BY date, id
  `)

  const reviewItems: DeductedDepositReviewItem[] = []
  const traceability = {
    total: deposits.length,
    accountSettlement: 0,
    debtTransaction: 0,
    salesOrder: 0,
    crossModule: 0,
    untraceable: 0,
  }
  for (const row of deposits) {
    const depositId = Number(row.id)
    const authoritativeSettlementEntries = settlementEntries.all(depositId) as AuditRow[]
    const authoritativeDebtTransactions = debtTransactions.all(depositId) as AuditRow[]
    const salesOwnerCount = salesOrderOwners ? salesOrderOwners.all(depositId).length : 0
    const ownerKinds = [authoritativeSettlementEntries.length, authoritativeDebtTransactions.length, salesOwnerCount]
      .filter(count => count > 0).length
    if (ownerKinds > 1 || salesOwnerCount > 1) {
      traceability.crossModule += 1
      continue
    }
    if (salesOwnerCount > 0) {
      traceability.salesOrder += 1
      continue
    }
    if (authoritativeSettlementEntries.length > 0) {
      traceability.accountSettlement += 1
      continue
    }
    if (authoritativeDebtTransactions.length > 0) {
      traceability.debtTransaction += 1
      continue
    }
    traceability.untraceable += 1

    const orderNo = String(row.order_no ?? '')
    const legacyCandidates = orderNo ? legacyDebtCandidates.all(orderNo) as AuditRow[] : []
    reviewItems.push({
      deposit: {
        id: depositId,
        date: String(row.date ?? ''),
        orderNo,
        depositAmount: centsToMoney(Number(row.deposit_amount_cents ?? 0)),
        paymentMethod: String(row.payment_method ?? ''),
        address: String(row.address ?? ''),
        contact: String(row.contact ?? ''),
        contactPhone: String(row.contact_phone ?? ''),
        remark: String(row.remark ?? ''),
        status: String(row.status ?? ''),
        origin: String(row.origin ?? ''),
        version: Number(row.version ?? 0),
        createdAt: String(row.created_at ?? ''),
        updatedAt: String(row.updated_at ?? ''),
      },
      sourceEntries: sourceEntries.all(depositId) as AuditRow[],
      settlementEntries: authoritativeSettlementEntries,
      debtTransactions: authoritativeDebtTransactions,
      legacyDebtCandidates: legacyCandidates,
      reviewReason: legacyCandidates.length > 0
        ? '存在仅按定金订单号匹配的旧欠款交易，但缺少 deposit_id 权威关联，需要人工确认。'
        : '没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。',
      suggestedActions: legacyCandidates.length > 0
        ? ['确认旧欠款交易是否实际使用该定金', '确认后在受控迁移中补充权威关联，或保留为手工状态']
        : ['确认是否为允许的手工已抵扣状态', '如非手工状态，查找原始凭证后再决定补关联或纠正状态'],
    })
  }
  return { reviewItems, traceability }
}

export function buildAccountConsistencyReport(
  db: AppDatabase,
  options: { generatedAt?: string, sourceDatabase?: string } = {},
): AccountConsistencyReport {
  const consistency = auditAccountDepositConsistency(db)
  const moneyMigration = getAccountMoneyMigrationReport(db)
  const deterministicIssues = collectAccountConsistencyIssueDetails(db)
  const deductedTraceability = inspectDeductedDepositTraceability(db)
  const untraceableDeductedDeposits = deductedTraceability.reviewItems
  const withLegacyDebtCandidates = untraceableDeductedDeposits
    .filter(item => item.legacyDebtCandidates.length > 0).length
  const deterministicIssueCount = Object.values(consistency).reduce((sum, count) => sum + count, 0)
  const constraintMigrationStatus = deterministicIssueCount > 0
    ? 'BLOCKED_BY_DATA'
    : untraceableDeductedDeposits.length > 0
      ? 'DATA_READY_REVIEW_REQUIRED'
      : 'DATA_READY'

  return {
    schemaVersion: 1,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    execution: {
      mode: 'READ_ONLY_SOURCE_COPY',
      sourceDatabase: options.sourceDatabase ?? '',
      sourceModified: false,
    },
    consistency,
    deterministicIssues,
    manualReview: { untraceableDeductedDeposits },
    summary: {
      deterministicIssueCount,
      untraceableDeductedDepositCount: untraceableDeductedDeposits.length,
      manualReviewBreakdown: {
        withLegacyDebtCandidates,
        withoutLegacyDebtCandidates: untraceableDeductedDeposits.length - withLegacyDebtCandidates,
      },
      deductedDepositTraceability: deductedTraceability.traceability,
      constraintMigrationStatus,
    },
    migrationExecution: moneyMigration ?? {
      status: 'NOT_RUN',
      affectedRecordIds: [],
      changes: [],
      rollbackStatus: 'NOT_REQUIRED',
    },
  }
}

function markdownCell(value: unknown) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function refsLabel(refs: AccountConsistencyRecordRefs) {
  return [
    refs.accountEntryIds.length ? `流水 ${refs.accountEntryIds.join(', ')}` : '',
    refs.depositIds.length ? `定金 ${refs.depositIds.join(', ')}` : '',
    refs.debtTransactionIds.length ? `欠款交易 ${refs.debtTransactionIds.join(', ')}` : '',
  ].filter(Boolean).join('；') || '请查看 JSON 证据'
}

export function formatAccountConsistencyReportMarkdown(report: AccountConsistencyReport) {
  const lines = [
    '# 账户流水与定金一致性审计报告',
    '',
    `- 生成时间：${report.generatedAt}`,
    `- 源数据库：${report.execution.sourceDatabase || '未记录'}`,
    '- 执行方式：只读复制源数据库，在临时副本上打开并审计；源数据库未修改。',
    `- 迁移预检：${report.summary.constraintMigrationStatus}`,
    `- 确定性问题：${report.summary.deterministicIssueCount}`,
    `- 待人工核验的已抵扣定金：${report.summary.untraceableDeductedDepositCount}`,
    `- 人工核验分类：有旧欠款候选 ${report.summary.manualReviewBreakdown.withLegacyDebtCandidates}；无抵扣候选证据 ${report.summary.manualReviewBreakdown.withoutLegacyDebtCandidates}。`,
    `- 已抵扣定金追溯汇总：总计 ${report.summary.deductedDepositTraceability.total}；账户结算 ${report.summary.deductedDepositTraceability.accountSettlement}；欠款交易 ${report.summary.deductedDepositTraceability.debtTransaction}；销售单 ${report.summary.deductedDepositTraceability.salesOrder}；跨模块重复 ${report.summary.deductedDepositTraceability.crossModule}；无权威关联 ${report.summary.deductedDepositTraceability.untraceable}。`,
    '',
    '## 一致性计数',
    '',
    '| 检查项 | 数量 |',
    '|---|---:|',
    ...Object.entries(report.consistency).map(([key, count]) => `| ${key} | ${count} |`),
    '',
    '## 确定性问题明细',
    '',
  ]

  if (report.deterministicIssues.length === 0) {
    lines.push('未发现会阻断约束迁移的确定性数据问题。', '')
  } else {
    report.deterministicIssues.forEach((issue, index) => {
      lines.push(
        `### ${index + 1}. ${issue.title}`,
        '',
        `- 代码：${issue.code}`,
        `- 记录：${refsLabel(issue.recordRefs)}`,
        `- 证据：\`${JSON.stringify(issue.evidence)}\``,
        '',
      )
    })
  }

  lines.push(
    '## 已抵扣定金人工核验清单',
    '',
    '| 定金 ID | 日期 | 订单号 | 金额 | 付款方式 | 来源流水 ID | 旧欠款候选 ID | 核验原因 |',
    '|---:|---|---|---:|---|---|---|---|',
  )
  if (report.manualReview.untraceableDeductedDeposits.length === 0) {
    lines.push('| - | - | - | - | - | - | - | 无需人工核验 |')
  } else {
    for (const item of report.manualReview.untraceableDeductedDeposits) {
      lines.push(`| ${item.deposit.id} | ${markdownCell(item.deposit.date)} | ${markdownCell(item.deposit.orderNo)} | ${item.deposit.depositAmount} | ${markdownCell(item.deposit.paymentMethod)} | ${markdownCell(item.sourceEntries.map(row => row.id).join(', ')) || '-'} | ${markdownCell(item.legacyDebtCandidates.map(row => row.id).join(', ')) || '-'} | ${markdownCell(item.reviewReason)} |`)
    }
  }

  lines.push('', '## 迁移执行记录', '')
  if (report.migrationExecution.status === 'NOT_RUN') {
    lines.push('- 当前数据库创建时已使用整数分结构，本次未执行历史金额迁移。', '- 回滚状态：无需回滚。', '')
  } else {
    const migration = report.migrationExecution
    lines.push(
      `- 状态：${migration.status}`,
      `- 版本：${migration.fromSchemaVersion} → ${migration.toSchemaVersion}`,
      `- 迁移前备份：${migration.backupPath ?? '无（新建数据库或无需备份）'}`,
      `- 转换记录：账户流水 ${migration.convertedRows.accountEntries}；定金 ${migration.convertedRows.depositRecords}；欠款交易 ${migration.convertedRows.debtTransactions}`,
      `- 舍入调整：${migration.adjustments.length} 项`,
      `- 已回滚：${migration.rolledBack ? '是' : '否'}`,
      '',
    )
  }
  return lines.join('\n')
}
