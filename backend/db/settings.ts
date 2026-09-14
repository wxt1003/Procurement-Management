/**
 * 应用级设置：付款方式、支付方式期初余额、报价单公司抬头。
 *
 * 期初余额一旦开账不可再改（setPaymentInitialBalances 会拒绝二次写入）。
 */
import {
  centsToMoney,
  escapeHtml,
  getSetting,
  moneyToCents,
  normalizeIsoDate,
  safeParseJson,
  setSetting,
  type AppDatabase,
} from './core'
import { writeLog } from './log'

export const DEFAULT_QUOTE_COMPANY_INFO = {
  name: '1+1 瓷砖仓库集合店',
  contact: '专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
  address: '重庆市渝北区云枣路 1 号（导航：云枣路 1 号）',
  footerContact: '唐晨，专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
}

export function getPaymentMethods(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM payment_methods ORDER BY rowid').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function getPaymentInitialBalances(db: AppDatabase) {
  const raw = getSetting(db, 'payment_initial_balances')
  const parsed = safeParseJson(raw)
  const balances = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {}
  const result: Record<string, number> = {}
  for (const method of getPaymentMethods(db)) {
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
    throw new Error('初始金额已设置，开账后不能再次修改')
  }
  const input = balances && typeof balances === 'object' && !Array.isArray(balances)
    ? balances as Record<string, unknown>
    : {}
  const clean: Record<string, number> = {}
  for (const method of getPaymentMethods(db)) {
    const value = Number(input[method] ?? 0)
    clean[method] = Number.isFinite(value) ? value : 0
  }
  setSetting(db, 'payment_initial_balances', JSON.stringify(clean))
  writeLog(db, '更新支付方式初始金额', 'system')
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
  if (!clean) throw new Error('付款方式不能为空')
  db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)').run(clean)
  writeLog(db, `新增付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

export function deletePaymentMethod(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('付款方式不能为空')
  db.prepare('DELETE FROM payment_methods WHERE name = ?').run(clean)
  writeLog(db, `删除付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

export function hasPaymentInitialBalances(db: AppDatabase) {
  return getSetting(db, 'payment_initial_balances') !== ''
}
