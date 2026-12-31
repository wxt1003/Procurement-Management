/**
 * 数据库入口：打开库文件、读出旧 schema 版本、在跨版本时先备份一份，再编排跑全部迁移。
 *
 * 迁移备份命名为 procurement-migration-*，不归 backup.ts 的保留份数规则管，不会被自动清掉。
 */
import { migrateAccountExpenses } from './money/expenseSchema'
import { migrateDebtReceipts } from './money/debtReceiptMigration'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  AUTH_COLUMN_MIGRATIONS,
  AUTH_TABLE_NAMES,
  BUSINESS_COLUMN_MIGRATIONS,
  COLUMN_MIGRATIONS,
  CREATE_API_INDEXES_SQL,
  CREATE_API_TABLES_SQL,
  CREATE_AUTH_INDEXES_SQL,
  CREATE_AUTH_TABLES_SQL,
  CREATE_BUSINESS_INDEXES_SQL,
  CREATE_BUSINESS_TABLES_SQL,
  CURRENT_SCHEMA_VERSION,
  type ColumnMigration,
} from '../schema'
import {
  addColumnIfMissing,
  type AppDatabase,
  nowLocal,
  rotateDatabaseGeneration,
  setSetting,
  tableExists,
} from './core'
import {
  assertDebtDepositUniqueness,
  migratePartialDebtDeposits,
  backfillAccountEntrySyncKeys,
  backfillDebtTransactionDepositIds,
  repairDebtLinkedDepositStatus,
  backfillDebtTransactionDepositOrderNo,
  backfillDepositOrigins,
  backfillPaymentMethodSortOrder,
  backfillPurchaseSpecUnit,
  backfillPurchaseWarehouse,
  freezeLegacyPurchaseRecords,
  backfillPurchaseShortQty,
  backfillInboundPurchaseOrderIds,
  backfillSupersededFreightAllocations,
  autoQueuePurchaseDrafts,
  backfillSalesReturnAllocations,
  backfillSalesReturnSources,
  backfillSalesPaidCents,
  backfillSalesOrderPayments,
  releaseRejectedPurchaseRecords,
  migrateAccountEntryLineMetadata,
  migrateAccountMoneyToCents,
  migrateAccountPaymentSeparation,
  migrateQuotesToIndependentCustomers,
  migrateSpecProfileUnits,
  migrateSupplierTypeValues,
  seedAccountDayRevisions,
  upgradeSalesOrderEventsTable,
  upgradeStockMovementTypes,
  relaxSalesItemUniqueness,
  upgradeDebtWriteOffType,
  upgradeAccountEntryCostType,
} from './migrations'
import { seedPurchaseFeeNames } from './purchaseFee'
import {
  seedDefaultLookupData,
} from './seed'
import { backfillSalesItemCosts } from './salesCost'
import { backfillVoidOrderNos } from './sales'
import { backfillLocationMovements, migrateBatchLocationsToSplits } from './stockLocation'
import { runPostUpgradeAutoCheck } from './upgradeSnapshot'

/**
 * 账号和业务建在同一个文件里（单元测试、老的单店库）。服务端不再用它：
 * 多门店（2026-10-05）后服务端用 openAccountsDatabase + openStoreDatabase。
 */
export function openAppDatabase(dbPath: string) {
  const existingSchemaVersion = readSchemaVersionFromFile(dbPath)
  const migrationBackupPath = existingSchemaVersion < CURRENT_SCHEMA_VERSION
    ? backupDatabaseFileForMigration(dbPath, existingSchemaVersion)
    : null

  const db = new Database(dbPath)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    ensureApiTables(db)
    runApiMigrations(db, dbPath, existingSchemaVersion, migrationBackupPath)
    rotateDatabaseGeneration(db)
    setSetting(db, 'schema_version', String(CURRENT_SCHEMA_VERSION))
    try {
      runPostUpgradeAutoCheck(db, {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        migrationBackupPath,
      })
    } catch (error) {
      console.warn('[upgrade-reconcile] post-upgrade auto check failed:', error)
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function readSchemaVersionFromFile(dbPath: string) {
  if (!fs.existsSync(dbPath)) return CURRENT_SCHEMA_VERSION

  let db: AppDatabase | null = null
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
    const hasSettings = db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = 'app_settings'
    `).get()
    if (!hasSettings) return 0

    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('schema_version') as { value?: string } | undefined
    const version = Number(row?.value ?? 0)
    return Number.isFinite(version) ? version : 0
  } catch {
    return 0
  } finally {
    db?.close()
  }
}

export function backupDatabaseFileForMigration(dbPath: string, fromVersion: number) {
  if (!fs.existsSync(dbPath)) return null

  const backupDir = path.join(path.dirname(dbPath), 'backups')
  fs.mkdirSync(backupDir, { recursive: true })

  const createdAt = nowLocal()
  const timestamp = createdAt.replace(/[-:]/g, '').replace(' ', '-')
  const targetPath = path.join(backupDir, `procurement-migration-v${fromVersion}-${timestamp}.db`)

  fs.copyFileSync(dbPath, targetPath)
  for (const ext of ['-wal', '-shm']) {
    const sidecarPath = dbPath + ext
    if (fs.existsSync(sidecarPath)) fs.copyFileSync(sidecarPath, targetPath + ext)
  }
  return targetPath
}

export function ensureApiTables(db: AppDatabase) {
  db.exec(CREATE_API_TABLES_SQL)
  seedDefaultLookupData(db)
}

/* ── 多门店（2026-10-05）：共用的账号库 + 每个门店一个业务库 ───────────────── */

/** 账号库：只有组织（= 门店）、用户、会话、权限四张表 */
export function openAccountsDatabase(accountsPath: string) {
  fs.mkdirSync(path.dirname(accountsPath), { recursive: true })
  const db = new Database(accountsPath)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.exec(CREATE_AUTH_TABLES_SQL)
    for (const migration of AUTH_COLUMN_MIGRATIONS) {
      addColumnIfMissing(db, migration.table, migration.column, migration.definition)
    }
    db.exec(CREATE_AUTH_INDEXES_SQL)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/**
 * 门店业务库。ATTACH 账号库：库里没有账号表，业务代码里没写库名的 users / user_permissions
 * （权限判断、取制单人姓名的 JOIN）自动落到账号库，那些代码一行都不用改。
 *
 * 老的单店库（渝北店的 procurement.db）里还留着账号表，会遮住账号库，所以先改名成 legacy_* 留底——
 * 这一步要在账号库已经把它们复制过去之后才做（见 stores.ts migrateAccountsFromLegacyStore）。
 *
 * newStoreName：库文件是这次新建的，默认仓库改成「<门店名>仓库」。
 */
export function openStoreDatabase(dbPath: string, accountsPath: string, options: { newStoreName?: string } = {}) {
  const existingSchemaVersion = readSchemaVersionFromFile(dbPath)
  const migrationBackupPath = existingSchemaVersion < CURRENT_SCHEMA_VERSION
    ? backupDatabaseFileForMigration(dbPath, existingSchemaVersion)
    : null

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new Database(dbPath)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    retireLegacyAuthTables(db)
    db.prepare('ATTACH DATABASE ? AS accounts').run(accountsPath)
    db.exec(CREATE_BUSINESS_TABLES_SQL)
    seedDefaultLookupData(db)
    if (options.newStoreName) {
      const name = `${options.newStoreName.replace(/店$/, '')}仓库`
      db.prepare('UPDATE warehouses SET name = ? WHERE is_default = 1').run(name)
    }
    runApiMigrations(db, dbPath, existingSchemaVersion, migrationBackupPath, {
      columnMigrations: BUSINESS_COLUMN_MIGRATIONS,
      indexesSql: CREATE_BUSINESS_INDEXES_SQL,
    })
    rotateDatabaseGeneration(db)
    setSetting(db, 'schema_version', String(CURRENT_SCHEMA_VERSION))
    try {
      runPostUpgradeAutoCheck(db, {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        migrationBackupPath,
      })
    } catch (error) {
      console.warn('[upgrade-reconcile] post-upgrade auto check failed:', error)
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** 门店库里残留的账号表改名留底。改名后外键引用跟着改（legacy_alter_table 默认关），四张表互相引用不受影响 */
function retireLegacyAuthTables(db: AppDatabase) {
  const present = AUTH_TABLE_NAMES.filter(name => tableExists(db, name))
  if (present.length === 0) return
  db.transaction(() => {
    for (const name of present) {
      const target = `legacy_${name}`
      if (tableExists(db, target)) db.exec(`DROP TABLE ${name}`)
      else db.exec(`ALTER TABLE ${name} RENAME TO ${target}`)
    }
  })()
}

/** 上一版（多门店之前）的组织—仓库授权表：门店库里的仓库天然属于这个门店，不再需要 */
function dropOrganizationWarehouses(db: AppDatabase) {
  db.exec('DROP TABLE IF EXISTS organization_warehouses')
  db.prepare("DELETE FROM app_settings WHERE key = 'organization_warehouses_seeded'").run()
}

export function runApiMigrations(
  db: AppDatabase,
  dbPath: string,
  existingSchemaVersion: number,
  migrationBackupPath: string | null,
  options: { columnMigrations?: ColumnMigration[]; indexesSql?: string } = {},
) {
  const indexesSql = options.indexesSql ?? CREATE_API_INDEXES_SQL
  for (const migration of options.columnMigrations ?? COLUMN_MIGRATIONS) {
    addColumnIfMissing(db, migration.table, migration.column, migration.definition)
  }
  migrateAccountEntryLineMetadata(db, existingSchemaVersion)
  backfillAccountEntrySyncKeys(db)
  backfillDepositOrigins(db)
  backfillPaymentMethodSortOrder(db)
  seedAccountDayRevisions(db)
  migrateQuotesToIndependentCustomers(db)
  backfillDebtTransactionDepositOrderNo(db)
  backfillDebtTransactionDepositIds(db)
  backfillPurchaseSpecUnit(db)
  backfillPurchaseWarehouse(db)
  dropOrganizationWarehouses(db)
  freezeLegacyPurchaseRecords(db)
  backfillPurchaseShortQty(db)
  backfillInboundPurchaseOrderIds(db)
  backfillSupersededFreightAllocations(db)
  autoQueuePurchaseDrafts(db)
  backfillSalesReturnAllocations(db)
  backfillSalesReturnSources(db)
  backfillSalesPaidCents(db)
  backfillSalesOrderPayments(db)
  backfillSalesItemCosts(db)
  backfillVoidOrderNos(db)
  upgradeSalesOrderEventsTable(db)
  upgradeStockMovementTypes(db)
  migrateBatchLocationsToSplits(db)
  backfillLocationMovements(db)
  relaxSalesItemUniqueness(db)
  releaseRejectedPurchaseRecords(db)
  migrateSpecProfileUnits(db)
  migrateAccountMoneyToCents(db, dbPath, existingSchemaVersion, migrationBackupPath, indexesSql)
  upgradeAccountEntryCostType(db)
  migratePartialDebtDeposits(db, indexesSql)
  assertDebtDepositUniqueness(db)
  migrateAccountPaymentSeparation(db, existingSchemaVersion)
  // 要在金额换成分（migrateAccountMoneyToCents）之后：比对的是 deposit_amount_cents
  repairDebtLinkedDepositStatus(db)
  upgradeDebtWriteOffType(db)
  migrateDebtReceipts(db, existingSchemaVersion)

  migrateAccountExpenses(db)
  db.exec(indexesSql)

  migrateSupplierTypeValues(db)
  seedDefaultLookupData(db)
  seedPurchaseFeeNames(db)
}
