/**
 * 应用级设置：付款方式、支付方式期初余额、报价单公司抬头。
 *
 * 期初余额一旦开账不可再改（setPaymentInitialBalances 会拒绝二次写入）。
 */
import {
  centsToMoney,
  createConflictError,
  createValidationError,
  escapeHtml,
  getSetting,
  moneyToCents,
  normalizeIsoDate,
  safeParseJson,
  setSetting,
  type AppDatabase,
} from './core'
import { writeLog } from './log'
import { WRITE_OFF_LIKE_METHOD_PATTERN } from './money/debt'

export const DEFAULT_QUOTE_COMPANY_INFO = {
  name: '1+1 瓷砖仓库集合店',
  contact: '专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
  address: '重庆市渝北区云枣路 1 号（导航：云枣路 1 号）',
  footerContact: '唐晨，专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
}

/**
 * 付款方式列表，顺序即全系统各处的显示顺序：下拉、胶囊、期初余额表格都按它排，
 * 第一项还会被当成新记录的默认付款方式。sort_order 为 0 的是「还没排过序」的存量行，
 * 用 rowid 兜底维持它们原来的先后（正常启动时 backfillPaymentMethodSortOrder 已补齐）。
 */
export function getPaymentMethods(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM payment_methods WHERE is_active = 1 ORDER BY sort_order, rowid')
    .all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

/**
 * 含停用的完整列表：设置页、排序、期初余额、引用统计用。
 * 新记录的选项一律用 getPaymentMethods（只有启用的）。
 */
export function getAllPaymentMethods(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM payment_methods ORDER BY sort_order, rowid').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

/** 停用的付款方式名 */
export function getDisabledPaymentMethods(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM payment_methods WHERE is_active = 0 ORDER BY sort_order, rowid')
    .all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function getPaymentInitialBalances(db: AppDatabase) {
  const raw = getSetting(db, 'payment_initial_balances')
  const parsed = safeParseJson(raw)
  const balances = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {}
  const result: Record<string, number> = {}
  for (const method of getAllPaymentMethods(db)) {
    const value = Number(balances[method] ?? 0)
    result[method] = Number.isFinite(value) ? value : 0
  }
  return result
}

export function getPaymentInitialBalanceStatus(db: AppDatabase) {
  return {
    initialized: hasPaymentInitialBalances(db),
    balances: getPaymentInitialBalances(db),
  }
}

export function setPaymentInitialBalances(db: AppDatabase, balances: unknown) {
  if (hasPaymentInitialBalances(db)) {
    throw createValidationError('初始金额已设置，开账后不能再次修改')
  }
  const input = balances && typeof balances === 'object' && !Array.isArray(balances)
    ? balances as Record<string, unknown>
    : {}
  const clean: Record<string, number> = {}
  for (const method of getAllPaymentMethods(db)) {
    const value = Number(input[method] ?? 0)
    clean[method] = Number.isFinite(value) ? value : 0
  }
  setSetting(db, 'payment_initial_balances', JSON.stringify(clean))
  const methodParts = Object.entries(clean)
    .map(([method, amount]) => `${escapeHtml(method)} ¥${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
  const totalAmount = Object.values(clean).reduce((sum, amount) => sum + amount, 0)
  writeLog(
    db,
    `登记支付方式初始金额：${methodParts.join('、')}（合计 <strong>¥${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>）`,
    'account',
  )
  return clean
}

export function getPaymentBalancesBeforeDate(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const result = getPaymentInitialBalances(db)
  const rows = db.prepare(`
    SELECT payment_method AS method, COALESCE(SUM(amount_cents), 0) AS flow_cents
    FROM account_entries
    WHERE date < ? AND payment_method <> ''
    GROUP BY payment_method
  `).all(cleanDate) as { method: string; flow_cents: number | null }[]

  for (const row of rows) {
    const method = row.method
    result[method] = centsToMoney(moneyToCents(result[method] ?? 0) + Number(row.flow_cents ?? 0))
  }
  return result
}

export function getQuoteCompanyInfo(db: AppDatabase) {
  const parsed = safeParseJson(getSetting(db, 'quote_company_info'))
  const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {}
  return {
    name: String(source.name ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.name,
    contact: String(source.contact ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.contact,
    address: String(source.address ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.address,
    footerContact: String(source.footerContact ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.footerContact,
  }
}

export function setQuoteCompanyInfo(db: AppDatabase, input: unknown) {
  const source = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {}
  const companyInfo = {
    name: String(source.name ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.name,
    contact: String(source.contact ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.contact,
    address: String(source.address ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.address,
    footerContact: String(source.footerContact ?? '').trim() || DEFAULT_QUOTE_COMPANY_INFO.footerContact,
  }
  setSetting(db, 'quote_company_info', JSON.stringify(companyInfo))
  writeLog(db, '更新报价单公司信息', 'system')
  return companyInfo
}

export function addPaymentMethod(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('付款方式不能为空')
  // 抹零 / 优惠不是资金渠道，地址账本里用「减免」记（2026-10-16）
  if (WRITE_OFF_LIKE_METHOD_PATTERN.test(clean)) {
    throw createValidationError('抹零、优惠、折让不是付款方式，请在地址账本里用「减免」登记')
  }
  if (clean.includes('定金')) {
    throw createValidationError('定金抵扣不是付款方式，请在收款时选择定金记录')
  }
  const existing = db.prepare('SELECT is_active FROM payment_methods WHERE name = ?').get(clean) as { is_active: number } | undefined
  if (existing && Number(existing.is_active) === 0) {
    throw createValidationError(`付款方式「${clean}」已停用，请在列表里重新启用`)
  }
  // 新增的排在最后，不去打扰已经排好的顺序；重名时 OR IGNORE 会保留原有位置
  const nextRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort FROM payment_methods')
    .get() as { next_sort: number } | undefined
  db.prepare('INSERT OR IGNORE INTO payment_methods (name, sort_order) VALUES (?, ?)')
    .run(clean, Number(nextRow?.next_sort ?? 1))
  writeLog(db, `新增付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

/**
 * 按给定顺序重排付款方式，返回落库后的完整顺序。
 *
 * 只认当前库里真实存在的名字，并且把没出现在入参里的付款方式补到末尾——
 * 别的客户端刚加的一条不该因为这次提交的列表是旧的就被漏掉顺序。
 */
export function reorderPaymentMethods(db: AppDatabase, names: unknown) {
  if (!Array.isArray(names) || names.length === 0) throw createValidationError('请提供付款方式顺序')

  const existing = getAllPaymentMethods(db)
  const known = new Set(existing)
  const ordered: string[] = []
  const seen = new Set<string>()

  for (const raw of names) {
    const clean = String(raw ?? '').trim()
    if (!clean || seen.has(clean) || !known.has(clean)) continue
    seen.add(clean)
    ordered.push(clean)
  }
  for (const name of existing) {
    if (!seen.has(name)) ordered.push(name)
  }
  if (ordered.length === 0) throw createValidationError('没有可排序的付款方式')

  // 拖起来又放回原位也会触发保存，顺序没变就别写库、更别记一条什么都没改的日志
  if (ordered.every((name, index) => existing[index] === name)) return ordered

  const update = db.prepare('UPDATE payment_methods SET sort_order = ? WHERE name = ?')
  db.transaction(() => {
    ordered.forEach((name, index) => update.run(index + 1, name))
  })()
  writeLog(db, `调整付款方式顺序：<strong>${escapeHtml(ordered.join(' → '))}</strong>`, 'system')
  return ordered
}

/**
 * 付款方式是全系统共用的基础项。删掉一个还在用的，已落库的每日流水、定金、欠款
 * 流水和进货付款就会指向一个不存在的账户，期初余额也跟着对不上，而这些记录本身
 * 是没法自动修复的。所以删除前必须把所有引用它的地方查清楚。
 *
 * 软删除的记录一样算数：它们还躺在库里，对账和审计仍会读到这个名字。
 */
interface PaymentMethodUsageSource {
  label: string
  table: string
  column: string
  /** 该表是否有 deleted_at 软删除列 */
  softDelete: boolean
}

const PAYMENT_METHOD_USAGE_SOURCES: PaymentMethodUsageSource[] = [
  { label: '每日流水', table: 'account_entries', column: 'payment_method', softDelete: false },
  { label: '定金记录', table: 'deposit_records', column: 'payment_method', softDelete: true },
  { label: '欠款流水', table: 'debt_transactions', column: 'method', softDelete: true },
  { label: '进货付款', table: 'purchase_records', column: 'pay_method', softDelete: false },
  { label: '备货单付款', table: 'purchase_orders', column: 'pay_method', softDelete: false },
  // 组合支付时单头只记「组合」，用到了哪些方式要看收款明细（老单据启动时已补明细）
  { label: '销售单收退款', table: 'sales_order_payments', column: 'method', softDelete: false },
]

export interface PaymentMethodUsageItem {
  label: string
  /** 正常可见的记录数 */
  count: number
  /** 已软删除、但仍留在库里的记录数 */
  deletedCount: number
}

export interface PaymentMethodUsage {
  name: string
  /** 任意一处有引用（含期初余额）即为 true，此时不允许删除 */
  inUse: boolean
  items: PaymentMethodUsageItem[]
  /** 期初余额里给它记过的金额，0 表示没记过 */
  initialBalance: number
  /** 「每日流水 12 条、期初余额 1200.00 元」；没有引用时是空串 */
  summary: string
  /** 已停用：新记录里不能再选 */
  disabled: boolean
}

function emptyPaymentMethodUsage(name: string): PaymentMethodUsage {
  return {
    name,
    inUse: false,
    items: PAYMENT_METHOD_USAGE_SOURCES.map(source => ({ label: source.label, count: 0, deletedCount: 0 })),
    initialBalance: 0,
    summary: '',
    disabled: false,
  }
}

function summarizePaymentMethodUsage(usage: PaymentMethodUsage) {
  const parts = usage.items
    .filter(item => item.count + item.deletedCount > 0)
    .map(item => (item.deletedCount > 0
      ? `${item.label} ${item.count + item.deletedCount} 条（含已删除 ${item.deletedCount} 条）`
      : `${item.label} ${item.count} 条`))
  if (usage.initialBalance !== 0) parts.push(`期初余额 ${usage.initialBalance.toFixed(2)} 元`)
  return parts.join('、')
}

function buildPaymentMethodUsage(db: AppDatabase, names: string[]) {
  const balances = getPaymentInitialBalances(db)
  const disabled = new Set(getDisabledPaymentMethods(db))
  const map: Record<string, PaymentMethodUsage> = {}
  for (const name of names) map[name] = emptyPaymentMethodUsage(name)

  PAYMENT_METHOD_USAGE_SOURCES.forEach((source, index) => {
    // 表名与列名来自上面的常量表，不是外部输入；付款方式名仍然走参数绑定。
    const deleted = source.softDelete ? "COALESCE(deleted_at, '') <> ''" : '0'
    const rows = db.prepare(`
      SELECT ${source.column} AS method,
             SUM(CASE WHEN ${deleted} THEN 0 ELSE 1 END) AS active_count,
             SUM(CASE WHEN ${deleted} THEN 1 ELSE 0 END) AS deleted_count
      FROM ${source.table}
      WHERE ${source.column} IS NOT NULL AND TRIM(${source.column}) <> ''
      GROUP BY ${source.column}
    `).all() as { method: unknown, active_count: number | null, deleted_count: number | null }[]

    for (const row of rows) {
      const usage = map[String(row.method ?? '').trim()]
      if (!usage) continue
      usage.items[index].count = Number(row.active_count ?? 0)
      usage.items[index].deletedCount = Number(row.deleted_count ?? 0)
    }
  })

  for (const usage of Object.values(map)) {
    const balance = Number(balances[usage.name] ?? 0)
    usage.initialBalance = Number.isFinite(balance) ? balance : 0
    usage.inUse = usage.initialBalance !== 0
      || usage.items.some(item => item.count > 0 || item.deletedCount > 0)
    usage.summary = summarizePaymentMethodUsage(usage)
    usage.disabled = disabled.has(usage.name)
  }
  return map
}

/** 全部付款方式的引用情况，设置页用它决定哪些还能删。 */
export function getPaymentMethodUsageMap(db: AppDatabase) {
  return buildPaymentMethodUsage(db, getAllPaymentMethods(db))
}

export function getPaymentMethodUsage(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  return buildPaymentMethodUsage(db, [clean])[clean] ?? emptyPaymentMethodUsage(clean)
}

export function deletePaymentMethod(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('付款方式不能为空')

  const usage = getPaymentMethodUsage(db, clean)
  if (usage.inUse) {
    throw createConflictError(
      `付款方式「${clean}」仍被使用（${usage.summary}），不能删除`,
      'PAYMENT_METHOD_IN_USE',
    )
  }

  const result = db.prepare('DELETE FROM payment_methods WHERE name = ?').run(clean)
  if (result.changes === 0) throw createValidationError('付款方式不存在')
  writeLog(db, `删除付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

/** 现在账上还剩多少（分）：期初余额 + 全部每日流水。只有每日流水动余额，定金、欠款、进货付款不算 */
export function getPaymentMethodBalanceCents(db: AppDatabase, name: string) {
  const initial = moneyToCents(getPaymentInitialBalances(db)[name] ?? 0)
  const row = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM account_entries WHERE payment_method = ?')
    .get(name) as { cents: number | null } | undefined
  return initial + Number(row?.cents ?? 0)
}

/**
 * 停用 / 重新启用付款方式。被记录引用着删不掉、又不想再用的（典型是老版本的「抹零/优惠」）就停用：
 * 新记录的选项里不再出现，历史记录照旧显示名字，对账和审计都不受影响。
 *
 * · 账上还有钱的不能停用：停用后每日流水的余额条里就没有它了，这笔钱会从合计里凭空消失。
 * · 至少留一个启用的：新记录的默认付款方式取第一个启用的。
 * · 名字带抹零 / 优惠 / 折让的不能再启用：它们不是付款方式（启动迁移也会把它们停用）。
 */
export function setPaymentMethodActive(db: AppDatabase, name: unknown, active: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('付款方式不能为空')
  const row = db.prepare('SELECT is_active FROM payment_methods WHERE name = ?').get(clean) as { is_active: number } | undefined
  if (!row) throw createValidationError('付款方式不存在')
  const nextActive = active === true || active === 1 || active === '1'
  if ((Number(row.is_active) === 1) === nextActive) return

  if (nextActive) {
    if (WRITE_OFF_LIKE_METHOD_PATTERN.test(clean)) {
      throw createValidationError('抹零、优惠、折让不是付款方式，不能启用；地址账本里请用「减免」登记')
    }
    if (clean.includes('定金')) {
      throw createValidationError('名称含「定金」的不是付款方式，不能启用；定金抵扣请在收款时选择定金记录')
    }
  } else {
    if (getPaymentMethods(db).length <= 1) throw createValidationError('至少要保留一个启用的付款方式')
    const balanceCents = getPaymentMethodBalanceCents(db, clean)
    if (balanceCents !== 0) {
      throw createConflictError(
        `「${clean}」账上还有 ${centsToMoney(balanceCents).toFixed(2)} 元，先在每日流水里转到别的账户、余额为 0 后再停用`,
        'PAYMENT_METHOD_HAS_BALANCE',
      )
    }
  }

  db.prepare('UPDATE payment_methods SET is_active = ? WHERE name = ?').run(nextActive ? 1 : 0, clean)
  writeLog(db, `${nextActive ? '启用' : '停用'}付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

export function hasPaymentInitialBalances(db: AppDatabase) {
  return getSetting(db, 'payment_initial_balances') !== ''
}
