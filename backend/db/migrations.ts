/**
 * 一次性迁移与回填。**每个函数都必须幂等**——它们在每次 openAppDatabase 时都会跑一遍，
 * 靠自身的「已做过就跳过」判断（列是否存在、设置项是否已写、schema 版本号）来保证只生效一次。
 *
 * 金额整数分迁移（migrateAccountMoneyToCents）会重建三张表，跑之前 open.ts 已经备份过库文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { centsToMoney as centsToMoneyValue, moneyToCents as parseMoneyToCents } from '../../src/utils/money'
import {
  CREATE_ACCOUNT_ENTRIES_TABLE_SQL,
  CREATE_API_INDEXES_SQL,
  CREATE_DEBT_TRANSACTIONS_TABLE_SQL,
  CREATE_DEPOSIT_RECORDS_TABLE_SQL,
  CREATE_STOCK_MOVEMENTS_TABLE_SQL,
  CURRENT_SCHEMA_VERSION,
} from '../schema'
import {
  addColumnIfMissing,
  type AppDatabase,
  getSetting,
  nowLocal,
  setSetting,
  tableColumns,
  tableExists,
} from './core'
import {
  syncInboundStatus,
} from './inboundStatus'
import { WRITE_OFF_LIKE_METHOD_KEYWORDS } from './money/debt'
import { getPaymentMethodBalanceCents, getPaymentMethodUsage } from './settings'

/** SQLite CHECK constraints require a table rebuild; retain every column, index and trigger. */
export function upgradeAccountEntryCostType(db: AppDatabase) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'account_entries'").get() as { sql?: string } | undefined
  const source = table?.sql ?? ''
  if (!/entry_type\s+IN\s*\(/i.test(source) || source.includes("'成本'")) return
  const revised = source.replace(/(entry_type\s+IN\s*\()([^)]*)\)/i, "$1'成本', $2)")
  const definitions = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'account_entries' AND type IN ('index', 'trigger') AND sql IS NOT NULL").all() as { sql: string }[]
  const columns = [...tableColumns(db, 'account_entries')].map(name => `"${name.replace(/"/g, '""')}"`).join(', ')
  const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'account_entries'").get() as { seq: number } | undefined
  const foreignKeys = Number(db.pragma('foreign_keys', { simple: true })) === 1
  try {
    db.pragma('foreign_keys = OFF')
    db.transaction(() => {
      db.exec(`CREATE TABLE account_entries_cost_upgrade ${revised.slice(revised.indexOf('('))}`)
      db.exec(`INSERT INTO account_entries_cost_upgrade (${columns}) SELECT ${columns} FROM account_entries`)
      db.exec('DROP TABLE account_entries; ALTER TABLE account_entries_cost_upgrade RENAME TO account_entries;')
      for (const item of definitions) db.exec(item.sql)
      if (sequence) db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'account_entries'").run(sequence.seq)
      if ((db.pragma('foreign_key_check(account_entries)') as unknown[]).length) throw new Error('流水成本类型迁移后外键校验失败')
    })()
  } finally { db.pragma(`foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`) }
}

export function migrateAccountEntryLineMetadata(db: AppDatabase, existingSchemaVersion: number) {
  if (!tableExists(db, 'account_entries')) return
  const columns = tableColumns(db, 'account_entries')
  const requiresColumns = !columns.has('version') || !columns.has('sort_order')
  if (!requiresColumns && existingSchemaVersion >= 20260725) return

  db.transaction(() => {
    addColumnIfMissing(db, 'account_entries', 'version', 'INTEGER NOT NULL DEFAULT 1')
    addColumnIfMissing(db, 'account_entries', 'sort_order', 'INTEGER NOT NULL DEFAULT 0')
    db.prepare(`
      UPDATE account_entries
      SET version = 1
      WHERE typeof(version) <> 'integer' OR version < 1
    `).run()
    db.exec(`
      WITH ranked AS (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY date ORDER BY id) - 1 AS position
        FROM account_entries
      )
      UPDATE account_entries
      SET sort_order = (SELECT position FROM ranked WHERE ranked.id = account_entries.id)
      WHERE id IN (SELECT id FROM ranked);
    `)
  })()
}

/**
 * payment_methods 加 sort_order 之前，顺序全靠 rowid。加列后存量行都是 0，
 * 这里按原来的 rowid 顺序补成 1..N，把顺序变成表里的事实，而不是 rowid 的副作用
 * （rowid 在 VACUUM 之后可能重排）。补完就没有 0 了，不会重复触发。
 */
export function backfillPaymentMethodSortOrder(db: AppDatabase) {
  if (!tableExists(db, 'payment_methods')) return
  const pending = db.prepare('SELECT name FROM payment_methods WHERE sort_order = 0 ORDER BY rowid')
    .all() as { name: string }[]
  if (pending.length === 0) return

  // 重建库后重新种下的默认项也会是 0，接在已排过序的后面而不是从头插队
  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM payment_methods')
    .get() as { max_sort: number } | undefined
  let next = Number(maxRow?.max_sort ?? 0)
  const update = db.prepare('UPDATE payment_methods SET sort_order = ? WHERE name = ?')
  db.transaction(() => {
    for (const row of pending) update.run(++next, row.name)
  })()
}

/**
 * 进销存上线前的存量进货记录一次性「历史冻结」（submit_status = 9）。
 *
 * 切换日 = 本迁移首次执行的当天，不需要提前指定：在此之前的记录全部冻结，
 * 之后新录的记录默认 0（草稿），正常走「提交 → 审核 → 入库」。
 *
 * 为什么冻结而不是让它们进队列：520 条历史记录的 stock_status 是人工点出来的，
 * 既无实收量也无色号，拿它们回填库存只会造出一堆假账。库存的起点是盘点建账。
 *
 * **例外：采购单上还没提完货的备货行不冻结。** 切换日之前开单、之后才提货的那部分货，
 * 盘点建账时还在供应商那里、盘不进去；冻结了又进不了入库审核——会永远在库存外面。
 * 这些行切换前已提到手的量（picked_qty）在店里、算在期初盘点里，记成已入（received_qty），
 * 不再进队列；之后再提的货照常由 syncInboundStatus 放进待审核，入满开单量后到「已入库」。
 * 这里写的 received_qty 没有对应的入库单，库存一致性审计按入库单明细算，不受影响。
 *
 * 幂等靠 app_settings 标记 + 只更新 submit_status = 0 的行——
 * 重跑不会把切换日之后正常流转中的单据也冻掉。
 */
export function freezeLegacyPurchaseRecords(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records')) return
  if (!tableColumns(db, 'purchase_records').has('submit_status')) return
  if (getSetting(db, 'inventory_cutover_date')) return

  const cutover = nowLocal().slice(0, 10)
  const openStocking = 'order_id IS NOT NULL AND picked_qty < qty'
  db.transaction(() => {
    db.prepare(`
      UPDATE purchase_records
      SET received_qty = picked_qty
      WHERE submit_status = 0 AND date < ? AND ${openStocking} AND received_qty = 0
    `).run(cutover)
    db.prepare(`
      UPDATE purchase_records
      SET submit_status = 9
      WHERE submit_status = 0 AND date < ? AND NOT (${openStocking})
    `).run(cutover)
    setSetting(db, 'inventory_cutover_date', cutover)
  })()
}

/**
 * 去掉「提交入库」那天，把还卡在草稿里的进货记录一次性放进待审核队列。
 *
 * 以后新录入的记录由 syncInboundStatus 在写入时自动判定，这里只处理
 * 改造之前留下的存量草稿（上线时有 3 条：一条直发型忘了提交；两条备货型还没提货，
 * 按规则留在 0）。
 *
 * **一次性**，靠 app_settings 标记。不能每次启动都跑：备货型审完一批后状态回到 0，
 * 本批少收的量（破损/少发）还挂在「已提 − 已入」里，每次启动都扫一遍就会把它
 * 反复塞回队列。必须排在 freezeLegacyPurchaseRecords 之后，否则切换日之前的
 * 存量记录会先被放进队列、逃过冻结。
 */
export function autoQueuePurchaseDrafts(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records')) return
  if (!tableColumns(db, 'purchase_records').has('submit_status')) return
  if (getSetting(db, 'inbound_auto_queue_migrated')) return

  db.transaction(() => {
    const drafts = db.prepare('SELECT id FROM purchase_records WHERE submit_status = 0')
      .all() as Array<{ id: number }>
    for (const row of drafts) syncInboundStatus(db, row.id)
    setSetting(db, 'inbound_auto_queue_migrated', nowLocal())
  })()
}

/**
 * 回填短收量（short_qty），并据此重新判定入库状态。
 *
 * 加这一列之前，审核时少收的差额只记在入库单明细的「差异 + 原因」上，
 * 没有回写进货记录。备货型因此一直挂着一个并不存在的「可入库量」：
 * 提完最后一批后记录永远到不了已入库（实测 551：提 140 收 138，停在「等下批提货」）。
 *
 * 短收的事实来源就是入库单明细：每次审核的 ordered_qty 是当时的应收量，
 * received_qty 是实收，差额即那一批的短收。只算采购入库单（doc_type = 'IN'）——
 * 退货与红冲单的明细也挂着 record_id，但那不是短收。
 *
 * **一次性**，靠 app_settings 标记。之后的短收由 approveInbound 当场写入。
 */
export function backfillPurchaseShortQty(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records') || !tableExists(db, 'stock_inbound_items')) return
  if (!tableColumns(db, 'purchase_records').has('short_qty')) return
  if (!tableColumns(db, 'stock_inbound_orders').has('doc_type')) return
  if (getSetting(db, 'inbound_short_qty_backfilled')) return

  db.transaction(() => {
    const rows = db.prepare(`
      SELECT i.record_id AS id, SUM(i.ordered_qty - i.received_qty) AS short
      FROM stock_inbound_items i
      JOIN stock_inbound_orders o ON o.id = i.order_id
      WHERE o.doc_type = 'IN' AND i.ordered_qty > i.received_qty
      GROUP BY i.record_id
    `).all() as Array<{ id: number; short: number }>
    const update = db.prepare('UPDATE purchase_records SET short_qty = ? WHERE id = ?')
    for (const row of rows) {
      update.run(Math.round(Number(row.short) * 10000) / 10000, row.id)
      // 备货型结清短收后可能已经了结，要重新判定；直发型本来就是已入库，不受影响
      syncInboundStatus(db, row.id)
    }
    setSetting(db, 'inbound_short_qty_backfilled', nowLocal())
  })()
}

/**
 * 驳回下线（2026-09-23）后，把还停在「已驳回」的进货记录放回正常流程。
 *
 * 驳回接口没了，status=3 的记录既不在待审队列里、也没有地方再让它回来。
 * 按当前数量重新判定一次（clearRejection=true 会一并清掉驳回原因）。
 * 只扫 status=3 的行，处理完就没了，所以每次启动跑也是空转。上线时生产库是 0 条。
 */
export function releaseRejectedPurchaseRecords(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records')) return
  if (!tableColumns(db, 'purchase_records').has('submit_status')) return
  const rows = db.prepare('SELECT id FROM purchase_records WHERE submit_status = 3').all() as Array<{ id: number }>
  if (rows.length === 0) return
  db.transaction(() => {
    for (const row of rows) syncInboundStatus(db, row.id, true)
  })()
}

/**
 * 旧版退货（按单张销售单退）迁进分摊表。
 *
 * 改成按地址退货之前，退货明细行直接用 source_item_id 指着原单行、按原单价退。
 * 分摊表现在只读，但下一步 backfillSalesReturnSources 从它生成来源原单快照，
 * 所以最老的这批按单退货仍要先迁进来，否则它们的来源原单就丢了。
 *
 * 靠 NOT EXISTS 幂等，每次启动跑一遍也没关系；新退货的 source_item_id 恒为 0，不会被重复迁移。
 */
export function backfillSalesReturnAllocations(db: AppDatabase) {
  if (!tableExists(db, 'sales_return_allocations')) return
  if (!tableColumns(db, 'sales_order_items').has('source_item_id')) return
  db.prepare(`
    INSERT INTO sales_return_allocations (return_item_id, source_item_id, qty, price_cents, amount_cents)
    SELECT ri.id, ri.source_item_id, ri.qty, ri.price_cents, ri.amount_cents
    FROM sales_order_items ri
    JOIN sales_orders r ON r.id = ri.order_id
    JOIN sales_order_items si ON si.id = ri.source_item_id
    WHERE r.doc_type = 'RETURN' AND ri.source_item_id <> 0
      AND NOT EXISTS (SELECT 1 FROM sales_return_allocations a WHERE a.return_item_id = ri.id)
  `).run()
}

/**
 * 分摊记录转成来源原单快照（2026-09-30 退货改为不分摊）。
 *
 * 分摊表从此只读，退货单上「来源原单」和出库单上「引用本单的退货单」都改看快照表。
 * 不转的话，历史退货单的来源原单就空了。分摊到的原单就是当时实际退货的来源，
 * 按原单日期由近到远排 seq，和新退货单的快照口径一致。
 *
 * 靠 NOT EXISTS 按退货行幂等；必须排在 backfillSalesReturnAllocations 之后，
 * 那一步先把更早的按单退货迁进分摊表。
 */
/**
 * 收银台加了「实收 / 实退金额」（paid_cents）之前，选了付款方式就是整单结清，
 * 所以老单据的实收按单据合计回填。**只跑一次**（app_settings 标记）：
 * 以后实收可以合法地是 0（全部抹零），不能每次启动都把它再改回合计。
 */
export function backfillSalesPaidCents(db: AppDatabase) {
  const KEY = 'sales_paid_cents_backfilled'
  if (getSetting(db, KEY)) return
  db.prepare("UPDATE sales_orders SET paid_cents = total_cents WHERE COALESCE(payment_method, '') <> '' AND paid_cents = 0")
    .run()
  setSetting(db, KEY, '1')
}

/**
 * 收银台改成逐笔收款明细（sales_order_payments）+ 抹零（2026-10-07）之前，一张已付款的单只有
 * 一种方式和一个实收金额。老单据补一笔明细（方式, 实收）；实收少于合计的差额，老规则下本来就算
 * 优惠 / 抹零，回填到 round_off_cents。
 *
 * **只跑一次**（app_settings 标记），且按单据幂等（已有明细的不动）。必须排在 backfillSalesPaidCents 之后。
 */
export function backfillSalesOrderPayments(db: AppDatabase) {
  const KEY = 'sales_order_payments_backfilled'
  if (getSetting(db, KEY)) return
  db.transaction(() => {
    db.prepare(`
      INSERT INTO sales_order_payments (order_id, seq, method, amount_cents)
      SELECT o.id, 0, o.payment_method, o.paid_cents
      FROM sales_orders o
      WHERE COALESCE(o.payment_method, '') <> '' AND o.paid_cents > 0
        AND NOT EXISTS (SELECT 1 FROM sales_order_payments p WHERE p.order_id = o.id)
    `).run()
    db.prepare(`
      UPDATE sales_orders SET round_off_cents = total_cents - paid_cents
      WHERE COALESCE(payment_method, '') <> '' AND paid_cents < total_cents AND round_off_cents = 0
    `).run()
    setSetting(db, KEY, '1')
  })()
}

export function backfillSalesReturnSources(db: AppDatabase) {
  if (!tableExists(db, 'sales_return_allocations') || !tableExists(db, 'sales_return_sources')) return
  db.prepare(`
    INSERT INTO sales_return_sources (return_item_id, source_order_id, seq)
    SELECT return_item_id, source_order_id,
           ROW_NUMBER() OVER (PARTITION BY return_item_id ORDER BY source_date DESC, source_order_id DESC) - 1
    FROM (
      SELECT DISTINCT a.return_item_id, so.id AS source_order_id, so.date AS source_date
      FROM sales_return_allocations a
      JOIN sales_order_items si ON si.id = a.source_item_id
      JOIN sales_orders so ON so.id = si.order_id
      WHERE NOT EXISTS (SELECT 1 FROM sales_return_sources s WHERE s.return_item_id = a.return_item_id)
    )
  `).run()
}

export function backfillDepositOrigins(db: AppDatabase) {
  if (!tableExists(db, 'deposit_records') || !tableExists(db, 'account_entries')) return
  db.prepare(`
    UPDATE deposit_records
    SET origin = 'ACCOUNT_ENTRY'
    WHERE id IN (
      SELECT DISTINCT deposit_id
      FROM account_entries
      WHERE deposit_id IS NOT NULL
    )
  `).run()
}

// 规格换算原来把「片 / 箱」写死在列名里（pieces_per_box / weight_per_box），只有瓷砖用得上。
// 实际业务里换算的单位对是变的：腰线是「7 支 = 1 盒」、辅料是「N 个 = 1 包」。
// 这一步把列名改成中性的 sub / base，并把单位对显式落到行上。
//
// 存量行按老口径一律是 片/箱——老代码里 BOX_UNIT / PIECE_UNIT 是常量，除了这一对根本算不出东西，
// 所以这个回填不是猜测，是把当时唯一可能的语义写明。
// 两个唯一索引必须先删：CREATE INDEX IF NOT EXISTS 遇到重名会静默跳过，
// 留着老的 idx_spec_profile_default（只按 size_text）会挡住「同尺寸不同单位各有默认」。
export function migrateSpecProfileUnits(db: AppDatabase) {
  if (!tableExists(db, 'goods_spec_profiles')) return
  const columns = tableColumns(db, 'goods_spec_profiles')
  const needsRename = columns.has('pieces_per_box')
  if (!needsRename && columns.has('sub_unit')) return

  db.transaction(() => {
    db.exec('DROP INDEX IF EXISTS idx_spec_profile_triple')
    db.exec('DROP INDEX IF EXISTS idx_spec_profile_default')
    if (needsRename) {
      db.exec('ALTER TABLE goods_spec_profiles RENAME COLUMN pieces_per_box TO sub_per_base')
      db.exec('ALTER TABLE goods_spec_profiles RENAME COLUMN weight_per_box TO weight_per_base')
    }
    addColumnIfMissing(db, 'goods_spec_profiles', 'sub_unit', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'goods_spec_profiles', 'base_unit', "TEXT NOT NULL DEFAULT ''")
    // 只填空值。单位是规则的一部分，人工填过的绝不覆盖。
    db.prepare(`UPDATE goods_spec_profiles SET sub_unit = '片' WHERE TRIM(sub_unit) = ''`).run()
    db.prepare(`UPDATE goods_spec_profiles SET base_unit = '箱' WHERE TRIM(base_unit) = ''`).run()
  })()
}

/**
 * 进货记录 / 采购单的仓库：这一列上线前的数据（warehouse_id = 0）全部补成默认仓库——
 * 那时单仓经营，入库审核也一直按默认仓库走。只填 0，幂等，每次启动跑一遍无害。
 */
export function backfillPurchaseWarehouse(db: AppDatabase) {
  if (!tableExists(db, 'warehouses')) return
  const row = db.prepare('SELECT id FROM warehouses WHERE is_default = 1 ORDER BY id LIMIT 1').get() as { id: number } | undefined
  const fallback = row?.id
    ?? (db.prepare('SELECT id FROM warehouses ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id
  if (!fallback) return
  for (const table of ['purchase_records', 'purchase_orders']) {
    if (!tableExists(db, table) || !tableColumns(db, table).has('warehouse_id')) continue
    db.prepare(`UPDATE ${table} SET warehouse_id = ? WHERE warehouse_id = 0`).run(fallback)
  }
}

// purchase_records.spec_unit 是下单当时的规格单位快照。这一列上线前，显示靠 JOIN goods 现取，
// 所以历史行没有值。回填把「今天」的商品档案值冻上去——这是能拿到的最好近似，系统里没有
// 任何地方记录了下单当时的值。WHERE spec_unit = '' 是硬要求：回填只填空值，永不覆盖已有快照。
export function backfillPurchaseSpecUnit(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records') || !tableExists(db, 'goods')) return
  if (!tableColumns(db, 'purchase_records').has('spec_unit')) return
  db.prepare(`
    UPDATE purchase_records
    SET spec_unit = COALESCE((SELECT g.spec_unit FROM goods g WHERE g.id = purchase_records.goods_id), '')
    WHERE spec_unit = '' AND goods_id > 0
  `).run()
}

export function seedAccountDayRevisions(db: AppDatabase) {
  if (!tableExists(db, 'account_day_revisions') || !tableExists(db, 'account_entries')) return
  db.prepare(`
    INSERT OR IGNORE INTO account_day_revisions(date, revision)
    SELECT DISTINCT date, 1
    FROM account_entries
    WHERE TRIM(COALESCE(date, '')) <> ''
  `).run()
}

export interface AccountMoneyMigrationAdjustment {
  table: 'account_entries' | 'deposit_records' | 'debt_transactions'
  recordId: number
  column: string
  originalValue: unknown
  normalizedCents: number
  normalizedAmount: number
}

export interface AccountMoneyMigrationReport {
  migration: 'ACCOUNT_MONEY_TO_INTEGER_CENTS'
  status: 'SUCCESS' | 'FAILED'
  fromSchemaVersion: number
  toSchemaVersion: number
  startedAt: string
  completedAt: string
  rolledBack: boolean
  sourceDatabase: string
  backupPath: string | null
  convertedRows: {
    accountEntries: number
    depositRecords: number
    debtTransactions: number
  }
  adjustments: AccountMoneyMigrationAdjustment[]
  foreignKeyViolations: unknown[]
  error?: string
}

export const ACCOUNT_MONEY_MIGRATION_SETTING = 'account_money_migration_report'

export function getAccountMoneyMigrationReport(db: AppDatabase): AccountMoneyMigrationReport | null {
  const raw = getSetting(db, ACCOUNT_MONEY_MIGRATION_SETTING)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AccountMoneyMigrationReport
  } catch {
    return null
  }
}


export function migrationTableSql(sql: string, sourceName: string, targetName: string) {
  return sql.replace(`CREATE TABLE IF NOT EXISTS ${sourceName}`, `CREATE TABLE ${targetName}`)
}

export function writeAccountMoneyMigrationReportFile(dbPath: string, report: AccountMoneyMigrationReport) {
  try {
    const reportDir = path.join(path.dirname(dbPath), 'backups')
    fs.mkdirSync(reportDir, { recursive: true })
    const timestamp = report.completedAt.replace(/[-:]/g, '').replace(' ', '-').replace(/\..*$/, '')
    const suffix = report.status === 'SUCCESS' ? 'success' : 'failed'
    const reportPath = path.join(
      reportDir,
      `account-money-migration-v${report.fromSchemaVersion}-to-v${report.toSchemaVersion}-${timestamp}-${suffix}.json`,
    )
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  } catch {
    // A report file is diagnostic only; never mask the migration result.
  }
}

export function readMigrationCents(
  row: Record<string, unknown>,
  table: AccountMoneyMigrationAdjustment['table'],
  centsColumn: string,
  legacyColumn: string,
  adjustments: AccountMoneyMigrationAdjustment[],
  nullable = false,
) {
  const id = Number(row.id ?? 0)
  if (row[centsColumn] !== undefined && row[centsColumn] !== null) {
    const cents = Number(row[centsColumn])
    if (!Number.isSafeInteger(cents)) throw new Error(`${table} ID ${id} 的 ${centsColumn} 不是安全整数`)
    return cents
  }
  if (nullable && (row[legacyColumn] === undefined || row[legacyColumn] === null || row[legacyColumn] === '')) {
    return null
  }
  const originalValue = row[legacyColumn] ?? 0
  const cents = parseMoneyToCents(originalValue)
  const originalNumber = Number(originalValue)
  const normalizedAmount = centsToMoneyValue(cents)
  if (Number.isFinite(originalNumber) && Math.abs(originalNumber - normalizedAmount) > 1e-9) {
    adjustments.push({
      table,
      recordId: id,
      column: legacyColumn,
      originalValue,
      normalizedCents: cents,
      normalizedAmount,
    })
  }
  return cents
}

/**
 * indexesSql：换表后在同一事务里重建的索引，和 runApiMigrations 收尾用的是同一份。
 * 门店库（多门店后）只有业务表，账号表在 ATTACH 进来的账号库里，必须传业务索引——
 * 用 CREATE_API_INDEXES_SQL 会去建 users 上的索引，报 no such table: main.users，整个库打不开。
 */
export function migrateAccountMoneyToCents(
  db: AppDatabase,
  dbPath: string,
  existingSchemaVersion: number,
  migrationBackupPath: string | null,
  indexesSql: string = CREATE_API_INDEXES_SQL,
) {
  const accountColumns = tableColumns(db, 'account_entries')
  const depositColumns = tableColumns(db, 'deposit_records')
  const debtColumns = tableColumns(db, 'debt_transactions')
  const alreadyMigrated = accountColumns.has('amount_cents')
    && accountColumns.has('order_amount_cents')
    && accountColumns.has('deposit_deduction_cents')
    && accountColumns.has('write_off_amount_cents')
    && depositColumns.has('deposit_amount_cents')
    && debtColumns.has('amount_cents')
    && debtColumns.has('balance_cents')
  if (alreadyMigrated) return

  const startedAt = nowLocal()
  const adjustments: AccountMoneyMigrationAdjustment[] = []
  const accountRows = db.prepare('SELECT * FROM account_entries ORDER BY id').all() as Record<string, unknown>[]
  const depositRows = db.prepare('SELECT * FROM deposit_records ORDER BY id').all() as Record<string, unknown>[]
  const debtRows = db.prepare('SELECT * FROM debt_transactions ORDER BY id').all() as Record<string, unknown>[]
  const convertedRows = {
    accountEntries: accountRows.length,
    depositRecords: depositRows.length,
    debtTransactions: debtRows.length,
  }

  const duplicateChecks = [
    ['来源定金', `SELECT deposit_id AS id FROM account_entries WHERE deposit_id IS NOT NULL GROUP BY deposit_id HAVING COUNT(*) > 1`],
    ['结算定金', `SELECT settlement_deposit_id AS id FROM account_entries WHERE settlement_deposit_id IS NOT NULL GROUP BY settlement_deposit_id HAVING COUNT(*) > 1`],
    ['欠款抵扣定金', `SELECT deposit_id AS id FROM debt_transactions WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = '' GROUP BY deposit_id HAVING COUNT(*) > 1`],
  ] as const
  const foreignKeysEnabled = Number(db.pragma('foreign_keys', { simple: true })) === 1
  let successReport: AccountMoneyMigrationReport | null = null
  try {
    for (const [label, sql] of duplicateChecks) {
      const duplicated = db.prepare(sql).all() as Array<{ id?: number }>
      if (duplicated.length > 0) {
        throw new Error(`${label}存在重复引用：${duplicated.map(row => row.id).join(', ')}`)
      }
    }

    db.pragma('foreign_keys = OFF')
    db.transaction(() => {
      db.exec(`
        DROP TABLE IF EXISTS account_entries_m2;
        DROP TABLE IF EXISTS deposit_records_m2;
        DROP TABLE IF EXISTS debt_transactions_m2;
        ${migrationTableSql(CREATE_DEPOSIT_RECORDS_TABLE_SQL, 'deposit_records', 'deposit_records_m2')}
        ${migrationTableSql(CREATE_ACCOUNT_ENTRIES_TABLE_SQL, 'account_entries', 'account_entries_m2')}
        ${migrationTableSql(CREATE_DEBT_TRANSACTIONS_TABLE_SQL, 'debt_transactions', 'debt_transactions_m2')}
      `)

      const insertDeposit = db.prepare(`
        INSERT INTO deposit_records_m2(
          id, date, order_no, deposit_amount_cents, payment_method, address, contact,
          contact_phone, remark, status, origin, version, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const row of depositRows) {
        const cents = readMigrationCents(row, 'deposit_records', 'deposit_amount_cents', 'deposit_amount', adjustments)
        try {
          insertDeposit.run(
            row.id, row.date, row.order_no, cents, row.payment_method, row.address ?? '', row.contact ?? '',
            row.contact_phone ?? '', row.remark ?? '', row.status ?? 'PENDING_DEDUCTION', row.origin ?? 'MANUAL',
            row.version ?? 1, row.created_at ?? '', row.updated_at ?? '', row.deleted_at ?? '',
          )
        } catch (error) {
          throw new Error(`定金 ID ${row.id} 不符合 M2 约束：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      const insertAccount = db.prepare(`
        INSERT INTO account_entries_m2(
          id, sync_key, date, direction, entry_type, subject, payment_method, deposit_id,
          debt_ledger_id, order_amount_cents, settlement_deposit_id, deposit_deduction_cents,
          write_off_amount_cents, amount_cents, remark, version, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const row of accountRows) {
        const orderAmountCents = readMigrationCents(
          row, 'account_entries', 'order_amount_cents', 'order_amount', adjustments, true,
        )
        const depositDeductionCents = readMigrationCents(
          row, 'account_entries', 'deposit_deduction_cents', 'deposit_deduction', adjustments,
        )
        const writeOffAmountCents = readMigrationCents(
          row, 'account_entries', 'write_off_amount_cents', 'write_off_amount', adjustments,
        )
        const amountCents = readMigrationCents(
          row, 'account_entries', 'amount_cents', 'amount', adjustments,
        ) ?? 0
        try {
          insertAccount.run(
            row.id, row.sync_key ?? '', row.date, row.direction ?? (amountCents >= 0 ? 'INCOME' : 'EXPENSE'),
            row.entry_type ?? '费用', row.subject ?? '', row.payment_method ?? '', row.deposit_id ?? null,
            row.debt_ledger_id ?? null, orderAmountCents, row.settlement_deposit_id ?? null,
            depositDeductionCents, writeOffAmountCents, amountCents, row.remark ?? '',
            row.version ?? 1, row.sort_order ?? 0, row.created_at ?? '', row.updated_at ?? '',
          )
        } catch (error) {
          throw new Error(`账户流水 ID ${row.id} 不符合 M2 约束：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      const insertDebt = db.prepare(`
        INSERT INTO debt_transactions_m2(
          id, ledger_id, type, amount_cents, date, order_no, method, deposit_order_no,
          deposit_id, source_type, source_key, remark, balance_cents, created_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const row of debtRows) {
        const amountCents = readMigrationCents(row, 'debt_transactions', 'amount_cents', 'amount', adjustments)
        const balanceCents = readMigrationCents(row, 'debt_transactions', 'balance_cents', 'balance', adjustments)
        try {
          insertDebt.run(
            row.id, row.ledger_id, row.type, amountCents, row.date, row.order_no ?? null, row.method ?? null,
            row.deposit_order_no ?? null, row.deposit_id ?? null, row.source_type ?? '', row.source_key ?? '',
            row.remark ?? '', balanceCents, row.created_at ?? '', row.deleted_at ?? '',
          )
        } catch (error) {
          throw new Error(`欠款交易 ID ${row.id} 不符合 M2 约束：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      db.exec(`
        DROP TABLE account_entries;
        DROP TABLE debt_transactions;
        DROP TABLE deposit_records;
        ALTER TABLE deposit_records_m2 RENAME TO deposit_records;
        ALTER TABLE account_entries_m2 RENAME TO account_entries;
        ALTER TABLE debt_transactions_m2 RENAME TO debt_transactions;
      `)

      const debtBalanceRows = db.prepare(`
        SELECT id, ledger_id, type, amount_cents
        FROM debt_transactions
        WHERE COALESCE(deleted_at, '') = ''
        ORDER BY ledger_id, date, id
      `).all() as Array<{ id: number, ledger_id: number, type: string, amount_cents: number }>
      const updateBalance = db.prepare('UPDATE debt_transactions SET balance_cents = ? WHERE id = ?')
      const balances = new Map<number, number>()
      for (const row of debtBalanceRows) {
        const previous = balances.get(row.ledger_id) ?? 0
        const next = row.type === 'DEBT' ? previous + row.amount_cents : previous - row.amount_cents
        if (!Number.isSafeInteger(next)) throw new Error(`欠款账本 ${row.ledger_id} 的累计余额超出安全整数范围`)
        balances.set(row.ledger_id, next)
        updateBalance.run(next, row.id)
      }

      const violations = db.pragma('foreign_key_check') as unknown[]
      if (violations.length > 0) throw new Error(`M2 外键检查失败：${JSON.stringify(violations)}`)

      // Create the M2 uniqueness/index constraints before committing the table swap,
      // so an index failure rolls the rebuilt tables back as part of the same transaction.
      db.exec(indexesSql)
      successReport = {
        migration: 'ACCOUNT_MONEY_TO_INTEGER_CENTS',
        status: 'SUCCESS',
        fromSchemaVersion: existingSchemaVersion,
        toSchemaVersion: CURRENT_SCHEMA_VERSION,
        startedAt,
        completedAt: nowLocal(),
        rolledBack: false,
        sourceDatabase: dbPath,
        backupPath: migrationBackupPath,
        convertedRows,
        adjustments,
        foreignKeyViolations: [],
      }
      setSetting(db, ACCOUNT_MONEY_MIGRATION_SETTING, JSON.stringify(successReport))
    })()

    if (successReport) writeAccountMoneyMigrationReportFile(dbPath, successReport)
  } catch (error) {
    const failedReport: AccountMoneyMigrationReport = {
      migration: 'ACCOUNT_MONEY_TO_INTEGER_CENTS',
      status: 'FAILED',
      fromSchemaVersion: existingSchemaVersion,
      toSchemaVersion: CURRENT_SCHEMA_VERSION,
      startedAt,
      completedAt: nowLocal(),
      rolledBack: true,
      sourceDatabase: dbPath,
      backupPath: migrationBackupPath,
      convertedRows,
      adjustments,
      foreignKeyViolations: [],
      error: error instanceof Error ? error.message : String(error),
    }
    writeAccountMoneyMigrationReportFile(dbPath, failedReport)
    throw error
  } finally {
    if (foreignKeysEnabled) db.pragma('foreign_keys = ON')
  }
}

export function backfillAccountEntrySyncKeys(db: AppDatabase) {
  if (!tableExists(db, 'account_entries')) return
  db.prepare(`
    UPDATE account_entries
    SET sync_key = 'legacy-account-entry-' || id
    WHERE TRIM(COALESCE(sync_key, '')) = ''
  `).run()
}

export function migrateQuotesToIndependentCustomers(db: AppDatabase) {
  if (!tableExists(db, 'quotes')) return
  const columns = db.prepare('PRAGMA table_info(quotes)').all() as Array<{ name: string }>
  if (!columns.some(column => column.name === 'customer_id' || column.name === 'ledger_id')) return

  db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => db.exec(`
      CREATE TABLE quotes_independent_customer (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_no        TEXT    NOT NULL UNIQUE,
        status          TEXT    NOT NULL DEFAULT 'DRAFT',
        customer_name   TEXT    NOT NULL DEFAULT '',
        contact         TEXT    NOT NULL DEFAULT '',
        contact_phone   TEXT    NOT NULL DEFAULT '',
        address         TEXT    NOT NULL DEFAULT '',
        customer_remark TEXT    NOT NULL DEFAULT '',
        quote_date      TEXT    NOT NULL,
        valid_until     TEXT    NOT NULL,
        prepared_by     TEXT    NOT NULL DEFAULT '',
        remark          TEXT    NOT NULL DEFAULT '',
        freight_desc    TEXT    NOT NULL DEFAULT '',
        freight_amount  REAL    NOT NULL DEFAULT 0,
        other_desc      TEXT    NOT NULL DEFAULT '',
        other_amount    REAL    NOT NULL DEFAULT 0,
        fee_items       TEXT    NOT NULL DEFAULT '[]',
        item_subtotal   REAL    NOT NULL DEFAULT 0,
        total_amount    REAL    NOT NULL DEFAULT 0,
        pdf_columns     TEXT    NOT NULL DEFAULT '[]',
        created_at      TEXT    NOT NULL,
        updated_at      TEXT    NOT NULL
      );
      INSERT INTO quotes_independent_customer (
        id, quote_no, status, customer_name, contact, contact_phone, address, customer_remark,
        quote_date, valid_until, prepared_by, remark, freight_desc, freight_amount,
        other_desc, other_amount, fee_items, item_subtotal, total_amount, pdf_columns, created_at, updated_at
      )
      SELECT
        id, quote_no, status, customer_name, contact, contact_phone, address, customer_remark,
        quote_date, valid_until, prepared_by, remark, freight_desc, freight_amount,
        other_desc, other_amount, fee_items, item_subtotal, total_amount, pdf_columns, created_at, updated_at
      FROM quotes;
      DROP TABLE quotes;
      ALTER TABLE quotes_independent_customer RENAME TO quotes;
    `))()
  } finally {
    db.pragma('foreign_keys = ON')
  }
}


export function backfillDebtTransactionDepositOrderNo(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT id, remark
    FROM debt_transactions
    WHERE type = 'PAYMENT'
      AND COALESCE(deposit_order_no, '') = ''
      AND remark LIKE '%定金抵扣%'
      AND COALESCE(deleted_at, '') = ''
  `).all() as Array<{ id: number, remark: string }>
  const update = db.prepare('UPDATE debt_transactions SET deposit_order_no = ? WHERE id = ?')
  const tx = db.transaction(() => {
    for (const row of rows) {
      const orderNo = String(row.remark ?? '').match(/定金抵扣\s*[:：]\s*(\S+)/)?.[1]?.trim()
      if (orderNo) update.run(orderNo, row.id)
    }
  })
  tx()
}

export function backfillDebtTransactionDepositIds(db: AppDatabase) {
  if (!tableExists(db, 'debt_transactions') || !tableExists(db, 'deposit_records')) return
  const rows = db.prepare(`
    SELECT id, remark
    FROM debt_transactions
    WHERE type = 'PAYMENT'
      AND deposit_id IS NULL
      AND remark LIKE '%定金ID%'
      AND COALESCE(deleted_at, '') = ''
  `).all() as Array<{ id: number, remark: string }>
  const update = db.prepare(`
    UPDATE debt_transactions
    SET deposit_id = ?
    WHERE id = ?
      AND EXISTS (SELECT 1 FROM deposit_records WHERE id = ?)
      AND NOT EXISTS (
        SELECT 1
        FROM debt_transactions existing
        WHERE existing.deposit_id = ?
          AND existing.id <> ?
          AND COALESCE(existing.deleted_at, '') = ''
      )
  `)
  const backfill = db.transaction(() => {
    for (const row of rows) {
      const match = String(row.remark ?? '').match(/^定金ID\s*[:：]\s*(\d+)/m)
      const depositId = Number(match?.[1] ?? 0)
      if (Number.isSafeInteger(depositId) && depositId > 0) {
        update.run(depositId, row.id, depositId, depositId, row.id)
      }
    }
  })
  backfill()
}

/**
 * 欠款流水已经挂着定金、定金却还是「待抵扣」的，补成「已抵扣」（2026-10-21）。
 * 2026-08 中旬以前的版本选定金抵扣只把「定金ID：n」写进备注、另发一次请求改定金状态，
 * 第二步失败就留下半截；上面的 backfillDebtTransactionDepositIds 后来按备注补上了 deposit_id，
 * 但没管状态。结果定金管理里它还是待抵扣、又因为被流水占着改不了，还能被别处再选一次。
 * 只补金额对得上、没被资金流水或销售单占着的；对不上的留给一致性报告人工核对。
 */
export function repairDebtLinkedDepositStatus(db: AppDatabase) {
  if (!tableExists(db, 'debt_transactions') || !tableExists(db, 'deposit_records')) return
  const accountOwnerSql = tableExists(db, 'account_entries')
    ? 'AND NOT EXISTS (SELECT 1 FROM account_entries a WHERE a.settlement_deposit_id = deposit_records.id)'
    : ''
  const salesOwnerSql = tableExists(db, 'sales_order_fees') && tableExists(db, 'sales_orders')
    ? `AND NOT EXISTS (
        SELECT 1 FROM sales_order_fees f
        JOIN sales_orders o ON o.id = f.order_id
        WHERE f.deposit_id = deposit_records.id AND o.status IN ('DRAFT', 'POSTED') AND o.reversed_by_id = 0
      )`
    : ''
  db.prepare(`
    UPDATE deposit_records
    SET status = 'DEDUCTED', version = version + 1, updated_at = ?
    WHERE status = 'PENDING_DEDUCTION'
      AND COALESCE(deleted_at, '') = ''
      AND EXISTS (
        SELECT 1 FROM debt_transactions t
        WHERE t.deposit_id = deposit_records.id AND t.type = 'PAYMENT'
          AND t.amount_cents = deposit_records.deposit_amount_cents
          AND COALESCE(t.deleted_at, '') = ''
      )
      ${accountOwnerSql}
      ${salesOwnerSql}
  `).run(nowLocal())
}

export function assertDebtDepositUniqueness(db: AppDatabase) {
  if (!tableExists(db, 'debt_transactions')) return
  const row = db.prepare(`
    SELECT COUNT(*) AS count FROM (
      SELECT t.deposit_id
      FROM debt_transactions t JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
      GROUP BY t.deposit_id
      HAVING SUM(t.amount_cents) > MAX(d.deposit_amount_cents)
        OR MIN(t.amount_cents) <= 0 OR MIN(t.type) <> 'PAYMENT' OR MAX(t.type) <> 'PAYMENT'
    )
  `).get() as { count?: number }
  if (Number(row.count ?? 0) > 0) {
    throw new Error(`欠款抵扣检查失败：${row.count} 笔定金存在超额或无效抵扣`)
  }
}

/** 扩充状态约束并移除整笔占用的唯一索引。启动前已有版本备份。 */
export function migratePartialDebtDeposits(db: AppDatabase, indexesSql: string) {
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'deposit_records'")
    .get() as { sql: string } | undefined
  const rebuild = schema && !schema.sql.includes('PARTIALLY_DEDUCTED')
  const foreignKeysEnabled = Number(db.pragma('foreign_keys', { simple: true })) === 1
  if (rebuild) db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      if (rebuild) {
        db.exec(CREATE_DEPOSIT_RECORDS_TABLE_SQL.replace('deposit_records (', 'deposit_records_partial ('))
        const columns = (db.pragma('table_info(deposit_records_partial)') as Array<{ name: string }>).map(row => `"${row.name}"`).join(', ')
        db.exec(`INSERT INTO deposit_records_partial (${columns}) SELECT ${columns} FROM deposit_records;
          DROP TABLE deposit_records;
          ALTER TABLE deposit_records_partial RENAME TO deposit_records;`)
      }
      const index = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_debt_transactions_deposit_id'")
        .get() as { sql: string } | undefined
      if (index?.sql.includes('UNIQUE')) db.exec('DROP INDEX idx_debt_transactions_deposit_id')
      db.exec(indexesSql)
      if (rebuild && (db.pragma('foreign_key_check') as Array<{ parent: string }>).some(row => row.parent === 'deposit_records')) {
        throw new Error('定金分次抵扣迁移失败：存在外键异常，已回滚')
      }
    })()
  } finally {
    if (rebuild && foreignKeysEnabled) db.pragma('foreign_keys = ON')
  }
}

export function migrateSupplierTypeValues(db: AppDatabase) {
  const stmt = db.prepare('UPDATE suppliers SET type = ? WHERE type = ?')
  const tx = db.transaction(() => {
    stmt.run('生产厂家', 'manufacturer')
    stmt.run('代理商', 'agent')
    stmt.run('经销商', 'distributor')
    db.prepare("DELETE FROM supplier_types WHERE name IN ('manufacturer', 'agent', 'distributor')").run()
  })
  tx()
}

/* Legacy migration disabled: purchase records must not automatically create debt ledgers or debt transactions.
export function migrateDebtFromPurchaseRecords(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT id, date, code, spec, supplier_name, subtotal, pay_status, pay_amount, pay_date, pay_method, address, remark
    FROM purchase_records
    WHERE address <> ''
    ORDER BY date ASC, id ASC
  `).all() as Array<{
    id: number
    date: string
    code: string
    spec: string
    supplier_name: string
    subtotal: number
    pay_status: number
    pay_amount: number | null
    pay_date: string | null
    pay_method: string | null
    address: string
    remark: string
  }>
  if (rows.length === 0) return

  const tx = db.transaction(() => {
    const customerByAddress = new Map<string, number>()
    const ledgerByAddress = new Map<string, number>()
    const existingLedgers = db.prepare(`
      SELECT l.id AS ledger_id, l.address, l.customer_id
      FROM debt_ledgers l
      WHERE l.address <> ''
    `).all() as Array<{ ledger_id: number; address: string; customer_id: number }>
    for (const ledger of existingLedgers) {
      const address = String(ledger.address ?? '').trim()
      if (!address) continue
      customerByAddress.set(address, ledger.customer_id)
      ledgerByAddress.set(address, ledger.ledger_id)
    }

    const existingOrderNos = new Set(
      (db.prepare("SELECT order_no FROM debt_transactions WHERE order_no LIKE 'PUR-%' AND COALESCE(deleted_at, '') = ''").all() as { order_no: string | null }[])
        .map(row => row.order_no)
        .filter(Boolean) as string[],
    )
    const insertCustomer = db.prepare(`
      INSERT INTO debt_customers (type, name, phone, remark, created_at)
      VALUES ('RETAIL', ?, '', '由进货记录地址自动生成', ?)
    `)
    const insertLedger = db.prepare(`
      INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
      VALUES (?, ?, '', '', 'ACTIVE', ?, '由进货记录地址自动生成')
    `)
    const insertTx = db.prepare(`
      INSERT INTO debt_transactions
        (ledger_id, type, amount_cents, date, order_no, method, remark, balance_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    `)

    for (const row of rows) {
      const address = String(row.address ?? '').trim()
      if (!address) continue

      let customerId = customerByAddress.get(address)
      if (!customerId) {
        customerId = Number(insertCustomer.run(address, row.date).lastInsertRowid)
        customerByAddress.set(address, customerId)
      }

      let ledgerId = ledgerByAddress.get(address)
      if (!ledgerId) {
        ledgerId = Number(insertLedger.run(customerId, address, row.date).lastInsertRowid)
        ledgerByAddress.set(address, ledgerId)
      }

      const amountCents = Math.abs(moneyToCents(row.subtotal ?? 0))
      if (amountCents === 0) continue
      const orderNo = `PUR-${row.id}`
      if (existingOrderNos.has(orderNo)) continue
      const detail = [row.code, row.spec, row.supplier_name, row.remark].filter(Boolean).join(' / ')
      insertTx.run(ledgerId, 'DEBT', amountCents, row.date, orderNo, null, detail, `${row.date} 00:00:00`)
      existingOrderNos.add(orderNo)

      if (Number(row.pay_status) === 1) {
        const paidCents = Math.abs(moneyToCents(row.pay_amount ?? centsToMoney(amountCents))) || amountCents
        insertTx.run(
          ledgerId,
          'PAYMENT',
          paidCents,
          row.pay_date || row.date,
          null,
          row.pay_method ?? '已付款',
          `进货记录 ${row.id} 已付款`,
          `${row.pay_date || row.date} 00:00:01`,
        )
      }
    }

    for (const ledgerId of ledgerByAddress.values()) {
      recomputeDebtLedger(db, ledgerId)
    }
  })

  tx()
}

*/













export function migrateAccountPaymentSeparation(db: AppDatabase, existingSchemaVersion: number) {
  if (existingSchemaVersion >= 20260805 || !tableExists(db, 'account_entries')) return

  // This migration only changes the schema version. Historical account-entry
  // reconciliation is intentionally left byte-for-byte intact: it may have
  // already deducted deposits, recorded write-offs, or soft-deleted derived
  // ledger payments. Replaying or "unwinding" that history would change the
  // user's previous financial state. New account entries are decoupled by the
  // current write paths, while legacy ACCOUNT_ENTRY rows remain read-only
  // compatibility data.
}

/**
 * sales_order_events 的第一版（2026-10-09，只在分支上用过）order_id 必填、没有 ledger_id，
 * 只记挂了销售单号的账本流水。改成按地址账本记全部流水后，order_id 可空、加 ledger_id。
 * 老表重建一次：已有的行带过去，ledger_id 从销售单补。新库建表时已是新结构，什么都不做
 */
export function upgradeSalesOrderEventsTable(db: AppDatabase) {
  if (!tableExists(db, 'sales_order_events')) return
  const columns = db.prepare('PRAGMA table_info(sales_order_events)').all() as Array<{ name: string; notnull: number }>
  const orderId = columns.find(column => column.name === 'order_id')
  if (columns.some(column => column.name === 'ledger_id') && orderId?.notnull === 0) return
  db.transaction(() => {
    db.exec(`
      CREATE TABLE sales_order_events_v2 (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        ledger_id    INTEGER NOT NULL DEFAULT 0,
        order_id     INTEGER,
        kind         TEXT    NOT NULL,
        operator_id  INTEGER NOT NULL DEFAULT 0,
        debt_tx_id   INTEGER NOT NULL DEFAULT 0,
        amount_cents INTEGER NOT NULL DEFAULT 0,
        created_at   TEXT    NOT NULL,
        FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
        CHECK (kind IN ('VOID', 'DEBT_ADD', 'DEBT_EDIT', 'DEBT_DELETE')),
        CHECK (typeof(amount_cents) = 'integer')
      );
      INSERT INTO sales_order_events_v2 (id, ledger_id, order_id, kind, operator_id, debt_tx_id, amount_cents, created_at)
        SELECT e.id, COALESCE(o.ledger_id, 0), e.order_id, e.kind, e.operator_id, e.debt_tx_id, e.amount_cents, e.created_at
        FROM sales_order_events e LEFT JOIN sales_orders o ON o.id = e.order_id;
      DROP TABLE sales_order_events;
      ALTER TABLE sales_order_events_v2 RENAME TO sales_order_events;
    `)
  })()
}

/**
 * 库存流水加了「合并调出 / 合并调入」两种类型（2026-10-15 编号合并）。类型写在表的 CHECK 里，
 * SQLite 改不了约束，只能建新表 → 照抄数据 → 换名。打开库时库文件已经备份过（schema 版本升了）。
 * 没有别的表外键引用 stock_movements，直接换表不影响外键；索引由 open.ts 随后的 indexesSql 重建。
 */
export function upgradeStockMovementTypes(db: AppDatabase) {
  if (!tableExists(db, 'stock_movements')) return
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stock_movements'")
    .get() as { sql?: string } | undefined
  if (!row?.sql || row.sql.includes("'MERGE_IN'")) return
  const columns = tableColumns(db, 'stock_movements')
  db.transaction(() => {
    db.exec('DROP TABLE IF EXISTS stock_movements_v2')
    db.exec(migrationTableSql(CREATE_STOCK_MOVEMENTS_TABLE_SQL, 'stock_movements', 'stock_movements_v2'))
    const keep = [...tableColumns(db, 'stock_movements_v2')].filter(column => columns.has(column))
    const list = keep.map(column => `"${column}"`).join(', ')
    db.exec(`INSERT INTO stock_movements_v2 (${list}) SELECT ${list} FROM stock_movements`)
    db.exec('DROP TABLE stock_movements')
    db.exec('ALTER TABLE stock_movements_v2 RENAME TO stock_movements')
  })()
}

/**
 * 地址账本加「减免」流水类型（2026-10-16）。
 *
 * 以前抹零 / 优惠是借一个叫「抹零/优惠」的付款方式记成收款：它不是资金渠道，混在付款方式里会
 * 让回款统计虚高、出现在每日流水的下拉和余额条里，还只能靠名字认出它不是真钱。现在单列成
 * type = 'WRITE_OFF'，原因从固定选项里选（write_off_reason）。
 *
 * 1. 类型写在表的 CHECK 里，SQLite 改不了约束，只能建新表 → 照抄数据 → 换名
 *    （和 upgradeStockMovementTypes 同一做法；没有别的表外键引用 debt_transactions）。
 * 2. 历史上用名字带减免关键字（抹零 / 优惠 / 减免 / 折让，和 debt.ts 的校验共用 WRITE_OFF_LIKE_METHOD_KEYWORDS）
 *    的付款方式手录的收款，转成减免。原因按名字对上固定选项：抹零 → 抹零、优惠 → 优惠让利、
 *    折让 → 质量折让，其余（减免）记「其他」；「其他」要有备注，原备注为空时写上原付款方式。
 *    资金流水同步来的（source_type 非空）不动。
 * 3. 那个付款方式转完后如果已经没有任何引用，就从付款方式里删掉；还有引用的（如进货付款记过它）删不掉，
 *    就停用（2026-10-20）：各处选项里不再出现，历史记录照旧显示名字，设置页照常显示被谁用着。
 *    账上还有钱的不停用，免得每日流水余额条里少一块（setPaymentMethodActive 同一规则）。
 * 幂等：每次启动都跑，第二次起什么都不做。
 */
export function upgradeDebtWriteOffType(db: AppDatabase) {
  if (!tableExists(db, 'debt_transactions')) return
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'debt_transactions'")
    .get() as { sql?: string } | undefined
  if (row?.sql && !row.sql.includes("'WRITE_OFF'")) {
    const columns = tableColumns(db, 'debt_transactions')
    db.transaction(() => {
      db.exec('DROP TABLE IF EXISTS debt_transactions_v2')
      db.exec(migrationTableSql(CREATE_DEBT_TRANSACTIONS_TABLE_SQL, 'debt_transactions', 'debt_transactions_v2'))
      const keep = [...tableColumns(db, 'debt_transactions_v2')].filter(column => columns.has(column))
      const list = keep.map(column => `"${column}"`).join(', ')
      db.exec(`INSERT INTO debt_transactions_v2 (${list}) SELECT ${list} FROM debt_transactions`)
      db.exec('DROP TABLE debt_transactions')
      db.exec('ALTER TABLE debt_transactions_v2 RENAME TO debt_transactions')
    })()
  }

  const likeAny = (column: string) => WRITE_OFF_LIKE_METHOD_KEYWORDS.map(word => `${column} LIKE '%${word}%'`).join(' OR ')
  db.transaction(() => {
    db.prepare(`
      UPDATE debt_transactions
      SET type = 'WRITE_OFF',
          write_off_reason = CASE
            WHEN method LIKE '%抹零%' THEN '抹零'
            WHEN method LIKE '%优惠%' THEN '优惠让利'
            WHEN method LIKE '%折让%' THEN '质量折让'
            ELSE '其他'
          END,
          remark = CASE
            WHEN method NOT LIKE '%抹零%' AND method NOT LIKE '%优惠%' AND method NOT LIKE '%折让%'
              AND TRIM(remark) = '' THEN '原付款方式：' || method
            ELSE remark
          END,
          method = NULL
      WHERE type = 'PAYMENT'
        AND deposit_id IS NULL
        AND TRIM(COALESCE(source_type, '')) = ''
        AND (${likeAny('method')})
    `).run()
    if (!tableExists(db, 'payment_methods')) return
    const names = (db.prepare(`SELECT name FROM payment_methods WHERE ${likeAny('name')}`)
      .all() as Array<{ name: string }>).map(item => String(item.name))
    for (const name of names) {
      if (!getPaymentMethodUsage(db, name).inUse) {
        db.prepare('DELETE FROM payment_methods WHERE name = ?').run(name)
      } else if (getPaymentMethodBalanceCents(db, name) === 0) {
        db.prepare('UPDATE payment_methods SET is_active = 0 WHERE name = ?').run(name)
      }
    }
  })()
}

/**
 * 去掉销售明细的唯一约束（2026-10-25）：同一张单里同一商品可以开几行，录单时不再并成一行。
 * 之前先是 (单, 编号, 色号) 唯一，2026-10-23 放宽到 (单, 编号, 色号, 库位)；两种老约束都在这里去掉。
 *
 * 约束写在建表语句里，SQLite 改不了，只能建新表 → 照抄数据 → 换名。和 upgradeStockMovementTypes 不同，
 * 这张表被退货分摊（sales_return_allocations）、退货来源（sales_return_sources）外键引用，而且是
 * ON DELETE CASCADE——外键开着时 DROP 旧表会把这两张表的行一起删掉。所以：
 * · 先关外键（PRAGMA 只能在事务外切），整个换表在一个事务里；
 * · 新表的建表语句取库里旧表的原文，只改表名、去掉那条 UNIQUE（连同它前面的逗号，中间的注释留着）——
 *   旧表上后来 ALTER 加的列（成本快照、库位……）都在原文里，一列不丢；
 * · 换完对销售明细和引用它的两张表跑 foreign_key_check，有悬空引用就回滚，再开回外键。
 * 索引随旧表一起删了，runApiMigrations 末尾的建索引语句会重建。幂等：已经没有约束就什么都不做。
 */
export function relaxSalesItemUniqueness(db: AppDatabase) {
  if (!tableExists(db, 'sales_order_items')) return
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sales_order_items'")
    .get() as { sql?: string } | undefined
  const sql = row?.sql ?? ''
  const oldUnique = /,((?:\s|--[^\n]*)*)UNIQUE\s*\(\s*order_id\s*,\s*goods_id\s*,\s*color_code\s*(?:,\s*location\s*)?\)/i
  if (!oldUnique.test(sql)) return
  if (!tableColumns(db, 'sales_order_items').has('location')) {
    db.exec("ALTER TABLE sales_order_items ADD COLUMN location TEXT NOT NULL DEFAULT ''")
  }
  const fresh = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sales_order_items'")
    .get() as { sql: string }).sql
  const createV2 = fresh
    .replace(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?["`]?sales_order_items["`]?/i, 'CREATE TABLE sales_order_items_v2')
    .replace(oldUnique, '$1')

  const foreignKeysOn = Number(db.pragma('foreign_keys', { simple: true })) === 1
  if (foreignKeysOn) db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      db.exec('DROP TABLE IF EXISTS sales_order_items_v2')
      db.exec(createV2)
      const columns = [...tableColumns(db, 'sales_order_items')].map(column => `"${column}"`).join(', ')
      db.exec(`INSERT INTO sales_order_items_v2 (${columns}) SELECT ${columns} FROM sales_order_items`)
      db.exec('DROP TABLE sales_order_items')
      db.exec('ALTER TABLE sales_order_items_v2 RENAME TO sales_order_items')
      // 只查这次换表牵涉的三张表：不带表名会查整个库，别处早就有的悬空引用（和这次换表无关）会让升级失败、库打不开
      const broken = ['sales_order_items', 'sales_return_allocations', 'sales_return_sources']
        .filter(table => tableExists(db, table))
        .flatMap(table => db.prepare(`PRAGMA foreign_key_check(${table})`).all())
      if (broken.length > 0) {
        throw new Error(`销售明细换表后外键对不上（${broken.length} 处），已回滚：${JSON.stringify(broken.slice(0, 3))}`)
      }
    })()
  } finally {
    if (foreignKeysOn) db.pragma('foreign_keys = ON')
  }
}

/**
 * 清理历史遗留的被替换运费分摊行（2026-11-20）：
 * 同一条进货记录曾保存过多次分摊且已有更新的一次挂单入库，把此前未挂单的旧行标为 superseded = 1，
 * 避免备货型采购单后续分批提货时被 linkFreightAllocation / 待审核队列重新捞出。幂等。
 */
export function backfillSupersededFreightAllocations(db: AppDatabase) {
  if (!tableExists(db, 'freight_allocation_lines')) return
  if (!tableColumns(db, 'freight_allocation_lines').has('superseded')) return
  db.prepare(`
    UPDATE freight_allocation_lines
    SET superseded = 1
    WHERE inbound_order_id = 0 AND superseded = 0
      AND EXISTS (
        SELECT 1 FROM freight_allocation_lines newer
        WHERE newer.record_id = freight_allocation_lines.record_id
          AND newer.inbound_order_id > 0
          AND newer.allocation_id > freight_allocation_lines.allocation_id
      )
  `).run()
}

/**
 * 回填 stock_inbound_items.purchase_order_id（来源采购单快照）。
 *
 * 采购单全部入库单红冲后允许作废，作废会清理 purchase_records；
 * 入库单与红冲单靠这列直接指向永不删除的 purchase_orders，不再依赖 purchase_records 中转。
 * 幂等：只补 purchase_order_id = 0 且能通过 record_id 或 source_item_id 追到采购单的行。
 */
export function backfillInboundPurchaseOrderIds(db: AppDatabase) {
  if (!tableExists(db, 'stock_inbound_items') || !tableExists(db, 'purchase_records')) return
  if (!tableColumns(db, 'stock_inbound_items').has('purchase_order_id')) return
  db.prepare(`
    UPDATE stock_inbound_items
    SET purchase_order_id = COALESCE(
      (SELECT pr.order_id FROM purchase_records pr WHERE pr.id = stock_inbound_items.record_id AND pr.order_id IS NOT NULL),
      0
    )
    WHERE purchase_order_id = 0 AND record_id > 0
      AND EXISTS (
        SELECT 1 FROM purchase_records pr
        WHERE pr.id = stock_inbound_items.record_id AND pr.order_id IS NOT NULL
      )
  `).run()
  db.prepare(`
    UPDATE stock_inbound_items
    SET purchase_order_id = COALESCE(
      (SELECT src.purchase_order_id FROM stock_inbound_items src WHERE src.id = stock_inbound_items.source_item_id),
      0
    )
    WHERE purchase_order_id = 0 AND source_item_id > 0
      AND EXISTS (
        SELECT 1 FROM stock_inbound_items src
        WHERE src.id = stock_inbound_items.source_item_id AND src.purchase_order_id > 0
      )
  `).run()
}
