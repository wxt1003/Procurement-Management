/**
 * 库存预警规则（M6）。在「库存管理 › 库存预警」页签最下方维护，全局生效，不分仓库、不分客户。
 * 原型见 specs/002-inventory/prototypes/stock-alerts.html。
 *
 * · 负库存：始终开启、不设阈值，所以这里没有它的开关——负数说明账实已经对不上，不该被静音。
 *   拦不拦出库是另一回事，由负库存策略决定（stock.ts）。
 * · 呆滞天数沿用 M6 先上线的 `stock_stale_days` 键，其余存在 `stock_alert_rules`（JSON）。
 *   分两处存是为了不迁移已经存过的天数。
 * · 读的时候逐项兜底（存坏了按默认），写的时候逐项校验、不合法直接拒绝——
 *   界面已经拦过一遍，到这里还不合法说明是绕过界面调的接口，静默改成别的值只会让人困惑。
 *
 * 只依赖 core：stock.ts（呆滞统计）和 stockAlert.ts（预警列表）都要读它。
 *
 * **DF 的显示名称**（2026-10-01 用户要求，方案 A）也在这一页配置、存在这里：
 * 库里照旧存 `DF`（schema.ts DEFAULT_COLOR_CODE），只有界面、打印、导出、提示文字换成这个名字。
 * 录入时填这个名字等于填 DF——由 stock.ts 的 normalizeColorCode 统一换回去，
 * 所以它**不能和任何已有的真实色号同名**，否则那个色号的货会被悄悄并进 DF。
 */
import { createValidationError, getSetting, safeParseJson, setSetting, type AppDatabase } from './core'
import { writeLog } from './log'

export interface StockAlertRules {
  /** DF 混池占比超阈值时提醒 */
  dfEnabled: boolean
  /** DF 占比阈值，百分数 1~100 */
  dfThresholdPct: number
  staleEnabled: boolean
  /** 超过多少天没有销售出库算呆滞，1~3650 */
  staleDays: number
  /** 低库存默认关闭：几千个档案里只有几百个动过，全开会被无意义的提醒淹掉 */
  lowStockEnabled: boolean
  /** 编号合计结存低于它算低库存（按各编号自己的单位），≥ 0 */
  lowStockQty: number
  /** 只看近多少天卖过的编号，1~3650——很久没卖的老款不该一直挂在低库存里 */
  lowStockSalesDays: number
  /**
   * 低库存排除只走过调货的编号（2026-10-16 用户定，默认开）：有调货记录、从没开过采购单的编号随到随调、
   * 不备货，结存低是常态。备过货的编号哪怕偶尔也调货，照常预警
   */
  lowStockExcludeDirect: boolean
  /**
   * 调货开单追踪（2026-10-29 用户定）：审核入库时标了「追踪」的进货，入库满 trackDays 天还没有对上销售单，
   * 在销售单列表页出横幅。池子和匹配规则见 directTrack.ts
   */
  trackEnabled: boolean
  /** 入库满多少天还没开单就提醒，1~3650，默认 3 */
  trackDays: number
  /** DF（没有色号的混池批次）在界面上显示成什么。只改显示，库里仍存 DF */
  dfLabel: string
}

export const DEFAULT_STOCK_ALERT_RULES: StockAlertRules = {
  dfEnabled: true,
  dfThresholdPct: 40,
  staleEnabled: true,
  staleDays: 90,
  lowStockEnabled: false,
  lowStockQty: 20,
  lowStockSalesDays: 90,
  lowStockExcludeDirect: true,
  trackEnabled: true,
  trackDays: 3,
  dfLabel: 'DF',
}

const RULES_KEY = 'stock_alert_rules'
const STALE_DAYS_KEY = 'stock_stale_days'
const DF_LABEL_KEY = 'stock_df_label'
const DF_CODE = 'DF'
const DF_LABEL_MAX = 12

const isDays = (value: number) => Number.isInteger(value) && value >= 1 && value <= 3650

export function getStockAlertRules(db: AppDatabase): StockAlertRules {
  const parsed = safeParseJson(getSetting(db, RULES_KEY))
  const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  const bool = (key: keyof StockAlertRules) =>
    typeof raw[key] === 'boolean' ? raw[key] as boolean : DEFAULT_STOCK_ALERT_RULES[key] as boolean
  const num = (key: keyof StockAlertRules, valid: (value: number) => boolean) => {
    const value = Number(raw[key])
    return raw[key] != null && valid(value) ? value : DEFAULT_STOCK_ALERT_RULES[key] as number
  }
  return {
    dfEnabled: bool('dfEnabled'),
    dfThresholdPct: num('dfThresholdPct', value => Number.isInteger(value) && value >= 1 && value <= 100),
    staleEnabled: bool('staleEnabled'),
    staleDays: getStockStaleDays(db),
    lowStockEnabled: bool('lowStockEnabled'),
    lowStockQty: num('lowStockQty', value => Number.isFinite(value) && value >= 0),
    lowStockSalesDays: num('lowStockSalesDays', isDays),
    lowStockExcludeDirect: bool('lowStockExcludeDirect'),
    trackEnabled: bool('trackEnabled'),
    trackDays: num('trackDays', isDays),
    dfLabel: getDfLabel(db),
  }
}

/** DF 的显示名称；没配过（或存坏了）就是 DF 本身 */
export function getDfLabel(db: AppDatabase): string {
  const value = getSetting(db, DF_LABEL_KEY).trim()
  return value && value.length <= DF_LABEL_MAX ? value : DF_CODE
}

/**
 * 进货记录 / 采购单上的色号落库前用：填的是 DF 的显示名称就存 DF，其余原样（留空仍是留空）。
 * 和 stock.ts 的 normalizeColorCode 的区别是不把空值补成 DF——进货记录上留空是常态，界面显示「—」。
 */
export function storedColorCode(db: AppDatabase, value: unknown): string {
  const text = String(value ?? '').trim()
  if (text && text.toLowerCase() === getDfLabel(db).toLowerCase()) return DF_CODE
  return text
}

/** 提示文字、报告里要给人看的色号：DF 换成显示名称，其余原样 */
export function displayColorCode(db: AppDatabase, colorCode: string): string {
  return colorCode === DF_CODE ? getDfLabel(db) : colorCode
}

/**
 * 显示名称不能和已有的真实色号同名（不分大小写）：录入时填这个名字会被当成 DF，
 * 同名的那个色号以后就再也录不进去了，而且新录的货会悄悄并进 DF。
 * 查流水（已有批次）和各类单据明细（含还没过账的草稿、待入库的进货记录）。
 */
function findColorCodeClash(db: AppDatabase, label: string): string | null {
  const row = db.prepare(`
    SELECT color_code FROM (
      SELECT color_code FROM stock_movements
      UNION SELECT color_code FROM stock_inbound_items
      UNION SELECT color_code FROM sales_order_items
      UNION SELECT color_code FROM stock_count_items
      UNION SELECT color_code FROM purchase_records
    )
    WHERE color_code = ? COLLATE NOCASE AND color_code <> ?
    LIMIT 1
  `).get(label, DF_CODE) as { color_code: string } | undefined
  return row?.color_code ?? null
}

export function getStockStaleDays(db: AppDatabase): number {
  const value = Number(getSetting(db, STALE_DAYS_KEY))
  return isDays(value) ? value : DEFAULT_STOCK_ALERT_RULES.staleDays
}

/** 整体保存；传进来缺的字段沿用当前值 */
export function setStockAlertRules(db: AppDatabase, input: unknown): StockAlertRules {
  const patch = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const next: StockAlertRules = { ...getStockAlertRules(db) }

  const readBool = (key: 'dfEnabled' | 'staleEnabled' | 'lowStockEnabled' | 'lowStockExcludeDirect' | 'trackEnabled', label: string) => {
    if (patch[key] === undefined) return
    if (typeof patch[key] !== 'boolean') throw createValidationError(`${label}的开关应为是 / 否`)
    next[key] = patch[key] as boolean
  }
  const readNum = (
    key: 'dfThresholdPct' | 'staleDays' | 'lowStockQty' | 'lowStockSalesDays' | 'trackDays',
    valid: (value: number) => boolean,
    message: string,
  ) => {
    if (patch[key] === undefined) return
    const value = Number(patch[key])
    if (patch[key] === null || patch[key] === '' || !valid(value)) throw createValidationError(message)
    next[key] = value
  }

  readBool('dfEnabled', 'DF 占比提醒')
  readBool('staleEnabled', '呆滞提醒')
  readBool('lowStockEnabled', '低库存提醒')
  readBool('lowStockExcludeDirect', '低库存排除调货编号')
  readBool('trackEnabled', '调货开单提醒')
  readNum('dfThresholdPct', value => Number.isInteger(value) && value >= 1 && value <= 100, 'DF 占比阈值应为 1 ~ 100 之间的整数')
  readNum('staleDays', isDays, '呆滞天数应为 1 ~ 3650 之间的整数')
  readNum('lowStockQty', value => Number.isFinite(value) && value >= 0 && value <= 1e9, '低库存阈值不能为负数')
  readNum('lowStockSalesDays', isDays, '低库存的「近 N 天卖过」应为 1 ~ 3650 之间的整数')
  readNum('trackDays', isDays, '调货开单提醒的天数应为 1 ~ 3650 之间的整数')
  if (patch.dfLabel !== undefined) {
    const label = String(patch.dfLabel ?? '').trim()
    if (!label) throw createValidationError('DF 的显示名称不能为空；想恢复原样就填 DF')
    if (label.length > DF_LABEL_MAX) throw createValidationError(`DF 的显示名称最多 ${DF_LABEL_MAX} 个字`)
    const clash = findColorCodeClash(db, label)
    if (clash) {
      throw createValidationError(
        `「${label}」和已有的色号「${clash}」重名。录入时填这个名字会被当成 DF，${clash} 那批货就分不开了，请换一个名字`,
      )
    }
    next.dfLabel = label
  }

  const { staleDays, dfLabel, ...rest } = next
  setSetting(db, STALE_DAYS_KEY, String(staleDays))
  setSetting(db, DF_LABEL_KEY, dfLabel)
  setSetting(db, RULES_KEY, JSON.stringify(rest))
  writeLog(db, '更新库存预警规则', 'system')
  return getStockAlertRules(db)
}
