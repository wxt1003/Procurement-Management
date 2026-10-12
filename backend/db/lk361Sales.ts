/**
 * lk361 旧系统的销售汇总：导入、状态、停用日。数据分析看板的同比和停用日前的数字从这里取。
 *
 * · 只导汇总（按天 / 编号 × 月 / 编号 × 天），不导原始单据——原始存档 468MB，
 *   汇总合计约 3.5MB（2026-10-12 实测，用户定）。
 * · 口径：lk361 销售出库单（601）与销售退货单（602），只取 ifred = 0 的单据。
 *   ifred = 1 是被红冲的原单、ifred = 2 是冲销单，两两相抵，只取 0 即净额。
 *   金额取明细 total_money，成本取明细 cost_money（lk361 自己的成本价）。
 * · 加工费、运费、上楼费在 lk361 里是当商品开在明细里的（名称以「费」结尾）：
 *   算进销售额，不算进毛利、不进编号汇总——和新系统的单据费用同一口径。
 * · 停用日：这一天及以前的日期取 lk361 汇总，之后取新系统单据。没设时取已导入数据的最后一天；
 *   本库没有 lk361 数据（渝北以外的门店）时一律不切，全部用新系统。
 */
import Database from 'better-sqlite3'
import { type AppDatabase, createValidationError, getSetting, nowLocal, setSetting } from './core'
import { writeLog } from './log'
import { shiftIsoDate } from './stock'

const CUTOFF_KEY = 'lk361_cutoff_date'
const IMPORTED_AT_KEY = 'lk361_sales_imported_at'
/** 编号 × 天的汇总只留最后这么多天（13 个月），更早的按月看 */
const GOODS_DAY_KEEP_DAYS = 400
/** lk361 明细里的收费项目（加工费、运费、上楼费……） */
const FEE_LINE_SQL = `COALESCE(l.goods_name, '') LIKE '%费'`

export interface Lk361SalesStatus {
  /** 已导入的第一天 / 最后一天；没有数据为空串 */
  firstDate: string
  lastDate: string
  days: number
  importedAt: string
  /** 设置里填的停用日；没填为空串 */
  cutoffSetting: string
  /** 实际生效的停用日（没填时 = lastDate）；本库没有 lk361 数据时为空串 */
  effectiveCutoff: string
}

export function getLk361SalesStatus(db: AppDatabase): Lk361SalesStatus {
  const row = db.prepare('SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS days FROM lk361_sales_daily')
    .get() as { first: string | null; last: string | null; days: number }
  return {
    firstDate: row.first ?? '',
    lastDate: row.last ?? '',
    days: Number(row.days ?? 0),
    importedAt: getSetting(db, IMPORTED_AT_KEY),
    cutoffSetting: getSetting(db, CUTOFF_KEY),
    effectiveCutoff: getEffectiveLk361Cutoff(db),
  }
}

export function getEffectiveLk361Cutoff(db: AppDatabase): string {
  const last = (db.prepare('SELECT MAX(date) AS last FROM lk361_sales_daily').get() as { last: string | null }).last
  if (!last) return ''
  return getSetting(db, CUTOFF_KEY) || last
}

export function setLk361Cutoff(db: AppDatabase, value: unknown): Lk361SalesStatus {
  const text = String(value ?? '').trim()
  if (text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) throw createValidationError('停用日格式应为 YYYY-MM-DD')
  setSetting(db, CUTOFF_KEY, text)
  writeLog(db, text ? `设置 lk361 停用日：${text}` : '清除 lk361 停用日（按已导入数据的最后一天）', 'system')
  return getLk361SalesStatus(db)
}

export interface Lk361SalesImportResult {
  days: number
  goodsMonthRows: number
  goodsDayRows: number
  firstDate: string
  lastDate: string
}

/**
 * 从 lk361 存档（lk361/lk361_archive.db）整表重写三张汇总表。可反复运行：先清后写，在一个事务里。
 * until：只导这一天及以前（停用后再导一次，避免把停用后补录的单据算进来）。
 */
export function importLk361Sales(db: AppDatabase, archivePath: string, options: { until?: string } = {}): Lk361SalesImportResult {
  const until = options.until?.trim() || '9999-12-31'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw createValidationError('截止日期格式应为 YYYY-MM-DD')
  const archive = new Database(archivePath, { readonly: true, fileMustExist: true })
  try {
    const where = `b.ifred = 0 AND b.billtype IN (601, 602) AND b.billdate <= ?`
    const signed = (column: string) => `CASE WHEN b.billtype = 601 THEN l.${column} ELSE -l.${column} END`
    const daily = archive.prepare(`
      SELECT b.billdate AS date,
        CAST(ROUND(SUM(CASE WHEN b.billtype = 601 THEN l.total_money ELSE 0 END) * 100) AS INTEGER) AS out_cents,
        CAST(ROUND(SUM(CASE WHEN b.billtype = 602 THEN l.total_money ELSE 0 END) * 100) AS INTEGER) AS refund_cents,
        CAST(ROUND(SUM(CASE WHEN b.billtype = 601 AND NOT ${FEE_LINE_SQL} THEN COALESCE(l.cost_money, 0) ELSE 0 END) * 100) AS INTEGER) AS out_cost_cents,
        CAST(ROUND(SUM(CASE WHEN b.billtype = 602 AND NOT ${FEE_LINE_SQL} THEN COALESCE(l.cost_money, 0) ELSE 0 END) * 100) AS INTEGER) AS refund_cost_cents,
        CAST(ROUND(SUM(CASE WHEN ${FEE_LINE_SQL} THEN ${signed('total_money')} ELSE 0 END) * 100) AS INTEGER) AS fee_cents,
        COUNT(DISTINCT CASE WHEN b.billtype = 601 THEN b.billid END) AS out_orders
      FROM lk_bill b JOIN lk_bill_line l ON l.billid = b.billid
      WHERE ${where}
      GROUP BY b.billdate
    `).all(until) as Array<Record<string, number | string>>
    if (!daily.length) throw createValidationError('lk361 存档里没有销售单据')
    const lastDate = String(daily[daily.length - 1].date)
    const goodsSelect = (period: string) => `
      SELECT ${period} AS period, COALESCE(l.goods_name, '') AS code, COALESCE(l.spec, '') AS spec,
        CAST(ROUND(SUM(${signed('total_money')}) * 100) AS INTEGER) AS net_cents,
        CAST(ROUND(SUM(${signed('cost_money')}) * 100) AS INTEGER) AS net_cost_cents,
        ROUND(SUM(${signed('qty')}), 4) AS net_qty
      FROM lk_bill b JOIN lk_bill_line l ON l.billid = b.billid
      WHERE ${where} AND NOT ${FEE_LINE_SQL}`
    const goodsMonth = archive.prepare(`${goodsSelect('substr(b.billdate, 1, 7)')} GROUP BY 1, 2, 3`).all(until) as Array<Record<string, number | string>>
    const goodsDay = archive.prepare(`${goodsSelect('b.billdate')} AND b.billdate >= ? GROUP BY 1, 2, 3`)
      .all(until, shiftIsoDate(lastDate, -GOODS_DAY_KEEP_DAYS)) as Array<Record<string, number | string>>

    db.transaction(() => {
      db.prepare('DELETE FROM lk361_sales_daily').run()
      db.prepare('DELETE FROM lk361_sales_goods_month').run()
      db.prepare('DELETE FROM lk361_sales_goods_day').run()
      const insDaily = db.prepare(`
        INSERT INTO lk361_sales_daily (date, out_cents, refund_cents, out_cost_cents, refund_cost_cents, fee_cents, out_orders)
        VALUES (@date, @out_cents, @refund_cents, @out_cost_cents, @refund_cost_cents, @fee_cents, @out_orders)
      `)
      for (const row of daily) insDaily.run(row)
      const insMonth = db.prepare(`
        INSERT INTO lk361_sales_goods_month (month, code, spec, net_cents, net_cost_cents, net_qty)
        VALUES (@period, @code, @spec, @net_cents, @net_cost_cents, @net_qty)
      `)
      for (const row of goodsMonth) insMonth.run(row)
      const insDay = db.prepare(`
        INSERT INTO lk361_sales_goods_day (date, code, spec, net_cents, net_cost_cents, net_qty)
        VALUES (@period, @code, @spec, @net_cents, @net_cost_cents, @net_qty)
      `)
      for (const row of goodsDay) insDay.run(row)
      setSetting(db, IMPORTED_AT_KEY, nowLocal())
    })()

    const result = {
      days: daily.length,
      goodsMonthRows: goodsMonth.length,
      goodsDayRows: goodsDay.length,
      firstDate: String(daily[0].date),
      lastDate,
    }
    writeLog(db, `导入 lk361 销售汇总：${result.firstDate} ~ ${result.lastDate}，${result.days} 天`, 'system')
    return result
  } finally {
    archive.close()
  }
}
