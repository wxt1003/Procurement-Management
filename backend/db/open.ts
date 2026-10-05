/**
 * 数据库入口：打开库文件、读出旧 schema 版本、在跨版本时先备份一份，再编排跑全部迁移。
 *
 * 迁移备份命名为 procurement-migration-*，不归 backup.ts 的保留份数规则管，不会被自动清掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  COLUMN_MIGRATIONS,
  CREATE_API_INDEXES_SQL,
  CREATE_API_TABLES_SQL,
  CURRENT_SCHEMA_VERSION,
} from '../schema'
import {
  addColumnIfMissing,
  type AppDatabase,
  nowLocal,
  rotateDatabaseGeneration,
  setSetting,
} from './core'
import {
  assertDebtDepositUniqueness,
  backfillAccountEntrySyncKeys,
  backfillDebtTransactionDepositIds,
  backfillDebtTransactionDepositOrderNo,
  backfillDepositOrigins,
  backfillPaymentMethodSortOrder,
  backfillPurchaseSpecUnit,
  backfillPurchaseWarehouse,
  freezeLegacyPurchaseRecords,
  backfillPurchaseShortQty,
  autoQueuePurchaseDrafts,
  backfillSalesReturnAllocations,
  backfillSalesReturnSources,
  backfillSalesPaidCents,
  releaseRejectedPurchaseRecords,
  migrateAccountEntryLineMetadata,
  migrateAccountMoneyToCents,
  migrateAccountPaymentSeparation,
  migrateQuotesToIndependentCustomers,
  migrateSpecProfileUnits,
  migrateSupplierTypeValues,
  seedAccountDayRevisions,
} from './migrations'
import {
  seedDefaultLookupData,
} from './seed'
import { backfillSalesItemCosts } from './salesCost'
import { seedOrganizationWarehouses } from './warehouseAccess'
import { backfillVoidOrderNos } from './sales'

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

export function runApiMigrations(
  db: AppDatabase,
  dbPath: string,
  existingSchemaVersion: number,
  migrationBackupPath: string | null,
) {
  for (const migration of COLUMN_MIGRATIONS) {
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
  seedOrganizationWarehouses(db)
  freezeLegacyPurchaseRecords(db)
  backfillPurchaseShortQty(db)
  autoQueuePurchaseDrafts(db)
  backfillSalesReturnAllocations(db)
  backfillSalesReturnSources(db)
  backfillSalesPaidCents(db)
  backfillSalesItemCosts(db)
  backfillVoidOrderNos(db)
  releaseRejectedPurchaseRecords(db)
  migrateSpecProfileUnits(db)
  assertDebtDepositUniqueness(db)
  migrateAccountMoneyToCents(db, dbPath, existingSchemaVersion, migrationBackupPath)
  migrateAccountPaymentSeparation(db, existingSchemaVersion)

  db.exec(CREATE_API_INDEXES_SQL)

  migrateSupplierTypeValues(db)
  seedDefaultLookupData(db)
}
