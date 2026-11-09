/**
 * 欠款：客户（debt_customers）、账本（debt_ledgers）、流水（debt_transactions）。
 *
 * 账本余额一律由 recomputeDebtLedger 从流水重算，不做增量累加。
 * 这里也持有 debt_transactions.source_type 的两个取值常量，account 与 reconcile 都要用——
 * 放在本模块（链路下游）而不是 account，否则 debt 会反向依赖 account。
 */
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
  moneyToCents,
  nowLocal,
  readNullableString,
  readPositiveInteger,
  readPositiveNumber,
  requireIsoDate,
  requirePositiveVersion,
  setSetting,
} from '../core'
import {
  writeLog,
} from '../log'
import { PERMISSION_KEYS, createForbiddenError, userHasPermission } from '../permission'
import { recordSalesDebtEvent } from '../salesEvents'

export const ACCOUNT_ENTRY_DEBT_SOURCE = 'ACCOUNT_ENTRY'
export const ACCOUNT_PAYMENT_REMINDER_SOURCE = 'ACCOUNT_PAYMENT_REMINDER'

const DEBT_DEPOSIT_BALANCE_SELECT = `d.deposit_amount_cents AS deposit_total_cents,
  d.deposit_amount_cents - COALESCE((SELECT SUM(dt.amount_cents) FROM debt_transactions dt
    WHERE dt.deposit_id = t.deposit_id AND COALESCE(dt.deleted_at, '') = ''), 0) AS deposit_remaining_cents`

/* ── 账本复核（防私收） ──────────────────────────────────────────────────
 *
 * 地址账本本身证明不了钱进了公司：店员私下收了客户的钱，再往账本里补一笔收款把欠款冲平，
 * 只看账本是发现不了的。能作证的只有每日流水 —— 所以一笔「让欠款变少」的账本流水，
 * 要么对得上一条资金流水，要么就得有复核权限的人看过点头。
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
 * 对应关系靠 source_key 接上：先记流水再记账本时账本那侧认领（findClaimableAccountPaymentReminderKey），
 * 先记账本再记流水时保存流水那侧按同地址、同金额、±7 天找（autoLinkAccountDebtEntries）。
 * 接不上的就是这里要提醒的。不含忽略状态 —— 调用方按 t.reviewed_at 自己分「待处理 / 已忽略」。
 * 口径的起算和复核一样（startDate / enabledAt），起算前的老收款本来就没有流水可对。
 */
export const DEBT_PAYMENT_MISSING_ACCOUNT_SQL = `(
  COALESCE(t.deleted_at, '') = ''
  AND t.type = 'PAYMENT'
  AND t.deposit_id IS NULL
  AND COALESCE(t.method, '') NOT LIKE '%抹零%'
  AND COALESCE(t.method, '') NOT LIKE '%优惠%'
  AND (t.date >= ? OR MAX(COALESCE(t.created_at, ''), COALESCE(t.amended_at, '')) >= ?)
  AND t.source_type <> '${ACCOUNT_ENTRY_DEBT_SOURCE}'
  AND NOT (
    t.source_type = '${ACCOUNT_PAYMENT_REMINDER_SOURCE}'
    AND EXISTS (
      SELECT 1 FROM account_entries a
      WHERE a.sync_key = t.source_key
        AND a.entry_type = '欠款入账'
        AND a.debt_ledger_id = t.ledger_id
        AND a.amount_cents = t.amount_cents
    )
  )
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
    SELECT t.*, d.version AS deposit_version, ${DEBT_DEPOSIT_BALANCE_SELECT},
      CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review,
      CASE WHEN t.reviewed_at = '' AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL} THEN 1 ELSE 0 END AS missing_account_entry
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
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
    const owedCents = getDebtLedgerBalanceCents(db, payment.ledgerId)
    const writeOffCents = moneyToCents(raw.amount)
    if (writeOffCents > owedCents) {
      throw createValidationError(`减免不能超过收款后还欠的 ¥${centsToMoney(Math.max(owedCents, 0)).toFixed(2)}`)
    }
    const writeOff = createSingleDebtTransaction(db, {
      ledgerId: payment.ledgerId,
      type: 'WRITE_OFF',
      amount: raw.amount,
      date: payment.date,
      writeOffReason: raw.reason,
      remark: data.remark,
    }, operatorId)
    return { ...payment, writeOff }
  })
  return createBoth()
}

/** 账本当前还欠多少（分）：欠款加、收款和减免减 */
function getDebtLedgerBalanceCents(db: AppDatabase, ledgerId: number) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS cents
    FROM debt_transactions
    WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
  `).get(ledgerId) as { cents: number }
  return Number(row.cents)
}

function createSingleDebtTransaction(db: AppDatabase, data: DebtTransactionInput, operatorId?: number) {
  const createTx = db.transaction((input: DebtTransactionInput) => {
    const clean = normalizeDebtTransactionInput(input)
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw createValidationError('账本不存在')
    if (ledger.status === 'ARCHIVED') throw createValidationError('已归档账本不可记账')
    assertNotWalkInLedger(db, clean.ledgerId)
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo)
    const autoClaimedKey = clean.type === 'PAYMENT' && !clean.sourceType && !clean.depositId
      ? findClaimableAccountPaymentReminderKey(db, clean.ledgerId, clean.amountCents, clean.date)
      : null
    if (autoClaimedKey) {
      clean.sourceType = ACCOUNT_PAYMENT_REMINDER_SOURCE
      clean.sourceKey = autoClaimedKey
    }
    const reminderSource = clean.sourceType === ACCOUNT_PAYMENT_REMINDER_SOURCE
      ? assertAccountPaymentReminderSource(db, clean)
      : null
    if (reminderSource) {
      // 账本真记上了，用户之前那句「这笔不用提醒」就作废：否则日后这笔收款被删掉，
      // 待办会被一个陈年的忽略标记继续压着不冒头。
      db.prepare("UPDATE account_entries SET payment_reminder_ignored_at = '' WHERE sync_key = ?")
        .run(clean.sourceKey)
    }
    claimDepositForDebtTransaction(db, clean)
    const existingReminder = reminderSource
      ? db.prepare(`
          SELECT *
          FROM debt_transactions
          WHERE source_type = ? AND source_key = ?
          LIMIT 1
        `).get(ACCOUNT_PAYMENT_REMINDER_SOURCE, clean.sourceKey) as Record<string, unknown> | undefined
      : undefined
    if (existingReminder && String(existingReminder.deleted_at ?? '') === '') {
      throw createConflictError('该资金流水的收款待办已被处理', 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED')
    }
    if (existingReminder) {
      db.prepare(`
        UPDATE debt_transactions
        SET ledger_id = ?, type = 'PAYMENT', amount_cents = ?, date = ?, order_no = NULL,
            method = ?, deposit_order_no = ?, deposit_id = ?, remark = ?, deleted_at = ''
        WHERE id = ?
      `).run(
        clean.ledgerId,
        clean.amountCents,
        clean.date,
        clean.method,
        clean.depositOrderNo,
        clean.depositId,
        clean.remark,
        Number(existingReminder.id),
      )
      recomputeDebtLedger(db, Number(existingReminder.ledger_id))
      if (Number(existingReminder.ledger_id) !== clean.ledgerId) recomputeDebtLedger(db, clean.ledgerId)
      writeLog(db, `恢复欠款付款待办：ID ${Number(existingReminder.id)}`, 'other')
      return rowToDebtTx(getDebtTransactionRow(db, Number(existingReminder.id)))
    }
    const result = db.prepare(`
      INSERT INTO debt_transactions
        (ledger_id, type, amount_cents, date, order_no, method, deposit_order_no, deposit_id, remark, write_off_reason, balance_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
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
      nowLocal(),
    )
    if (clean.sourceType) {
      db.prepare(`
        UPDATE debt_transactions
        SET source_type = ?, source_key = ?
        WHERE id = ?
      `).run(clean.sourceType, clean.sourceKey, Number(result.lastInsertRowid))
    }
    recomputeDebtLedger(db, clean.ledgerId)
    recordSalesDebtEvent(db, 'DEBT_ADD', {
      id: Number(result.lastInsertRowid), orderNo: clean.orderNo, ledgerId: clean.ledgerId, amountCents: clean.amountCents,
    }, operatorId)
    writeLog(db, `新增欠款流水：账本 ID ${clean.ledgerId}`, 'other')
    const row = getDebtTransactionRow(db, Number(result.lastInsertRowid))
    return rowToDebtTx(row)
  })
  return createTx(data)
}

export function updateDebtTransaction(db: AppDatabase, txId: number | string, data: DebtTransactionInput, operatorId?: number) {
  const updateTx = db.transaction((rawTxId: number | string, input: DebtTransactionInput) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown> | undefined
    if (!before) throw createValidationError('流水不存在')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw createValidationError('该收款由资金流水自动同步，请在资金流水中修改')
    }
    const clean = normalizeDebtTransactionInput({
      ...input,
      sourceType: input.sourceType ?? before.source_type,
      sourceKey: input.sourceKey ?? before.source_key,
    })
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw createValidationError('账本不存在')
    if (ledger.status === 'ARCHIVED') throw createValidationError('已归档账本不可编辑')
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo, id)
    if (String(before.source_type ?? '') !== ACCOUNT_PAYMENT_REMINDER_SOURCE && clean.sourceType) {
      throw createValidationError('普通账本流水不能伪造资金流水待办来源')
    }
    if (String(before.source_type ?? '') === ACCOUNT_PAYMENT_REMINDER_SOURCE) {
      if (clean.type === 'WRITE_OFF') throw createValidationError('这笔收款对着每日流水，不能改成减免')
      assertAccountPaymentReminderSource(db, clean, id)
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
    const beforeType = String(before.type ?? '')
    const beforeAmountCents = Number(before.amount_cents ?? 0)
    const beforeLedgerId = Number(before.ledger_id)
    if (beforeType === 'DEBT') {
      // 挪到别的地址 = 原地址的欠款整笔没了；改类型、改金额按改后对欠款的影响比
      const afterEffect = clean.type === 'DEBT' ? clean.amountCents : -clean.amountCents
      const reduced = beforeLedgerId !== clean.ledgerId ? beforeAmountCents > 0 : afterEffect < beforeAmountCents
      if (reduced) assertCanReduceDebt(db, operatorId, '改小欠款')
    }
    // 动了钱（金额、类型、地址）：之前的复核作废，并以这次改动的时间重新进入复核口径（enabledAt 那一支）
    if (beforeType !== clean.type || beforeAmountCents !== clean.amountCents || beforeLedgerId !== clean.ledgerId) {
      db.prepare(`
        UPDATE debt_transactions
        SET amended_at = ?, reviewed_at = '', reviewed_by = '', review_note = ''
        WHERE id = ?
      `).run(nowLocal(), id)
    }
    db.prepare(`
      UPDATE debt_transactions
      SET ledger_id = ?, type = ?, amount_cents = ?, date = ?, order_no = ?, method = ?, deposit_order_no = ?, deposit_id = ?, remark = ?, write_off_reason = ?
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
    recomputeDebtLedger(db, beforeLedgerId)
    if (beforeLedgerId !== clean.ledgerId) recomputeDebtLedger(db, clean.ledgerId)
    // 记在改后的账本上；挪到了别的地址的，原地址也记一条（这笔流水从它那里移走了）
    recordSalesDebtEvent(db, 'DEBT_EDIT', {
      id, orderNo: clean.orderNo, ledgerId: clean.ledgerId, amountCents: clean.amountCents,
    }, operatorId)
    if (beforeLedgerId !== clean.ledgerId) {
      recordSalesDebtEvent(db, 'DEBT_EDIT', {
        id, orderNo: before.order_no, ledgerId: beforeLedgerId, amountCents: clean.amountCents,
      }, operatorId)
    }
    writeLog(db, `更新欠款流水：ID ${id}`, 'other')
    const row = getDebtTransactionRow(db, id)
    return rowToDebtTx(row)
  })
  return updateTx(txId, data)
}

export function deleteDebtTransaction(db: AppDatabase, ledgerId: number, txId: number | string, operatorId?: number) {
  const deleteTx = db.transaction((rawLedgerId: number, rawTxId: number | string) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND ledger_id = ? AND COALESCE(deleted_at, '') = ''").get(id, rawLedgerId) as Record<string, unknown> | undefined
    if (!before) throw createValidationError('流水不存在')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw createValidationError('该收款由资金流水自动同步，请在资金流水中删除')
    }
    const ledger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?').get(rawLedgerId) as { status?: string } | undefined
    if (ledger?.status === 'ARCHIVED') throw createValidationError('已归档账本不可删除流水')
    if (String(before.type ?? '') === 'DEBT' && Number(before.amount_cents ?? 0) > 0) {
      assertCanReduceDebt(db, operatorId, '删除欠款')
    }
    const depositId = readPositiveInteger(before.deposit_id)
    if (depositId) releaseDepositFromDebtTransaction(db, depositId, id)
    db.prepare("UPDATE debt_transactions SET deleted_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''").run(nowLocal(), id)
    recomputeDebtLedger(db, rawLedgerId)
    recordSalesDebtEvent(db, 'DEBT_DELETE', {
      id, orderNo: before.order_no, ledgerId: rawLedgerId, amountCents: Number(before.amount_cents ?? 0),
    }, operatorId)
    writeLog(db, `删除欠款流水：ID ${id}`, 'other')
    return { depositId: depositId ?? null }
  })
  return deleteTx(ledgerId, txId)
}

export type NormalizedDebtTransaction = ReturnType<typeof normalizeDebtTransactionInput>

export function getDebtTransactionRow(db: AppDatabase, id: number) {
  return db.prepare(`
    SELECT t.*, d.version AS deposit_version, ${DEBT_DEPOSIT_BALANCE_SELECT},
      CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review,
      CASE WHEN t.reviewed_at = '' AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL} THEN 1 ELSE 0 END AS missing_account_entry
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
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
    WHERE t.ledger_id = ? AND t.reviewed_at = '' AND ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL}
  `).get(ledgerId, ...debtMissingAccountParams(db)) as { n: number }
  if (Number(missing.n) > 0) {
    throw createValidationError(`这个账本还有 ${missing.n} 笔收款在每日流水里没有记录，请先在每日流水补记或忽略`)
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

export function rowToDebtTx(row: Record<string, unknown>) {
  const depositId = readPositiveInteger(row.deposit_id)
  const depositVersion = readPositiveInteger(row.deposit_version)
  return {
    id: Number(row.id),
    ledgerId: Number(row.ledger_id ?? 0),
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
    remark: row.remark ? String(row.remark) : undefined,
    writeOffReason: row.write_off_reason ? String(row.write_off_reason) : undefined,
    balance: centsToMoney(Number(row.balance_cents ?? 0)),
    createdAt: row.created_at == null ? undefined : String(row.created_at),
    needsReview: Number(row.needs_review ?? 0) === 1,
    /** 收款在每日流水里找不到对应的欠款入账、也没被忽略：每日流水页会提醒补记 */
    missingAccountEntry: Number(row.missing_account_entry ?? 0) === 1,
    ...(row.reviewed_at ? {
      reviewedAt: String(row.reviewed_at),
      reviewedBy: String(row.reviewed_by ?? ''),
      reviewNote: String(row.review_note ?? ''),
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
    depositOrderNo: type === 'PAYMENT' ? readNullableString(data.depositOrderNo) : null,
    depositId,
    expectedDepositVersion,
    sourceType,
    sourceKey,
    writeOffReason,
    remark,
  }
}

/**
 * 手动录入的收款，去认领一条还没人管的「欠款入账」待办；认不到就返回 null。
 *
 * 待办的消解条件是 debt_transactions.source_key 对得上 account_entries.sync_key。
 * 走待办快捷入口时前端会把 syncKey 一路带进来，而用户自己翻到地址手录同一笔钱时
 * 什么都不带——于是钱记上了、待办还挂着，只能再点一次快捷入口补一条重复流水。
 * 这里补的就是这一跳：金额和地址都对得上的那笔，就是资金流水在等的那笔。
 *
 * **不比日期**。资金流水记的是钱到账那天，用户往往隔天才想起来补账本，而手录表单的
 * 日期默认是今天，两边天然对不上。这也正是 assertAccountPaymentReminderSource 的
 * 既有口径——它校验 entry_type / 地址 / 金额，从来不看日期。
 *
 * 同地址同金额有多条待认领时，按「日期撞上的优先，其次最早的」取一条：金额既然相同，
 * 认哪条对余额都没区别，剩下的继续挂着，待办笔数仍然对得上真实缺口。
 *
 * 带定金的收款不参与认领：那是定金抵扣，不是资金流水里的现金到账。
 */
export function findClaimableAccountPaymentReminderKey(
  db: AppDatabase,
  ledgerId: number,
  amountCents: number,
  date: string,
) {
  if (!ledgerId || amountCents <= 0) return null
  const row = db.prepare(`
    SELECT a.sync_key
    FROM account_entries a
    WHERE a.entry_type = '欠款入账'
      AND a.debt_ledger_id = ?
      AND a.amount_cents = ?
      AND a.amount_cents > 0
      AND TRIM(COALESCE(a.sync_key, '')) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM debt_transactions t
        WHERE (
            (t.source_type = ? AND t.source_key = a.sync_key)
            OR (
              t.source_type = ?
              AND (t.source_key = a.sync_key OR t.source_key LIKE a.sync_key || ':%')
            )
          )
          AND COALESCE(t.deleted_at, '') = ''
      )
    ORDER BY CASE WHEN a.date = ? THEN 0 ELSE 1 END, a.date ASC, a.id ASC
    LIMIT 1
  `).get(
    ledgerId,
    amountCents,
    ACCOUNT_PAYMENT_REMINDER_SOURCE,
    ACCOUNT_ENTRY_DEBT_SOURCE,
    date,
  ) as { sync_key?: string } | undefined
  return row?.sync_key ? String(row.sync_key) : null
}

/**
 * 反方向的匹配：给一条「欠款入账」，在账本里找那笔**看起来已经记过**的收款。
 *
 * 用在待办的「忽略」上——用户说这笔早就记进账本了，这个函数负责去找证据。
 * 找得到就把两边接上（比单纯藏掉提醒诚实：日后资金流水被删，账本这笔也能被提醒清理）。
 *
 * 和正向认领的区别是**这里必须卡时间窗**。正向的候选池是「当下挂着的几条待办」，
 * 都很新；反向的候选池却是这个地址上**历史所有**没被认领的收款——三个月前那笔同额
 * 现金收款完全符合「同地址 + 同金额」，认上去就是张冠李戴。±7 天既挡掉陈年旧账，
 * 又容得下「钱到账当天记了资金流水、过一两天才补账本」这种正常节奏。
 */
export const ACCOUNT_PAYMENT_MATCH_WINDOW_DAYS = 7

export function findLikelyRecordedLedgerPayment(
  db: AppDatabase,
  ledgerId: number,
  amountCents: number,
  date: string,
) {
  if (!ledgerId || amountCents <= 0) return null
  // 候选不只是「从没关联过」的收款：关联过、但那条资金流水后来被删了 / 改了金额或地址的，
  // 关联已经失效，也要能重新认领。否则删掉流水再按另一天重记一遍，两边会各自挂着提醒
  // （每日流水页说账本这笔没进流水，账本页说流水这笔没进账本），其实是同一笔钱。
  // 还有效的关联不碰。
  const row = db.prepare(`
    SELECT t.id, t.date, t.method, t.remark
    FROM debt_transactions t
    WHERE t.ledger_id = ?
      AND t.type = 'PAYMENT'
      AND t.amount_cents = ?
      AND COALESCE(t.deleted_at, '') = ''
      AND t.deposit_id IS NULL
      AND (
        TRIM(COALESCE(t.source_type, '')) = ''
        OR (
          t.source_type = '${ACCOUNT_PAYMENT_REMINDER_SOURCE}'
          AND NOT EXISTS (
            SELECT 1 FROM account_entries a
            WHERE a.sync_key = t.source_key
              AND a.entry_type = '欠款入账'
              AND a.debt_ledger_id = t.ledger_id
              AND a.amount_cents = t.amount_cents
          )
        )
      )
      AND ABS(julianday(t.date) - julianday(?)) <= ?
    ORDER BY ABS(julianday(t.date) - julianday(?)) ASC, t.id ASC
    LIMIT 1
  `).get(
    ledgerId,
    amountCents,
    date,
    ACCOUNT_PAYMENT_MATCH_WINDOW_DAYS,
    date,
  ) as { id?: number, date?: string, method?: string | null, remark?: string | null } | undefined
  if (!row?.id) return null
  return {
    transactionId: Number(row.id),
    date: String(row.date ?? ''),
    paymentMethod: row.method == null ? '' : String(row.method),
    remark: row.remark == null ? '' : String(row.remark),
  }
}

export function assertAccountPaymentReminderSource(
  db: AppDatabase,
  transaction: ReturnType<typeof normalizeDebtTransactionInput>,
  excludeTxId?: number,
) {
  if (transaction.sourceType !== ACCOUNT_PAYMENT_REMINDER_SOURCE || !transaction.sourceKey) {
    throw createValidationError('付款待办来源信息无效')
  }
  if (transaction.type !== 'PAYMENT') {
    throw createValidationError('付款待办只能补录收款')
  }
  const accountEntry = db.prepare(`
    SELECT entry_type, debt_ledger_id, amount_cents
    FROM account_entries
    WHERE sync_key = ?
    LIMIT 1
  `).get(transaction.sourceKey) as { entry_type?: string, debt_ledger_id?: number, amount_cents?: number } | undefined
  if (!accountEntry || String(accountEntry.entry_type ?? '') !== '欠款入账') {
    throw createValidationError('对应的资金流水不存在或已不是欠款入账')
  }
  if (Number(accountEntry.debt_ledger_id ?? 0) !== transaction.ledgerId) {
    throw createValidationError('付款待办对应的欠款地址已发生变化，请刷新后重试')
  }
  if (Number(accountEntry.amount_cents ?? 0) !== transaction.amountCents) {
    throw createValidationError('付款金额必须与资金流水金额一致')
  }
  const params: unknown[] = [ACCOUNT_PAYMENT_REMINDER_SOURCE, transaction.sourceKey]
  let sql = `
    SELECT id
    FROM debt_transactions
    WHERE source_type = ? AND source_key = ?
      AND COALESCE(deleted_at, '') = ''
  `
  if (excludeTxId) {
    sql += ' AND id <> ?'
    params.push(excludeTxId)
  }
  const existing = db.prepare(sql).get(...params) as { id?: number } | undefined
  if (existing) {
    throw createConflictError('该资金流水的收款待办已被处理', 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED')
  }
  return accountEntry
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
