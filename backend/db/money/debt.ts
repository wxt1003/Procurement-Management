/**
 * 欠款：客户（debt_customers）、账本（debt_ledgers）、流水（debt_transactions）。
 *
 * 账本余额一律由 recomputeDebtLedger 从流水重算，不做增量累加。
 * 这里也持有 debt_transactions.source_type 的取值常量，account 与 reconcile 都要用——
 * 放在本模块（链路下游）而不是 account，否则 debt 会反向依赖 account。
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  type DebtCustomerInput,
  type DebtCustomerProfileInput,
  type DebtLedgerInput,
  type DebtTransactionInput,
} from '../../models'
import {
  type AppDatabase,
  centsToMoney,
  createConflictError,
  createValidationError,
  escapeHtml,
  getSetting,
  incrementAccountDayRevision,
  moneyToCents,
  nowLocal,
  readNullableString,
  readPositiveInteger,
  readPositiveNumber,
  requireAccountSyncKey,
  requireIsoDate,
  requirePositiveVersion,
  setSetting,
} from '../core'
import {
  writeLog,
} from '../log'
import { PERMISSION_KEYS, assertCanEditAccountDate, createForbiddenError, userHasPermission } from '../permission'
import { recordSalesDebtEvent } from '../salesEvents'
import type { NormalizedAccountEntry } from './accountEntry'

export const ACCOUNT_ENTRY_DEBT_SOURCE = 'ACCOUNT_ENTRY'
export const ACCOUNT_PAYMENT_REMINDER_SOURCE = 'ACCOUNT_PAYMENT_REMINDER'
export const LINKED_DEBT_RECEIPT_SOURCE = 'LINKED_DEBT_RECEIPT'

const DEBT_DEPOSIT_BALANCE_SELECT = `d.deposit_amount_cents AS deposit_total_cents,
  d.deposit_amount_cents - COALESCE((SELECT SUM(dt.amount_cents) FROM debt_transactions dt
    WHERE dt.deposit_id = t.deposit_id AND COALESCE(dt.deleted_at, '') = ''), 0) AS deposit_remaining_cents`

const DEBT_LINKED_SALES_SELECT = `so.id AS linked_sales_order_id,
  so.doc_type AS linked_sales_doc_type,
  so.status AS linked_sales_status,
  so.reversed_by_id AS linked_sales_reversed_by_id`

const DEBT_LINKED_SALES_JOIN = `LEFT JOIN sales_orders so
  ON t.type = 'DEBT'
 AND COALESCE(t.order_no, '') <> ''
 AND so.order_no = t.order_no
 AND so.ledger_id = t.ledger_id
 AND so.doc_type IN ('OUT', 'RETURN')`

/* ── 账本复核（防私收） ──────────────────────────────────────────────────
 *
 * 实际收款现在同时登记地址账本与每日流水。历史缺少资金记录的收款继续走补录或核对。
 *
 * 两类，处理方式不同：
 *   · 收款，且没有资金流水作证（DEBT_PAYMENT_MISSING_ACCOUNT_SQL）：没关联「欠款入账」、
 *     关联的那条已删 / 金额或地址对不上了、也不是定金抵扣（定金本身走每日流水）。
 *     **不再走账本页复核**（2026-10-16 用户定）：改由每日流水页横幅 + 工具栏通知提醒补记，
 *     补记后自动接上；确实不用记的，任何能编辑每日流水的人都能「忽略」（留痕、可恢复）。
 *     「抹零/优惠」本来就没有资金进账，不提醒；
 *   · 负数欠款（退货冲减），且对不上销售业务里的退货单（DEBT_TX_NEEDS_REVIEW_SQL）：同单号、
 *     同地址、已过账未红冲、金额一致的退货单本身就是作证（2026-10-13 用户定），对不上的
 *     （手填单号、金额改过、退货单被红冲）要有复核权限的人在账本页放行；
 *     流水日期在进销存启用日（salesStartDate）之前的不复核；
 *   · 减免（type = 'WRITE_OFF'，抹零 / 优惠 / 折让等，2026-10-16）：没有资金进账却让欠款变少，
 *     单笔超过「减免审核阈值」的要复核（DEBT_TX_NEEDS_REVIEW_SQL），阈值在系统字段管理里设；
 *     减免本来就不是钱，不进每日流水缺失提醒。
 * 共用 reviewed_at / reviewed_by / review_note 记「谁看过」：退货冲减、减免是复核，收款是忽略。
 * 删除欠款、改小欠款不打标记，直接要权限（assertCanReduceDebt）。
 */

/**
 * 复核口径从哪里开始，两个条件取「或」：
 *
 * · startDate —— **按流水日期**，管历史数据。默认取每日流水里最早一笔「欠款入账」的日期
 *   （那之前的账本收款本来就没有流水可对），管理员可以在设置里改。
 * · enabledAt —— 这个功能第一次运行的时刻，**只写一次、不可改**，管以后：这之后录入、
 *   或改过金额的流水一律进复核，不看流水日期。否则把假收款的日期填到起算日之前，
 *   或者把起算日之前的老收款金额改大，就能整笔躲过去。
 *
 * 另有 salesStartDate —— 本系统进销存的启用日期，**只管退货冲减**。项目起初只记欠款，
 * 单号来自外部进销存，那时的退货单在本系统里根本没有，对不上是必然的；所以流水日期在这天
 * 之前的退货冲减不进复核（2026-10-13 用户定）。默认取第一张已过账销售单的日期，管理员可改。
 */
export const DEBT_REVIEW_START_SETTING = 'debt_review_start_date'
export const DEBT_REVIEW_ENABLED_AT_SETTING = 'debt_review_enabled_at'
export const DEBT_REVIEW_SALES_START_SETTING = 'debt_review_sales_start_date'

export interface DebtReviewWindow {
  startDate: string
  enabledAt: string
  salesStartDate: string
}

export function getDebtReviewWindow(db: AppDatabase): DebtReviewWindow {
  let enabledAt = getSetting(db, DEBT_REVIEW_ENABLED_AT_SETTING).trim()
  if (!enabledAt) {
    enabledAt = nowLocal()
    setSetting(db, DEBT_REVIEW_ENABLED_AT_SETTING, enabledAt)
  }
  let startDate = getSetting(db, DEBT_REVIEW_START_SETTING).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    // 首次取定后存下来：跟着数据漂的话，删掉最早那条流水就能让一批收款悄悄退出复核
    const row = db.prepare("SELECT MIN(date) AS first_date FROM account_entries WHERE entry_type = '欠款入账'")
      .get() as { first_date?: string | null } | undefined
    startDate = row?.first_date ? String(row.first_date) : enabledAt.slice(0, 10)
    setSetting(db, DEBT_REVIEW_START_SETTING, startDate)
  }
  let salesStartDate = getSetting(db, DEBT_REVIEW_SALES_START_SETTING).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(salesStartDate)) {
    // 同上，首次取定就存下来，不跟着数据漂
    const row = db.prepare("SELECT MIN(date) AS first_date FROM sales_orders WHERE status = 'POSTED'")
      .get() as { first_date?: string | null } | undefined
    salesStartDate = row?.first_date ? String(row.first_date) : enabledAt.slice(0, 10)
    setSetting(db, DEBT_REVIEW_SALES_START_SETTING, salesStartDate)
  }
  return { startDate, enabledAt, salesStartDate }
}

/** 改历史数据的起算日。只影响「功能上线前」的流水；上线后录入的不受它影响 */
export function setDebtReviewStartDate(db: AppDatabase, date: unknown) {
  const startDate = requireIsoDate(String(date ?? '').trim(), '复核起始日期')
  const before = getDebtReviewWindow(db)
  setSetting(db, DEBT_REVIEW_START_SETTING, startDate)
  writeLog(db, `修改账本复核起始日期：${before.startDate} → ${startDate}`, 'system')
  return getDebtReviewWindow(db)
}

/** 改进销存启用日期：流水日期在这之前的退货冲减不进复核 */
export function setDebtReviewSalesStartDate(db: AppDatabase, date: unknown) {
  const salesStartDate = requireIsoDate(String(date ?? '').trim(), '进销存启用日期')
  const before = getDebtReviewWindow(db)
  setSetting(db, DEBT_REVIEW_SALES_START_SETTING, salesStartDate)
  writeLog(db, `修改进销存启用日期（退货冲减复核）：${before.salesStartDate} → ${salesStartDate}`, 'system')
  return getDebtReviewWindow(db)
}

/** 减免原因：固定选项，选「其他」要写备注 */
export const DEBT_WRITE_OFF_REASONS = ['抹零', '优惠让利', '质量折让', '坏账核销', '其他'] as const
export type DebtWriteOffReason = typeof DEBT_WRITE_OFF_REASONS[number]

/**
 * 付款方式名字里带这些字的，多半是想把减免当收款记 —— 付款方式里不让再建，统一走「减免」。
 * 迁移（upgradeDebtWriteOffType）也按这份关键字认历史数据——两边必须一致，否则迁移漏转的老收款
 * 留着这种付款方式，再编辑时会被这里的校验拦住，连备注都改不了。
 */
export const WRITE_OFF_LIKE_METHOD_KEYWORDS = ['抹零', '优惠', '减免', '折让'] as const
export const WRITE_OFF_LIKE_METHOD_PATTERN = new RegExp(WRITE_OFF_LIKE_METHOD_KEYWORDS.join('|'))

/** Positive actual receipts, including historical ledger-only cash. SQL uses table alias t. */
export const DEBT_RECEIPT_CASH_SQL = `(
  t.type = 'PAYMENT' AND COALESCE(t.deleted_at, '') = '' AND t.amount_cents > 0
  AND t.deposit_id IS NULL AND COALESCE(t.deposit_order_no, '') = ''
  AND ${['定金', ...WRITE_OFF_LIKE_METHOD_KEYWORDS].map(word => `COALESCE(t.method, '') NOT LIKE '%${word}%'`).join(' AND ')}
  AND NOT (COALESCE(t.source_type, '') = '${ACCOUNT_ENTRY_DEBT_SOURCE}'
    AND (substr(COALESCE(t.source_key, ''), -8) = ':deposit' OR substr(COALESCE(t.source_key, ''), -9) = ':writeoff'))
)`

export function accountCashReceiptSql(alias: string) {
  return `${alias}.entry_type = '欠款入账' AND ${alias}.direction = 'INCOME' AND ${alias}.amount_cents > 0
    AND ${['定金', ...WRITE_OFF_LIKE_METHOD_KEYWORDS].map(word => `COALESCE(${alias}.payment_method, '') NOT LIKE '%${word}%'`).join(' AND ')}`
}

/** t and a are the ledger payment and its proposed or confirmed daily entry. */
export const RECEIPT_FINANCIAL_FIELDS_MATCH_SQL = `
  a.debt_ledger_id = t.ledger_id AND a.amount_cents = t.amount_cents AND a.date = t.date
  AND TRIM(COALESCE(a.payment_method, '')) = TRIM(COALESCE(t.method, ''))`
export const DEBT_RECEIPT_ACCOUNT_KEY_SQL = `CASE WHEN t.source_type = '${LINKED_DEBT_RECEIPT_SOURCE}'
  THEN t.source_key ELSE t.receipt_review_key END`
export const DEBT_RECEIPT_LINK_VALID_SQL = `COALESCE(t.source_type, '') = '${LINKED_DEBT_RECEIPT_SOURCE}'
  AND EXISTS (SELECT 1 FROM account_entries a WHERE a.sync_key = t.source_key AND ${accountCashReceiptSql('a')}
    AND ${RECEIPT_FINANCIAL_FIELDS_MATCH_SQL})`
export const DEBT_PAYMENT_ORPHANED_SQL = `${DEBT_RECEIPT_CASH_SQL} AND (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) <> ''
  AND NOT EXISTS (SELECT 1 FROM account_entries a WHERE a.sync_key = (${DEBT_RECEIPT_ACCOUNT_KEY_SQL})
    AND ${accountCashReceiptSql('a')} AND a.debt_ledger_id IS NOT NULL)`
export const ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL = `${accountCashReceiptSql('a')}
  AND a.debt_ledger_id IS NOT NULL AND a.sync_key <> ''
  AND NOT EXISTS (SELECT 1 FROM debt_transactions t
    WHERE t.source_type = '${LINKED_DEBT_RECEIPT_SOURCE}' AND t.source_key = a.sync_key AND ${DEBT_RECEIPT_CASH_SQL}
    AND ${RECEIPT_FINANCIAL_FIELDS_MATCH_SQL})`

export const DEBT_WRITE_OFF_THRESHOLD_SETTING = 'debt_write_off_review_threshold_cents'
/** 默认 ¥50：抹个尾数不用麻烦人，再大就要有人看过 */
export const DEFAULT_DEBT_WRITE_OFF_THRESHOLD_CENTS = 5000

/** 单笔减免超过这个金额（分）要复核；0 = 每笔都要复核 */
export function getDebtWriteOffThresholdCents(db: AppDatabase) {
  const raw = getSetting(db, DEBT_WRITE_OFF_THRESHOLD_SETTING).trim()
  const cents = Number(raw)
  return raw !== '' && Number.isInteger(cents) && cents >= 0 ? cents : DEFAULT_DEBT_WRITE_OFF_THRESHOLD_CENTS
}

export function getDebtWriteOffSettings(db: AppDatabase) {
  return {
    reviewThreshold: centsToMoney(getDebtWriteOffThresholdCents(db)),
    reasons: [...DEBT_WRITE_OFF_REASONS],
  }
}

export function setDebtWriteOffThreshold(db: AppDatabase, amount: unknown) {
  if (amount === null || amount === undefined || String(amount).trim() === '') {
    throw createValidationError('请填写减免审核金额')
  }
  const cents = moneyToCents(amount)
  if (cents < 0) throw createValidationError('减免审核金额不能为负数')
  const before = getDebtWriteOffThresholdCents(db)
  setSetting(db, DEBT_WRITE_OFF_THRESHOLD_SETTING, String(cents))
  writeLog(db, `修改减免审核金额：¥${centsToMoney(before)} → ¥${centsToMoney(cents)}`, 'system')
  return getDebtWriteOffSettings(db)
}

/** DEBT_TX_NEEDS_REVIEW_SQL 的四个参数，顺序固定 */
export function debtReviewParams(db: AppDatabase) {
  const { startDate, enabledAt, salesStartDate } = getDebtReviewWindow(db)
  return [startDate, enabledAt, salesStartDate, getDebtWriteOffThresholdCents(db)] as const
}

/**
 * 「这条流水要复核」的判定，表别名 t，带四个参数：debtReviewParams(db)。
 * 退货冲减对不上退货单、减免超过阈值；收款对不上每日流水的改走 DEBT_PAYMENT_MISSING_ACCOUNT_SQL。
 */
export const DEBT_TX_NEEDS_REVIEW_SQL = `(
  COALESCE(t.deleted_at, '') = ''
  AND t.reviewed_at = ''
  AND (t.date >= ? OR MAX(COALESCE(t.created_at, ''), COALESCE(t.amended_at, '')) >= ?)
  AND (
    (
      t.type = 'DEBT'
      AND t.amount_cents < 0
      AND t.date >= ?
      AND NOT EXISTS (
        SELECT 1 FROM sales_orders so
        WHERE so.order_no = t.order_no
          AND so.ledger_id = t.ledger_id
          AND so.doc_type = 'RETURN'
          AND so.status = 'POSTED'
          AND so.reversed_by_id = 0
          AND so.total_cents = -t.amount_cents
      )
    )
    OR (
      t.type = 'WRITE_OFF'
      AND t.amount_cents > ?
    )
  )
)`

/** DEBT_PAYMENT_MISSING_ACCOUNT_SQL 的两个参数，顺序固定 */
export function debtMissingAccountParams(db: AppDatabase) {
  const { startDate, enabledAt } = getDebtReviewWindow(db)
  return [startDate, enabledAt] as const
}

/**
 * 「账本记了收款，每日流水里找不到对应的欠款入账」，表别名 t，带两个参数：debtMissingAccountParams(db)。
 *
 * 对应关系由 source_key 明确绑定。未关联的历史收款需要确认补录。
 * 调用方按 t.reviewed_at 区分「待处理 / 已忽略」。
 * 口径的起算和复核一样（startDate / enabledAt），起算前的老收款本来就没有流水可对。
 */
export const DEBT_PAYMENT_MISSING_ACCOUNT_SQL = `(
  ${DEBT_RECEIPT_CASH_SQL}
  AND (t.receipt_review_key <> '' OR t.source_type = '${LINKED_DEBT_RECEIPT_SOURCE}'
    OR t.date >= ? OR MAX(COALESCE(t.created_at, ''), COALESCE(t.amended_at, '')) >= ?)
  AND NOT (${DEBT_RECEIPT_LINK_VALID_SQL})
)`

/**
 * 删除欠款、改小欠款要「复核地址账本」权限 —— 效果和补一笔假收款一样，却不会留下待复核的收款。
 * 没有操作人（测试、脚本的进程内直调）不拦：权限是 API 边界的事，路由一定会带上 user.id。
 */
function assertCanReduceDebt(db: AppDatabase, operatorId: number | undefined, action: string) {
  if (operatorId == null) return
  if (userHasPermission(db, operatorId, PERMISSION_KEYS.DEBT_REVIEW)) return
  throw createForbiddenError(`${action}需要「复核地址账本」权限，请找管理员处理`)
}

function assertCanChangePostedReceipt(db: AppDatabase, operatorId?: number) {
  if (operatorId == null || userHasPermission(db, operatorId, PERMISSION_KEYS.ACCOUNT_EDIT)) return
  throw createForbiddenError('更正、撤销或核对已登记的收款需要「编辑每日流水 / 定金」权限')
}

function assertDebtVersion(transaction: Record<string, unknown>, expected: unknown) {
  if (expected === undefined) return
  if (requirePositiveVersion(expected, '账本流水版本') !== Number(transaction.version)) {
    throw createConflictError('这笔账本流水已变更，请重新核对后提交', 'DEBT_TRANSACTION_CHANGED')
  }
}

function assertReceiptAccountVersion(entry: { version: number }, expected: unknown) {
  if (expected !== undefined && requirePositiveVersion(expected, '每日流水版本') !== entry.version) {
    throw createConflictError('对应的每日流水已变更，请重新核对后提交', 'DEBT_TRANSACTION_CHANGED')
  }
}

export const DEBT_LEDGER_TOTALS_SQL = `
  SELECT
    l.id,
    l.customer_id,
    l.address,
    l.recipient,
    l.recipient_phone,
    l.status,
    l.created_at,
    l.remark,
    c.name AS customer,
    c.status AS customer_status,
    c.type AS type,
    c.phone AS phone,
    c.is_walk_in AS is_walk_in,
    COALESCE(SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END), 0) AS total_cents,
    COUNT(t.id) AS tx_count,
    COALESCE(MAX(t.date), l.created_at) AS last_tx
  FROM debt_ledgers l
  JOIN debt_customers c ON c.id = l.customer_id
  LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
  GROUP BY l.id
`

export function getDebtCustomers(db: AppDatabase, options: { includeInactive?: boolean } = {}) {
  const includeInactive = options.includeInactive ? 1 : 0
  const rows = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id AND l.status = 'ACTIVE') AS active_ledgers,
      COALESCE((
        SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END)
        FROM debt_ledgers l
        LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
        WHERE l.customer_id = c.id
      ), 0) AS total_debt_cents,
      (
        SELECT MIN(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS debt_since,
      (
        SELECT MAX(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS last_debt_date
    FROM debt_customers c
    WHERE (? = 1 OR c.status = 'ACTIVE') AND c.is_walk_in = 0
    ORDER BY c.id DESC
  `).all(includeInactive) as Record<string, unknown>[]
  return rows.map(rowToDebtCustomer)
}

export function getDebtLedgers(db: AppDatabase) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE is_walk_in = 0 ORDER BY last_tx DESC, id DESC`).all() as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

/* ── 散客 ──────────────────────────────────────────────────────
 * 销售单必须挂地址账本，而「散客」（零散购买、现场结清）没必要各建档案。
 * 做法：系统内置一个「散客」客户 + 一个固定地址，所有散客单共用。它不进客户 / 地址账本列表，
 * 不能编辑、归档，也不能往它的账本里记欠款——散客现结，记欠款说明这个人该建档了。 */

export const WALK_IN_CUSTOMER_NAME = '散客'
export const WALK_IN_LEDGER_ADDRESS = '零售（散客）'

/** 取（没有就建）散客客户及其地址账本。幂等，首次开散客单时才真正落库 */
export function ensureWalkInCustomer(db: AppDatabase): { customerId: number; ledgerId: number } {
  const run = db.transaction(() => {
    const today = nowLocal().slice(0, 10)
    let customer = db.prepare('SELECT id FROM debt_customers WHERE is_walk_in = 1 ORDER BY id LIMIT 1')
      .get() as { id: number } | undefined
    if (!customer) {
      const result = db.prepare(`
        INSERT INTO debt_customers (type, name, phone, remark, price_tier, is_walk_in, created_at)
        VALUES ('INDIVIDUAL', ?, '', '系统内置：零散现结客户共用，不建档、不记欠款', '', 1, ?)
      `).run(WALK_IN_CUSTOMER_NAME, today)
      customer = { id: Number(result.lastInsertRowid) }
    }
    let ledger = db.prepare('SELECT id FROM debt_ledgers WHERE customer_id = ? ORDER BY id LIMIT 1')
      .get(customer.id) as { id: number } | undefined
    if (!ledger) {
      const result = db.prepare(`
        INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
        VALUES (?, ?, '', '', 'ACTIVE', ?, '')
      `).run(customer.id, WALK_IN_LEDGER_ADDRESS, today)
      ledger = { id: Number(result.lastInsertRowid) }
    }
    return { customerId: customer.id, ledgerId: ledger.id }
  })
  return run()
}

export function isWalkInCustomerId(db: AppDatabase, customerId: number) {
  return !!db.prepare('SELECT 1 FROM debt_customers WHERE id = ? AND is_walk_in = 1').get(customerId)
}

export function isWalkInLedgerId(db: AppDatabase, ledgerId: number) {
  return !!db.prepare(`
    SELECT 1 FROM debt_ledgers l JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ? AND c.is_walk_in = 1
  `).get(ledgerId)
}

function assertNotWalkInCustomer(db: AppDatabase, customerId: number) {
  if (isWalkInCustomerId(db, customerId)) throw createValidationError('「散客」是系统内置档案，不能修改')
}

function assertNotWalkInLedger(db: AppDatabase, ledgerId: number) {
  if (isWalkInLedgerId(db, ledgerId)) {
    throw createValidationError('「散客」现场结清，不记欠款。常来的客户请先建档，再用他的地址账本开单')
  }
}

export function getDebtLedgersByCustomer(db: AppDatabase, customerId: number) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE customer_id = ? ORDER BY last_tx DESC, id DESC`)
    .all(customerId) as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

export function getDebtLedgerTransactions(db: AppDatabase, ledgerId: number) {
  return (db.prepare(`
    SELECT t.*, d.version AS deposit_version, ${DEBT_DEPOSIT_BALANCE_SELECT}, ${DEBT_LINKED_SALES_SELECT},
      CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review,
      CASE WHEN t.reviewed_at = '' AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL} THEN 1 ELSE 0 END AS missing_account_entry
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
    ${DEBT_LINKED_SALES_JOIN}
    WHERE t.ledger_id = ? AND COALESCE(t.deleted_at, '') = ''
    ORDER BY t.date DESC, t.id DESC
  `).all(...debtReviewParams(db), ...debtMissingAccountParams(db), ledgerId) as Record<string, unknown>[]).map(rowToDebtTx)
}

export function getDebtSalesOrders(db: AppDatabase, query: unknown = '') {
  const rawQuery = String(query ?? '').trim()
  const like = `%${rawQuery}%`
  const params = rawQuery ? [like, like, like, like] : []
  const whereSearch = rawQuery
    ? 'AND (t.order_no LIKE ? OR c.name LIKE ? OR l.address LIKE ? OR t.remark LIKE ?)'
    : ''
  return (db.prepare(`
    SELECT
      t.id AS tx_id,
      t.ledger_id,
      l.customer_id,
      c.name AS customer,
      l.address,
      t.order_no,
      t.date AS order_date,
      t.amount_cents,
      t.remark
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.type = 'DEBT'
      AND COALESCE(t.deleted_at, '') = ''
      AND t.order_no IS NOT NULL
      AND t.order_no NOT LIKE '[%'
      AND (
        t.order_no LIKE 'XSCKD-%'
        OR t.order_no LIKE 'XSTHD-%'
        OR t.order_no LIKE 'CKD-%'
        OR t.order_no LIKE 'THD-%'
      )
      ${whereSearch}
    ORDER BY t.date DESC, t.id DESC
    LIMIT 300
  `).all(...params) as Record<string, unknown>[]).map(row => ({
    id: Number(row.tx_id),
    txId: Number(row.tx_id),
    ledgerId: Number(row.ledger_id ?? 0),
    customerId: Number(row.customer_id ?? 0),
    customer: String(row.customer ?? ''),
    address: String(row.address ?? ''),
    orderNo: String(row.order_no ?? ''),
    orderDate: String(row.order_date ?? ''),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    remark: String(row.remark ?? ''),
  }))
}

export interface DebtCustomerRank {
  customerId: number
  customer: string
  phone?: string
  ledgerCount: number
  debtAmount: number
  percent: number
  isEmpty?: boolean
}

export interface DebtDashboardStats {
  totalReceivable: number
  monthDebt: number
  monthDebtCount: number
  monthPayment: number
  monthPaymentCount: number
  monthAccountReceipt: number
  monthAccountReceiptCount: number
  /** 本月减免（抹零 / 优惠 / 折让），不算回款 */
  monthWriteOff: number
  monthWriteOffCount: number
  topCustomers: DebtCustomerRank[]
}

export function getDebtDashboardStats(db: AppDatabase, month?: string): DebtDashboardStats {
  const currentMonth = (month && month.trim()) ? month.trim().slice(0, 7) : nowLocal().slice(0, 7)
  const monthLike = `${currentMonth}%`

  const txRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE 0 END), 0) AS month_debt_cents,
      COUNT(CASE WHEN type = 'DEBT' THEN 1 END) AS month_debt_count,
      COALESCE(SUM(CASE WHEN type = 'PAYMENT' THEN amount_cents ELSE 0 END), 0) AS month_payment_cents,
      COUNT(CASE WHEN type = 'PAYMENT' THEN 1 END) AS month_payment_count,
      COALESCE(SUM(CASE WHEN type = 'WRITE_OFF' THEN amount_cents ELSE 0 END), 0) AS month_write_off_cents,
      COUNT(CASE WHEN type = 'WRITE_OFF' THEN 1 END) AS month_write_off_count
    FROM debt_transactions
    WHERE (substr(date, 1, 7) = ? OR date LIKE ?) AND COALESCE(deleted_at, '') = ''
  `).get(currentMonth, monthLike) as {
    month_debt_cents: number
    month_debt_count: number
    month_payment_cents: number
    month_payment_count: number
    month_write_off_cents: number
    month_write_off_count: number
  } | undefined
  const accountReceipt = db.prepare(`
    SELECT COALESCE(SUM(amount_cents), 0) AS cents, COUNT(*) AS count
    FROM account_entries
    WHERE entry_type = '欠款入账' AND direction = 'INCOME' AND amount_cents > 0
      AND substr(date, 1, 7) = ?
  `).get(currentMonth) as { cents: number; count: number }

  const ledgerRows = db.prepare(`
    SELECT
      customer_id,
      customer,
      phone,
      total_cents,
      status
    FROM (${DEBT_LEDGER_TOTALS_SQL})
    WHERE UPPER(COALESCE(status, 'ACTIVE')) <> 'ARCHIVED'
  `).all() as {
    customer_id: number
    customer: string
    phone: string
    total_cents: number
    status: string
  }[]

  let totalDebtCents = 0
  const customerMap = new Map<number, { customerId: number; customer: string; phone?: string; debtCents: number; ledgerCount: number }>()

  for (const row of ledgerRows) {
    const cents = Number(row.total_cents || 0)
    if (cents > 0) {
      totalDebtCents += cents
      const cid = Number(row.customer_id)
      const existing = customerMap.get(cid) || {
        customerId: cid,
        customer: String(row.customer || '未知客户'),
        phone: row.phone ? String(row.phone) : undefined,
        debtCents: 0,
        ledgerCount: 0,
      }
      existing.debtCents += cents
      existing.ledgerCount += 1
      customerMap.set(cid, existing)
    }
  }

  const sortedCustomers = Array.from(customerMap.values()).sort((a, b) => b.debtCents - a.debtCents)
  const maxCustomerDebt = sortedCustomers[0]?.debtCents || 0

  const topCustomers: DebtCustomerRank[] = sortedCustomers.slice(0, 3).map(c => ({
    customerId: c.customerId,
    customer: c.customer,
    phone: c.phone,
    ledgerCount: c.ledgerCount,
    debtAmount: centsToMoney(c.debtCents),
    percent: maxCustomerDebt > 0 ? Math.max(12, Math.round((c.debtCents / maxCustomerDebt) * 100)) : 0,
    isEmpty: false,
  }))

  while (topCustomers.length < 3) {
    topCustomers.push({
      customerId: 0,
      customer: topCustomers.length === 0 ? '暂无欠款客户' : '—',
      ledgerCount: 0,
      debtAmount: 0,
      percent: 0,
      isEmpty: true,
    })
  }

  return {
    totalReceivable: centsToMoney(totalDebtCents),
    monthDebt: centsToMoney(txRow?.month_debt_cents ?? 0),
    monthDebtCount: txRow?.month_debt_count ?? 0,
    monthPayment: centsToMoney(txRow?.month_payment_cents ?? 0),
    monthPaymentCount: txRow?.month_payment_count ?? 0,
    monthAccountReceipt: centsToMoney(accountReceipt.cents),
    monthAccountReceiptCount: accountReceipt.count,
    monthWriteOff: centsToMoney(txRow?.month_write_off_cents ?? 0),
    monthWriteOffCount: txRow?.month_write_off_count ?? 0,
    topCustomers,
  }
}

export function debtOrderNoExists(db: AppDatabase, orderNo: unknown, excludeTxId?: number | string) {
  const value = String(orderNo ?? '').trim()
  if (!isSalesOrderNo(value)) return false
  const excludeId = excludeTxId == null || excludeTxId === '' ? null : Number(excludeTxId)
  const row = excludeId
    ? db.prepare("SELECT id FROM debt_transactions WHERE order_no = ? AND id <> ? AND COALESCE(deleted_at, '') = '' LIMIT 1").get(value, excludeId)
    : db.prepare("SELECT id FROM debt_transactions WHERE order_no = ? AND COALESCE(deleted_at, '') = '' LIMIT 1").get(value)
  return !!row
}

/**
 * 同一个电话只能对应一个客户档案：重复建档会把同一个人的欠款拆在几个档案里，
 * 以后查欠款总额、做对账都对不上。报错带上已有客户，界面据此引导「给他新增送货地址」。
 * 只比客户电话，不比收货电话（收货电话是地址上的，同一个工地换人收货很常见）。
 */
function assertCustomerPhoneUnique(db: AppDatabase, phone: string, excludeCustomerId = 0) {
  if (!phone) return
  const row = db.prepare(`
    SELECT id, name FROM debt_customers
    WHERE TRIM(phone) = ? AND id <> ? AND is_walk_in = 0
    ORDER BY id LIMIT 1
  `).get(phone, excludeCustomerId) as { id: number; name: string } | undefined
  if (row) {
    throw createConflictError(
      `电话 ${phone} 已属于客户「${row.name}」，请直接给他新增送货地址，不要重复建档`,
      'CUSTOMER_PHONE_DUPLICATE',
      { customerId: row.id, customerName: row.name, phone },
    )
  }
}

/** 同一个客户名下不能有两个一样的送货地址（归档的也算，恢复比重建省事） */
function assertLedgerAddressUnique(db: AppDatabase, customerId: number, address: string, excludeLedgerId = 0) {
  const row = db.prepare(`
    SELECT id FROM debt_ledgers
    WHERE customer_id = ? AND TRIM(address) = ? AND id <> ?
    LIMIT 1
  `).get(customerId, address, excludeLedgerId)
  if (row) {
    throw createConflictError('该客户名下已有相同地址的账本，请更换或补充区分后缀', 'LEDGER_ADDRESS_DUPLICATE')
  }
}

const CUSTOMER_TYPES = ['COMPANY', 'INDIVIDUAL', 'RETAIL']

/**
 * 一次建档：客户 + 首个送货地址，一个事务（不留「有客户没地址」的半截档案）。
 * 电话必填且不能与已有客户重复。没传 address 就只建客户（详细建档页允许先建客户再慢慢加地址）。
 * 类型缺省「个人」；零售客户 = 短期不会结清欠款的客户，要显式选。
 */
export function createDebtCustomerWithLedger(db: AppDatabase, data: DebtCustomerProfileInput) {
  const create = db.transaction((input: DebtCustomerProfileInput) => {
    const clean = normalizeDebtCustomerInput(input)
    if (!clean.phone) throw createValidationError('请填写客户电话（用来避免同一个客户重复建档）')
    if (!CUSTOMER_TYPES.includes(clean.type)) throw createValidationError(`未知的客户类型：${clean.type}`)
    const address = String(input.address ?? '').trim()
    const customer = createDebtCustomer(db, { ...input, type: clean.type })
    const ledger = address
      ? createDebtLedger(db, {
        customerId: customer.id,
        address,
        recipient: input.recipient,
        recipientPhone: input.recipientPhone,
        remark: input.ledgerRemark,
      })
      : null
    return { customer: ledger ? getDebtCustomer(db, customer.id) : customer, ledger }
  })
  return create(data)
}

export function createDebtCustomer(db: AppDatabase, data: DebtCustomerInput) {
  const clean = normalizeDebtCustomerInput(data)
  assertCustomerPhoneUnique(db, clean.phone)
  const priceTier = clean.priceTier ?? ''
  assertPriceTierExists(db, priceTier)
  const result = db.prepare(`
    INSERT INTO debt_customers (type, name, phone, remark, price_tier, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(clean.type, clean.name, clean.phone, clean.remark, priceTier, nowLocal().slice(0, 10))
  writeLog(db, `新增欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, Number(result.lastInsertRowid))
}

export function updateDebtCustomer(db: AppDatabase, id: number, data: DebtCustomerInput) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id)
  if (!before) throw createValidationError('客户不存在')
  assertNotWalkInCustomer(db, id)
  const clean = normalizeDebtCustomerInput(data)
  // 只在电话真的改了时查重：存量里可能已有重复的老档案，不能让人改个备注都被拦
  if (clean.phone !== String((before as { phone?: string }).phone ?? '').trim()) {
    assertCustomerPhoneUnique(db, clean.phone, id)
  }
  // 没传 priceTier 就保留原值——别的编辑入口不传这个字段，抹掉就是数据损失。
  // 校验只对「这次真的传了的值」做：老值可能指向一个后来被停用的档位，
  // 拿它去校验会让改个手机号都失败。
  const priceTier = clean.priceTier
    ?? String((before as { price_tier?: string }).price_tier ?? '')
  if (clean.priceTier !== undefined) assertPriceTierExists(db, clean.priceTier)
  db.prepare(`
    UPDATE debt_customers
    SET type = ?, name = ?, phone = ?, remark = ?, price_tier = ?
    WHERE id = ?
  `).run(clean.type, clean.name, clean.phone, clean.remark, priceTier, id)
  writeLog(db, `更新欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function setDebtCustomerActive(db: AppDatabase, id: number, active: boolean) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id) as { name: string } | undefined
  if (!before) throw createValidationError('客户不存在')
  assertNotWalkInCustomer(db, id)
  const status = active ? 'ACTIVE' : 'INACTIVE'
  db.prepare('UPDATE debt_customers SET status = ? WHERE id = ?').run(status, id)
  writeLog(db, `${active ? '恢复活跃客户' : '设为不活跃客户'}：<strong>${escapeHtml(before.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function createDebtLedger(db: AppDatabase, data: DebtLedgerInput) {
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw createValidationError('客户不存在')
  assertNotWalkInCustomer(db, clean.customerId)
  assertLedgerAddressUnique(db, clean.customerId, clean.address)
  const result = db.prepare(`
    INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, nowLocal().slice(0, 10), clean.remark)
  writeLog(db, `新增欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, Number(result.lastInsertRowid))
}

export function updateDebtLedger(db: AppDatabase, id: number, data: DebtLedgerInput) {
  const before = db.prepare('SELECT * FROM debt_ledgers WHERE id = ?').get(id)
  if (!before) throw createValidationError('账本不存在')
  assertNotWalkInLedger(db, id)
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw createValidationError('客户不存在')
  assertNotWalkInCustomer(db, clean.customerId)
  const beforeLedger = before as { customer_id?: number; address?: string }
  if (clean.customerId !== Number(beforeLedger.customer_id) || clean.address !== String(beforeLedger.address ?? '').trim()) {
    assertLedgerAddressUnique(db, clean.customerId, clean.address, id)
  }
  db.prepare(`
    UPDATE debt_ledgers
    SET customer_id = ?, address = ?, recipient = ?, recipient_phone = ?, remark = ?
    WHERE id = ?
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, clean.remark, id)
  writeLog(db, `更新欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, id)
}

/**
 * operatorId：流水单号对得上销售单时记进单据履历（sales_order_events），谁记的欠款。
 *
 * 收款带 writeOff（2026-10-23，记收款时把没收齐的部分一并减免）：同一事务里先记收款、再记一条减免，
 * 日期和备注跟收款一样；任何一条失败两条都不存。减免不能超过收款后账本还欠的数。
 * 返回收款那条，减免那条挂在 writeOff 上。
 */
export type CreatedDebtTransaction = ReturnType<typeof rowToDebtTx> & { writeOff?: ReturnType<typeof rowToDebtTx> }

export function createDebtTransaction(db: AppDatabase, data: DebtTransactionInput, operatorId?: number): CreatedDebtTransaction {
  if (data.writeOff == null) return createSingleDebtTransaction(db, data, operatorId)
  const raw = data.writeOff as { amount?: unknown; reason?: unknown }
  const createBoth = db.transaction(() => {
    if (String(data.type ?? '').trim() !== 'PAYMENT') throw createValidationError('只有收款能一并减免')
    const payment = createSingleDebtTransaction(db, { ...data, writeOff: undefined }, operatorId)
    const writeOff = createSingleDebtTransaction(db, {
      ledgerId: payment.ledgerId,
      type: 'WRITE_OFF',
      amount: raw.amount,
      date: payment.date,
      writeOffReason: raw.reason,
      remark: data.remark,
    }, operatorId, { linkedPaymentId: Number(payment.id) })
    return { ...payment, writeOff }
  })
  return createBoth()
}

/** 账本当前还欠多少（分）：欠款加、收款和减免减 */
function getDebtLedgerBalanceCents(db: AppDatabase, ledgerId: number, excludeTxId: number) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS cents
    FROM debt_transactions
    WHERE ledger_id = ? AND id <> ? AND COALESCE(deleted_at, '') = ''
  `).get(ledgerId, excludeTxId) as { cents: number }
  return Number(row.cents)
}

function getLedgerWriteOffExcessCents(db: AppDatabase, ledgerId: number) {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'WRITE_OFF' THEN amount_cents ELSE 0 END), 0) AS write_off_cents,
      COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents WHEN type = 'PAYMENT' THEN -amount_cents ELSE 0 END), 0) AS non_write_off_cents
    FROM debt_transactions
    WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
  `).get(ledgerId) as { write_off_cents: number; non_write_off_cents: number }
  const writeOffCents = Number(row.write_off_cents ?? 0)
  const owedBeforeWriteOff = Math.max(0, Number(row.non_write_off_cents ?? 0))
  return {
    writeOffCents,
    excessCents: Math.max(0, writeOffCents - owedBeforeWriteOff),
  }
}

function assertLedgerWriteOffsNotExceeded(db: AppDatabase, ledgerId: number, beforeExcessCents: number) {
  const after = getLedgerWriteOffExcessCents(db, ledgerId)
  if (after.writeOffCents > 0 && after.excessCents > beforeExcessCents) {
    throw createValidationError(
      `该账本存在 ¥${centsToMoney(after.writeOffCents).toFixed(2)} 减免，更正后减免会超出欠款余额 ¥${centsToMoney(after.excessCents).toFixed(2)}，请先调整或删除对应减免`,
    )
  }
}

function hasActiveLinkedWriteOff(db: AppDatabase, paymentTxId: number) {
  return Boolean(db.prepare(`
    SELECT 1 FROM debt_transactions
    WHERE linked_payment_id = ? AND COALESCE(deleted_at, '') = ''
    LIMIT 1
  `).get(paymentTxId))
}

function assertWriteOffWithinBalance(db: AppDatabase, ledgerId: number, amountCents: number, excludeTxId = 0) {
  const owedCents = Math.max(0, getDebtLedgerBalanceCents(db, ledgerId, excludeTxId))
  if (amountCents > owedCents) {
    throw createValidationError(`减免不能超过账本还欠的 ¥${centsToMoney(owedCents).toFixed(2)}`)
  }
}

export interface DebtSalesOrderLookup {
  found: boolean
  eligible: boolean
  reason?: string
  order?: {
    id: number
    orderNo: string
    docType: 'OUT' | 'RETURN' | 'REVERSAL'
    date: string
    ledgerId: number
    address: string
    customerName: string
    status: string
    reversedById: number
    totalAmount: number
    expectedDebtAmount: number
    alreadyPaid: boolean
    alreadyRecorded: boolean
  }
}

export function lookupSalesOrderForDebt(
  db: AppDatabase,
  params: { orderNo?: unknown; ledgerId?: unknown; excludeTxId?: unknown },
): DebtSalesOrderLookup {
  const orderNo = String(params.orderNo ?? '').trim()
  if (!isSalesOrderNo(orderNo)) {
    return { found: false, eligible: false, reason: '请填写有效的销售单号' }
  }
  const row = db.prepare(`
    SELECT o.id, o.order_no, o.doc_type, o.date, o.ledger_id, o.address, o.customer_name,
           o.status, o.reversed_by_id, o.total_cents, o.payment_method, o.paid_cents
    FROM sales_orders o
    WHERE o.order_no = ?
  `).get(orderNo) as {
    id: number
    order_no: string
    doc_type: string
    date: string
    ledger_id: number
    address: string
    customer_name: string
    status: string
    reversed_by_id: number
    total_cents: number
    payment_method: string | null
    paid_cents: number
  } | undefined
  if (!row) {
    return { found: false, eligible: false, reason: `销售单 ${orderNo} 不存在，请核对单号或先在销售业务中开单过账` }
  }
  const docType = (row.doc_type === 'RETURN' || row.doc_type === 'REVERSAL' ? row.doc_type : 'OUT') as 'OUT' | 'RETURN' | 'REVERSAL'
  const totalCents = Number(row.total_cents ?? 0)
  const expectedDebtCents = docType === 'RETURN' ? -totalCents : totalCents
  const alreadyPaid = Boolean(String(row.payment_method ?? '').trim() || Number(row.paid_cents ?? 0) > 0)
  const excludeTxId = params.excludeTxId == null || params.excludeTxId === '' ? undefined : String(params.excludeTxId)
  const alreadyRecorded = debtOrderNoExists(db, orderNo, excludeTxId)
  const requestedLedgerId = readPositiveNumber(params.ledgerId)
  const reversedById = Number(row.reversed_by_id ?? 0)

  let reason: string | undefined
  if (docType === 'REVERSAL') {
    reason = '红冲单不能直接记入欠款账本'
  } else if (row.status !== 'POSTED') {
    reason = docType === 'RETURN' ? '只有已过账的退货单才能冲减欠款' : '只有已过账的销售单才能记欠款'
  } else if (reversedById > 0) {
    reason = docType === 'RETURN' ? '这张退货单已被红冲，不能再冲减欠款' : '这张销售单已被红冲，不能再记欠款'
  } else if (requestedLedgerId && Number(row.ledger_id) !== requestedLedgerId) {
    reason = `该单据属于「${row.address || '其他地址'}」，与当前账本不一致`
  } else if (alreadyPaid) {
    reason = docType === 'RETURN' ? '这张退货单已经登记退款，不能再冲减欠款' : '这张销售单已经登记付款，不能再记欠款'
  } else if (alreadyRecorded) {
    reason = `销售单号 ${orderNo} 已经录入过，不能重复记欠款`
  }

  return {
    found: true,
    eligible: !reason,
    ...(reason ? { reason } : {}),
    order: {
      id: Number(row.id),
      orderNo: String(row.order_no),
      docType,
      date: String(row.date ?? ''),
      ledgerId: Number(row.ledger_id),
      address: String(row.address ?? ''),
      customerName: String(row.customer_name ?? ''),
      status: String(row.status ?? ''),
      reversedById,
      totalAmount: centsToMoney(totalCents),
      expectedDebtAmount: centsToMoney(expectedDebtCents),
      alreadyPaid,
      alreadyRecorded,
    },
  }
}

function assertUnpaidSalesOrderForDebt(db: AppDatabase, transaction: NormalizedDebtTransaction) {
  if (transaction.type !== 'DEBT' || !isSalesOrderNo(transaction.orderNo)) return
  const orderNo = String(transaction.orderNo ?? '').trim()
  const order = db.prepare(`
    SELECT ledger_id, doc_type, status, reversed_by_id, total_cents, payment_method, paid_cents
    FROM sales_orders
    WHERE order_no = ?
  `).get(orderNo) as {
    ledger_id: number
    doc_type: string
    status: string
    reversed_by_id: number
    total_cents: number
    payment_method: string | null
    paid_cents: number
  } | undefined
  if (!order) {
    throw createValidationError(`销售单 ${orderNo} 不存在，请核对单号或先在销售业务中开单过账`)
  }
  if (order.doc_type === 'REVERSAL') {
    throw createValidationError('红冲单不能直接记入欠款账本')
  }
  if (transaction.amountCents === 0) {
    throw createValidationError('欠款金额不能为 0')
  }
  const expectedCents = Number(order.total_cents ?? 0)
  if (transaction.amountCents > 0) {
    if (order.doc_type !== 'OUT') {
      throw createValidationError(`单号 ${orderNo} 是销售退货单，冲减欠款请填写负数金额`)
    }
    if (order.ledger_id !== transaction.ledgerId) throw createValidationError('销售单的欠款地址与当前账本不一致')
    if (order.status !== 'POSTED') throw createValidationError('只有已过账的销售单才能记欠款')
    if (Number(order.reversed_by_id ?? 0) > 0) throw createValidationError('这张销售单已被红冲，不能再记欠款')
    if (order.payment_method?.trim() || order.paid_cents > 0) {
      throw createValidationError('这张销售单已经登记付款，不能再记欠款')
    }
    if (transaction.amountCents !== expectedCents) {
      throw createValidationError(`欠款金额与销售单金额 ¥${centsToMoney(expectedCents).toFixed(2)} 不一致!`)
    }
    return
  }
  if (order.doc_type !== 'RETURN') {
    throw createValidationError(`单号 ${orderNo} 是销售出库单，不能记为负数冲减`)
  }
  if (order.ledger_id !== transaction.ledgerId) throw createValidationError('退货单的欠款地址与当前账本不一致')
  if (order.status !== 'POSTED') throw createValidationError('只有已过账的退货单才能冲减欠款')
  if (Number(order.reversed_by_id ?? 0) > 0) throw createValidationError('这张退货单已被红冲，不能再冲减欠款')
  if (order.payment_method?.trim() || order.paid_cents > 0) {
    throw createValidationError('这张退货单已经登记退款，不能再冲减欠款')
  }
  if (-transaction.amountCents !== expectedCents) {
    throw createValidationError(`退货冲减金额与退货单金额 ¥${centsToMoney(expectedCents).toFixed(2)} 不一致!`)
  }
}

function createSingleDebtTransaction(
  db: AppDatabase,
  data: DebtTransactionInput,
  operatorId?: number,
  options: { linkedPaymentId?: number } = {},
) {
  const createTx = db.transaction((input: DebtTransactionInput) => {
    const clean = normalizeDebtTransactionInput(input)
    const ledger = readTransactionLedger(db, clean.ledgerId)
    if (!ledger) throw createValidationError('账本不存在')
    if (ledger.status === 'ARCHIVED' && clean.sourceType !== ACCOUNT_PAYMENT_REMINDER_SOURCE) {
      throw createValidationError('已归档账本不可记账')
    }
    assertNotWalkInLedger(db, clean.ledgerId)
    if (clean.type === 'WRITE_OFF') assertWriteOffWithinBalance(db, clean.ledgerId, clean.amountCents)
    if (clean.type === 'DEBT') {
      assertUniqueDebtOrderNo(db, clean.orderNo)
      assertUnpaidSalesOrderForDebt(db, clean)
    }
    const reminderSource = clean.sourceType === ACCOUNT_PAYMENT_REMINDER_SOURCE
      ? assertAccountPaymentReminderSource(db, clean)
      : null
    if (reminderSource) {
      assertCanChangePostedReceipt(db, operatorId)
      assertReceiptAccountVersion(reminderSource, input.expectedAccountVersion)
      clean.date = reminderSource.date
      clean.method = reminderSource.payment_method || null
      clean.remark = reminderSource.remark
    }
    claimDepositForDebtTransaction(db, clean)
    if (reminderSource && db.prepare(`
      SELECT 1 FROM debt_transactions WHERE receipt_review_key = ? AND deleted_at = ''
    `).get(clean.sourceKey)) {
      throw createConflictError('该资金流水有历史收款需要核对，请先处理已有收款', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    }
    const result = db.prepare(`
      INSERT INTO debt_transactions
        (ledger_id, type, amount_cents, date, order_no, method, deposit_order_no, deposit_id, remark, write_off_reason, linked_payment_id, balance_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      clean.ledgerId,
      clean.type,
      clean.amountCents,
      clean.date,
      clean.orderNo,
      clean.method,
      clean.depositOrderNo,
      clean.depositId,
      clean.remark,
      clean.writeOffReason,
      options.linkedPaymentId ?? null,
      nowLocal(),
    )
    const txId = Number(result.lastInsertRowid)
    if (reminderSource) {
      bindDebtReceipt(db, txId, clean.sourceKey!)
    } else if (isCashDebtReceipt(clean)) {
      const syncKey = `debt-receipt-${randomUUID()}`
      writeDebtReceiptAccountRow(db, syncKey, clean)
      bindDebtReceipt(db, txId, syncKey, false)
    }
    recomputeReceiptLedger(db, clean.ledgerId)
    recordSalesDebtEvent(db, 'DEBT_ADD', {
      id: Number(result.lastInsertRowid), orderNo: clean.orderNo, ledgerId: clean.ledgerId, amountCents: clean.amountCents,
    }, operatorId)
    const row = getDebtTransactionRow(db, txId)
    const details = [
      ledgerLogLabel(ledger),
      describeLedgerRow(row),
      row.linked_payment_id && `关联收款 ID ${row.linked_payment_id}`,
      row.source_key && `${reminderSource ? '已关联' : '已同步至'}每日流水：${row.source_key}`,
      ledgerBalanceChange(getDebtLedgerBalanceCents(db, clean.ledgerId, txId), getDebtLedgerBalanceCents(db, clean.ledgerId, 0)),
    ].filter(Boolean).join(' · ')
    writeLog(db, `新增欠款流水：${escapeHtml(details)}`, 'other')
    return rowToDebtTx(row)
  })
  return createTx(data)
}

export function updateDebtTransaction(db: AppDatabase, txId: number | string, data: DebtTransactionInput, operatorId?: number) {
  const updateTx = db.transaction((rawTxId: number | string, input: DebtTransactionInput) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown> | undefined
    if (!before) throw createConflictError('这笔账本流水已删除或移走，请刷新后重试', 'DEBT_TRANSACTION_CHANGED')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw createValidationError('该收款由资金流水自动同步，请在资金流水中修改')
    }
    const linkedReceipt = before.source_type === LINKED_DEBT_RECEIPT_SOURCE
    if (linkedReceipt || before.receipt_review_key) assertCanChangePostedReceipt(db, operatorId)
    assertDebtVersion(before, input.expectedVersion)
    const clean = normalizeDebtTransactionInput({
      ...input,
      sourceType: input.sourceType,
      sourceKey: input.sourceKey,
    })
    if (linkedReceipt && clean.type === 'PAYMENT' && !isCashDebtReceipt(clean)) {
      throw createValidationError('已同步的实际收款不能改为定金抵扣')
    }
    const beforeType = String(before.type ?? '')
    const beforeAmountCents = Number(before.amount_cents ?? 0)
    const beforeLedgerId = Number(before.ledger_id)
    const beforeLedger = readTransactionLedger(db, beforeLedgerId)
    if (!beforeLedger) throw createValidationError('原账本不存在')
    if (beforeLedger.status === 'ARCHIVED') throw createValidationError('已归档账本不可编辑')
    const moved = beforeLedgerId !== clean.ledgerId
    const ledger = moved ? readTransactionLedger(db, clean.ledgerId) : beforeLedger
    if (!ledger) throw createValidationError('账本不存在')
    if (ledger.status === 'ARCHIVED') throw createValidationError('已归档账本不可编辑')
    const oldBalance = getDebtLedgerBalanceCents(db, beforeLedgerId, 0)
    const targetBalance = moved ? getDebtLedgerBalanceCents(db, clean.ledgerId, 0) : oldBalance
    if (clean.type === 'DEBT') {
      assertUniqueDebtOrderNo(db, clean.orderNo, id)
      if (before.type !== clean.type || before.order_no !== clean.orderNo
        || beforeLedgerId !== clean.ledgerId || beforeAmountCents !== clean.amountCents) {
        assertUnpaidSalesOrderForDebt(db, clean)
      }
    }
    if (clean.sourceType) {
      throw createValidationError('普通账本流水不能伪造资金流水待办来源')
    }
    if (before.receipt_review_key) {
      throw createConflictError('请先在收款待办中核对这条历史关联', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    }
    if (beforeType === 'PAYMENT' && (clean.type !== 'PAYMENT' || beforeLedgerId !== clean.ledgerId) && hasActiveLinkedWriteOff(db, id)) {
      throw createValidationError('这笔收款关联了附带减免，请先删除或处理减免后再更改类型或地址')
    }
    const previousDepositId = readPositiveInteger(before.deposit_id) ?? null
    if (previousDepositId && !clean.depositId) {
      throw createValidationError('定金抵扣流水只能更换定金，不能取消定金抵扣')
    }
    if (previousDepositId === clean.depositId && previousDepositId) {
      const previousMethod = before.method == null ? null : String(before.method)
      if (previousMethod !== clean.method) {
        throw createValidationError('定金抵扣流水的支付方式不可修改')
      }
    }
    if (previousDepositId !== clean.depositId) {
      if (previousDepositId) releaseDepositFromDebtTransaction(db, previousDepositId, id)
      claimDepositForDebtTransaction(db, clean)
    } else if (previousDepositId) {
      claimDepositForDebtTransaction(db, clean, id)
    }
    const changedBalance = beforeType !== clean.type || beforeAmountCents !== clean.amountCents || beforeLedgerId !== clean.ledgerId
    const beforeWriteOffExcess = changedBalance ? getLedgerWriteOffExcessCents(db, beforeLedgerId).excessCents : 0
    const targetWriteOffExcess = changedBalance && beforeLedgerId !== clean.ledgerId
      ? getLedgerWriteOffExcessCents(db, clean.ledgerId).excessCents : 0
    if (clean.type === 'WRITE_OFF' && changedBalance) {
      assertWriteOffWithinBalance(db, clean.ledgerId, clean.amountCents, id)
    }
    if (beforeType === 'DEBT') {
      // 挪到别的地址 = 原地址的欠款整笔没了；改类型、改金额按改后对欠款的影响比
      const afterEffect = clean.type === 'DEBT' ? clean.amountCents : -clean.amountCents
      const reduced = beforeLedgerId !== clean.ledgerId ? beforeAmountCents > 0 : afterEffect < beforeAmountCents
      if (reduced) assertCanReduceDebt(db, operatorId, '改小欠款')
    }
    let receiptAccountSyncKey: string | undefined
    const receiptPreviousDate = linkedReceipt ? String(before.date) : undefined
    const beforeWasCashReceipt = beforeType === 'PAYMENT'
      && !previousDepositId
      && !String(before.deposit_order_no ?? '').trim()
      && isReceiptMethod(before.method)
    if (linkedReceipt) {
      receiptAccountSyncKey = String(before.source_key)
      if (!getCashDebtReceipt(db, id)?.link_valid) {
        throw createConflictError('请先核对收款的资金流水', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
      }
      if (isCashDebtReceipt(clean)) {
        assertNotWalkInLedger(db, clean.ledgerId)
        writeDebtReceiptAccountRow(db, receiptAccountSyncKey, clean, receiptPreviousDate)
      } else {
        removeDebtReceiptAccountRow(db, receiptAccountSyncKey, String(before.date))
        db.prepare("UPDATE debt_transactions SET source_type = '', source_key = '' WHERE id = ?").run(id)
      }
    } else if (!beforeWasCashReceipt && isCashDebtReceipt(clean)) {
      assertCanChangePostedReceipt(db, operatorId)
      assertNotWalkInLedger(db, clean.ledgerId)
      receiptAccountSyncKey = `debt-receipt-${randomUUID()}`
      writeDebtReceiptAccountRow(db, receiptAccountSyncKey, clean)
      bindDebtReceipt(db, id, receiptAccountSyncKey, false)
    }
    // 修改审核依据时重置复核。普通收款仍按原规则处理已忽略标记。
    const changedReviewDetails = (clean.type === 'WRITE_OFF' || (clean.type === 'DEBT' && clean.amountCents < 0))
      && (before.date !== clean.date || before.order_no !== clean.orderNo
        || before.remark !== clean.remark || before.write_off_reason !== clean.writeOffReason)
    if (changedBalance || changedReviewDetails) {
      db.prepare(`
        UPDATE debt_transactions
        SET amended_at = ?, reviewed_at = '', reviewed_by = '', review_note = ''
        WHERE id = ?
      `).run(nowLocal(), id)
    }
    db.prepare(`
      UPDATE debt_transactions
      SET ledger_id = ?, type = ?, amount_cents = ?, date = ?, order_no = ?, method = ?, deposit_order_no = ?, deposit_id = ?, remark = ?, write_off_reason = ?,
          version = version + 1
      WHERE id = ?
    `).run(
      clean.ledgerId,
      clean.type,
      clean.amountCents,
      clean.date,
      clean.orderNo,
      clean.method,
      clean.depositOrderNo,
      clean.depositId,
      clean.remark,
      clean.writeOffReason,
      id,
    )
    if (changedBalance) {
      assertLedgerWriteOffsNotExceeded(db, beforeLedgerId, beforeWriteOffExcess)
      if (beforeLedgerId !== clean.ledgerId) {
        assertLedgerWriteOffsNotExceeded(db, clean.ledgerId, targetWriteOffExcess)
      }
    }
    recomputeReceiptLedger(db, beforeLedgerId)
    if (beforeLedgerId !== clean.ledgerId) recomputeReceiptLedger(db, clean.ledgerId)
    // 记在改后的账本上；挪到了别的地址的，原地址也记一条（这笔流水从它那里移走了）
    recordSalesDebtEvent(db, 'DEBT_EDIT', {
      id, orderNo: clean.orderNo, ledgerId: clean.ledgerId, amountCents: clean.amountCents,
    }, operatorId)
    if (beforeLedgerId !== clean.ledgerId) {
      recordSalesDebtEvent(db, 'DEBT_EDIT', {
        id, orderNo: before.order_no, ledgerId: beforeLedgerId, amountCents: clean.amountCents,
      }, operatorId)
    }
    const row = getDebtTransactionRow(db, id)
    const changes = describeLedgerChanges(before, row)
    const details = [
      moved ? `${ledgerLogLabel(beforeLedger)}（#${beforeLedgerId}） → ${ledgerLogLabel(ledger)}（#${clean.ledgerId}）` : ledgerLogLabel(ledger),
      `${ledgerRowKind(row)} ${ledgerMoney(row.amount_cents)}（ID ${id}）`,
      `业务日期：${row.date}`,
      row.order_no && `单号：${row.order_no}`,
      ...changes,
      !moved && changes.length === 0 && '业务字段未变更',
      receiptAccountSyncKey && `${row.source_key ? '已同步' : '已撤销'}每日流水：${receiptAccountSyncKey}`,
      moved && `原${ledgerBalanceChange(oldBalance, getDebtLedgerBalanceCents(db, beforeLedgerId, 0))}`,
      (moved ? '目标' : '') + ledgerBalanceChange(targetBalance, getDebtLedgerBalanceCents(db, clean.ledgerId, 0)),
    ].filter(Boolean).join(' · ')
    writeLog(db, `修改欠款流水：${escapeHtml(details)}`, 'other')
    return {
      ...rowToDebtTx(row), receiptPreviousDate, receiptAccountSyncKey,
      ...(receiptAccountSyncKey ? { receiptLedgerIds: [...new Set([beforeLedgerId, clean.ledgerId])] } : {}),
    }
  })
  return updateTx(txId, data)
}

function readTransactionLedger(db: AppDatabase, ledgerId: number) {
  return db.prepare(`
    SELECT l.id, l.status, l.address, c.name AS customer
    FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(ledgerId) as { id: number; status: string; address: string; customer: string | null } | undefined
}

function ledgerLogLabel(ledger: NonNullable<ReturnType<typeof readTransactionLedger>>) {
  return [ledger.customer && `客户：${ledger.customer}`, `地址账本：${ledger.address || '#' + ledger.id}`].filter(Boolean).join(' · ')
}

function ledgerMoney(cents: unknown) {
  return `¥${centsToMoney(Number(cents)).toFixed(2)}`
}

function ledgerBalanceChange(before: number, after: number) {
  return `账本余额：${ledgerMoney(before)} → ${ledgerMoney(after)}`
}

function ledgerRowKind(row: Record<string, unknown>) {
  if (row.type === 'DEBT') return Number(row.amount_cents) < 0 ? '退货冲减' : '欠款'
  if (row.type === 'WRITE_OFF') return '减免'
  return row.deposit_id || row.deposit_order_no ? '定金抵扣' : '收款'
}

const ledgerTextFields = {
  date: '业务日期', order_no: '单号', method: '付款方式', deposit_order_no: '定金单号',
  write_off_reason: '减免原因', remark: '备注',
}

function describeLedgerChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: string[] = []
  function compare(label: string, from: unknown, to: unknown) {
    const oldValue = String(from ?? '')
    const newValue = String(to ?? '')
    if (oldValue !== newValue) changes.push(`${label}：「${oldValue || '未填'}」→「${newValue || '未填'}」`)
  }
  compare('流水类型', ledgerRowKind(before), ledgerRowKind(after))
  compare('金额', ledgerMoney(before.amount_cents), ledgerMoney(after.amount_cents))
  for (const [key, label] of Object.entries(ledgerTextFields)) compare(label, before[key], after[key])
  compare('定金 ID', before.deposit_id, after.deposit_id)
  return changes
}

function describeLedgerRow(row: Record<string, unknown>) {
  return [
    `${ledgerRowKind(row)} ${ledgerMoney(row.amount_cents)}（ID ${row.id}）`,
    ...Object.entries(ledgerTextFields).filter(([key]) => row[key]).map(([key, label]) => `${label}：${row[key]}`),
  ].filter(Boolean).join(' · ')
}

export function deleteDebtTransaction(
  db: AppDatabase,
  ledgerId: number,
  txId: number | string,
  operatorId?: number,
  options: { orphanedAccountSource?: boolean; expectedVersion?: unknown } = {},
) {
  const deleteTx = db.transaction((rawLedgerId: number, rawTxId: number | string) => {
    const id = Number(rawTxId)
    const before = db.prepare(`
      SELECT t.*, CASE WHEN ${DEBT_PAYMENT_ORPHANED_SQL} THEN 1 ELSE 0 END AS orphaned
      FROM debt_transactions t WHERE t.id = ? AND t.ledger_id = ? AND COALESCE(t.deleted_at, '') = ''
    `).get(id, rawLedgerId) as Record<string, unknown> | undefined
    if (!before) throw createConflictError('这笔账本流水已删除或移走，请刷新后重试', 'DEBT_TRANSACTION_CHANGED')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw createValidationError('该收款由资金流水自动同步，请在资金流水中删除')
    }
    const ledger = readTransactionLedger(db, rawLedgerId)
    if (options.orphanedAccountSource && Number(before.orphaned) !== 1) {
      throw createConflictError('对应的资金流水已恢复或关联已变更，请刷新待办', 'PAYMENT_SOURCE_CHANGED')
    }
    const linkedReceipt = before.source_type === LINKED_DEBT_RECEIPT_SOURCE
    if (linkedReceipt || before.receipt_review_key || options.orphanedAccountSource) assertCanChangePostedReceipt(db, operatorId)
    assertDebtVersion(before, options.expectedVersion)
    const ledgerReopened = ledger?.status === 'ARCHIVED'
    if (ledgerReopened && !options.orphanedAccountSource && !linkedReceipt && !before.receipt_review_key) {
      throw createValidationError('已归档账本不可删除流水')
    }
    if (linkedReceipt && !options.orphanedAccountSource && !getCashDebtReceipt(db, id)?.link_valid) {
      throw createConflictError('请先核对收款的资金流水', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    }
    const accountSyncKey = linkedReceipt ? String(before.source_key) : String(before.receipt_review_key ?? '') || undefined
    const accountDate = accountSyncKey ? String(before.date) : undefined
    let accountDeletionDetail = ''
    if (linkedReceipt && accountSyncKey && accountDate && !options.orphanedAccountSource) {
      removeDebtReceiptAccountRow(db, accountSyncKey, accountDate)
      accountDeletionDetail = `同步删除每日流水：${accountDate} 欠款入账（${accountSyncKey}）`
    }
    if (String(before.type ?? '') === 'DEBT' && Number(before.amount_cents ?? 0) > 0) {
      assertCanReduceDebt(db, operatorId, '删除欠款')
    }
    const depositId = readPositiveInteger(before.deposit_id)
    if (depositId) releaseDepositFromDebtTransaction(db, depositId, id)
    const beforeWriteOffExcess = String(before.type ?? '') === 'DEBT'
      ? getLedgerWriteOffExcessCents(db, rawLedgerId).excessCents : 0
    const deletedAt = nowLocal()
    const balanceBefore = getDebtLedgerBalanceCents(db, rawLedgerId, 0)
    db.prepare("UPDATE debt_transactions SET deleted_at = ?, version = version + 1 WHERE id = ?").run(deletedAt, id)
    const deletedWriteOffs = before.type === 'PAYMENT'
      ? db.prepare(`
          UPDATE debt_transactions
          SET deleted_at = ?, version = version + 1
          WHERE linked_payment_id = ? AND ledger_id = ? AND COALESCE(deleted_at, '') = ''
          RETURNING *
        `).all(deletedAt, id, rawLedgerId) as Record<string, unknown>[]
      : []
    if (String(before.type ?? '') === 'DEBT') {
      assertLedgerWriteOffsNotExceeded(db, rawLedgerId, beforeWriteOffExcess)
    }
    recomputeDebtLedger(db, rawLedgerId)
    const balanceAfter = getDebtLedgerBalanceCents(db, rawLedgerId, 0)
    const reopened = ledgerReopened && balanceAfter !== 0
    if (reopened) {
      db.prepare("UPDATE debt_ledgers SET status = 'ACTIVE' WHERE id = ?").run(rawLedgerId)
      writeLog(db, `撤销收款并恢复归档账本：账本 ID ${rawLedgerId}`, 'other')
    }
    recordSalesDebtEvent(db, 'DEBT_DELETE', {
      id, orderNo: before.order_no, ledgerId: rawLedgerId, amountCents: Number(before.amount_cents ?? 0),
    }, operatorId)
    const details = [
      ledger ? ledgerLogLabel(ledger) : `地址账本：#${rawLedgerId}`,
      describeLedgerRow(before),
      ...deletedWriteOffs.map(row => `同步撤销附带减免：${describeLedgerRow(row)}`),
      accountDeletionDetail,
      depositId && `已释放本笔定金抵扣（定金 ID ${depositId}）`,
      ledgerBalanceChange(balanceBefore, balanceAfter),
      reopened && '账本已恢复为启用',
    ].filter(Boolean).join(' · ')
    writeLog(db, `删除欠款流水：${escapeHtml(details)}`, 'other')
    return {
      depositId: depositId ?? null,
      ledgerReopened: reopened,
      deletedWriteOffCount: deletedWriteOffs.length,
      accountSyncKey,
      accountDate,
    }
  })
  return deleteTx(ledgerId, txId)
}

export type NormalizedDebtTransaction = ReturnType<typeof normalizeDebtTransactionInput>

function isReceiptMethod(method: unknown) {
  const name = String(method ?? '')
  return !name.includes('定金') && !WRITE_OFF_LIKE_METHOD_PATTERN.test(name)
}

function isCashDebtReceipt(tx: Pick<NormalizedDebtTransaction, 'type' | 'depositId' | 'depositOrderNo' | 'method'>) {
  return tx.type === 'PAYMENT' && !tx.depositId && !tx.depositOrderNo && isReceiptMethod(tx.method)
}

function bindDebtReceipt(db: AppDatabase, txId: number, syncKey: string, bumpAccount = true) {
  db.prepare(`
    UPDATE debt_transactions SET source_type = ?, source_key = ?, receipt_review_key = '', version = version + 1,
      reviewed_at = '', reviewed_by = '', review_note = '' WHERE id = ?
  `)
    .run(LINKED_DEBT_RECEIPT_SOURCE, syncKey, txId)
  if (!bumpAccount) return
  const row = db.prepare(`
    UPDATE account_entries SET version = version + 1, updated_at = ?, payment_reminder_ignored_at = ''
    WHERE sync_key = ? RETURNING date
  `).get(nowLocal(), syncKey) as { date: string }
  incrementAccountDayRevision(db, row.date)
}

function writeDebtReceiptAccountRow(
  db: AppDatabase, syncKey: string,
  receipt: Pick<NormalizedDebtTransaction, 'ledgerId' | 'date' | 'method' | 'amountCents' | 'remark'>,
  previousDate?: string,
) {
  const { ledgerId, date, method, amountCents, remark } = receipt
  const ledger = getDebtLedger(db, ledgerId)
  const now = nowLocal()
  const nextSortOrder = () => (db.prepare(`
    SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort_order FROM account_entries WHERE date = ?
  `).get(date) as { next_sort_order: number }).next_sort_order
  if (previousDate) {
    const existing = db.prepare(`
      SELECT sort_order, debt_ledger_id, subject FROM account_entries
      WHERE sync_key = ? AND date = ? AND entry_type = '欠款入账'
    `).get(syncKey, previousDate) as { sort_order: number; debt_ledger_id: number; subject: string } | undefined
    if (!existing) throw createConflictError('对应资金流水已发生变化，请刷新后重试', 'PAYMENT_SOURCE_CHANGED')
    db.prepare(`
      UPDATE account_entries
      SET date = ?, subject = ?, payment_method = ?, debt_ledger_id = ?, amount_cents = ?, remark = ?,
          sort_order = ?, version = version + 1, updated_at = ?, payment_reminder_ignored_at = ''
      WHERE sync_key = ?
    `).run(date, existing.debt_ledger_id === ledgerId ? existing.subject : ledger.address, method ?? '', ledgerId,
      amountCents, remark, date === previousDate ? existing.sort_order : nextSortOrder(), now, syncKey)
  } else {
    db.prepare(`
      INSERT INTO account_entries
        (sync_key, date, direction, entry_type, subject, payment_method, debt_ledger_id,
         amount_cents, remark, sort_order, created_at, updated_at)
      VALUES (?, ?, 'INCOME', '欠款入账', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(syncKey, date, ledger.address, method ?? '', ledgerId, amountCents, remark, nextSortOrder(), now, now)
  }
  incrementAccountDayRevision(db, date)
  if (previousDate && previousDate !== date) incrementAccountDayRevision(db, previousDate)
}

function removeDebtReceiptAccountRow(db: AppDatabase, syncKey: string, date: string) {
  const removed = db.prepare("DELETE FROM account_entries WHERE sync_key = ? AND entry_type = '欠款入账' AND date = ?")
    .run(syncKey, date)
  if (!removed.changes) throw createConflictError('对应资金流水已发生变化，请刷新后重试', 'PAYMENT_SOURCE_CHANGED')
  incrementAccountDayRevision(db, date)
}

/** Run alongside the daily snapshot write in the same transaction. */
export function syncDebtReceiptsFromAccount(
  db: AppDatabase, date: string, previousRows: Record<string, unknown>[], rows: NormalizedAccountEntry[],
) {
  const previous = new Map(previousRows.map(row => [String(row.sync_key), row]))
  const desired = new Map(rows.map(row => [row.syncKey, row]))
  const getLinked = db.prepare(`
    SELECT t.*, CASE WHEN ${DEBT_RECEIPT_LINK_VALID_SQL} THEN 1 ELSE 0 END AS link_valid
    FROM debt_transactions t WHERE t.source_type = ? AND t.source_key = ?
  `)
  const pendingReview = db.prepare("SELECT 1 FROM debt_transactions WHERE receipt_review_key = ? AND deleted_at = ''")
  const affected = new Set<number>()
  const accountSyncKeys: string[] = []
  const now = nowLocal()
  for (const key of new Set([...previous.keys(), ...desired.keys()])) {
    const before = previous.get(key)
    const after = desired.get(key)
    if (before?.entry_type !== '欠款入账' && after?.entryType !== '欠款入账') continue
    const linked = getLinked.get(LINKED_DEBT_RECEIPT_SOURCE, key) as Record<string, unknown> | undefined
    const active = linked && !linked.deleted_at
    const changed = !before || !after || after.entryType !== before.entry_type || after.amountCents !== before.amount_cents
      || after.debtLedgerId !== before.debt_ledger_id || after.paymentMethod !== before.payment_method || after.remark !== before.remark
    if (before && !changed) continue
    if (before && (pendingReview.get(key) || (active && linked.link_valid !== 1))) {
      throw createConflictError('这笔收款有账本关联待核对，请先核对再更正或撤销', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    }
    if (!after || after.entryType !== '欠款入账' || !after.debtLedgerId || after.amountCents <= 0 || !isReceiptMethod(after.paymentMethod)) {
      if (active) {
        db.prepare('UPDATE debt_transactions SET deleted_at = ?, version = version + 1 WHERE id = ?').run(now, linked.id)
        db.prepare(`
          UPDATE debt_transactions SET deleted_at = ?, version = version + 1
          WHERE linked_payment_id = ? AND ledger_id = ? AND COALESCE(deleted_at, '') = ''
        `).run(now, linked.id, linked.ledger_id)
        affected.add(Number(linked.ledger_id))
        accountSyncKeys.push(key)
      }
      continue
    }
    const { debtLedgerId, amountCents, paymentMethod, remark } = after
    if (!linked && before?.entry_type === '欠款入账' && Number(before.debt_ledger_id) > 0
      && Number(before.amount_cents) > 0 && isReceiptMethod(before.payment_method)) continue
    if (active && linked.ledger_id === debtLedgerId && linked.amount_cents === amountCents
      && linked.date === date && (linked.method ?? '') === paymentMethod && linked.remark === remark) continue
    const ledger = getDebtLedger(db, debtLedgerId)
    if (!(active && linked.ledger_id === debtLedgerId)) {
      if (ledger.status !== 'ACTIVE') throw createValidationError('欠款入账关联的地址账本已归档，请重新选择地址')
      assertNotWalkInLedger(db, debtLedgerId)
    }
    if (linked) {
      if (active && Number(linked.ledger_id) !== debtLedgerId && hasActiveLinkedWriteOff(db, Number(linked.id))) {
        throw createValidationError('这笔收款附带了减免流水，请先在地址账本处理减免后再修改收款地址')
      }
      const beforeExcess = getLedgerWriteOffExcessCents(db, debtLedgerId).excessCents
      db.prepare(`
        UPDATE debt_transactions SET ledger_id = ?, amount_cents = ?, date = ?, method = ?, remark = ?,
          amended_at = ?, deleted_at = '', version = version + 1 WHERE id = ?
      `).run(debtLedgerId, amountCents, date, paymentMethod || null, remark, now, linked.id)
      assertLedgerWriteOffsNotExceeded(db, debtLedgerId, beforeExcess)
      if (active) affected.add(Number(linked.ledger_id))
    } else {
      db.prepare(`
        INSERT INTO debt_transactions
          (ledger_id, type, amount_cents, date, method, remark, balance_cents, created_at, source_type, source_key)
        VALUES (?, 'PAYMENT', ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(debtLedgerId, amountCents, date, paymentMethod || null, remark, now, LINKED_DEBT_RECEIPT_SOURCE, key)
    }
    affected.add(debtLedgerId)
    accountSyncKeys.push(key)
  }
  for (const ledgerId of affected) recomputeReceiptLedger(db, ledgerId)
  return { ledgerIds: [...affected], accountSyncKeys, affectedDates: affected.size ? [date] : [] }
}

function recomputeReceiptLedger(db: AppDatabase, ledgerId: number) {
  recomputeDebtLedger(db, ledgerId)
  if (getDebtLedgerBalanceCents(db, ledgerId, 0) !== 0) {
    const reopened = db.prepare("UPDATE debt_ledgers SET status = 'ACTIVE' WHERE id = ? AND status = 'ARCHIVED'").run(ledgerId)
    if (reopened.changes > 0) {
      writeLog(db, `账本余额变为非零，自动恢复为活跃状态：账本 ID ${ledgerId}`, 'other')
    }
  }
}

export function getDebtTransactionRow(db: AppDatabase, id: number) {
  return db.prepare(`
    SELECT t.*, d.version AS deposit_version, ${DEBT_DEPOSIT_BALANCE_SELECT}, ${DEBT_LINKED_SALES_SELECT},
      CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review,
      CASE WHEN t.reviewed_at = '' AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL} THEN 1 ELSE 0 END AS missing_account_entry
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
    ${DEBT_LINKED_SALES_JOIN}
    WHERE t.id = ? AND COALESCE(t.deleted_at, '') = ''
  `).get(...debtReviewParams(db), ...debtMissingAccountParams(db), id) as Record<string, unknown>
}

export function claimDepositForDebtTransaction(db: AppDatabase, transaction: NormalizedDebtTransaction, excludeTxId = 0) {
  if (!transaction.depositId) return
  const deposit = db.prepare(`
    SELECT deposit_amount_cents, status, version, deleted_at, payment_method, order_no
    FROM deposit_records
    WHERE id = ?
  `).get(transaction.depositId) as Record<string, unknown> | undefined
  if (!deposit || String(deposit.deleted_at ?? '') !== '') {
    throw createValidationError('所选定金不存在或已删除')
  }
  assertNoOtherDepositOwner(db, transaction.depositId)
  const own = excludeTxId ? db.prepare(`SELECT 1 FROM debt_transactions
    WHERE id = ? AND deposit_id = ? AND COALESCE(deleted_at, '') = ''`).get(excludeTxId, transaction.depositId) : null
  if (Number(deposit.version) !== transaction.expectedDepositVersion
    || !(['PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED'].includes(String(deposit.status)) || (own && deposit.status === 'DEDUCTED'))) {
    throw createConflictError('所选定金已被其他流水使用或已被修改，请刷新后重新选择', 'DEPOSIT_ALREADY_USED')
  }
  const used = debtDepositUsedCents(db, transaction.depositId, excludeTxId)
  const total = Number(deposit.deposit_amount_cents)
  if (transaction.amountCents <= 0 || transaction.amountCents > total - used) {
    throw createValidationError(`本次抵扣金额须大于 0 且不能超过可用余额 ¥${centsToMoney(total - used).toFixed(2)}`)
  }
  transaction.depositOrderNo = String(deposit.order_no)
  const result = db.prepare(`
    UPDATE deposit_records
    SET status = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
  `).run(used + transaction.amountCents === total ? 'DEDUCTED' : 'PARTIALLY_DEDUCTED', nowLocal(), transaction.depositId, transaction.expectedDepositVersion)
  if (result.changes !== 1) {
    throw createConflictError('所选定金已被其他流水使用或已被修改', 'DEPOSIT_ALREADY_USED')
  }
}

function debtDepositUsedCents(db: AppDatabase, depositId: number, excludeTxId = 0) {
  return Number((db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM debt_transactions
    WHERE deposit_id = ? AND id <> ? AND COALESCE(deleted_at, '') = ''`)
    .get(depositId, excludeTxId) as { cents: number }).cents)
}

function assertNoOtherDepositOwner(db: AppDatabase, depositId: number) {
  const accountOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
    .get(depositId)
  const salesOwner = db.prepare(`SELECT 1 FROM sales_order_fees f JOIN sales_orders o ON o.id = f.order_id
    WHERE f.deposit_id = ? AND o.status IN ('DRAFT', 'POSTED') AND o.reversed_by_id = 0 LIMIT 1`).get(depositId)
  if (accountOwner || salesOwner) {
    throw createConflictError('该定金已被资金流水或销售单占用，不能在欠款台账抵扣或释放', 'DEPOSIT_EDIT_CONFLICT')
  }
}

export function releaseDepositFromDebtTransaction(db: AppDatabase, depositId: number, excludeTxId: number) {
  assertNoOtherDepositOwner(db, depositId)
  const used = debtDepositUsedCents(db, depositId, excludeTxId)
  const result = db.prepare(`
    UPDATE deposit_records
    SET status = CASE WHEN ? = 0 THEN 'PENDING_DEDUCTION'
      WHEN ? = deposit_amount_cents THEN 'DEDUCTED' ELSE 'PARTIALLY_DEDUCTED' END,
      version = version + 1, updated_at = ?
    WHERE id = ? AND status IN ('DEDUCTED', 'PARTIALLY_DEDUCTED') AND COALESCE(deleted_at, '') = ''
  `).run(used, used, nowLocal(), depositId)
  if (result.changes !== 1) {
    throw createConflictError('抵扣定金状态已变化，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
  }
}


export function archiveDebtLedger(db: AppDatabase, ledgerId: number) {
  assertNotWalkInLedger(db, ledgerId)
  const ledger = getDebtLedger(db, ledgerId)
  if (moneyToCents(ledger.total) !== 0) throw createValidationError('仅欠款为 0 的账本可归档')
  // 还有待复核的流水不能归档（2026-10-14 用户定）：假收款冲平欠款后顺手归档，正是最该先被人看过的那种。
  // 归档本身不要额外权限，只看流水有没有复核完
  const pending = db.prepare(`
    SELECT COUNT(*) AS n FROM debt_transactions t WHERE t.ledger_id = ? AND ${DEBT_TX_NEEDS_REVIEW_SQL}
  `).get(ledgerId, ...debtReviewParams(db)) as { n: number }
  if (Number(pending.n) > 0) {
    throw createValidationError(`这个账本还有 ${pending.n} 笔待审核的流水，审核完才能归档`)
  }
  // 收款在每日流水里没记的同理：补记或在每日流水页忽略之后才能归档
  const missing = db.prepare(`
    SELECT COUNT(*) AS n FROM debt_transactions t
    WHERE t.ledger_id = ? AND (t.reviewed_at = '' OR (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) <> '') AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL}
  `).get(ledgerId, ...debtMissingAccountParams(db)) as { n: number }
  if (Number(missing.n) > 0) {
    throw createValidationError(`这个账本还有 ${missing.n} 笔收款在每日流水里没有记录，请先在每日流水补记或忽略`)
  }
  const needsLedger = db.prepare(`
    SELECT 1 FROM account_entries a WHERE a.debt_ledger_id = ? AND ${ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL}
      AND (a.payment_reminder_ignored_at = '' OR EXISTS (SELECT 1 FROM debt_transactions t
        WHERE t.deleted_at = '' AND (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) = a.sync_key))
    LIMIT 1
  `).get(ledgerId)
  if (needsLedger) throw createValidationError('这个账本还有每日流水收款待关联，请核对后再归档')
  const draftSales = db.prepare(`
    SELECT COUNT(*) AS n FROM sales_orders WHERE ledger_id = ? AND status = 'DRAFT'
  `).get(ledgerId) as { n: number }
  if (Number(draftSales.n) > 0) {
    throw createValidationError(`这个账本还有 ${draftSales.n} 张未过账的销售草稿，请先处理或删除后再归档`)
  }
  db.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(ledgerId)
  writeLog(db, `归档欠款账本：<strong>${escapeHtml(ledger.address)}</strong>`, 'other')
  return getDebtLedger(db, ledgerId)
}

export function getDebtCustomer(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id AND l.status = 'ACTIVE') AS active_ledgers,
      COALESCE((
        SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END)
        FROM debt_ledgers l
        LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
        WHERE l.customer_id = c.id
      ), 0) AS total_debt_cents,
      (
        SELECT MIN(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS debt_since,
      (
        SELECT MAX(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS last_debt_date
    FROM debt_customers c
    WHERE c.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('客户不存在')
  return rowToDebtCustomer(row)
}

export function getDebtLedger(db: AppDatabase, id: number) {
  const row = db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE id = ?`).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('账本不存在')
  return rowToDebtLedger(row)
}


export function rowToDebtCustomer(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    type: String(row.type ?? 'INDIVIDUAL'),
    name: String(row.name ?? ''),
    phone: String(row.phone ?? ''),
    remark: String(row.remark ?? ''),
    status: String(row.status ?? 'ACTIVE'),
    activeLedgers: Number(row.active_ledgers ?? 0),
    totalDebt: centsToMoney(Number(row.total_debt_cents ?? 0)),
    priceTier: String(row.price_tier ?? ''),
    createdAt: String(row.created_at ?? ''),
    debtSince: row.debt_since == null ? undefined : String(row.debt_since),
    lastDebtDate: row.last_debt_date == null ? undefined : String(row.last_debt_date),
  }
}

/**
 * 价位码必须真实存在——写进一个不存在的档位，开单取价会静默落到最近成交价，
 * 用户看不出为什么「指定的价没生效」。
 *
 * 这里直接查表而不 import pricing.ts：money/debt 在依赖图上位于 pricing 之前。
 */
function assertPriceTierExists(db: AppDatabase, code: string) {
  if (!code) return
  const row = db.prepare('SELECT is_active FROM price_tiers WHERE code = ?')
    .get(code) as { is_active: number } | undefined
  if (!row) throw createValidationError(`价位「${code}」不存在`)
  if (row.is_active !== 1) throw createValidationError(`价位「${code}」已停用，不能再指定给客户`)
}

export function rowToDebtLedger(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    customerId: Number(row.customer_id ?? 0),
    customer: String(row.customer ?? ''),
    customerStatus: String(row.customer_status ?? 'ACTIVE'),
    type: String(row.type ?? 'INDIVIDUAL'),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    recipient: String(row.recipient ?? ''),
    recipientPhone: String(row.recipient_phone ?? ''),
    total: centsToMoney(Number(row.total_cents ?? 0)),
    txCount: Number(row.tx_count ?? 0),
    status: String(row.status ?? 'ACTIVE'),
    lastTx: String(row.last_tx ?? ''),
    createdAt: String(row.created_at ?? ''),
    remark: String(row.remark ?? ''),
  }
}

/** 复核绑定当时看到的内容，余额重算与其他流水变动不改变此版本。 */
export function debtReviewVersion(row: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify([
    row.id, row.version, row.ledger_id, row.type, row.amount_cents, row.date, row.order_no,
    row.method, row.remark, row.write_off_reason, row.created_at, row.amended_at,
  ])).digest('hex')
}

export function rowToDebtTx(row: Record<string, unknown>) {
  const depositId = readPositiveInteger(row.deposit_id)
  const depositVersion = readPositiveInteger(row.deposit_version)
  const needsReview = Number(row.needs_review ?? 0) === 1
  const salesOrderId = readPositiveInteger(row.linked_sales_order_id)
  const salesOrderDocType = row.linked_sales_doc_type === 'RETURN'
    ? 'RETURN' as const
    : row.linked_sales_doc_type === 'OUT'
      ? 'OUT' as const
      : undefined
  const salesOrderActive = Boolean(
    salesOrderId
    && salesOrderDocType
    && String(row.linked_sales_status ?? '') === 'POSTED'
    && Number(row.linked_sales_reversed_by_id ?? 0) === 0,
  )
  return {
    id: Number(row.id),
    ledgerId: Number(row.ledger_id ?? 0),
    version: Number(row.version ?? 1),
    type: String(row.type ?? 'DEBT'),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    date: String(row.date ?? ''),
    orderNo: row.order_no == null ? undefined : String(row.order_no),
    method: row.method == null ? undefined : String(row.method),
    depositOrderNo: row.deposit_order_no == null ? undefined : String(row.deposit_order_no),
    depositId,
    expectedDepositVersion: depositVersion,
    depositAmount: depositId ? centsToMoney(Number(row.deposit_total_cents ?? 0)) : undefined,
    depositRemainingAmount: depositId ? centsToMoney(Number(row.deposit_remaining_cents ?? 0)) : undefined,
    sourceType: row.source_type == null ? undefined : String(row.source_type),
    sourceKey: row.source_key == null ? undefined : String(row.source_key),
    ...(row.receipt_review_key || (row.source_type === LINKED_DEBT_RECEIPT_SOURCE && row.missing_account_entry)
      ? { requiresReceiptReconciliation: true } : {}),
    remark: row.remark ? String(row.remark) : undefined,
    writeOffReason: row.write_off_reason ? String(row.write_off_reason) : undefined,
    linkedPaymentId: readPositiveInteger(row.linked_payment_id),
    balance: centsToMoney(Number(row.balance_cents ?? 0)),
    createdAt: row.created_at == null ? undefined : String(row.created_at),
    needsReview,
    ...(needsReview ? { reviewVersion: debtReviewVersion(row) } : {}),
    /** 收款在每日流水里找不到对应的欠款入账、也没被忽略：每日流水页会提醒补记 */
    missingAccountEntry: Number(row.missing_account_entry ?? 0) === 1,
    ...(row.reviewed_at ? {
      reviewedAt: String(row.reviewed_at),
      reviewedBy: String(row.reviewed_by ?? ''),
      reviewNote: String(row.review_note ?? ''),
    } : {}),
    ...(salesOrderId && salesOrderDocType ? {
      salesOrderId,
      salesOrderDocType,
      salesOrderActive,
    } : {}),
  }
}

export function recomputeDebtLedger(db: AppDatabase, ledgerId: number) {
  const rows = db.prepare(`
    SELECT id, type, amount_cents
    FROM debt_transactions
    WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
    ORDER BY date ASC, id ASC
  `).all(ledgerId) as Array<{ id: number; type: string; amount_cents: number }>
  const update = db.prepare('UPDATE debt_transactions SET balance_cents = ? WHERE id = ?')
  let balance = 0
  for (const row of rows) {
    balance = row.type === 'DEBT' ? balance + row.amount_cents : balance - row.amount_cents
    if (!Number.isSafeInteger(balance)) throw createValidationError('欠款余额超出允许范围')
    update.run(balance, row.id)
  }
}


export function normalizeDebtCustomerInput(data: DebtCustomerInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw createValidationError('客户名称不能为空')
  return {
    type: String(data.type ?? 'INDIVIDUAL').trim() || 'INDIVIDUAL',
    name,
    phone: String(data.phone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    /**
     * **undefined = 不改动，空串 = 显式清除**，两者不能混为一谈。
     *
     * 客户档案的其它编辑入口（CustomerView 的改手机号等）不传这个字段，
     * 如果在这里兜底成 ''，改一次手机号就会把客户的价位悄悄抹掉。
     */
    priceTier: data.priceTier === undefined
      ? undefined
      : String(data.priceTier ?? '').trim().toUpperCase(),
  }
}

export function normalizeDebtLedgerInput(data: DebtLedgerInput) {
  const customerId = readPositiveNumber(data.customerId) ?? 0
  const address = String(data.address ?? '').trim()
  if (!customerId) throw createValidationError('客户不能为空')
  if (!address) throw createValidationError('账本地址不能为空')
  return {
    customerId,
    address,
    recipient: String(data.recipient ?? '').trim(),
    recipientPhone: String(data.recipientPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

export function normalizeDebtTransactionInput(data: DebtTransactionInput) {
  const ledgerId = readPositiveNumber(data.ledgerId) ?? 0
  const type = String(data.type ?? 'DEBT').trim() || 'DEBT'
  const date = String(data.date ?? '').trim()
  if (!ledgerId) throw createValidationError('账本不能为空')
  if (!date) throw createValidationError('流水日期不能为空')
  if (type !== 'DEBT' && type !== 'PAYMENT' && type !== 'WRITE_OFF') throw createValidationError('流水类型无效')
  const amountCents = moneyToCents(data.amount)
  if (type === 'PAYMENT' && amountCents <= 0) throw createValidationError('收款金额必须大于 0')
  // 新录的收款不能再借付款方式记抹零 / 优惠（历史数据启动时已迁成减免）
  if (type === 'PAYMENT' && WRITE_OFF_LIKE_METHOD_PATTERN.test(String(data.method ?? ''))) {
    throw createValidationError('抹零、优惠请用「减免」登记，不要记成收款')
  }
  const isWriteOff = type === 'WRITE_OFF'
  const writeOffReason = isWriteOff ? String(data.writeOffReason ?? '').trim() : ''
  const remark = String(data.remark ?? '').trim()
  if (isWriteOff) {
    if (amountCents <= 0) throw createValidationError('减免金额必须大于 0')
    if (!(DEBT_WRITE_OFF_REASONS as readonly string[]).includes(writeOffReason)) {
      throw createValidationError('请选择减免原因')
    }
    if (writeOffReason === '其他' && !remark) throw createValidationError('减免原因选「其他」时请在备注里写明')
    if (readNullableString(data.sourceType)) throw createValidationError('减免不能关联资金流水')
    if (readPositiveInteger(data.depositId)) throw createValidationError('减免不能抵扣定金')
  }
  const depositId = type === 'PAYMENT' ? readPositiveInteger(data.depositId) ?? null : null
  const depositOrderNo = type === 'PAYMENT' ? readNullableString(data.depositOrderNo) : null
  if (type === 'PAYMENT' && !depositId) {
    if (depositOrderNo) {
      throw createValidationError('定金抵扣必须关联有效的定金记录，不能只填写定金单号')
    }
    if (String(data.method ?? '').includes('定金')) {
      throw createValidationError('定金抵扣请选择对应的定金记录，不能仅凭付款方式名称登记')
    }
  }
  const expectedDepositVersion = depositId
    ? requirePositiveVersion(data.expectedDepositVersion, '定金版本')
    : null
  const sourceType = readNullableString(data.sourceType)
  const sourceKey = readNullableString(data.sourceKey)
  if ((sourceType == null) !== (sourceKey == null)) {
    throw createValidationError('账本流水来源信息必须完整')
  }
  if (sourceType && sourceType !== ACCOUNT_PAYMENT_REMINDER_SOURCE) {
    throw createValidationError('账本流水来源类型无效')
  }
  return {
    ledgerId,
    type,
    amount: centsToMoney(amountCents),
    amountCents,
    date: requireIsoDate(date, '流水日期'),
    // 减免没有单号、也不走任何资金渠道
    orderNo: isWriteOff ? null : readNullableString(data.orderNo),
    method: isWriteOff ? null : readNullableString(data.method),
    depositOrderNo,
    depositId,
    expectedDepositVersion,
    sourceType,
    sourceKey,
    writeOffReason,
    remark,
  }
}

/** 历史记录的候选只供用户核对，保存流水时不做猜测。 */
export function findHistoricalDebtReceiptCandidates(
  db: AppDatabase, syncKey: string, ledgerId: number, amountCents: number, date: string,
) {
  const rows = db.prepare(`
    SELECT t.id, t.version, t.date, t.method, t.remark, t.amount_cents, l.address,
           ((${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) = ?) AS previousLink
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    WHERE ${DEBT_RECEIPT_CASH_SQL} AND NOT (${DEBT_RECEIPT_LINK_VALID_SQL})
      AND ((${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) = ?
        OR (t.source_type = '' AND t.receipt_review_key = '' AND t.ledger_id = ? AND t.amount_cents = ?))
    ORDER BY previousLink DESC, ABS(julianday(t.date) - julianday(?)), t.date DESC, t.id DESC
  `).all(syncKey, syncKey, ledgerId, amountCents, date) as Array<{
    id: number; version: number; date: string; method: string | null; remark: string | null
    amount_cents: number; address: string; previousLink: number
  }>
  return rows.map(row => ({
    transactionId: row.id, version: row.version, date: row.date, paymentMethod: row.method ?? '',
    remark: row.remark ?? '', amount: centsToMoney(row.amount_cents), ledgerAddress: row.address,
    previousLink: row.previousLink === 1,
  }))
}

function getReceiptAccount(db: AppDatabase, syncKey: string) {
  return db.prepare(`
    SELECT a.debt_ledger_id, a.amount_cents, a.date, a.payment_method, a.remark, a.version
    FROM account_entries a WHERE a.sync_key = ? AND a.debt_ledger_id IS NOT NULL AND ${accountCashReceiptSql('a')}
  `).get(syncKey) as {
    debt_ledger_id: number; amount_cents: number; date: string; payment_method: string; remark: string; version: number
  } | undefined
}

function requireReceiptAccount(db: AppDatabase, syncKey: string) {
  const entry = getReceiptAccount(db, syncKey)
  if (!entry) throw createValidationError('对应的资金流水不存在或已不属于实际收款')
  return entry
}

function assertAccountPaymentReminderSource(db: AppDatabase, transaction: NormalizedDebtTransaction) {
  if (transaction.sourceType !== ACCOUNT_PAYMENT_REMINDER_SOURCE || !transaction.sourceKey) {
    throw createValidationError('付款待办来源信息无效')
  }
  if (transaction.type !== 'PAYMENT') throw createValidationError('付款待办只能补录收款')
  if (transaction.depositId || transaction.depositOrderNo) {
    throw createValidationError('资金流水补录收款不能同时抵扣定金')
  }
  const entry = requireReceiptAccount(db, transaction.sourceKey)
  if (entry.debt_ledger_id !== transaction.ledgerId || entry.amount_cents !== transaction.amountCents) {
    throw createConflictError('资金流水的地址或金额已变更，请刷新后重试', 'DEBT_TRANSACTION_CHANGED')
  }
  assertReceiptSourceAvailable(db, transaction.sourceKey)
  return entry
}

export function findActiveDebtReceiptSource(db: AppDatabase, syncKey: string) {
  return db.prepare(`
    SELECT t.id FROM debt_transactions t WHERE t.source_key = ? AND ${DEBT_RECEIPT_CASH_SQL}
      AND ${DEBT_RECEIPT_LINK_VALID_SQL}
  `).get(syncKey) as { id: number } | undefined
}

function assertReceiptSourceAvailable(db: AppDatabase, syncKey: string, id = 0) {
  const linked = db.prepare(`
    SELECT id FROM debt_transactions WHERE source_type = ? AND source_key = ? AND id <> ? AND deleted_at = ''
  `).get(LINKED_DEBT_RECEIPT_SOURCE, syncKey, id)
  if (linked) throw createConflictError('该资金流水已有对应账本收款，请先核对', 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED')
  // The unique key also covers tombstones. Retain the previous transaction and its ID, releasing only its revoked association.
  db.prepare(`
    UPDATE debt_transactions SET receipt_review_key = source_key, source_key = '', version = version + 1
    WHERE source_type = ? AND source_key = ? AND id <> ? AND deleted_at <> ''
  `).run(LINKED_DEBT_RECEIPT_SOURCE, syncKey, id)
}

function getCashDebtReceipt(db: AppDatabase, id: number) {
  return db.prepare(`
    SELECT t.*, (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) AS account_key,
      CASE WHEN ${DEBT_RECEIPT_LINK_VALID_SQL} THEN 1 ELSE 0 END AS link_valid
    FROM debt_transactions t WHERE t.id = ? AND ${DEBT_RECEIPT_CASH_SQL}
  `).get(id) as Record<string, unknown> | undefined
}

/** Resolve an explicit pair against both snapshots. A known source can be corrected to the verified cash details. */
export function linkExistingDebtReceipt(
  db: AppDatabase, rawKey: unknown, id: number, expectedVersion?: unknown, expectedAccountVersion?: unknown,
  mode: 'correct' | 'exact' = 'correct',
) {
  const syncKey = requireAccountSyncKey(rawKey)
  return db.transaction(() => {
    const tx = getCashDebtReceipt(db, id)
    if (!tx) throw createConflictError('所选账本收款已变更，请刷新后重试', 'PAYMENT_SOURCE_CHANGED')
    if (tx.link_valid === 1 && tx.account_key === syncKey) {
      return { ...rowToDebtTx(getDebtTransactionRow(db, id)), receiptLedgerIds: [Number(tx.ledger_id)], receiptPreviousDate: String(tx.date) }
    }
    assertDebtVersion(tx, expectedVersion)
    const entry = requireReceiptAccount(db, syncKey)
    assertReceiptAccountVersion(entry, expectedAccountVersion)
    const previousLink = tx.account_key === syncKey
    if ((tx.account_key && !previousLink)
      || (!previousLink && (tx.ledger_id !== entry.debt_ledger_id || tx.amount_cents !== entry.amount_cents))) {
      throw createConflictError('所选收款的来源、地址或金额与当前资金流水不符', 'PAYMENT_SOURCE_CHANGED')
    }
    assertReceiptSourceAvailable(db, syncKey, id)
    assertNotWalkInLedger(db, entry.debt_ledger_id)
    if (mode === 'exact') {
      const exactMatch = db.prepare(`
        SELECT 1 FROM debt_transactions t JOIN account_entries a ON a.sync_key = ?
        WHERE t.id = ? AND ${RECEIPT_FINANCIAL_FIELDS_MATCH_SQL}
          AND TRIM(a.payment_method) <> ''
          AND t.reviewed_at = '' AND t.reviewed_by = '' AND t.review_note = ''
          AND a.payment_reminder_ignored_at = ''
      `).get(syncKey, id)
      if (!exactMatch) throw createConflictError('记录已变化或存在人工核对历史，请重新预览', 'PAYMENT_SOURCE_CHANGED')
    } else {
      db.prepare('UPDATE debt_transactions SET ledger_id = ?, amount_cents = ?, date = ?, method = ?, remark = ? WHERE id = ?')
        .run(entry.debt_ledger_id, entry.amount_cents, entry.date, entry.payment_method || null, entry.remark, id)
      recomputeReceiptLedger(db, Number(tx.ledger_id))
      if (tx.ledger_id !== entry.debt_ledger_id) recomputeReceiptLedger(db, entry.debt_ledger_id)
    }
    bindDebtReceipt(db, id, syncKey)
    const ledgerRow = db.prepare(`
      SELECT l.address, c.name AS customer_name
      FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
      WHERE l.id = ?
    `).get(entry.debt_ledger_id) as { address?: string; customer_name?: string } | undefined
    const ledgerText = [String(ledgerRow?.customer_name ?? '').trim(), String(ledgerRow?.address ?? '').trim()].filter(Boolean).join(' · ') || `账本 #${entry.debt_ledger_id}`
    const amountText = centsToMoney(Number(entry.amount_cents ?? 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const methodText = String(entry.payment_method ?? '').trim() || '未选'
    writeLog(
      db,
      `核对历史资金流水与账本收款：<strong>${escapeHtml(String(entry.date ?? ''))}</strong> · <strong>${escapeHtml(ledgerText)}</strong> · 收入 <strong>+¥${amountText}</strong> · 支付方式：${escapeHtml(methodText)}（账本流水 #${id}）`,
      'account',
      mode === 'exact' ? '收款批量复核' : undefined,
    )
    return {
      ...rowToDebtTx(getDebtTransactionRow(db, id)),
      receiptLedgerIds: [...new Set([Number(tx.ledger_id), entry.debt_ledger_id])],
      receiptPreviousDate: String(tx.date),
    }
  })()
}

/** Supplement the missing daily side of an identified payment. Preserve the original ledger transaction. */
export function recordAccountForDebtReceipt(db: AppDatabase, id: number, expectedVersion?: unknown) {
  return db.transaction(() => {
    const tx = getCashDebtReceipt(db, id)
    if (!tx) throw createValidationError('该账本流水不能补记资金流水')
    if (tx.link_valid === 1) return rowToDebtTx(getDebtTransactionRow(db, id))
    assertCanEditAccountDate(db, String(tx.date ?? ''))
    assertDebtVersion(tx, expectedVersion)
    const previousKey = String(tx.account_key ?? '')
    if (previousKey && getReceiptAccount(db, previousKey)) {
      throw createConflictError('这笔收款已有历史资金流水，请核对已有记录', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    }
    const existingKey = previousKey && db.prepare('SELECT 1 FROM account_entries WHERE sync_key = ?').get(previousKey)
    const syncKey = tx.source_type === LINKED_DEBT_RECEIPT_SOURCE && previousKey && !existingKey
      ? previousKey : `debt-receipt-${randomUUID()}`
    writeDebtReceiptAccountRow(db, syncKey, {
      ledgerId: Number(tx.ledger_id), date: String(tx.date), method: readNullableString(tx.method),
      amountCents: Number(tx.amount_cents), remark: String(tx.remark ?? ''),
    })
    bindDebtReceipt(db, id, syncKey, false)
    const ledgerRow = db.prepare(`
      SELECT l.address, c.name AS customer_name
      FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
      WHERE l.id = ?
    `).get(Number(tx.ledger_id)) as { address?: string; customer_name?: string } | undefined
    const ledgerText = [String(ledgerRow?.customer_name ?? '').trim(), String(ledgerRow?.address ?? '').trim()].filter(Boolean).join(' · ') || `账本 #${tx.ledger_id}`
    const amountText = centsToMoney(Number(tx.amount_cents ?? 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const methodText = readNullableString(tx.method) || '未选'
    const remarkText = String(tx.remark ?? '').trim()
    writeLog(
      db,
      `登记历史收款补记流水：<strong>${escapeHtml(String(tx.date ?? ''))}</strong> · <strong>欠款入账</strong> · 收入 <strong>+¥${amountText}</strong> · 支付方式：${escapeHtml(methodText)} · 关联账本：${escapeHtml(ledgerText)}${remarkText ? ` · 备注：${escapeHtml(remarkText)}` : ''}（账本流水 #${id}）`,
      'account',
    )
    return rowToDebtTx(getDebtTransactionRow(db, id))
  })()
}

export function isSalesOrderNo(orderNo: unknown) {
  const value = String(orderNo ?? '').trim()
  return !!value && !value.startsWith('[')
}

export function assertUniqueDebtOrderNo(db: AppDatabase, orderNo: unknown, excludeTxId?: number | string) {
  const value = String(orderNo ?? '').trim()
  if (debtOrderNoExists(db, value, excludeTxId)) {
    throw createValidationError(`销售单号 ${value} 已经录入过，不能重复记欠款`)
  }
}
