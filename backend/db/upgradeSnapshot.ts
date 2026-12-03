/**
 * 升级前后核心账目核对快照（Upgrade Reconciliation Snapshots）。
 *
 * 解决升级新版本（尤其是涉及数据库迁移时）担心出现“静默算错账/迁移异常”的问题：
 * 1. 业务口径与各核心页面保持严格一致：
 *    - 欠款总额：未归档账本余额 > 0 之和（同 debt.ts getDebtDashboardStats）
 *    - 销售额：已过账、未红冲的出库/退货净额，含单据费用并加回定金抵扣（同 analytics.ts / sales.ts）
 *    - 各账户余额：期初余额 + 全部每日流水（同 settings.ts getPaymentMethodBalanceCents）
 *    - 库存金额：全仓正库存 × 批次加权平均入库成本（同 stock.ts getStockStats，不受请求上下文权限限制）
 *    - 定金待抵扣余额与核心业务表行数
 * 2. 跨天升级不误报：当日/当月销售额锚定基准快照的 businessDate/businessMonth，
 *    核对时按同一业务日期重算并比对；同时核对全库历史累计销售额。
 * 3. 数据存于每家门店库自身的 app_settings 中，无需修改表结构或提升 schema_version，
 *    天然多门店隔离，并随数据库备份一并留存。
 */
import crypto from 'node:crypto'
import packageJson from '../../package.json'
import { CURRENT_SCHEMA_VERSION } from '../schema'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  getSetting,
  moneyToCents,
  nowLocal,
  setSetting,
} from './core'
import { writeLog } from './log'
import { DEBT_LEDGER_TOTALS_SQL } from './money/debt'
import { SALES_ORDER_ACTUAL_CENTS_SQL } from './salesAmount'
import { batchAverageCostSql } from './salesCost'
import { getAllPaymentMethods, getPaymentInitialBalances } from './settings'

export const UPGRADE_SNAPSHOTS_SETTING = 'upgrade_reconcile_snapshots'
export const UPGRADE_REPORTS_SETTING = 'upgrade_reconcile_reports'

const MAX_MANUAL_SNAPSHOTS = 20
const MAX_AUTO_SNAPSHOTS = 15
const MAX_REPORTS = 15

export type UpgradeSnapshotTrigger = 'manual' | 'backup' | 'auto-shutdown'

export interface UpgradeSnapshotAccountItem {
  name: string
  balanceCents: number
  active: boolean
}

export interface UpgradeSnapshotMetrics {
  businessDate: string
  businessMonth: string
  debt: {
    totalDebtCents: number
    totalCreditCents: number
    netDebtCents: number
    debtorLedgerCount: number
    activeTxCount: number
  }
  sales: {
    dayNetCents: number
    dayOutOrderCount: number
    monthNetCents: number
    monthOutOrderCount: number
    allTimeNetCents: number
    allTimeOutOrderCount: number
    allTimeReturnOrderCount: number
  }
  accounts: {
    totalBalanceCents: number
    entriesCount: number
    entriesNetCents: number
    items: UpgradeSnapshotAccountItem[]
  }
  stock: {
    positiveValueCents: number | null
    positiveCostedRows: number
    positiveCostMissingRows: number
    totalQty: number
    activeGoodsCount: number
    activeBalanceRows: number
    negativeRows: number
    movementCount: number
  }
  deposits: {
    pendingRemainingCents: number
    pendingCount: number
  }
  counts: {
    goodsCount: number
    customerCount: number
    purchaseRecordCount: number
    purchaseOrderCount: number
  }
}

export interface UpgradeReconcileSnapshot {
  id: string
  createdAt: string
  appVersion: string
  schemaVersion: number
  trigger: UpgradeSnapshotTrigger
  note: string
  createdBy: string
  metrics: UpgradeSnapshotMetrics
}

export type UpgradeDiffKind = 'money' | 'qty' | 'count'
export type UpgradeDiffGroup = 'debt' | 'sales' | 'accounts' | 'stock' | 'deposits' | 'counts'

export interface UpgradeDiffItem {
  key: string
  group: UpgradeDiffGroup
  label: string
  kind: UpgradeDiffKind
  before: number | null
  after: number | null
  diff: number | null
  matched: boolean
}

export interface UpgradeCompareResult {
  baselineId: string
  baselineCreatedAt: string
  baselineAppVersion: string
  baselineSchemaVersion: number
  baselineTrigger: UpgradeSnapshotTrigger
  baselineNote: string
  businessDate: string
  businessMonth: string
  comparedAt: string
  currentAppVersion: string
  currentSchemaVersion: number
  status: 'MATCH' | 'DIFF'
  diffCount: number
  totalChecked: number
  items: UpgradeDiffItem[]
}

export interface UpgradeReconcileReport extends UpgradeCompareResult {
  id: string
  migrationBackupPath: string | null
  acknowledgedAt: string
}

export interface UpgradeReconcileOverview {
  currentAppVersion: string
  currentSchemaVersion: number
  live: UpgradeSnapshotMetrics
  latestAutoReport: UpgradeReconcileReport | null
  reports: UpgradeReconcileReport[]
  snapshots: UpgradeReconcileSnapshot[]
  liveComparison: UpgradeCompareResult | null
}

function roundQty(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function normalizeBusinessDate(raw?: string): string {
  const clean = String(raw ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean
  return nowLocal().slice(0, 10)
}

function currentSchemaVersionOf(db: AppDatabase): number {
  const raw = Number(getSetting(db, 'schema_version'))
  return Number.isFinite(raw) && raw > 0 ? raw : CURRENT_SCHEMA_VERSION
}

function safeParseArray<T>(raw: string): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

export function listUpgradeSnapshots(db: AppDatabase): UpgradeReconcileSnapshot[] {
  return safeParseArray<UpgradeReconcileSnapshot>(getSetting(db, UPGRADE_SNAPSHOTS_SETTING))
    .filter(item => item && typeof item.id === 'string' && item.metrics)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function saveUpgradeSnapshots(db: AppDatabase, snapshots: UpgradeReconcileSnapshot[]) {
  const sorted = [...snapshots].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const manuals = sorted.filter(item => item.trigger === 'manual').slice(0, MAX_MANUAL_SNAPSHOTS)
  const autos = sorted.filter(item => item.trigger !== 'manual').slice(0, MAX_AUTO_SNAPSHOTS)
  const merged = [...manuals, ...autos].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  setSetting(db, UPGRADE_SNAPSHOTS_SETTING, JSON.stringify(merged))
}

export function listUpgradeReports(db: AppDatabase): UpgradeReconcileReport[] {
  return safeParseArray<UpgradeReconcileReport>(getSetting(db, UPGRADE_REPORTS_SETTING))
    .filter(item => item && typeof item.id === 'string' && Array.isArray(item.items))
    .sort((a, b) => b.comparedAt.localeCompare(a.comparedAt))
}

function saveUpgradeReports(db: AppDatabase, reports: UpgradeReconcileReport[]) {
  const trimmed = [...reports]
    .sort((a, b) => b.comparedAt.localeCompare(a.comparedAt))
    .slice(0, MAX_REPORTS)
  setSetting(db, UPGRADE_REPORTS_SETTING, JSON.stringify(trimmed))
}

/** 采集当前数据库的核心总账指标（当日/当月销售额锚定 businessDate） */
export function computeUpgradeSnapshotMetrics(db: AppDatabase, businessDateInput?: string): UpgradeSnapshotMetrics {
  const businessDate = normalizeBusinessDate(businessDateInput)
  const businessMonth = businessDate.slice(0, 7)

  // 1. 欠款与应收（未归档账本）
  const ledgerRows = db.prepare(`
    SELECT total_cents
    FROM (${DEBT_LEDGER_TOTALS_SQL})
    WHERE UPPER(COALESCE(status, 'ACTIVE')) <> 'ARCHIVED'
  `).all() as Array<{ total_cents: number }>

  let totalDebtCents = 0
  let totalCreditCents = 0
  let debtorLedgerCount = 0
  for (const row of ledgerRows) {
    const cents = Number(row.total_cents ?? 0)
    if (cents > 0) {
      totalDebtCents += cents
      debtorLedgerCount += 1
    } else if (cents < 0) {
      totalCreditCents += Math.abs(cents)
    }
  }
  const debtTxRow = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM debt_transactions
    WHERE COALESCE(deleted_at, '') = ''
  `).get() as { cnt: number }

  // 2. 销售额（当日 / 当月 / 历史累计；均与销售业务和数据分析同口径）
  const salesRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN o.date = ? THEN signed_cents ELSE 0 END), 0) AS day_net_cents,
      COALESCE(SUM(CASE WHEN o.date = ? AND o.doc_type = 'OUT' THEN 1 ELSE 0 END), 0) AS day_out_orders,
      COALESCE(SUM(CASE WHEN substr(o.date, 1, 7) = ? THEN signed_cents ELSE 0 END), 0) AS month_net_cents,
      COALESCE(SUM(CASE WHEN substr(o.date, 1, 7) = ? AND o.doc_type = 'OUT' THEN 1 ELSE 0 END), 0) AS month_out_orders,
      COALESCE(SUM(signed_cents), 0) AS all_net_cents,
      COALESCE(SUM(CASE WHEN o.doc_type = 'OUT' THEN 1 ELSE 0 END), 0) AS all_out_orders,
      COALESCE(SUM(CASE WHEN o.doc_type = 'RETURN' THEN 1 ELSE 0 END), 0) AS all_return_orders
    FROM (
      SELECT
        o.date,
        o.doc_type,
        (CASE WHEN o.doc_type = 'RETURN' THEN -1 ELSE 1 END) * ${SALES_ORDER_ACTUAL_CENTS_SQL} AS signed_cents
      FROM sales_orders o
      WHERE o.status = 'POSTED'
        AND o.doc_type IN ('OUT', 'RETURN')
        AND o.reversed_by_id = 0
    ) o
  `).get(businessDate, businessDate, businessMonth, businessMonth) as Record<string, number | null>

  // 3. 每日流水各账户余额（期初 + 全部每日流水）
  const initialBalances = getPaymentInitialBalances(db)
  const configuredMethods = getAllPaymentMethods(db)
  const activeMethodSet = new Set(
    (db.prepare('SELECT name FROM payment_methods WHERE is_active = 1').all() as Array<{ name: string }>)
      .map(r => r.name),
  )
  const flowRows = db.prepare(`
    SELECT payment_method AS name, COALESCE(SUM(amount_cents), 0) AS flow_cents
    FROM account_entries
    WHERE payment_method <> ''
    GROUP BY payment_method
  `).all() as Array<{ name: string; flow_cents: number }>
  const flowMap = new Map(flowRows.map(r => [r.name, Number(r.flow_cents ?? 0)]))

  const methodOrder: string[] = []
  const seenMethods = new Set<string>()
  for (const name of [...configuredMethods, ...Object.keys(initialBalances), ...flowMap.keys()]) {
    if (!name || seenMethods.has(name)) continue
    seenMethods.add(name)
    methodOrder.push(name)
  }

  const accountItems: UpgradeSnapshotAccountItem[] = []
  let totalBalanceCents = 0
  for (const name of methodOrder) {
    const initialCents = moneyToCents(initialBalances[name] ?? 0)
    const flowCents = flowMap.get(name) ?? 0
    const balanceCents = initialCents + flowCents
    const active = activeMethodSet.has(name)
    // 启用的账户全部展示；停用或历史遗留账户仅在有余额或有期初/流水时纳入
    if (active || balanceCents !== 0 || initialCents !== 0 || flowMap.has(name)) {
      accountItems.push({ name, balanceCents, active })
      totalBalanceCents += balanceCents
    }
  }

  const accountTotalsRow = db.prepare(`
    SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_cents), 0) AS net_cents
    FROM account_entries
  `).get() as { cnt: number; net_cents: number }

  // 4. 库存总金额与结存统计（全仓正库存 × 批次加权均价，同 stock.ts getStockStats）
  const stockQtyRow = db.prepare(`
    SELECT
      COUNT(DISTINCT goods_id) AS active_goods,
      COUNT(*) AS active_rows,
      COALESCE(SUM(qty), 0) AS total_qty,
      COALESCE(SUM(CASE WHEN qty < 0 THEN 1 ELSE 0 END), 0) AS negative_rows
    FROM stock_balances
    WHERE qty <> 0
  `).get() as Record<string, number | null>

  const stockValRow = db.prepare(`
    WITH pos AS MATERIALIZED (
      SELECT b.goods_id, b.color_code, b.qty
      FROM stock_balances b
      WHERE b.qty > 0
    ), batch_costs AS MATERIALIZED (
      SELECT k.goods_id, k.color_code,
        ${batchAverageCostSql('k.goods_id', 'k.color_code')} AS unit_cost
      FROM (SELECT DISTINCT goods_id, color_code FROM pos) k
    )
    SELECT
      COALESCE(SUM(CASE WHEN c.unit_cost IS NULL THEN 0 ELSE ROUND(p.qty * c.unit_cost) END), 0) AS value_cents,
      COALESCE(SUM(c.unit_cost IS NOT NULL), 0) AS costed_rows,
      COALESCE(SUM(c.unit_cost IS NULL), 0) AS missing_rows
    FROM pos p LEFT JOIN batch_costs c
      ON c.goods_id = p.goods_id AND c.color_code = p.color_code
  `).get() as { value_cents: number; costed_rows: number; missing_rows: number }

  const positiveCostedRows = Number(stockValRow.costed_rows ?? 0)
  const positiveCostMissingRows = Number(stockValRow.missing_rows ?? 0)
  const positiveValueCents = positiveCostMissingRows > 0 && positiveCostedRows === 0
    ? null
    : Number(stockValRow.value_cents ?? 0)

  const movementRow = db.prepare('SELECT COUNT(*) AS cnt FROM stock_movements').get() as { cnt: number }

  // 5. 待抵扣定金余额
  const depositRow = db.prepare(`
    SELECT
      COUNT(*) AS pending_count,
      COALESCE(SUM(
        CASE
          WHEN d.deposit_amount_cents > COALESCE(u.used_cents, 0)
            THEN d.deposit_amount_cents - COALESCE(u.used_cents, 0)
          ELSE 0
        END
      ), 0) AS remaining_cents
    FROM deposit_records d
    LEFT JOIN (
      SELECT deposit_id, SUM(amount_cents) AS used_cents
      FROM debt_transactions
      WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = ''
      GROUP BY deposit_id
    ) u ON u.deposit_id = d.id
    WHERE COALESCE(d.deleted_at, '') = ''
      AND d.status IN ('PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED')
  `).get() as { pending_count: number; remaining_cents: number }

  // 6. 核心基础档案与采购单据量
  const countsRow = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM goods) AS goods_count,
      (SELECT COUNT(*) FROM debt_customers) AS customer_count,
      (SELECT COUNT(*) FROM purchase_records) AS purchase_record_count,
      (SELECT COUNT(*) FROM purchase_orders) AS purchase_order_count
  `).get() as Record<string, number>

  return {
    businessDate,
    businessMonth,
    debt: {
      totalDebtCents,
      totalCreditCents,
      netDebtCents: totalDebtCents - totalCreditCents,
      debtorLedgerCount,
      activeTxCount: Number(debtTxRow.cnt ?? 0),
    },
    sales: {
      dayNetCents: Number(salesRow.day_net_cents ?? 0),
      dayOutOrderCount: Number(salesRow.day_out_orders ?? 0),
      monthNetCents: Number(salesRow.month_net_cents ?? 0),
      monthOutOrderCount: Number(salesRow.month_out_orders ?? 0),
      allTimeNetCents: Number(salesRow.all_net_cents ?? 0),
      allTimeOutOrderCount: Number(salesRow.all_out_orders ?? 0),
      allTimeReturnOrderCount: Number(salesRow.all_return_orders ?? 0),
    },
    accounts: {
      totalBalanceCents,
      entriesCount: Number(accountTotalsRow.cnt ?? 0),
      entriesNetCents: Number(accountTotalsRow.net_cents ?? 0),
      items: accountItems,
    },
    stock: {
      positiveValueCents,
      positiveCostedRows,
      positiveCostMissingRows,
      totalQty: roundQty(Number(stockQtyRow.total_qty ?? 0)),
      activeGoodsCount: Number(stockQtyRow.active_goods ?? 0),
      activeBalanceRows: Number(stockQtyRow.active_rows ?? 0),
      negativeRows: Number(stockQtyRow.negative_rows ?? 0),
      movementCount: Number(movementRow.cnt ?? 0),
    },
    deposits: {
      pendingRemainingCents: Number(depositRow.remaining_cents ?? 0),
      pendingCount: Number(depositRow.pending_count ?? 0),
    },
    counts: {
      goodsCount: Number(countsRow.goods_count ?? 0),
      customerCount: Number(countsRow.customer_count ?? 0),
      purchaseRecordCount: Number(countsRow.purchase_record_count ?? 0),
      purchaseOrderCount: Number(countsRow.purchase_order_count ?? 0),
    },
  }
}

function makeDiffItem(
  key: string,
  group: UpgradeDiffGroup,
  label: string,
  kind: UpgradeDiffKind,
  before: number | null,
  after: number | null,
): UpgradeDiffItem {
  if (before === null && after === null) {
    return { key, group, label, kind, before: null, after: null, diff: 0, matched: true }
  }
  if (before === null || after === null) {
    return { key, group, label, kind, before, after, diff: null, matched: false }
  }
  if (kind === 'qty') {
    const diff = roundQty(after - before)
    const matched = Math.round(before * 10_000) === Math.round(after * 10_000)
    return { key, group, label, kind, before, after, diff, matched }
  }
  const diff = after - before
  return { key, group, label, kind, before, after, diff, matched: diff === 0 }
}

/** 对比一份基准快照与新算出的指标（要求 after 按 baseline.metrics.businessDate 计算） */
export function compareUpgradeSnapshot(
  baseline: UpgradeReconcileSnapshot,
  after: UpgradeSnapshotMetrics,
  options: { currentAppVersion?: string; currentSchemaVersion?: number; comparedAt?: string } = {},
): UpgradeCompareResult {
  const b = baseline.metrics
  const a = after
  const items: UpgradeDiffItem[] = [
    // 欠款与应收
    makeDiffItem('debt.totalDebtCents', 'debt', '欠款总额（未归档）', 'money', b.debt.totalDebtCents, a.debt.totalDebtCents),
    makeDiffItem('debt.totalCreditCents', 'debt', '客户结余总额', 'money', b.debt.totalCreditCents, a.debt.totalCreditCents),
    makeDiffItem('debt.debtorLedgerCount', 'debt', '有欠款账本数', 'count', b.debt.debtorLedgerCount, a.debt.debtorLedgerCount),
    makeDiffItem('debt.activeTxCount', 'debt', '有效欠款流水条数', 'count', b.debt.activeTxCount, a.debt.activeTxCount),

    // 销售额（锚定基准日 & 历史累计）
    makeDiffItem('sales.dayNetCents', 'sales', `当日净销售额（${b.businessDate}）`, 'money', b.sales.dayNetCents, a.sales.dayNetCents),
    makeDiffItem('sales.dayOutOrderCount', 'sales', `当日出库单数（${b.businessDate}）`, 'count', b.sales.dayOutOrderCount, a.sales.dayOutOrderCount),
    makeDiffItem('sales.monthNetCents', 'sales', `当月净销售额（${b.businessMonth}）`, 'money', b.sales.monthNetCents, a.sales.monthNetCents),
    makeDiffItem('sales.allTimeNetCents', 'sales', '历史累计净销售额', 'money', b.sales.allTimeNetCents, a.sales.allTimeNetCents),
    makeDiffItem('sales.allTimeOutOrderCount', 'sales', '历史有效出库单数', 'count', b.sales.allTimeOutOrderCount, a.sales.allTimeOutOrderCount),
    makeDiffItem('sales.allTimeReturnOrderCount', 'sales', '历史有效退货单数', 'count', b.sales.allTimeReturnOrderCount, a.sales.allTimeReturnOrderCount),

    // 每日流水各账户余额
    makeDiffItem('accounts.totalBalanceCents', 'accounts', '各账户余额合计', 'money', b.accounts.totalBalanceCents, a.accounts.totalBalanceCents),
    makeDiffItem('accounts.entriesCount', 'accounts', '每日流水总条数', 'count', b.accounts.entriesCount, a.accounts.entriesCount),
  ]

  // 逐个账户核对余额
  const beforeAccounts = new Map(b.accounts.items.map(item => [item.name, item.balanceCents]))
  const afterAccounts = new Map(a.accounts.items.map(item => [item.name, item.balanceCents]))
  const accountNames: string[] = []
  const seenNames = new Set<string>()
  for (const name of [...beforeAccounts.keys(), ...afterAccounts.keys()]) {
    if (seenNames.has(name)) continue
    seenNames.add(name)
    accountNames.push(name)
  }
  for (const name of accountNames) {
    items.push(
      makeDiffItem(
        `accounts.item.${name}`,
        'accounts',
        `账户余额 · ${name}`,
        'money',
        beforeAccounts.has(name) ? beforeAccounts.get(name)! : null,
        afterAccounts.has(name) ? afterAccounts.get(name)! : null,
      ),
    )
  }

  // 库存金额与结存
  items.push(
    makeDiffItem('stock.positiveValueCents', 'stock', '正库存总金额', 'money', b.stock.positiveValueCents, a.stock.positiveValueCents),
    makeDiffItem('stock.totalQty', 'stock', '库存净结存总量', 'qty', b.stock.totalQty, a.stock.totalQty),
    makeDiffItem('stock.activeGoodsCount', 'stock', '有结存商品数', 'count', b.stock.activeGoodsCount, a.stock.activeGoodsCount),
    makeDiffItem('stock.activeBalanceRows', 'stock', '有结存色号行数', 'count', b.stock.activeBalanceRows, a.stock.activeBalanceRows),
    makeDiffItem('stock.movementCount', 'stock', '库存变动流水总行数', 'count', b.stock.movementCount, a.stock.movementCount),
  )

  // 定金与核心业务表行数
  items.push(
    makeDiffItem('deposits.pendingRemainingCents', 'deposits', '待抵扣定金剩余金额', 'money', b.deposits.pendingRemainingCents, a.deposits.pendingRemainingCents),
    makeDiffItem('deposits.pendingCount', 'deposits', '待抵扣定金笔数', 'count', b.deposits.pendingCount, a.deposits.pendingCount),
    makeDiffItem('counts.goodsCount', 'counts', '商品档案总数', 'count', b.counts.goodsCount, a.counts.goodsCount),
    makeDiffItem('counts.customerCount', 'counts', '客户档案总数', 'count', b.counts.customerCount, a.counts.customerCount),
    makeDiffItem('counts.purchaseRecordCount', 'counts', '进货记录总行数', 'count', b.counts.purchaseRecordCount, a.counts.purchaseRecordCount),
    makeDiffItem('counts.purchaseOrderCount', 'counts', '采购单总数', 'count', b.counts.purchaseOrderCount, a.counts.purchaseOrderCount),
  )

  const diffCount = items.filter(item => !item.matched).length
  return {
    baselineId: baseline.id,
    baselineCreatedAt: baseline.createdAt,
    baselineAppVersion: baseline.appVersion,
    baselineSchemaVersion: baseline.schemaVersion,
    baselineTrigger: baseline.trigger,
    baselineNote: baseline.note,
    businessDate: b.businessDate,
    businessMonth: b.businessMonth,
    comparedAt: options.comparedAt ?? nowLocal(),
    currentAppVersion: options.currentAppVersion ?? packageJson.version,
    currentSchemaVersion: options.currentSchemaVersion ?? CURRENT_SCHEMA_VERSION,
    status: diffCount === 0 ? 'MATCH' : 'DIFF',
    diffCount,
    totalChecked: items.length,
    items,
  }
}

/** 创建一条核对快照（手动 / 备份顺手拍 / 关服退出自动拍） */
export function createUpgradeSnapshot(
  db: AppDatabase,
  options: {
    trigger?: UpgradeSnapshotTrigger
    note?: string
    createdBy?: string
    appVersion?: string
    schemaVersion?: number
    businessDate?: string
  } = {},
): UpgradeReconcileSnapshot {
  const trigger: UpgradeSnapshotTrigger = options.trigger ?? 'manual'
  const appVersion = String(options.appVersion ?? packageJson.version).trim() || packageJson.version
  const schemaVersion = options.schemaVersion ?? currentSchemaVersionOf(db)
  const createdAt = nowLocal()
  const note = String(options.note ?? '').trim().slice(0, 120)
  const createdBy = String(options.createdBy ?? '').trim().slice(0, 60)
  const metrics = computeUpgradeSnapshotMetrics(db, options.businessDate ?? createdAt.slice(0, 10))

  const snapshot: UpgradeReconcileSnapshot = {
    id: `snap_${createdAt.replace(/[-:\s]/g, '')}_${crypto.randomBytes(3).toString('hex')}`,
    createdAt,
    appVersion,
    schemaVersion,
    trigger,
    note,
    createdBy,
    metrics,
  }

  const existing = listUpgradeSnapshots(db)
  // 同一天、同版本重复关服退出只保留最新那一次，避免关服自动快照把列表刷满
  const filtered = trigger === 'auto-shutdown'
    ? existing.filter(item => !(
      item.trigger === 'auto-shutdown'
      && item.appVersion === appVersion
      && item.schemaVersion === schemaVersion
      && item.metrics.businessDate === metrics.businessDate
    ))
    : existing

  saveUpgradeSnapshots(db, [snapshot, ...filtered])
  if (trigger === 'manual') {
    writeLog(db, `创建升级数据核对快照（v${escapeHtml(appVersion)}${note ? ` · ${escapeHtml(note)}` : ''}）`, 'system')
  }
  return snapshot
}

export function deleteUpgradeSnapshot(db: AppDatabase, id: unknown): boolean {
  const cleanId = String(id ?? '').trim()
  if (!cleanId) throw createValidationError('快照 ID 不能为空')
  const existing = listUpgradeSnapshots(db)
  const next = existing.filter(item => item.id !== cleanId)
  if (next.length === existing.length) throw createValidationError('快照不存在或已被删除')
  saveUpgradeSnapshots(db, next)
  return true
}

/**
 * 新版本首次打开门店数据库（刚完成迁移、任何新业务写入发生之前）自动运行：
 * 若库中存在上一软件版本或上一库结构版本的快照，且本次升级尚未生成核对报告，
 * 立即重算并保存一份不可篡改的「升级瞬间核对报告」。
 */
export function runPostUpgradeAutoCheck(
  db: AppDatabase,
  options: {
    appVersion?: string
    schemaVersion?: number
    migrationBackupPath?: string | null
  } = {},
): UpgradeReconcileReport | null {
  const currentAppVersion = String(options.appVersion ?? packageJson.version).trim() || packageJson.version
  const currentSchemaVersion = options.schemaVersion ?? currentSchemaVersionOf(db)
  const snapshots = listUpgradeSnapshots(db)
  if (snapshots.length === 0) return null

  const baseline = snapshots.find(
    item => item.appVersion !== currentAppVersion || item.schemaVersion !== currentSchemaVersion,
  )
  if (!baseline) return null

  const existingReports = listUpgradeReports(db)
  const alreadyChecked = existingReports.find(
    report => report.baselineId === baseline.id
      && report.currentAppVersion === currentAppVersion
      && report.currentSchemaVersion === currentSchemaVersion,
  )
  if (alreadyChecked) return alreadyChecked

  const afterMetrics = computeUpgradeSnapshotMetrics(db, baseline.metrics.businessDate)
  const compared = compareUpgradeSnapshot(baseline, afterMetrics, {
    currentAppVersion,
    currentSchemaVersion,
  })

  const report: UpgradeReconcileReport = {
    ...compared,
    id: `rep_${compared.comparedAt.replace(/[-:\s]/g, '')}_${crypto.randomBytes(3).toString('hex')}`,
    migrationBackupPath: options.migrationBackupPath ?? null,
    acknowledgedAt: '',
  }
  saveUpgradeReports(db, [report, ...existingReports])

  const verText = `v${baseline.appVersion} → v${currentAppVersion}`
  const summary = report.status === 'MATCH'
    ? `版本升级后自动核对通过（${verText}，${report.totalChecked} 项核心数据零差异）`
    : `版本升级后自动核对发现 ${report.diffCount} 项差异（${verText}），请前往「参数设置 → 升级数据核对」排查`
  writeLog(db, summary, 'system')
  return report
}

export function acknowledgeUpgradeReport(db: AppDatabase, id: unknown): UpgradeReconcileReport {
  const cleanId = String(id ?? '').trim()
  if (!cleanId) throw createValidationError('报告 ID 不能为空')
  const reports = listUpgradeReports(db)
  const target = reports.find(item => item.id === cleanId)
  if (!target) throw createValidationError('核对报告不存在')
  if (!target.acknowledgedAt) {
    target.acknowledgedAt = nowLocal()
    saveUpgradeReports(db, reports)
  }
  return target
}

/** 供「参数设置 → 升级数据核对」页面与登录启动巡检读取完整状态 */
export function getUpgradeReconcileOverview(
  db: AppDatabase,
  options: { baselineId?: string; appVersion?: string; schemaVersion?: number } = {},
): UpgradeReconcileOverview {
  const currentAppVersion = String(options.appVersion ?? packageJson.version).trim() || packageJson.version
  const currentSchemaVersion = options.schemaVersion ?? currentSchemaVersionOf(db)
  const snapshots = listUpgradeSnapshots(db)
  const reports = listUpgradeReports(db)
  const live = computeUpgradeSnapshotMetrics(db)

  const requestedId = String(options.baselineId ?? '').trim()
  const baseline = (requestedId ? snapshots.find(item => item.id === requestedId) : snapshots[0]) ?? null

  let liveComparison: UpgradeCompareResult | null = null
  if (baseline) {
    const compareMetrics = baseline.metrics.businessDate === live.businessDate
      ? live
      : computeUpgradeSnapshotMetrics(db, baseline.metrics.businessDate)
    liveComparison = compareUpgradeSnapshot(baseline, compareMetrics, {
      currentAppVersion,
      currentSchemaVersion,
    })
  }

  return {
    currentAppVersion,
    currentSchemaVersion,
    live,
    latestAutoReport: reports[0] ?? null,
    reports,
    snapshots,
    liveComparison,
  }
}
