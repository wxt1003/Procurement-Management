import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { pipeline } from 'node:stream'
import {
  COLUMN_MIGRATIONS,
  CREATE_ACCOUNT_ENTRIES_TABLE_SQL,
  CREATE_API_INDEXES_SQL,
  CREATE_API_TABLES_SQL,
  CREATE_DEBT_TRANSACTIONS_TABLE_SQL,
  CREATE_DEPOSIT_RECORDS_TABLE_SQL,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_PAYMENT_METHODS,
} from './schema'
import { requestContextStore } from './requestContext'
import { centsToMoney as centsToMoneyValue, moneyToCents as parseMoneyToCents } from '../src/utils/money'
import {
  type AccountEntryInput,
  type AttendanceEmployeeInput,
  type AttendanceRecordInput,
  type AttendanceSalaryConfigInput,
  type AttendanceStatus,
  type DebtCustomerInput,
  type DebtLedgerInput,
  type DebtTransactionInput,
  type DepositRecordFilters,
  type DepositRecordInput,
  type DepositStatus,
  type GoodsFilters,
  type GoodsInput,
  type AccountPaymentReminder,
  type LinkedDebtOrderRef,
  type LinkedDepositInput,
  type LogFilters,
  type PurchaseFilters,
  type PurchaseInput,
  type PurchaseOrderFilters,
  type PurchaseOrderFeeInput,
  type PurchaseOrderInput,
  type PurchaseOrderItemInput,
  type PurchaseOrderPayCorrectionInput,
  type PurchaseOrderPaymentInput,
  type PurchasePickupInput,
  type QuoteFilters,
  type QuoteInput,
  type QuoteItemInput,
  type QuoteStatus,
  type SpecProfileFilters,
  type SpecProfileInput,
  type SupplierFilters,
  type SupplierInput,
  type TodoFilters,
  type TodoPriority,
  type TodoReorderInput,
  type TodoStatus,
  type TodoTaskInput,
  AuthSetupInput,
  CreateUserInput,
  UpdateUserInput,
  User,
  Organization,
  UserSession,
} from './models'

export type {
  AccountEntryInput,
  AttendanceEmployeeInput,
  AttendanceRecordInput,
  AttendanceSalaryConfigInput,
  AttendanceStatus,
  DebtCustomerInput,
  DebtLedgerInput,
  DebtTransactionInput,
  DepositRecordFilters,
  DepositRecordInput,
  DepositStatus,
  GoodsFilters,
  GoodsInput,
  AccountPaymentReminder,
  LinkedDebtOrderRef,
  LinkedDepositInput,
  LogFilters,
  PurchaseFilters,
  PurchaseInput,
  PurchaseOrderFilters,
  PurchaseOrderFeeInput,
  PurchaseOrderInput,
  PurchaseOrderItemInput,
  PurchaseOrderPayCorrectionInput,
  PurchaseOrderPaymentInput,
  PurchasePickupInput,
  QuoteFilters,
  QuoteInput,
  QuoteItemInput,
  QuoteStatus,
  SaveAccountDayCommandInput,
  SpecProfileFilters,
  SpecProfileInput,
  SupplierFilters,
  SupplierInput,
  TodoFilters,
  TodoPriority,
  TodoReorderInput,
  TodoStatus,
  TodoTaskInput,
  AuthSetupInput,
  LoginInput,
  PasswordChangeInput,
  CreateUserInput,
  UpdateUserInput,
  ResetPasswordInput,
  User,
  Organization,
  UserSession,
} from './models'

export type AppDatabase = Database.Database

const ACCOUNT_ENTRY_DEBT_SOURCE = 'ACCOUNT_ENTRY'
const ACCOUNT_PAYMENT_REMINDER_SOURCE = 'ACCOUNT_PAYMENT_REMINDER'

const DEFAULT_QUOTE_COMPANY_INFO = {
  name: '1+1 瓷砖仓库集合店',
  contact: '专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
  address: '重庆市渝北区云枣路 1 号（导航：云枣路 1 号）',
  footerContact: '唐晨，专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
}

export interface DatabaseBackupResult {
  fileName: string
  path: string
  size: number
  createdAt: string
  /** 自动备份因「当天已备且数据没变」而跳过时为 true，此时其余字段指向沿用的那一份 */
  skipped: boolean
  /** 本次清理掉的旧备份份数 */
  removed: number
}

export interface DatabaseBackupConfig {
  /** 数据库同级的 backups 目录，没设自定义目录时用它 */
  defaultDir: string
  /** 用户设置的目录，'' 表示跟随默认 */
  customDir: string
  /** 实际生效的目录 */
  dir: string
  /** 每种备份（自动 / 手动）各保留的份数 */
  keep: number
  fileCount: number
  totalSize: number
  latest: { fileName: string; size: number; createdAt: string } | null
}

const DEBT_LEDGER_TOTALS_SQL = `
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
    COALESCE(SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END), 0) AS total_cents,
    COUNT(t.id) AS tx_count,
    COALESCE(MAX(t.date), l.created_at) AS last_tx
  FROM debt_ledgers l
  JOIN debt_customers c ON c.id = l.customer_id
  LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
  GROUP BY l.id
`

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

function readSchemaVersionFromFile(dbPath: string) {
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

function backupDatabaseFileForMigration(dbPath: string, fromVersion: number) {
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

function ensureApiTables(db: AppDatabase) {
  db.exec(CREATE_API_TABLES_SQL)
  seedDefaultLookupData(db)
}

function runApiMigrations(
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
  seedAccountDayRevisions(db)
  migrateQuotesToIndependentCustomers(db)
  backfillDebtTransactionDepositOrderNo(db)
  backfillDebtTransactionDepositIds(db)
  backfillPurchaseSpecUnit(db)
  migrateSpecProfileUnits(db)
  assertDebtDepositUniqueness(db)
  migrateAccountMoneyToCents(db, dbPath, existingSchemaVersion, migrationBackupPath)
  migrateAccountPaymentSeparation(db, existingSchemaVersion)

  db.exec(CREATE_API_INDEXES_SQL)

  migrateSupplierTypeValues(db)
  seedDefaultLookupData(db)
}

function migrateAccountEntryLineMetadata(db: AppDatabase, existingSchemaVersion: number) {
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

function backfillDepositOrigins(db: AppDatabase) {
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
function migrateSpecProfileUnits(db: AppDatabase) {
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

// purchase_records.spec_unit 是下单当时的规格单位快照。这一列上线前，显示靠 JOIN goods 现取，
// 所以历史行没有值。回填把「今天」的商品档案值冻上去——这是能拿到的最好近似，系统里没有
// 任何地方记录了下单当时的值。WHERE spec_unit = '' 是硬要求：回填只填空值，永不覆盖已有快照。
function backfillPurchaseSpecUnit(db: AppDatabase) {
  if (!tableExists(db, 'purchase_records') || !tableExists(db, 'goods')) return
  if (!tableColumns(db, 'purchase_records').has('spec_unit')) return
  db.prepare(`
    UPDATE purchase_records
    SET spec_unit = COALESCE((SELECT g.spec_unit FROM goods g WHERE g.id = purchase_records.goods_id), '')
    WHERE spec_unit = '' AND goods_id > 0
  `).run()
}

function seedAccountDayRevisions(db: AppDatabase) {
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

const ACCOUNT_MONEY_MIGRATION_SETTING = 'account_money_migration_report'

export function getAccountMoneyMigrationReport(db: AppDatabase): AccountMoneyMigrationReport | null {
  const raw = getSetting(db, ACCOUNT_MONEY_MIGRATION_SETTING)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AccountMoneyMigrationReport
  } catch {
    return null
  }
}

function tableColumns(db: AppDatabase, table: string) {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>)
    .map(row => String(row.name ?? ''))
    .filter(Boolean))
}

function migrationTableSql(sql: string, sourceName: string, targetName: string) {
  return sql.replace(`CREATE TABLE IF NOT EXISTS ${sourceName}`, `CREATE TABLE ${targetName}`)
}

function writeAccountMoneyMigrationReportFile(dbPath: string, report: AccountMoneyMigrationReport) {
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

function readMigrationCents(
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

function migrateAccountMoneyToCents(
  db: AppDatabase,
  dbPath: string,
  existingSchemaVersion: number,
  migrationBackupPath: string | null,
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
      db.exec(CREATE_API_INDEXES_SQL)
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

export interface AccountDepositConsistencyAudit {
  duplicateSourceDeposits: number
  duplicateSettlementDeposits: number
  orphanSourceDeposits: number
  orphanSettlementDeposits: number
  deletedSourceDeposits: number
  deletedSettlementDeposits: number
  invalidSourceRelations: number
  invalidSourceValues: number
  invalidSettlementFields: number
  invalidSettlementRelations: number
  negativeSettlementAmounts: number
  invalidDepositRecords: number
  duplicateDebtDepositApplications: number
  orphanDebtTransactionDeposits: number
  crossModuleDepositApplications: number
  debtDepositStatusMismatches: number
  foreignKeyViolations: number
}

export function auditAccountDepositConsistency(db: AppDatabase): AccountDepositConsistencyAudit {
  const count = (sql: string) => Number((db.prepare(sql).get() as { count?: number } | undefined)?.count ?? 0)
  return {
    duplicateSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM (
        SELECT deposit_id FROM account_entries
        WHERE deposit_id IS NOT NULL GROUP BY deposit_id HAVING COUNT(*) > 1
      )
    `),
    duplicateSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM (
        SELECT settlement_deposit_id FROM account_entries
        WHERE settlement_deposit_id IS NOT NULL GROUP BY settlement_deposit_id HAVING COUNT(*) > 1
      )
    `),
    orphanSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    orphanSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      LEFT JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE a.settlement_deposit_id IS NOT NULL AND d.id IS NULL
    `),
    deletedSourceDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    deletedSettlementDeposits: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.settlement_deposit_id
      WHERE COALESCE(d.deleted_at, '') <> ''
    `),
    invalidSourceRelations: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE (entry_type = '定金' AND deposit_id IS NULL)
         OR (entry_type <> '定金' AND deposit_id IS NOT NULL)
    `),
    invalidSourceValues: count(`
      SELECT COUNT(*) AS count FROM account_entries a
      JOIN deposit_records d ON d.id = a.deposit_id
      WHERE a.entry_type = '定金'
        AND (a.amount_cents <= 0 OR a.date <> d.date OR a.amount_cents <> d.deposit_amount_cents
          OR a.payment_method <> d.payment_method)
    `),
    invalidSettlementFields: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE entry_type NOT IN ('销售单', '欠款入账')
        AND (order_amount_cents IS NOT NULL OR settlement_deposit_id IS NOT NULL
          OR COALESCE(deposit_deduction_cents, 0) <> 0 OR COALESCE(write_off_amount_cents, 0) <> 0)
    `),
    invalidSettlementRelations: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE (settlement_deposit_id IS NULL AND COALESCE(deposit_deduction_cents, 0) <> 0)
         OR (settlement_deposit_id IS NOT NULL AND COALESCE(deposit_deduction_cents, 0) <= 0)
    `),
    negativeSettlementAmounts: count(`
      SELECT COUNT(*) AS count FROM account_entries
      WHERE COALESCE(deposit_deduction_cents, 0) < 0 OR COALESCE(write_off_amount_cents, 0) < 0
    `),
    invalidDepositRecords: count(`
      SELECT COUNT(*) AS count
      FROM deposit_records
      WHERE date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
         OR TRIM(order_no) = ''
         OR typeof(deposit_amount_cents) <> 'integer' OR deposit_amount_cents <= 0
         OR TRIM(payment_method) = ''
         OR status NOT IN ('PENDING_DEDUCTION', 'DEDUCTED', 'REFUNDED')
         OR origin NOT IN ('MANUAL', 'ACCOUNT_ENTRY')
         OR typeof(version) <> 'integer' OR version < 1
    `),
    duplicateDebtDepositApplications: count(`
      SELECT COUNT(*) AS count FROM (
        SELECT deposit_id FROM debt_transactions
        WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = ''
        GROUP BY deposit_id HAVING COUNT(*) > 1
      )
    `),
    orphanDebtTransactionDeposits: count(`
      SELECT COUNT(*) AS count
      FROM debt_transactions t
      LEFT JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND d.id IS NULL
    `),
    crossModuleDepositApplications: count(`
      SELECT COUNT(*) AS count
      FROM debt_transactions t
      JOIN account_entries a ON a.settlement_deposit_id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
    `),
    debtDepositStatusMismatches: count(`
      SELECT COUNT(*) AS count
      FROM debt_transactions t
      LEFT JOIN deposit_records d ON d.id = t.deposit_id
      WHERE t.deposit_id IS NOT NULL AND COALESCE(t.deleted_at, '') = ''
        AND (d.id IS NULL OR COALESCE(d.deleted_at, '') <> '' OR d.status <> 'DEDUCTED')
    `),
    foreignKeyViolations: (db.pragma('foreign_key_check') as unknown[]).length,
  }
}

function rotateDatabaseGeneration(db: AppDatabase) {
  const generation = crypto.randomUUID()
  setSetting(db, 'database_generation', generation)
  return generation
}

function ensureDatabaseGeneration(db: AppDatabase) {
  const existing = getSetting(db, 'database_generation').trim()
  if (existing) return existing
  const generation = crypto.randomUUID()
  setSetting(db, 'database_generation', generation)
  return generation
}

export function getDatabaseGeneration(db: AppDatabase) {
  return ensureDatabaseGeneration(db)
}

export interface PersistedDataChangeEvent {
  sequence: number
  topics: string[]
  affectedDates: string[]
  accountSyncKeys: string[]
  depositIds: number[]
  sourceClientId: string
  changedAt: string
}

export type ApiRequestOutcome =
  | 'SUCCESS'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'CLIENT_REJECTED'
  | 'TRANSACTION_ERROR'
  | 'SYNC_RECOVERY'

export interface ApiRequestEventInput {
  requestId: string
  commandId?: string
  method: string
  path: string
  outcome: ApiRequestOutcome
  statusCode: number
  errorCode?: string
  clientId?: string
  clientVersion?: string
  clientAddress?: string
  databaseGeneration?: string
  durationMs?: number
  details?: unknown
}

export function recordApiClientObservation(
  db: AppDatabase,
  input: { clientId?: string, clientVersion?: string, clientAddress?: string },
) {
  const clientId = String(input.clientId ?? '').trim().slice(0, 160)
  const clientVersion = String(input.clientVersion ?? '').trim().slice(0, 80)
  const clientAddress = String(input.clientAddress ?? '').trim().slice(0, 160)
  if (!clientId && !clientAddress) return
  const clientKey = clientId ? `id:${clientId}` : `address:${clientAddress}`
  const observedAt = new Date().toISOString()
  db.prepare(`
    INSERT INTO api_client_observations(
      client_key, client_id, client_version, client_address, first_seen_at, last_seen_at, request_count
    ) VALUES (?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(client_key) DO UPDATE SET
      client_id = excluded.client_id,
      client_version = excluded.client_version,
      client_address = excluded.client_address,
      last_seen_at = excluded.last_seen_at,
      request_count = api_client_observations.request_count + 1
  `).run(clientKey, clientId, clientVersion, clientAddress, observedAt, observedAt)
  db.prepare("DELETE FROM api_client_observations WHERE datetime(last_seen_at) < datetime('now', '-90 days')").run()
}

export function recordApiRequestEvent(db: AppDatabase, input: ApiRequestEventInput) {
  const createdAt = new Date().toISOString()
  db.prepare(`
    INSERT INTO api_request_events(
      request_id, command_id, method, path, outcome, status_code, error_code,
      client_id, client_version, client_address, database_generation,
      duration_ms, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(input.requestId ?? '').slice(0, 160),
    String(input.commandId ?? '').slice(0, 160),
    String(input.method ?? '').slice(0, 16),
    String(input.path ?? '').slice(0, 500),
    input.outcome,
    Math.max(0, Math.trunc(Number(input.statusCode) || 0)),
    String(input.errorCode ?? '').slice(0, 120),
    String(input.clientId ?? '').slice(0, 160),
    String(input.clientVersion ?? '').slice(0, 80),
    String(input.clientAddress ?? '').slice(0, 160),
    String(input.databaseGeneration ?? '').slice(0, 160),
    Math.max(0, Math.trunc(Number(input.durationMs) || 0)),
    JSON.stringify(input.details ?? {}),
    createdAt,
  )
  db.prepare("DELETE FROM api_request_events WHERE datetime(created_at) < datetime('now', '-90 days')").run()
  db.prepare(`
    DELETE FROM api_request_events
    WHERE id <= (SELECT COALESCE(MAX(id), 0) - 10000 FROM api_request_events)
  `).run()
}

export function getApiObservabilitySummary(db: AppDatabase, recentFailureLimit = 50) {
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(recentFailureLimit) || 50)))
  const outcomes = db.prepare(`
    SELECT outcome, COUNT(*) AS count
    FROM api_request_events
    WHERE datetime(created_at) >= datetime('now', '-24 hours')
    GROUP BY outcome
    ORDER BY outcome
  `).all() as Array<{ outcome: ApiRequestOutcome, count: number }>
  const clientVersions = db.prepare(`
    SELECT CASE WHEN TRIM(client_version) = '' THEN 'UNKNOWN' ELSE client_version END AS version,
           COUNT(*) AS clients,
           SUM(request_count) AS requests,
           MAX(last_seen_at) AS last_seen_at
    FROM api_client_observations
    GROUP BY CASE WHEN TRIM(client_version) = '' THEN 'UNKNOWN' ELSE client_version END
    ORDER BY clients DESC, version
  `).all() as Array<{ version: string, clients: number, requests: number, last_seen_at: string }>
  const recentFailures = db.prepare(`
    SELECT id, request_id, command_id, method, path, outcome, status_code, error_code,
           client_id, client_version, client_address, database_generation,
           duration_ms, details_json, created_at
    FROM api_request_events
    WHERE outcome <> 'SUCCESS'
    ORDER BY id DESC
    LIMIT ?
  `).all(limit) as Array<Record<string, unknown>>
  return {
    window: '24h',
    outcomes: Object.fromEntries(outcomes.map(row => [row.outcome, Number(row.count)])),
    clientVersions: clientVersions.map(row => ({
      version: row.version,
      clients: Number(row.clients),
      requests: Number(row.requests),
      lastSeenAt: row.last_seen_at,
    })),
    recentFailures: recentFailures.map(row => ({
      id: Number(row.id),
      requestId: String(row.request_id ?? ''),
      commandId: String(row.command_id ?? ''),
      method: String(row.method ?? ''),
      path: String(row.path ?? ''),
      outcome: String(row.outcome ?? ''),
      statusCode: Number(row.status_code ?? 0),
      errorCode: String(row.error_code ?? ''),
      clientId: String(row.client_id ?? ''),
      clientVersion: String(row.client_version ?? ''),
      clientAddress: String(row.client_address ?? ''),
      databaseGeneration: String(row.database_generation ?? ''),
      durationMs: Number(row.duration_ms ?? 0),
      details: parseJsonObject(row.details_json),
      createdAt: String(row.created_at ?? ''),
    })),
  }
}

export function appendDataChangeEvent(
  db: AppDatabase,
  input: Omit<PersistedDataChangeEvent, 'sequence' | 'changedAt'>,
) {
  const changedAt = new Date().toISOString()
  const result = db.prepare(`
    INSERT INTO data_change_events(
      topics_json, affected_dates_json, account_sync_keys_json, deposit_ids_json, source_client_id, changed_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    JSON.stringify(Array.from(new Set(input.topics))),
    JSON.stringify(Array.from(new Set(input.affectedDates))),
    JSON.stringify(Array.from(new Set(input.accountSyncKeys))),
    JSON.stringify(Array.from(new Set(input.depositIds))),
    input.sourceClientId,
    changedAt,
  )
  const sequence = Number(result.lastInsertRowid)
  db.prepare(`
    DELETE FROM data_change_events
    WHERE sequence <= (SELECT MAX(sequence) - 500 FROM data_change_events)
  `).run()
  return { ...input, sequence, changedAt }
}

export function getLatestDataChangeSequence(db: AppDatabase) {
  const row = db.prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM data_change_events')
    .get() as { sequence?: number }
  return Number(row.sequence ?? 0)
}

export function getDataChangeEventsAfter(db: AppDatabase, sequence: number, limit = 500) {
  const rows = db.prepare(`
    SELECT * FROM data_change_events
    WHERE sequence > ?
    ORDER BY sequence ASC
    LIMIT ?
  `).all(sequence, limit) as Array<Record<string, unknown>>
  return rows.map(rowToDataChangeEvent)
}

function rowToDataChangeEvent(row: Record<string, unknown>): PersistedDataChangeEvent {
  return {
    sequence: Number(row.sequence ?? 0),
    topics: parseJsonArray(row.topics_json).map(String),
    affectedDates: parseJsonArray(row.affected_dates_json).map(String),
    accountSyncKeys: parseJsonArray(row.account_sync_keys_json).map(String),
    depositIds: parseJsonArray(row.deposit_ids_json).map(Number).filter(value => Number.isSafeInteger(value) && value > 0),
    sourceClientId: String(row.source_client_id ?? ''),
    changedAt: String(row.changed_at ?? ''),
  }
}

function parseJsonArray(value: unknown): unknown[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? '{}'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

function backfillAccountEntrySyncKeys(db: AppDatabase) {
  if (!tableExists(db, 'account_entries')) return
  db.prepare(`
    UPDATE account_entries
    SET sync_key = 'legacy-account-entry-' || id
    WHERE TRIM(COALESCE(sync_key, '')) = ''
  `).run()
}

function migrateQuotesToIndependentCustomers(db: AppDatabase) {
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

function addColumnIfMissing(db: AppDatabase, table: string, column: string, definition: string) {
  if (!tableExists(db, table)) return
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!cols.some(col => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

function tableExists(db: AppDatabase, table: string) {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(table)
  return !!row
}

function backfillDebtTransactionDepositOrderNo(db: AppDatabase) {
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

function backfillDebtTransactionDepositIds(db: AppDatabase) {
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

function assertDebtDepositUniqueness(db: AppDatabase) {
  if (!tableExists(db, 'debt_transactions')) return
  const row = db.prepare(`
    SELECT COUNT(*) AS count FROM (
      SELECT deposit_id
      FROM debt_transactions
      WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = ''
      GROUP BY deposit_id
      HAVING COUNT(*) > 1
    )
  `).get() as { count?: number }
  if (Number(row.count ?? 0) > 0) {
    throw new Error(`欠款抵扣迁移前检查失败：${row.count} 笔定金被多条欠款流水重复使用`)
  }
}

function migrateSupplierTypeValues(db: AppDatabase) {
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
function migrateDebtFromPurchaseRecords(db: AppDatabase) {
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

export function getDepositRecord(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT * FROM deposit_records
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('定金记录不存在')
  return attachDepositStatusChangeReasons(db, [rowToDepositRecord(row)])[0]
}

export function getDepositSourceDates(db: AppDatabase, id: number) {
  return (db.prepare('SELECT DISTINCT date FROM account_entries WHERE deposit_id = ? ORDER BY date')
    .all(id) as Array<{ date?: string }>).map(row => String(row.date ?? '')).filter(Boolean)
}

export function getDepositRecords(db: AppDatabase, filters: DepositRecordFilters = {}) {
  const params: unknown[] = []
  let where = "WHERE COALESCE(deleted_at, '') = ''"
  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ` AND (
      order_no LIKE ?
      OR address LIKE ?
      OR contact LIKE ?
      OR contact_phone LIKE ?
      OR remark LIKE ?
    )`
    const like = `%${search}%`
    params.push(like, like, like, like, like)
  }
  const status = normalizeOptionalDepositStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  const records = (db.prepare(`
    SELECT * FROM deposit_records
    ${where}
    ORDER BY
      CASE status
        WHEN 'PENDING_DEDUCTION' THEN 0
        WHEN 'DEDUCTED' THEN 1
        WHEN 'REFUNDED' THEN 2
        ELSE 0
      END ASC,
      date DESC,
      id DESC
  `).all(...params) as Record<string, unknown>[]).map(rowToDepositRecord)
  return attachDepositStatusChangeReasons(db, records)
}

export function createDepositRecord(db: AppDatabase, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  if (clean.depositAmountCents <= 0) throw createValidationError('定金金额必须大于 0')
  if (!clean.paymentMethod) throw createValidationError('定金付款方式不能为空')
  if (clean.status !== 'PENDING_DEDUCTION' && !clean.statusChangeReason) {
    throw createValidationError('手工设置定金状态时必须填写原因', { field: 'statusChangeReason' })
  }
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO deposit_records
      (date, order_no, deposit_amount_cents, payment_method, address, contact, contact_phone, remark,
       status, origin, version, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', 1, ?, ?, '')
  `).run(clean.date, clean.orderNo, clean.depositAmountCents, clean.paymentMethod, clean.address, clean.contact, clean.contactPhone, clean.remark, clean.status, now, now)
  return {
    ...getDepositRecord(db, Number(result.lastInsertRowid)),
    statusChangeReason: clean.status === 'PENDING_DEDUCTION' ? '' : clean.statusChangeReason,
  }
}

export function updateDepositRecord(db: AppDatabase, id: number, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  if (clean.depositAmountCents <= 0) throw createValidationError('定金金额必须大于 0')
  if (!clean.paymentMethod) throw createValidationError('定金付款方式不能为空')
  const expectedVersion = requirePositiveVersion(data.expectedVersion, '定金版本')
  return db.transaction(() => {
    const existing = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown> | undefined
    if (!existing) throw createValidationError('定金记录不存在')
    const existingStatus = normalizeDepositStatus(existing.status)
    if (existingStatus !== 'PENDING_DEDUCTION') {
      throw createValidationError('只有待抵扣状态的定金才能编辑')
    }
    if (clean.status !== existingStatus && !clean.statusChangeReason) {
      throw createValidationError('手工修改定金状态时必须填写原因', { field: 'statusChangeReason' })
    }

    const sourceEntry = db.prepare(`
      SELECT sync_key, date
      FROM account_entries
      WHERE deposit_id = ?
      LIMIT 1
    `).get(id) as { sync_key?: string, date?: string } | undefined
    const settlementOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
      .get(id)
    const debtOwner = db.prepare(`
      SELECT id FROM debt_transactions
      WHERE deposit_id = ? AND COALESCE(deleted_at, '') = ''
      LIMIT 1
    `).get(id)
    if (settlementOwner || debtOwner) {
      throw createConflictError('该定金已被结算流水占用，不能直接编辑', 'DEPOSIT_ALREADY_USED')
    }
    const now = nowLocal()
    const result = db.prepare(`
      UPDATE deposit_records
      SET date = ?, order_no = ?, deposit_amount_cents = ?, payment_method = ?, address = ?, contact = ?,
          contact_phone = ?, remark = ?, status = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
    `).run(
      clean.date,
      clean.orderNo,
      clean.depositAmountCents,
      clean.paymentMethod,
      clean.address,
      clean.contact,
      clean.contactPhone,
      clean.remark,
      clean.status,
      now,
      id,
      expectedVersion,
    )
    if (result.changes !== 1) throw createConflictError('定金已被其他客户端修改，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')

    if (sourceEntry) {
      db.prepare(`
        UPDATE account_entries
        SET date = ?, subject = ?, payment_method = ?, amount_cents = ?, direction = 'INCOME', updated_at = ?
        WHERE deposit_id = ?
      `).run(clean.date, buildDepositEntrySubject(clean.orderNo, clean.address), clean.paymentMethod, clean.depositAmountCents, now, id)
      const affectedDates = new Set([String(sourceEntry.date ?? ''), clean.date])
      for (const affectedDate of affectedDates) {
        if (affectedDate) incrementAccountDayRevision(db, affectedDate)
      }
    }

    const row = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown>
    return {
      ...rowToDepositRecord(row),
      statusChangeReason: clean.status === 'PENDING_DEDUCTION' ? '' : clean.statusChangeReason,
    }
  })()
}

export function deleteDepositRecord(db: AppDatabase, id: number, expectedVersion: unknown) {
  const version = requirePositiveVersion(expectedVersion, '定金版本')
  return db.transaction(() => {
    const row = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''")
      .get(id) as Record<string, unknown> | undefined
    if (!row) throw createValidationError('定金记录不存在')
    if (normalizeDepositStatus(row.status) !== 'PENDING_DEDUCTION') {
      throw createValidationError('只有待抵扣状态的定金才能删除')
    }
    const settlementOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
      .get(id)
    if (settlementOwner) throw createConflictError('定金已被流水使用，不能删除', 'DEPOSIT_ALREADY_USED')
    const debtOwner = db.prepare(`
      SELECT id FROM debt_transactions
      WHERE deposit_id = ? AND COALESCE(deleted_at, '') = ''
      LIMIT 1
    `).get(id)
    if (debtOwner) throw createConflictError('定金已被欠款流水使用，不能删除', 'DEPOSIT_ALREADY_USED')

    const sourceEntry = db.prepare('SELECT sync_key, date FROM account_entries WHERE deposit_id = ? LIMIT 1')
      .get(id) as { sync_key?: string, date?: string } | undefined
    if (sourceEntry) db.prepare('DELETE FROM account_entries WHERE deposit_id = ?').run(id)

    const now = nowLocal()
    const result = db.prepare(`
      UPDATE deposit_records
      SET deleted_at = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
    `).run(now, now, id, version)
    if (result.changes !== 1) throw createConflictError('定金已被其他客户端修改，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
    if (sourceEntry?.date) incrementAccountDayRevision(db, sourceEntry.date)
    return null
  })()
}

export function getSupplierTypes(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM supplier_types ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('供应商类型不能为空')
  db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean)
  writeLog(db, `新增供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
  return clean
}

export function deleteSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('供应商类型不能为空')
  db.prepare('DELETE FROM supplier_types WHERE name = ?').run(clean)
  writeLog(db, `删除供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
}

export function updateSupplierType(db: AppDatabase, oldName: unknown, newName: unknown) {
  const cleanOld = String(oldName ?? '').trim()
  const cleanNew = String(newName ?? '').trim()
  if (!cleanOld) throw new Error('原分类不能为空')
  if (!cleanNew) throw new Error('新分类不能为空')
  if (cleanOld === cleanNew) return cleanNew

  const updateTx = db.transaction(() => {
    const exists = db.prepare('SELECT name FROM supplier_types WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(cleanNew) as { name: string } | undefined
    if (exists) {
      db.prepare('DELETE FROM supplier_types WHERE name = ?').run(cleanOld)
    } else {
      db.prepare('UPDATE supplier_types SET name = ? WHERE name = ?').run(cleanNew, cleanOld)
    }
    db.prepare('UPDATE suppliers SET type = ? WHERE type = ?').run(cleanNew, cleanOld)
    writeLog(db, `修改供应商分类：<strong>${escapeHtml(cleanOld)}</strong> → <strong>${escapeHtml(cleanNew)}</strong>`, 'supplier')
  })
  updateTx()
  return cleanNew
}

export function getSuppliers(db: AppDatabase, filters: SupplierFilters = {}) {
  let sql = `
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE 1=1`
  let countSql = 'SELECT COUNT(*) AS total FROM suppliers s WHERE 1=1'
  const params: unknown[] = []

  if (filters.type) {
    sql += ' AND s.type = ?'
    countSql += ' AND s.type = ?'
    params.push(filters.type)
  }
  if (filters.name) {
    sql += ' AND (s.name LIKE ? OR s.brands LIKE ? OR s.contact LIKE ?)'
    countSql += ' AND (s.name LIKE ? OR s.brands LIKE ? OR s.contact LIKE ?)'
    params.push(`%${filters.name}%`, `%${filters.name}%`, `%${filters.name}%`)
  }
  if (filters.contact) {
    sql += ' AND s.contact LIKE ?'
    countSql += ' AND s.contact LIKE ?'
    params.push(`%${filters.contact}%`)
  }

  sql += ' GROUP BY s.id ORDER BY s.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToSupplier)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToSupplier)
}

export function createSupplier(db: AppDatabase, data: SupplierInput) {
  const createTx = db.transaction((input: SupplierInput) => {
    const clean = normalizeSupplierInput(input, true)
    const existing = db.prepare('SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(clean.name) as { id: number } | undefined
    if (existing) {
      const err = new Error(`供应商「${clean.name}」已存在，不允许重复添加`)
      ;(err as any).statusCode = 422
      ;(err as any).errorCode = 'VALIDATION_ERROR'
      throw err
    }
    db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean.type)
    const result = db.prepare(
      'INSERT INTO suppliers (name, type, contact, address, phone, brands, remark) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(clean.name, clean.type, clean.contact, clean.address, clean.phone, JSON.stringify(clean.brands), clean.remark)
    const row = getSupplierRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增供应商：<strong>${escapeHtml(clean.name)}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return createTx(data)
}

export function updateSupplier(db: AppDatabase, id: number, data: SupplierInput) {
  const updateTx = db.transaction((supplierId: number, input: SupplierInput) => {
    const fields: string[] = []
    const params: unknown[] = []

    for (const [key, column] of [
      ['name', 'name'],
      ['type', 'type'],
      ['contact', 'contact'],
      ['address', 'address'],
      ['phone', 'phone'],
      ['remark', 'remark'],
    ] as const) {
      if (input[key] !== undefined) {
        const value = String(input[key] ?? '').trim()
        if (key === 'name') {
          if (!value) throw new Error('供应商名称不能为空')
          const existing = db.prepare('SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ?').get(value, supplierId) as { id: number } | undefined
          if (existing) {
            const err = new Error(`供应商「${value}」已存在，不允许重复名称`)
            ;(err as any).statusCode = 422
            ;(err as any).errorCode = 'VALIDATION_ERROR'
            throw err
          }
        }
        if (key === 'type' && !value) throw new Error('供应商类型不能为空')
        fields.push(`${column} = ?`)
        params.push(value)
      }
    }

    if (input.brands !== undefined) {
      fields.push('brands = ?')
      params.push(JSON.stringify(normalizeSupplierBrands(input.brands)))
    }

    if (input.type) db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(String(input.type).trim())
    if (fields.length > 0) {
      params.push(supplierId)
      db.prepare(`UPDATE suppliers SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getSupplierRow(db, supplierId)
    writeLog(db, `更新供应商：<strong>${escapeHtml(String(row.name ?? ''))}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return updateTx(id, data)
}

export function deleteSupplier(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((supplierId: number) => {
    const row = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId) as { name: string } | undefined
    if (!row) throw new Error(`供应商不存在（ID:${supplierId}）`)
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(supplierId)
    writeLog(db, `删除供应商：<strong>${escapeHtml(row.name)}</strong>`, 'supplier')
  })
  deleteTx(id)
}

export function getGoodsUnits(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_units ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品单位不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品单位不能为空')
  db.prepare('DELETE FROM goods_units WHERE name = ?').run(clean)
  writeLog(db, `删除商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}

export function getGoodsSpecs(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_specs ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品规格不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品规格不能为空')
  db.prepare('DELETE FROM goods_specs WHERE name = ?').run(clean)
  writeLog(db, `删除商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}


// ============ 规格实体（goods_spec_profiles） ============
// 一条 = (尺寸, N 个零售单位 = 1 个包装单位, kg/包装单位)。
// **单位对不是固定的 片/箱**：瓷砖是「7 片 = 1 箱」，腰线可能是「7 支 = 1 盒」，
// 辅料可能是「10 个 = 1 包」。两个单位都存在行上，靠尺寸推不出来——
// 实测同一个尺寸（300*300）下面既有「片」也有「平方」的编号。
//
// 同一尺寸可以有多条规则，所以没有唯一可读名，展示一律用复合标签。
// goods.spec_id = 0 表示跟随「该尺寸 + 该录入单位」的默认规则。

function rowToSpecProfile(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    sizeText: String(row.size_text ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    subUnit: String(row.sub_unit ?? ''),
    baseUnit: String(row.base_unit ?? ''),
    subPerBase: Number(row.sub_per_base ?? 0),
    weightPerBase: Number(row.weight_per_base ?? 0),
    isDefault: Number(row.is_default ?? 0) === 1,
    remark: String(row.remark ?? ''),
  }
}

interface SpecProfileRule {
  sizeText: string
  subUnit: string
  baseUnit: string
  subPerBase: number
  weightPerBase: number
}

/** 复合标签，只写日志用；界面上的标签由前端拼，口径见备忘录 4.1。 */
function specProfileLabel(profile: SpecProfileRule) {
  const parts = [profile.sizeText]
  if (profile.subPerBase > 0) parts.push(`${profile.subPerBase}${profile.subUnit}/${profile.baseUnit}`)
  if (profile.weightPerBase > 0) parts.push(`${profile.weightPerBase}kg/${profile.baseUnit}`)
  return parts.join(' · ')
}

function normalizeSpecProfileInput(data: SpecProfileInput, requireAll: boolean) {
  const sizeText = String(data.sizeText ?? '').trim()
  if (requireAll && !sizeText) throw createValidationError('规格尺寸不能为空')

  // 单位对是规则的一部分，不能留空：解析时要拿它跟 goods.unit 对，对不上就不换算。
  const subUnit = String(data.subUnit ?? '').trim()
  const baseUnit = String(data.baseUnit ?? '').trim()
  if (requireAll || data.subUnit !== undefined) {
    if (!subUnit) throw createValidationError('录入单位不能为空（如 片 / 支 / 个）')
  }
  if (requireAll || data.baseUnit !== undefined) {
    if (!baseUnit) throw createValidationError('包装单位不能为空（如 箱 / 盒 / 包）')
  }

  // 换算倍数必须一次填完再提交：DEFAULT 0 的空壳记录会撞 idx_spec_profile_rule 唯一索引，
  // 而且没有换算的规格挂上去也没有意义。重量当前只展示（备忘录结论 14），允许留空。
  const subPerBase = readNumber(data.subPerBase)
  if (requireAll || data.subPerBase !== undefined) {
    if (!(subPerBase > 0)) throw createValidationError('换算倍数必须大于 0')
  }
  const weightPerBase = readNumber(data.weightPerBase)
  if (weightPerBase < 0) throw createValidationError('重量不能为负数')

  return {
    sizeText,
    specUnit: String(data.specUnit ?? '').trim(),
    subUnit,
    baseUnit,
    subPerBase,
    weightPerBase,
    remark: String(data.remark ?? '').trim(),
  }
}

/** 两个单位一样就不是换算规则了（「1 片 = 1 片」），挡在写入口。 */
function assertSpecProfileUnits(rule: Pick<SpecProfileRule, 'subUnit' | 'baseUnit'>) {
  if (rule.subUnit && rule.baseUnit && rule.subUnit === rule.baseUnit) {
    throw createValidationError('录入单位和包装单位不能相同')
  }
}

function getSpecProfileRow(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT * FROM goods_spec_profiles WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`规格不存在（ID:${id}）`)
  return row
}

export function getSpecProfiles(db: AppDatabase, filters: SpecProfileFilters = {}) {
  let sql = 'SELECT * FROM goods_spec_profiles WHERE 1=1'
  const params: unknown[] = []
  const sizeText = String(filters.sizeText ?? '').trim()
  if (sizeText) {
    sql += ' AND size_text = ?'
    params.push(sizeText)
  }
  const search = String(filters.search ?? '').trim()
  if (search) {
    sql += ' AND (size_text LIKE ? OR remark LIKE ?)'
    params.push(`%${search}%`, `%${search}%`)
  }
  sql += ' ORDER BY size_text, sub_unit, is_default DESC, sub_per_base, id'
  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToSpecProfile)
}

/**
 * 每个尺寸的覆盖情况：商品档案里有多少个编号用这个尺寸、这个尺寸配了几条箱规。
 *
 * 补规格资料时的工作队列——尺寸有 86 个但编号有 3000+，得先知道哪个尺寸覆盖的编号最多，
 * 从那个开始录收益最大。同时也用来标出「有多种箱规」的尺寸（备忘录 5.2 的复核提示）。
 */
export function getSpecSizeCoverage(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT
      g.spec AS size_text,
      COUNT(*) AS goods_count,
      (SELECT COUNT(*) FROM goods_spec_profiles p WHERE p.size_text = g.spec) AS profile_count
    FROM goods g
    WHERE TRIM(g.spec) <> ''
    GROUP BY g.spec
    ORDER BY goods_count DESC, g.spec
  `).all() as Array<Record<string, unknown>>
  return rows.map(row => ({
    sizeText: String(row.size_text ?? ''),
    goodsCount: Number(row.goods_count ?? 0),
    profileCount: Number(row.profile_count ?? 0),
  }))
}

/**
 * 把默认标记挪到 id 上。作用域是「尺寸 + 录入单位」而不是尺寸：
 * 同一尺寸下按片卖的和按条卖的编号各自要有一条默认，混在一起会让其中一种永远解析不到。
 * 必须在事务里先清后置：idx_spec_profile_default_unit 是部分唯一索引，先置新会在中间态抛错。
 */
function moveSpecProfileDefault(db: AppDatabase, sizeText: string, subUnit: string, id: number) {
  db.prepare('UPDATE goods_spec_profiles SET is_default = 0 WHERE size_text = ? AND sub_unit = ? AND id <> ?')
    .run(sizeText, subUnit, id)
  db.prepare('UPDATE goods_spec_profiles SET is_default = 1 WHERE id = ?').run(id)
}

export function createSpecProfile(db: AppDatabase, data: SpecProfileInput) {
  const createTx = db.transaction((input: SpecProfileInput) => {
    const clean = normalizeSpecProfileInput(input, true)
    assertSpecProfileUnits(clean)
    const duplicate = db.prepare(`
      SELECT id FROM goods_spec_profiles
      WHERE size_text = ? AND sub_unit = ? AND base_unit = ? AND sub_per_base = ? AND weight_per_base = ?
    `).get(
      clean.sizeText, clean.subUnit, clean.baseUnit, clean.subPerBase, clean.weightPerBase,
    ) as { id?: number } | undefined
    if (duplicate) throw createValidationError(`规格已存在：${specProfileLabel(clean)}`)

    const result = db.prepare(`
      INSERT INTO goods_spec_profiles
        (size_text, spec_unit, sub_unit, base_unit, sub_per_base, weight_per_base, is_default, remark)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(
      clean.sizeText, clean.specUnit, clean.subUnit, clean.baseUnit,
      clean.subPerBase, clean.weightPerBase, clean.remark,
    )
    const id = Number(result.lastInsertRowid)

    // 「该尺寸 + 该录入单位」的第一条规格自动成为默认，否则挂在下面、spec_id = 0 的编号会全部解析不到。
    // 显式传 isDefault 时以传入的为准。
    const hasDefault = db.prepare(
      'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
    ).get(clean.sizeText, clean.subUnit) as { id?: number } | undefined
    if (input.isDefault === true || !hasDefault) moveSpecProfileDefault(db, clean.sizeText, clean.subUnit, id)

    writeLog(db, `新增规格：<strong>${escapeHtml(specProfileLabel(clean))}</strong>`, 'goods')
    return rowToSpecProfile(getSpecProfileRow(db, id))
  })
  return createTx(data)
}

export function updateSpecProfile(db: AppDatabase, id: number, data: SpecProfileInput) {
  const updateTx = db.transaction((profileId: number, input: SpecProfileInput) => {
    const before = rowToSpecProfile(getSpecProfileRow(db, profileId))
    const clean = normalizeSpecProfileInput(input, false)

    const sizeText = input.sizeText !== undefined ? clean.sizeText : before.sizeText
    if (!sizeText) throw createValidationError('规格尺寸不能为空')
    const rule: SpecProfileRule = {
      sizeText,
      subUnit: input.subUnit !== undefined ? clean.subUnit : before.subUnit,
      baseUnit: input.baseUnit !== undefined ? clean.baseUnit : before.baseUnit,
      subPerBase: input.subPerBase !== undefined ? clean.subPerBase : before.subPerBase,
      weightPerBase: input.weightPerBase !== undefined ? clean.weightPerBase : before.weightPerBase,
    }
    assertSpecProfileUnits(rule)

    const duplicate = db.prepare(`
      SELECT id FROM goods_spec_profiles
      WHERE size_text = ? AND sub_unit = ? AND base_unit = ? AND sub_per_base = ? AND weight_per_base = ? AND id <> ?
    `).get(
      rule.sizeText, rule.subUnit, rule.baseUnit, rule.subPerBase, rule.weightPerBase, profileId,
    ) as { id?: number } | undefined
    if (duplicate) throw createValidationError(`规格已存在：${specProfileLabel(rule)}`)

    db.prepare(`
      UPDATE goods_spec_profiles
      SET size_text = ?, spec_unit = ?, sub_unit = ?, base_unit = ?, sub_per_base = ?, weight_per_base = ?, remark = ?
      WHERE id = ?`).run(
      rule.sizeText,
      input.specUnit !== undefined ? clean.specUnit : before.specUnit,
      rule.subUnit,
      rule.baseUnit,
      rule.subPerBase,
      rule.weightPerBase,
      input.remark !== undefined ? clean.remark : before.remark,
      profileId,
    )

    // 改了尺寸文本或录入单位，可能把这条挪到一个还没有默认的分组下，补一条默认，否则那组的默认继承会落空。
    // 顺带：原来那组要是因此失去了默认，下面 ensureSpecProfileDefault 会把剩下的第一条顶上。
    const hasDefault = db.prepare(
      'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
    ).get(rule.sizeText, rule.subUnit) as { id?: number } | undefined
    if (input.isDefault === true || !hasDefault) moveSpecProfileDefault(db, rule.sizeText, rule.subUnit, profileId)
    if (before.isDefault && (before.sizeText !== rule.sizeText || before.subUnit !== rule.subUnit)) {
      ensureSpecProfileDefault(db, before.sizeText, before.subUnit)
    }

    const after = rowToSpecProfile(getSpecProfileRow(db, profileId))
    writeLog(
      db,
      `修改规格：<strong>${escapeHtml(specProfileLabel(before))}</strong> → ${escapeHtml(specProfileLabel(after))}`,
      'goods',
    )
    return after
  })
  return updateTx(id, data)
}

/** 某个「尺寸 + 录入单位」分组还有规格却没有默认时，把第一条顶上去。 */
function ensureSpecProfileDefault(db: AppDatabase, sizeText: string, subUnit: string) {
  const hasDefault = db.prepare(
    'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
  ).get(sizeText, subUnit) as { id?: number } | undefined
  if (hasDefault) return
  const next = db.prepare(
    'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? ORDER BY sub_per_base, id LIMIT 1',
  ).get(sizeText, subUnit) as { id?: number } | undefined
  if (next?.id) moveSpecProfileDefault(db, sizeText, subUnit, Number(next.id))
}

/** 把某条规格设为它所属「尺寸 + 录入单位」分组的默认。 */
export function setDefaultSpecProfile(db: AppDatabase, id: number) {
  const setTx = db.transaction((profileId: number) => {
    const profile = rowToSpecProfile(getSpecProfileRow(db, profileId))
    moveSpecProfileDefault(db, profile.sizeText, profile.subUnit, profileId)
    writeLog(db, `设为默认规格：<strong>${escapeHtml(specProfileLabel(profile))}</strong>`, 'goods')
    return rowToSpecProfile(getSpecProfileRow(db, profileId))
  })
  return setTx(id)
}

export function deleteSpecProfile(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((profileId: number) => {
    const profile = rowToSpecProfile(getSpecProfileRow(db, profileId))

    // 显式绑定到这条规格的编号退回「跟随默认」，而不是留下悬空的 spec_id。
    // 解析不到规格时前端走降级分支（备忘录 5.3.2），不会挡住开单。
    const released = db.prepare('UPDATE goods SET spec_id = 0 WHERE spec_id = ?').run(profileId).changes
    db.prepare('DELETE FROM goods_spec_profiles WHERE id = ?').run(profileId)

    // 删掉的是默认，就把同一「尺寸 + 录入单位」分组里剩下的第一条顶上去，避免整组失去默认。
    if (profile.isDefault) ensureSpecProfileDefault(db, profile.sizeText, profile.subUnit)

    const releasedText = released > 0 ? `，${released} 个编号退回跟随默认` : ''
    writeLog(db, `删除规格：<strong>${escapeHtml(specProfileLabel(profile))}</strong>${releasedText}`, 'goods')
  })
  deleteTx(id)
}

// ── 尺寸重命名 / 合并 ────────────────────────────────────────────────────
// 规格文本在四个入口都能自由输入（商品档案、CSV 导入、两处快速新增商品），所以录错字
// 是会持续发生的：实测库里就有 `3000*600`（应为 300*600）、`200*000`、`40*800` 各一个编号。
// 光改商品档案不够——错的文本还留在 goods_specs 字典里，之后每个下拉都还看得见，
// 随时被人再选中一次。所以改名要把三处一起改：商品、字典、该尺寸的换算规则。
//
// **单据侧的 spec 文本一律不动**（备忘录结论 5）：那是下单当时的事实，不是主数据。

export interface SpecSizeRenamePlan {
  fromSizeText: string
  toSizeText: string
  /** 会被改写规格文本的编号数 */
  goodsCount: number
  /** 目标尺寸当前已有的编号数（> 0 说明这是一次合并，不是单纯改名） */
  targetGoodsCount: number
  /** 会挪到目标尺寸下的换算规则数 */
  movedProfileCount: number
  /** 其中与目标已有规则完全相同、会被合并删掉的条数 */
  mergedProfileCount: number
  /** 因为规则被合并而改绑到目标同名规则的编号数 */
  rebindGoodsCount: number
  /** 单据里出现过多少次这个尺寸文本（**不会被改**，只是告诉用户历史不受影响） */
  documentCount: number
  /** 字典里有没有这条 */
  inDictionary: boolean
  /** 影响面超过阈值，执行时必须带上系统安全码（防误操作，见下面的常量） */
  requiresSecurityCode: boolean
  /** 系统安全码有没有设过。没设过时 UI 该引导去设置，而不是让人对着输入框猜 */
  securityCodeSet: boolean
}

/**
 * 改名要输安全码的门槛：影响编号数超过这个值。
 *
 * 改名是**批量改主数据**且没有撤销，改错一次要靠备份回滚。真正需要修的录错字尺寸
 * 通常只挂着 1~2 个编号（实测 `3000*600` / `200*000` / `40*800` 各 1 个），
 * 所以这个门槛不会挡住正常修错字；越过它的基本都是「把一个几百编号的尺寸整体并走」，
 * 那种操作值得停一下。
 */
export const SPEC_RENAME_SECURITY_THRESHOLD = 10

function normalizeRenameInput(from: unknown, to: unknown) {
  const fromSizeText = String(from ?? '').trim()
  const toSizeText = String(to ?? '').trim()
  if (!fromSizeText) throw createValidationError('原尺寸不能为空')
  if (!toSizeText) throw createValidationError('新尺寸不能为空')
  if (fromSizeText === toSizeText) throw createValidationError('新尺寸和原尺寸相同，没有要改的')
  return { fromSizeText, toSizeText }
}

/** 同一条换算规则的判定：单位对 + 倍数 + 重量全等，跟 idx_spec_profile_rule 的口径一致。 */
function sameSpecRule(a: SpecProfileRule, b: SpecProfileRule) {
  return a.subUnit === b.subUnit
    && a.baseUnit === b.baseUnit
    && a.subPerBase === b.subPerBase
    && a.weightPerBase === b.weightPerBase
}

/** 算一遍改名会动到什么，全是 SELECT，不写库。UI 拿它做确认文案。 */
export function previewRenameSpecSize(db: AppDatabase, from: unknown, to: unknown): SpecSizeRenamePlan {
  const { fromSizeText, toSizeText } = normalizeRenameInput(from, to)

  const countGoods = (spec: string) => Number((db.prepare(
    'SELECT COUNT(*) AS n FROM goods WHERE spec = ?',
  ).get(spec) as { n: number }).n)

  const fromProfiles = getSpecProfiles(db, { sizeText: fromSizeText })
  const toProfiles = getSpecProfiles(db, { sizeText: toSizeText })
  const merged = fromProfiles.filter(p => toProfiles.some(t => sameSpecRule(p, t)))

  const rebindGoodsCount = merged.length === 0 ? 0 : Number((db.prepare(
    `SELECT COUNT(*) AS n FROM goods WHERE spec_id IN (${merged.map(() => '?').join(',')})`,
  ).get(...merged.map(p => p.id)) as { n: number }).n)

  const documentCount = Number((db.prepare(
    'SELECT COUNT(*) AS n FROM purchase_records WHERE spec = ?',
  ).get(fromSizeText) as { n: number }).n)
    + Number((db.prepare(
      'SELECT COUNT(*) AS n FROM quote_items WHERE specification = ?',
    ).get(fromSizeText) as { n: number }).n)

  const goodsCount = countGoods(fromSizeText)
  return {
    fromSizeText,
    toSizeText,
    goodsCount,
    targetGoodsCount: countGoods(toSizeText),
    movedProfileCount: fromProfiles.length,
    mergedProfileCount: merged.length,
    rebindGoodsCount,
    documentCount,
    inDictionary: !!db.prepare('SELECT name FROM goods_specs WHERE name = ?').get(fromSizeText),
    requiresSecurityCode: goodsCount > SPEC_RENAME_SECURITY_THRESHOLD,
    securityCodeSet: isSecurityCodeSet(db),
  }
}

/**
 * 把一个尺寸文本改名成另一个；目标已存在时就是合并。
 *
 * 换算规则的处理：
 * - 目标下已有一条**完全相同**的规则 → 这条是重复的，删掉，原来显式绑定它的编号改绑到目标那条
 *   （不是重置为 0——同样的规则还在，人工绑定的意图应该留着）；
 * - 否则整条挪过去，`is_default` 先清零，最后按「尺寸 + 录入单位」补默认，
 *   目标原有的默认不会被抢走。
 *
 * 影响编号数超过 `SPEC_RENAME_SECURITY_THRESHOLD` 时必须带系统安全码。
 * **这道闸在后端，不在 UI**：前端的二次确认只是提醒，真正拦得住的是这里。
 */
export function renameSpecSize(db: AppDatabase, from: unknown, to: unknown, securityCode?: unknown) {
  const renameTx = db.transaction((rawFrom: unknown, rawTo: unknown, code: unknown) => {
    const { fromSizeText, toSizeText } = normalizeRenameInput(rawFrom, rawTo)
    const plan = previewRenameSpecSize(db, fromSizeText, toSizeText)
    if (plan.requiresSecurityCode) requireSecurityCode(db, code)

    const fromProfiles = getSpecProfiles(db, { sizeText: fromSizeText })
    const toProfiles = getSpecProfiles(db, { sizeText: toSizeText })
    const touchedSubUnits = new Set<string>()

    for (const profile of fromProfiles) {
      touchedSubUnits.add(profile.subUnit)
      const twin = toProfiles.find(t => sameSpecRule(profile, t))
      if (twin) {
        db.prepare('UPDATE goods SET spec_id = ? WHERE spec_id = ?').run(twin.id, profile.id)
        db.prepare('DELETE FROM goods_spec_profiles WHERE id = ?').run(profile.id)
      } else {
        db.prepare('UPDATE goods_spec_profiles SET size_text = ?, is_default = 0 WHERE id = ?')
          .run(toSizeText, profile.id)
      }
    }
    // 挪过来的规则可能整组都没有默认了，补上；目标原有的默认没被动过，这里不会顶掉它
    for (const subUnit of touchedSubUnits) ensureSpecProfileDefault(db, toSizeText, subUnit)

    db.prepare('UPDATE goods SET spec = ? WHERE spec = ?').run(toSizeText, fromSizeText)

    // 字典：补上新的、删掉旧的。留着旧的等于让错字继续出现在每个规格下拉里
    db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(toSizeText)
    db.prepare('DELETE FROM goods_specs WHERE name = ?').run(fromSizeText)

    const detail = [
      plan.goodsCount > 0 ? `${plan.goodsCount} 个编号` : '',
      plan.movedProfileCount > 0 ? `${plan.movedProfileCount} 条换算` : '',
      plan.mergedProfileCount > 0 ? `其中 ${plan.mergedProfileCount} 条与目标重复已合并` : '',
    ].filter(Boolean).join('，')
    writeLog(
      db,
      `规格尺寸改名：<strong>${escapeHtml(fromSizeText)}</strong> → <strong>${escapeHtml(toSizeText)}</strong>`
        + (detail ? `（${escapeHtml(detail)}）` : '')
        // 大批量改名事后要查得到是谁点的、验没验安全码
        + (plan.requiresSecurityCode ? '，已验证系统安全码' : ''),
      'goods',
    )
    return plan
  })
  return renameTx(from, to, securityCode)
}

export function getGoods(db: AppDatabase, filters: GoodsFilters = {}) {
  let sql = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE 1=1`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM goods g
    WHERE 1=1`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)

  if (supplierId) {
    sql += ' AND g.supplier_id = ?'
    countSql += ' AND g.supplier_id = ?'
    params.push(supplierId)
  }
  if (filters.code) {
    sql += ' AND g.code LIKE ?'
    countSql += ' AND g.code LIKE ?'
    params.push(`%${filters.code}%`)
  }
  if (filters.spec) {
    sql += ' AND g.spec = ?'
    countSql += ' AND g.spec = ?'
    params.push(filters.spec)
  }

  sql += ' ORDER BY g.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToGoods)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToGoods)
}

export function getGoodsStats(db: AppDatabase) {
  const row = db.prepare(`
    SELECT
      COUNT(*) AS totalGoods,
      COALESCE(SUM(price), 0) AS totalCatalogValue,
      COUNT(DISTINCT CASE WHEN supplier_id > 0 THEN supplier_id END) AS linkedSupplierCount
    FROM goods
  `).get() as {
    totalGoods: number | null
    totalCatalogValue: number | null
    linkedSupplierCount: number | null
  }
  return {
    totalGoods: row.totalGoods ?? 0,
    totalCatalogValue: row.totalCatalogValue ?? 0,
    linkedSupplierCount: row.linkedSupplierCount ?? 0,
  }
}

export function searchGoodsByCode(db: AppDatabase, code: unknown) {
  const sql = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.code LIKE ?
    ORDER BY g.id DESC`
  return (db.prepare(sql).all(`%${String(code ?? '').trim()}%`) as Record<string, unknown>[]).map(rowToGoods)
}

export function createGoods(db: AppDatabase, data: GoodsInput) {
  const createTx = db.transaction((input: GoodsInput) => {
    const clean = normalizeGoodsInput(input, true)
    if (clean.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean.unit)
    if (clean.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean.spec)
    const result = db.prepare(
      'INSERT INTO goods (code, brand, spec, spec_unit, spec_id, unit, supplier_id, price, remark) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(clean.code, clean.brand, clean.spec, clean.specUnit, clean.specId, clean.unit, clean.supplierId, clean.price, clean.remark)
    const row = getGoodsRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增商品：<strong>${escapeHtml(clean.code)}</strong> ${escapeHtml(clean.spec)}`, 'goods')
    return rowToGoods(row)
  })
  return createTx(data)
}

export function updateGoods(db: AppDatabase, id: number, data: GoodsInput) {
  const updateTx = db.transaction((goodsId: number, input: GoodsInput) => {
    const before = getGoodsRow(db, goodsId)
    const fields: string[] = []
    const params: unknown[] = []

    if (input.code !== undefined) {
      const code = String(input.code ?? '').trim()
      if (!code) throw new Error('商品编号不能为空')
      fields.push('code = ?')
      params.push(code)
    }
    if (input.spec !== undefined) {
      fields.push('spec = ?')
      params.push(String(input.spec ?? '').trim())
    }

    if (input.brand !== undefined) {
      fields.push('brand = ?')
      params.push(String(input.brand ?? '').trim())
    }
    if (input.specUnit !== undefined) {
      fields.push('spec_unit = ?')
      params.push(String(input.specUnit ?? '').trim())
    }
    if (input.specId !== undefined) {
      fields.push('spec_id = ?')
      params.push(readPositiveNumber(input.specId) ?? 0)
    }
    if (input.unit !== undefined) {
      fields.push('unit = ?')
      params.push(String(input.unit ?? '').trim())
    }
    if (input.supplierId !== undefined) {
      fields.push('supplier_id = ?')
      params.push(readPositiveNumber(input.supplierId) ?? 0)
    }
    if (input.price !== undefined) {
      fields.push('price = ?')
      params.push(readNumber(input.price))
    }
    if (input.remark !== undefined) {
      fields.push('remark = ?')
      params.push(String(input.remark ?? '').trim())
    }

    if (input.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(String(input.unit).trim())
    if (input.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(String(input.spec).trim())
    if (fields.length > 0) {
      params.push(goodsId)
      db.prepare(`UPDATE goods SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getGoodsRow(db, goodsId)
    writeGoodsUpdateLog(db, before, row)
    return rowToGoods(row)
  })
  return updateTx(id, data)
}

export function deleteGoods(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((goodsId: number) => {
    const row = db.prepare('SELECT code, spec FROM goods WHERE id = ?').get(goodsId) as { code: string; spec?: string } | undefined
    if (!row) throw new Error(`商品不存在（ID:${goodsId}）`)
    db.prepare('DELETE FROM goods WHERE id = ?').run(goodsId)
    writeLog(db, `删除商品：<strong>${escapeHtml(row.code)}</strong> ${escapeHtml(row.spec ?? '')}`, 'goods')
  })
  deleteTx(id)
}

const QUOTE_STATUSES: QuoteStatus[] = ['DRAFT', 'SENT', 'CONFIRMED', 'VOID']
const QUOTE_PDF_COLUMNS = new Set(['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark'])

export function getQuotes(db: AppDatabase, filters: QuoteFilters = {}) {
  let where = ' WHERE 1=1'
  const params: unknown[] = []
  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (q.quote_no LIKE ? OR q.customer_name LIKE ? OR q.contact LIKE ? OR q.address LIKE ? OR q.contact_phone LIKE ?)'
    const pattern = '%' + search + '%'
    params.push(pattern, pattern, pattern, pattern, pattern)
  }
  if (filters.status && QUOTE_STATUSES.includes(filters.status as QuoteStatus)) {
    where += ' AND q.status = ?'
    params.push(filters.status)
  }
  if (filters.dateFrom) {
    where += ' AND q.quote_date >= ?'
    params.push(String(filters.dateFrom))
  }
  if (filters.dateTo) {
    where += ' AND q.quote_date <= ?'
    params.push(String(filters.dateTo))
  }
  const baseSql = ' FROM quotes q' + where
  const total = (db.prepare('SELECT COUNT(*) AS total' + baseSql).get(...params) as { total: number }).total
  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.max(1, Math.min(200, Number(filters.pageSize) || 20))
  const rows = db.prepare('SELECT q.*, (SELECT COUNT(*) FROM quote_items qi WHERE qi.quote_id = q.id) AS item_count' + baseSql + ' ORDER BY q.quote_date DESC, q.id DESC LIMIT ? OFFSET ?')
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[]
  return { rows: rows.map(rowToQuote), total, page, pageSize }
}

export function getQuote(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('报价单不存在')
  const quote = rowToQuote(row)
  const items = db.prepare('SELECT * FROM quote_items WHERE quote_id = ? ORDER BY sort_order, id').all(id) as Record<string, unknown>[]
  return { ...quote, items: items.map(rowToQuoteItem) }
}

export function createQuote(db: AppDatabase, data: QuoteInput) {
  const createTx = db.transaction((input: QuoteInput) => {
    const draft = normalizeQuoteInput(db, input)
    const quoteNo = getAvailableQuoteNo(db, draft.quoteNo)
    const now = nowLocal()
    const result = db.prepare(
      'INSERT INTO quotes (quote_no, status, customer_name, contact, contact_phone, address, customer_remark, quote_date, valid_until, prepared_by, remark, freight_desc, freight_amount, other_desc, other_amount, fee_items, item_subtotal, total_amount, pdf_columns, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(quoteNo, draft.status, draft.customerName, draft.contact, draft.contactPhone, draft.address, draft.customerRemark, draft.quoteDate, draft.validUntil, draft.preparedBy, draft.remark, draft.freightDesc, draft.freightAmount, draft.otherDesc, draft.otherAmount, JSON.stringify(draft.feeItems), draft.itemSubtotal, draft.totalAmount, JSON.stringify(draft.pdfColumns), now, now)
    const quoteId = Number(result.lastInsertRowid)
    insertQuoteItems(db, quoteId, draft.items)
    writeLog(db, '新增报价单：<strong>' + escapeHtml(quoteNo) + '</strong>', 'other')
    return getQuote(db, quoteId)
  })
  return createTx(data)
}

export function updateQuote(db: AppDatabase, id: number, data: QuoteInput) {
  const updateTx = db.transaction((quoteId: number, input: QuoteInput) => {
    const current = db.prepare('SELECT quote_no, updated_at FROM quotes WHERE id = ?').get(quoteId) as { quote_no?: string, updated_at?: string } | undefined
    if (!current) throw new Error('报价单不存在')
    const expectedUpdatedAt = String(input.expectedUpdatedAt ?? '').trim()
    if (expectedUpdatedAt && expectedUpdatedAt !== String(current.updated_at ?? '')) {
      throw createConflictError('该报价单已被其他客户端更新，请重新打开后再编辑')
    }
    const draft = normalizeQuoteInput(db, input)
    const now = nowLocal()
    db.prepare(
      'UPDATE quotes SET status = ?, customer_name = ?, contact = ?, contact_phone = ?, address = ?, customer_remark = ?, quote_date = ?, valid_until = ?, prepared_by = ?, remark = ?, freight_desc = ?, freight_amount = ?, other_desc = ?, other_amount = ?, fee_items = ?, item_subtotal = ?, total_amount = ?, pdf_columns = ?, updated_at = ? WHERE id = ?',
    ).run(draft.status, draft.customerName, draft.contact, draft.contactPhone, draft.address, draft.customerRemark, draft.quoteDate, draft.validUntil, draft.preparedBy, draft.remark, draft.freightDesc, draft.freightAmount, draft.otherDesc, draft.otherAmount, JSON.stringify(draft.feeItems), draft.itemSubtotal, draft.totalAmount, JSON.stringify(draft.pdfColumns), now, quoteId)
    db.prepare('DELETE FROM quote_items WHERE quote_id = ?').run(quoteId)
    insertQuoteItems(db, quoteId, draft.items)
    writeLog(db, '更新报价单：<strong>' + escapeHtml(String(current.quote_no ?? '')) + '</strong>', 'other')
    return getQuote(db, quoteId)
  })
  return updateTx(id, data)
}

export function updateQuoteStatus(db: AppDatabase, id: number, status: unknown) {
  const nextStatus = QUOTE_STATUSES.includes(status as QuoteStatus) ? status as QuoteStatus : null
  if (!nextStatus) throw new Error('无效的报价单状态')
  const row = db.prepare('SELECT quote_no FROM quotes WHERE id = ?').get(id) as { quote_no?: string } | undefined
  if (!row) throw new Error('报价单不存在')
  db.prepare('UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowLocal(), id)
  writeLog(db, '更新报价单状态：<strong>' + escapeHtml(String(row.quote_no ?? '')) + '</strong> → ' + nextStatus, 'other')
  return getQuote(db, id)
}

export function deleteQuote(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT quote_no FROM quotes WHERE id = ?').get(id) as { quote_no?: string } | undefined
  if (!row) throw new Error('报价单不存在')
  const deleteTx = db.transaction((quoteId: number) => {
    db.prepare('DELETE FROM quote_items WHERE quote_id = ?').run(quoteId)
    db.prepare('DELETE FROM quotes WHERE id = ?').run(quoteId)
  })
  deleteTx(id)
  writeLog(db, '删除报价单：<strong>' + escapeHtml(String(row.quote_no ?? '')) + '</strong>', 'other')
}

/** 报价单顶部统计条：全量口径，不受列表筛选影响 */
export function getQuoteStats(db: AppDatabase) {
  const row = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN substr(created_at, 1, 7) = strftime('%Y-%m', 'now', 'localtime') THEN 1 ELSE 0 END) AS monthNew,
      SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) AS sent,
      SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN status = 'VOID' THEN 1 ELSE 0 END) AS voided,
      SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END) AS draft
    FROM quotes
  `).get() as Record<string, number | null>
  return {
    total: Number(row.total || 0),
    monthNew: Number(row.monthNew || 0),
    draft: Number(row.draft || 0),
    sent: Number(row.sent || 0),
    confirmed: Number(row.confirmed || 0),
    voided: Number(row.voided || 0),
  }
}

export function getNextQuoteNo(db: AppDatabase) {
  return getAvailableQuoteNo(db)
}

function getAvailableQuoteNo(db: AppDatabase, requestedQuoteNo = '') {
  const requested = String(requestedQuoteNo ?? '').trim().toUpperCase()
  if (/^BJ-\d{8}-[A-Z0-9]{4}$/.test(requested) && !db.prepare('SELECT 1 FROM quotes WHERE quote_no = ?').get(requested)) {
    return requested
  }

  const datePart = nowLocal().slice(0, 10).replace(/-/g, '')
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const exists = db.prepare('SELECT 1 FROM quotes WHERE quote_no = ?')
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(4)
    const suffix = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('')
    const quoteNo = 'BJ-' + datePart + '-' + suffix
    if (!exists.get(quoteNo)) return quoteNo
  }
  throw new Error('报价单编号生成失败，请重试')
}

function normalizeQuoteInput(db: AppDatabase, data: QuoteInput) {
  const customerName = String(data.customerName ?? '').trim()
  if (!customerName) throw new Error('客户名称不能为空')
  const itemsRaw = Array.isArray(data.items) ? data.items : []
  if (itemsRaw.length === 0) throw new Error('请至少添加一条报价明细')
  const items = itemsRaw.map((item, index) => normalizeQuoteItem(db, item as QuoteItemInput, index))
  const itemSubtotal = roundMoney(items.reduce((sum, item) => sum + item.amount, 0))
  const feeItems = normalizeQuoteFeeItems(data)
  const freightAmount = feeItems[0]?.amount ?? 0
  const otherAmount = feeItems[1]?.amount ?? 0
  const quoteDate = String(data.quoteDate ?? '').trim() || nowLocal().slice(0, 10)
  const validUntil = String(data.validUntil ?? '').trim() || quoteDate
  const status = QUOTE_STATUSES.includes(data.status as QuoteStatus) ? data.status as QuoteStatus : 'DRAFT'
  const pdfColumns = normalizePdfColumns(data.pdfColumns)
  return {
    quoteNo: String(data.quoteNo ?? '').trim(),
    status,
    customerName,
    contact: String(data.contact ?? '').trim(),
    contactPhone: String(data.contactPhone ?? '').trim(),
    address: String(data.address ?? '').trim(),
    customerRemark: String(data.customerRemark ?? '').trim(),
    quoteDate,
    validUntil,
    preparedBy: String(data.preparedBy ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    freightDesc: feeItems[0]?.description ?? '',
    freightAmount,
    otherDesc: feeItems[1]?.description ?? '',
    otherAmount,
    feeItems,
    itemSubtotal,
    totalAmount: roundMoney(itemSubtotal + feeItems.reduce((sum, item) => sum + item.amount, 0)),
    pdfColumns,
    items,
  }
}

function normalizeQuoteFeeItems(data: QuoteInput) {
  const source = Array.isArray(data.feeItems)
    ? data.feeItems
    : [
        { description: data.freightDesc, amount: data.freightAmount },
        { description: data.otherDesc, amount: data.otherAmount },
      ]
  return source
    .map(item => {
      const record = item as Record<string, unknown>
      return { description: String(record.description ?? '').trim(), amount: roundMoney(readNumber(record.amount)) }
    })
    .filter(item => item.description || item.amount !== 0)
    .slice(0, 20)
}

function normalizeQuoteItem(db: AppDatabase, data: QuoteItemInput, sortOrder: number) {
  const goodsId = readPositiveNumber(data.goodsId)
  if (!goodsId) throw new Error('报价明细缺少型号')
  const goods = getGoodsRow(db, goodsId)
  const qty = readNumber(data.qty)
  if (qty <= 0) throw new Error('报价数量必须大于 0')
  const unitPrice = data.unitPrice === undefined ? Number(goods.price ?? 0) : readNumber(data.unitPrice)
  if (unitPrice < 0) throw new Error('报价单价不能小于 0')
  return {
    sortOrder,
    area: String(data.area ?? '').trim(),
    goodsId,
    brand: String(goods.brand ?? ''),
    model: String(goods.code ?? ''),
    specification: String(goods.spec ?? ''),
    specUnit: String(goods.spec_unit ?? ''),
    unit: String(goods.unit ?? ''),
    qty,
    unitPrice,
    remark: String(data.remark ?? '').trim(),
    amount: roundMoney(qty * unitPrice),
  }
}

function insertQuoteItems(db: AppDatabase, quoteId: number, items: Array<ReturnType<typeof normalizeQuoteItem>>) {
  const insert = db.prepare('INSERT INTO quote_items (quote_id, sort_order, area, goods_id, brand, model, specification, spec_unit, unit, qty, unit_price, remark, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const item of items) insert.run(quoteId, item.sortOrder, item.area, item.goodsId, item.brand, item.model, item.specification, item.specUnit, item.unit, item.qty, item.unitPrice, item.remark, item.amount)
}

function normalizePdfColumns(value: unknown) {
  const list = Array.isArray(value) ? value : []
  const columns = list.map(item => String(item)).filter(item => QUOTE_PDF_COLUMNS.has(item))
  return columns.length > 0 ? columns : ['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark']
}

function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function resolveOperatorName(category: string, explicitOperator?: string): string {
  try {
    const clean = typeof explicitOperator === 'string' ? explicitOperator.trim() : ''
    if (clean) return clean

    const store = requestContextStore.getStore()
    if (store?.currentUser) {
      return store.currentUser.displayName || store.currentUser.username
    }
  } catch {
    // Fallback if AsyncLocalStorage is unavailable
  }
  return category === 'system' ? '系统' : '系统任务'
}

export function getLogs(db: AppDatabase, filters: LogFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  // Check if operator_name column exists (added by COLUMN_MIGRATIONS at startup)
  let hasOperatorCol = false
  try {
    const cols = db.prepare("PRAGMA table_info(operation_logs)").all() as { name: string }[]
    hasOperatorCol = cols.some(c => c.name === 'operator_name')
  } catch { /* ignore */ }

  const operatorExpr = hasOperatorCol ? 'operator_name as operatorName' : "'' as operatorName"
  let sql = `SELECT id, datetime, content, category, ${operatorExpr} FROM operation_logs WHERE 1=1`
  let countSql = 'SELECT COUNT(*) AS total FROM operation_logs WHERE 1=1'
  const params: unknown[] = []

  if (filters.dateFrom) {
    sql += ' AND datetime >= ?'
    countSql += ' AND datetime >= ?'
    params.push(`${filters.dateFrom} 00:00:00`)
  }
  if (filters.dateTo) {
    sql += ' AND datetime <= ?'
    countSql += ' AND datetime <= ?'
    params.push(`${filters.dateTo}T23:59:59`)
  }
  if (filters.category) {
    sql += ' AND category = ?'
    countSql += ' AND category = ?'
    params.push(filters.category)
  }
  if (filters.search) {
    sql += ' AND content LIKE ?'
    countSql += ' AND content LIKE ?'
    params.push(`%${filters.search}%`)
  }
  appendLogActionFilter(filters.action, {
    addClause: (clause, values = []) => {
      sql += clause
      countSql += clause
      params.push(...values)
    },
  })

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = db.prepare(`${sql} ORDER BY datetime DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Array<{ id: number; datetime: string; content: string; category: string; operatorName: string }>

  return { rows, total, page, pageSize }
}

function appendLogActionFilter(
  action: string | undefined,
  target: { addClause: (clause: string, values?: unknown[]) => void },
) {
  const patterns: Record<string, string[]> = {
    delete: ['%删除%', '%清空%', '%移除%', '%作废%', '%重建%'],
    create: ['%新增%', '%添加%', '%创建%', '%登记%', '%录入%', '%新建%'],
    update: ['%修改%', '%更新%', '%编辑%', '%调整%', '%变更%', '%保存%'],
    archive: ['%归档%', '%恢复%'],
    system: ['%系统%', '%登录%', '%启动%', '%初始化%'],
  }
  if (!action) return
  if (action === 'other') {
    const known = Object.values(patterns).flat()
    const clauses = known.map(() => 'content NOT LIKE ?').join(' AND ')
    target.addClause(` AND category <> ? AND ${clauses}`, ['system', ...known])
    return
  }
  if (action === 'system') {
    const clauses = patterns.system.map(() => 'content LIKE ?').join(' OR ')
    target.addClause(` AND (category = ? OR ${clauses})`, ['system', ...patterns.system])
    return
  }
  const actionPatterns = patterns[action]
  if (!actionPatterns) return
  target.addClause(` AND (${actionPatterns.map(() => 'content LIKE ?').join(' OR ')})`, actionPatterns)
}

export function addLog(db: AppDatabase, content: unknown, category: unknown = 'other', operatorName?: string) {
  const cleanContent = String(content ?? '').trim()
  const cleanCategory = String(category ?? 'other').trim() || 'other'
  if (!cleanContent) throw new Error('日志内容不能为空')
  const datetime = nowLocal()
  const resolvedOperator = resolveOperatorName(cleanCategory, operatorName)

  let result: { lastInsertRowid: number | bigint }
  try {
    result = db.prepare('INSERT INTO operation_logs (datetime, content, category, operator_name) VALUES (?, ?, ?, ?)')
      .run(datetime, cleanContent, cleanCategory, resolvedOperator)
  } catch {
    result = db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
      .run(datetime, cleanContent, cleanCategory)
  }
  return { id: Number(result.lastInsertRowid), datetime, content: cleanContent, category: cleanCategory, operatorName: resolvedOperator }
}

export function clearLogs(db: AppDatabase, password?: unknown) {
  requireAttendanceSalaryPassword(db, password)
  const countRow = db.prepare('SELECT COUNT(*) AS v FROM operation_logs').get() as { v: number }
  const count = countRow.v
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM operation_logs').run()
    writeLog(db, `清空操作日志（共 ${count} 条）`, 'system')
  })
  tx()
  return { cleared: count }
}

export function getAccountEntriesByDate(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  return (db.prepare(`
    SELECT id, sync_key, date, direction, entry_type, subject, payment_method, deposit_id, debt_ledger_id,
           order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents,
           amount_cents, remark, version, sort_order, created_at, updated_at
    FROM account_entries
    WHERE date = ?
    ORDER BY sort_order ASC, id ASC
  `).all(cleanDate) as Record<string, unknown>[]).map(rowToAccountEntry)
}

export function getAccountEntriesSnapshot(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  return {
    rows: getAccountEntriesByDate(db, cleanDate),
    revision: getAccountEntriesRevision(db, cleanDate),
    databaseGeneration: getDatabaseGeneration(db),
  }
}

function getAccountEntriesRevision(db: AppDatabase, date: string) {
  const row = db.prepare('SELECT revision FROM account_day_revisions WHERE date = ?')
    .get(date) as { revision?: number } | undefined
  return Number(row?.revision ?? 0)
}

function incrementAccountDayRevision(db: AppDatabase, date: string) {
  db.prepare(`
    INSERT INTO account_day_revisions(date, revision)
    VALUES (?, 1)
    ON CONFLICT(date) DO UPDATE SET revision = account_day_revisions.revision + 1
  `).run(date)
  return getAccountEntriesRevision(db, date)
}

export function getLinkedDebtOrderRefs(db: AppDatabase): LinkedDebtOrderRef[] {
  const rows = db.prepare(`
    SELECT id, date, subject, remark
    FROM account_entries
    WHERE entry_type = '欠款入账'
       OR remark LIKE '%关联销售单%'
    ORDER BY date DESC, id DESC
  `).all() as Record<string, unknown>[]
  const refs: LinkedDebtOrderRef[] = []
  const seen = new Set<string>()

  for (const row of rows) {
    const entryId = Number(row.id ?? 0)
    const date = String(row.date ?? '')
    const haystack = `${String(row.subject ?? '')}\n${String(row.remark ?? '')}`
    for (const orderNo of extractLinkedDebtOrderNos(haystack)) {
      const key = `${entryId}:${orderNo}`
      if (seen.has(key)) continue
      seen.add(key)
      refs.push({ orderNo, date, entryId })
    }
  }

  return refs
}

function migrateAccountPaymentSeparation(db: AppDatabase, existingSchemaVersion: number) {
  if (existingSchemaVersion >= 20260805 || !tableExists(db, 'account_entries')) return

  // This migration only changes the schema version. Historical account-entry
  // reconciliation is intentionally left byte-for-byte intact: it may have
  // already deducted deposits, recorded write-offs, or soft-deleted derived
  // ledger payments. Replaying or "unwinding" that history would change the
  // user's previous financial state. New account entries are decoupled by the
  // current write paths, while legacy ACCOUNT_ENTRY rows remain read-only
  // compatibility data.
}

export function getAccountPaymentReminders(db: AppDatabase): AccountPaymentReminder[] {
  const missingPaymentRows = db.prepare(`
    SELECT
      a.id AS account_entry_id,
      a.sync_key,
      a.date,
      a.debt_ledger_id AS ledger_id,
      a.amount_cents,
      a.payment_method,
      a.remark,
      l.address AS ledger_address,
      l.status AS ledger_status,
      c.name AS customer
    FROM account_entries a
    JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE a.entry_type = '欠款入账'
      AND a.amount_cents > 0
      AND a.debt_ledger_id IS NOT NULL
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
    ORDER BY a.date ASC, a.id ASC
  `).all(ACCOUNT_PAYMENT_REMINDER_SOURCE, ACCOUNT_ENTRY_DEBT_SOURCE) as Record<string, unknown>[]

  const orphanedPaymentRows = db.prepare(`
    SELECT
      t.id AS transaction_id,
      t.source_key AS sync_key,
      t.date,
      t.ledger_id,
      t.amount_cents,
      t.method AS payment_method,
      t.remark,
      l.address AS ledger_address,
      l.status AS ledger_status,
      c.name AS customer
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.source_type = ?
      AND t.type = 'PAYMENT'
      AND COALESCE(t.deleted_at, '') = ''
      AND TRIM(COALESCE(t.source_key, '')) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM account_entries a
        WHERE a.sync_key = t.source_key
          AND a.entry_type = '欠款入账'
          AND a.amount_cents > 0
          AND a.debt_ledger_id = t.ledger_id
          AND a.amount_cents = t.amount_cents
      )
    ORDER BY t.date ASC, t.id ASC
  `).all(ACCOUNT_PAYMENT_REMINDER_SOURCE) as Record<string, unknown>[]

  const missingPayments: AccountPaymentReminder[] = missingPaymentRows.map(row => ({
    action: 'CREATE_PAYMENT',
    accountEntryId: Number(row.account_entry_id ?? 0),
    syncKey: String(row.sync_key ?? ''),
    date: String(row.date ?? ''),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    customer: String(row.customer ?? ''),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    paymentMethod: String(row.payment_method ?? ''),
    remark: String(row.remark ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  }))

  const orphanedPayments: AccountPaymentReminder[] = orphanedPaymentRows.map(row => ({
    action: 'DELETE_PAYMENT',
    transactionId: Number(row.transaction_id ?? 0),
    syncKey: String(row.sync_key ?? ''),
    date: String(row.date ?? ''),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    customer: String(row.customer ?? ''),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    paymentMethod: String(row.payment_method ?? ''),
    remark: String(row.remark ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  }))

  return [...orphanedPayments, ...missingPayments].sort((left, right) =>
    left.date.localeCompare(right.date)
      || left.ledgerAddress.localeCompare(right.ledgerAddress, 'zh-CN')
      || left.action.localeCompare(right.action),
  )
}

function extractLinkedDebtOrderNos(value: string) {
  const matches = value.match(/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/g)
  return matches ? Array.from(new Set(matches)) : []
}

export interface AccountSaveTestHooks {
  afterReconcile?: () => void
}

export function saveAccountEntriesForDate(
  db: AppDatabase,
  date: unknown,
  entries: unknown,
  expectedRevision: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanDate = requireIsoDate(date, '流水日期')
  const expected = requireRevision(expectedRevision)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  const normalized = normalizeAccountEntriesForDate(cleanDate, entries)

  const requestHash = crypto.createHash('sha256').update(JSON.stringify({
    date: cleanDate,
    expectedDayRevision: expected,
    expectedDatabaseGeneration: expectedGeneration,
    entries,
  })).digest('hex')

  const tx = db.transaction(() => {
    const receipt = db.prepare('SELECT request_hash, result_json FROM command_receipts WHERE command_id = ?')
      .get(cleanCommandId) as { request_hash?: string, result_json?: string } | undefined
    if (receipt) {
      if (receipt.request_hash !== requestHash) {
        throw createConflictError('该命令标识已用于其他请求，请重新操作', 'COMMAND_ID_REUSED')
      }
      return {
        ...JSON.parse(String(receipt.result_json ?? '{}')),
        databaseGeneration: getDatabaseGeneration(db),
        idempotentReplay: true,
      }
    }

    if (expectedGeneration !== getDatabaseGeneration(db)) {
      throw createConflictError('数据库已还原或重新启动，请重新加载后再保存', 'DATABASE_GENERATION_CHANGED')
    }

    const currentRevision = getAccountEntriesRevision(db, cleanDate)
    if (expected !== currentRevision) {
      throw createConflictError('该日期的流水已被其他客户端更新，请刷新后重新操作')
    }

    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ?')
      .all(cleanDate) as Array<Record<string, unknown>>

    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()

    const now = nowLocal()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, now)

    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `保存每日流水：<strong>${escapeHtml(cleanDate)}</strong>，共 ${normalized.length} 条`, 'system')
    const snapshot = getAccountEntriesSnapshot(db, cleanDate)
    const affectedDepositIds = Array.from(new Set(snapshot.rows.flatMap(row => [row.depositId, row.settlementDepositId])
      .filter((id): id is number => Number.isSafeInteger(id) && Number(id) > 0)))
    const affectedDeposits = affectedDepositIds.map(id => getDepositRecord(db, id))
    const result = { ...snapshot, affectedDeposits, idempotentReplay: false }
    db.prepare(`
      INSERT INTO command_receipts(command_id, command_type, request_hash, result_json, created_at)
      VALUES (?, 'SAVE_ACCOUNT_DAY', ?, ?, ?)
    `).run(cleanCommandId, requestHash, JSON.stringify(result), new Date().toISOString())
    db.prepare("DELETE FROM command_receipts WHERE datetime(created_at) < datetime('now', '-30 days')").run()
    return result
  })

  return tx()
}

export function patchAccountEntry(
  db: AppDatabase,
  syncKey: unknown,
  date: unknown,
  entry: unknown,
  expectedVersion: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanSyncKey = requireAccountSyncKey(syncKey)
  const cleanDate = requireIsoDate(date, '流水日期')
  const expected = requireAccountEntryVersion(expectedVersion)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw createValidationError('流水数据格式无效')
  const submitted: Record<string, unknown> = {
    ...(entry as Record<string, unknown>),
    syncKey: cleanSyncKey,
    date: cleanDate,
  }
  const requestHash = accountCommandHash({
    commandType: 'PATCH_ACCOUNT_ENTRY',
    syncKey: cleanSyncKey,
    date: cleanDate,
    expectedVersion: expected,
    expectedDatabaseGeneration: expectedGeneration,
    entry: submitted,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)

    const existing = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (existing) {
      if (String(existing.date ?? '') !== cleanDate) {
        throw createConflictError('该流水已属于其他日期，请刷新后重试', 'ENTRY_DATE_CONFLICT')
      }
      if (expected === 0 || Number(existing.version ?? 1) !== expected) {
        throw createConflictError('该流水已被其他客户端修改，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
      }
    } else if (expected !== 0) {
      throw createConflictError('该流水已被其他客户端删除，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
    }

    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const fallbackSortOrder = existing
      ? Number(existing.sort_order ?? 0)
      : previousRows.reduce((max, row) => Math.max(max, Number(row.sort_order ?? -1)), -1) + 1
    if (submitted.sortOrder === undefined) submitted.sortOrder = fallbackSortOrder
    const desiredEntries: ReturnType<typeof rowToAccountEntry>[] = previousRows
      .filter(row => String(row.sync_key ?? '') !== cleanSyncKey)
      .map(row => ({
        ...rowToAccountEntry(row),
        orderAmount: null,
        settlementDepositId: null,
        depositDeduction: 0,
        writeOffAmount: 0,
      }))
    desiredEntries.push(submitted as unknown as ReturnType<typeof rowToAccountEntry>)
    desiredEntries.sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
    const normalized = normalizeAccountEntriesForDate(cleanDate, desiredEntries)

    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()
    const now = nowLocal()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, now)
    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `保存流水：<strong>${escapeHtml(cleanDate)}</strong> / ${escapeHtml(cleanSyncKey)}`, 'system')

    const savedRow = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (!savedRow) throw new Error('流水保存后未找到目标记录')
    const target = normalized.find(row => row.syncKey === cleanSyncKey)
    const result = {
      row: rowToAccountEntry(savedRow),
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      affectedDeposits: getActiveDepositRecords(db, [
        Number(existing?.deposit_id ?? 0),
        Number(existing?.settlement_deposit_id ?? 0),
        Number(target?.depositId ?? 0),
        Number(target?.settlementDepositId ?? 0),
      ]),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'PATCH_ACCOUNT_ENTRY', requestHash, result)
    return result
  })()
}

export function deleteAccountEntry(
  db: AppDatabase,
  syncKey: unknown,
  expectedVersion: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanSyncKey = requireAccountSyncKey(syncKey)
  const expected = requireAccountEntryVersion(expectedVersion, false)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  const requestHash = accountCommandHash({
    commandType: 'DELETE_ACCOUNT_ENTRY',
    syncKey: cleanSyncKey,
    expectedVersion: expected,
    expectedDatabaseGeneration: expectedGeneration,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)
    const existing = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (!existing || Number(existing.version ?? 1) !== expected) {
      throw createConflictError('该流水已被其他客户端修改或删除，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
    }
    const cleanDate = String(existing.date ?? '')
    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const desiredEntries: ReturnType<typeof rowToAccountEntry>[] = previousRows
      .filter(row => String(row.sync_key ?? '') !== cleanSyncKey)
      .map(row => ({
        ...rowToAccountEntry(row),
        orderAmount: null,
        settlementDepositId: null,
        depositDeduction: 0,
        writeOffAmount: 0,
      }))
    const normalized = normalizeAccountEntriesForDate(cleanDate, desiredEntries)

    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, nowLocal())
    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `删除流水：<strong>${escapeHtml(cleanDate)}</strong> / ${escapeHtml(cleanSyncKey)}`, 'system')

    const result = {
      deletedSyncKey: cleanSyncKey,
      date: cleanDate,
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      affectedDeposits: getActiveDepositRecords(db, [
        Number(existing.deposit_id ?? 0),
        Number(existing.settlement_deposit_id ?? 0),
      ]),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'DELETE_ACCOUNT_ENTRY', requestHash, result)
    return result
  })()
}

export function reorderAccountEntries(
  db: AppDatabase,
  date: unknown,
  items: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
) {
  const cleanDate = requireIsoDate(date, '流水日期')
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  if (!Array.isArray(items)) throw createValidationError('流水排序数据必须为数组')
  const normalizedItems = items.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createValidationError(`第 ${index + 1} 个排序项格式无效`)
    }
    const value = item as { syncKey?: unknown, expectedVersion?: unknown }
    return {
      syncKey: requireAccountSyncKey(value.syncKey),
      expectedVersion: requireAccountEntryVersion(value.expectedVersion, false),
      sortOrder: index,
    }
  })
  if (new Set(normalizedItems.map(item => item.syncKey)).size !== normalizedItems.length) {
    throw createValidationError('流水排序标识重复')
  }
  const requestHash = accountCommandHash({
    commandType: 'REORDER_ACCOUNT_ENTRIES',
    date: cleanDate,
    items: normalizedItems,
    expectedDatabaseGeneration: expectedGeneration,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)
    const currentRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const currentByKey = new Map(currentRows.map(row => [String(row.sync_key ?? ''), row]))
    if (currentRows.length !== normalizedItems.length
      || normalizedItems.some(item => !currentByKey.has(item.syncKey))) {
      throw createConflictError('流水集合已变化，请刷新后重新排序', 'ENTRY_REORDER_CONFLICT')
    }
    for (const item of normalizedItems) {
      const current = currentByKey.get(item.syncKey)!
      if (Number(current.version ?? 1) !== item.expectedVersion) {
        throw createConflictError('排序中的流水已被其他客户端修改，请刷新后重试', 'ENTRY_REORDER_CONFLICT')
      }
    }

    const now = nowLocal()
    const update = db.prepare(`
      UPDATE account_entries
      SET sort_order = ?, version = version + 1, updated_at = ?
      WHERE sync_key = ? AND date = ? AND version = ?
    `)
    let changed = false
    for (const item of normalizedItems) {
      const current = currentByKey.get(item.syncKey)!
      if (Number(current.sort_order ?? 0) === item.sortOrder) continue
      const result = update.run(item.sortOrder, now, item.syncKey, cleanDate, item.expectedVersion)
      if (result.changes !== 1) {
        throw createConflictError('流水排序发生并发冲突，请刷新后重试', 'ENTRY_REORDER_CONFLICT')
      }
      changed = true
    }
    if (changed) {
      incrementAccountDayRevision(db, cleanDate)
      writeLog(db, `调整流水排序：<strong>${escapeHtml(cleanDate)}</strong>`, 'system')
    }
    const rows = getAccountEntriesByDate(db, cleanDate)
    const result = {
      rows,
      changed,
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'REORDER_ACCOUNT_ENTRIES', requestHash, result)
    return result
  })()
}

function accountCommandHash(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function readAccountCommandReceipt(db: AppDatabase, commandId: string, requestHash: string) {
  const receipt = db.prepare('SELECT request_hash, result_json FROM command_receipts WHERE command_id = ?')
    .get(commandId) as { request_hash?: string, result_json?: string } | undefined
  if (!receipt) return null
  if (receipt.request_hash !== requestHash) {
    throw createConflictError('该命令标识已用于其他请求，请重新操作', 'COMMAND_ID_REUSED')
  }
  return {
    ...JSON.parse(String(receipt.result_json ?? '{}')),
    databaseGeneration: getDatabaseGeneration(db),
    idempotentReplay: true,
  }
}

function writeAccountCommandReceipt(
  db: AppDatabase,
  commandId: string,
  commandType: string,
  requestHash: string,
  result: unknown,
) {
  db.prepare(`
    INSERT INTO command_receipts(command_id, command_type, request_hash, result_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(commandId, commandType, requestHash, JSON.stringify(result), new Date().toISOString())
  db.prepare("DELETE FROM command_receipts WHERE datetime(created_at) < datetime('now', '-30 days')").run()
}

function assertDatabaseGeneration(db: AppDatabase, expectedGeneration: string) {
  if (expectedGeneration !== getDatabaseGeneration(db)) {
    throw createConflictError('数据库已还原或重新启动，请重新加载后再保存', 'DATABASE_GENERATION_CHANGED')
  }
}

function getActiveDepositRecords(db: AppDatabase, ids: number[]) {
  const records = Array.from(new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0)))
    .map(id => db.prepare(`
      SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `).get(id) as Record<string, unknown> | undefined)
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .map(rowToDepositRecord)
  return attachDepositStatusChangeReasons(db, records)
}

type NormalizedAccountEntry = ReturnType<typeof normalizeAccountEntryInput>

function normalizeAccountEntriesForDate(date: string, entries: unknown) {
  if (!Array.isArray(entries)) throw createValidationError('流水数据必须为数组')

  const normalized = entries.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw createValidationError(`第 ${index + 1} 行格式无效`, { rowIndex: index })
    }
    const raw = row as AccountEntryInput
    const submittedType = String(raw.entryType ?? '').trim()
    if (!['费用', '销售单', '单据号', '定金', '欠款入账', '其他'].includes(submittedType)) {
      throw createValidationError(`第 ${index + 1} 行流水类型无效`, { rowIndex: index })
    }
    if (raw.date !== undefined && String(raw.date ?? '').trim() !== date) {
      throw createValidationError(`第 ${index + 1} 行日期与日聚合日期不一致`, { rowIndex: index })
    }
    if (raw.linkedDeposit != null && (!raw.linkedDeposit || typeof raw.linkedDeposit !== 'object' || Array.isArray(raw.linkedDeposit))) {
      throw createValidationError(`第 ${index + 1} 行关联定金格式无效`, { rowIndex: index })
    }
    const item = normalizeAccountEntryInput(raw, date)
    item.sortOrder = Number.isSafeInteger(Number(raw.sortOrder)) && Number(raw.sortOrder) >= 0
      ? Number(raw.sortOrder)
      : index
    if (!item.syncKey) throw createValidationError(`第 ${index + 1} 行缺少流水同步标识`, { rowIndex: index })
    if (!item.subject && !item.paymentMethod && item.amountCents === 0 && !item.remark) {
      throw createValidationError(`第 ${index + 1} 行为空，不能静默丢弃`, { rowIndex: index })
    }
    return item
  })

  const syncKeys = new Set<string>()
  for (let index = 0; index < normalized.length; index += 1) {
    const row = normalized[index]
    if (syncKeys.has(row.syncKey)) {
      throw createValidationError(`第 ${index + 1} 行流水同步标识重复`, { rowIndex: index, syncKey: row.syncKey })
    }
    syncKeys.add(row.syncKey)
  }
  return normalized
}

function applyAccountDayRows(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
  now: string,
) {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), row]))
  const desiredKeys = new Set(rows.map(row => row.syncKey))
  const insert = db.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, subject, payment_method, deposit_id, debt_ledger_id,
       order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents,
       amount_cents, remark, version, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `)
  const update = db.prepare(`
    UPDATE account_entries
    SET direction = ?, entry_type = ?, subject = ?, payment_method = ?, deposit_id = ?, debt_ledger_id = ?,
        order_amount_cents = ?, settlement_deposit_id = ?, deposit_deduction_cents = ?, write_off_amount_cents = ?,
        amount_cents = ?, remark = ?, sort_order = ?, version = version + 1, updated_at = ?
    WHERE sync_key = ? AND date = ?
  `)

  for (const row of rows) {
    const previous = previousByKey.get(row.syncKey)
    if (!previous) {
      insert.run(
        row.syncKey, date, row.direction, row.entryType, row.subject, row.paymentMethod,
        row.depositId, row.debtLedgerId, row.orderAmountCents || null, row.settlementDepositId,
        row.depositDeductionCents, row.writeOffAmountCents, row.amountCents, row.remark,
        row.sortOrder, now, now,
      )
      continue
    }
    if (accountEntryRowMatches(previous, row)) continue
    const settlement = preservedLegacySettlement(previous, row)
    update.run(
      row.direction, row.entryType, row.subject, row.paymentMethod, row.depositId, row.debtLedgerId,
      settlement.orderAmountCents || null, settlement.settlementDepositId, settlement.depositDeductionCents,
      settlement.writeOffAmountCents, row.amountCents, row.remark, row.sortOrder, now, row.syncKey, date,
    )
  }

  for (const previous of previousRows) {
    const syncKey = String(previous.sync_key ?? '')
    if (!desiredKeys.has(syncKey)) db.prepare('DELETE FROM account_entries WHERE id = ?').run(Number(previous.id))
  }
}

function accountEntryRowMatches(previous: Record<string, unknown>, row: NormalizedAccountEntry) {
  const settlement = preservedLegacySettlement(previous, row)
  const nullableInteger = (value: unknown) => value == null ? null : Number(value)
  return String(previous.direction ?? '') === row.direction
    && String(previous.entry_type ?? '') === row.entryType
    && String(previous.subject ?? '') === row.subject
    && String(previous.payment_method ?? '') === row.paymentMethod
    && nullableInteger(previous.deposit_id) === row.depositId
    && nullableInteger(previous.debt_ledger_id) === row.debtLedgerId
    && nullableInteger(previous.order_amount_cents) === (settlement.orderAmountCents || null)
    && nullableInteger(previous.settlement_deposit_id) === settlement.settlementDepositId
    && Number(previous.deposit_deduction_cents ?? 0) === settlement.depositDeductionCents
    && Number(previous.write_off_amount_cents ?? 0) === settlement.writeOffAmountCents
    && Number(previous.amount_cents ?? 0) === row.amountCents
    && String(previous.remark ?? '') === row.remark
    && Number(previous.sort_order ?? 0) === row.sortOrder
}

function reconcileLinkedDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), row]))
  const desiredDepositIds = new Set<number>()
  const now = nowLocal()

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row.entryType !== '定金') {
      row.depositId = null
      continue
    }

    if (row.linkedDeposit) {
      const clean = normalizeDepositRecordInput(row.linkedDeposit)
      if (clean.date !== date) {
        throw createValidationError(`第 ${index + 1} 行定金日期必须与当前流水日期一致`, { rowIndex: index })
      }
      if (clean.depositAmountCents <= 0) {
        throw createValidationError(`第 ${index + 1} 行定金金额必须大于 0`, { rowIndex: index })
      }
      if (!clean.paymentMethod) {
        throw createValidationError(`第 ${index + 1} 行定金付款方式不能为空`, { rowIndex: index })
      }

      const linkedId = readPositiveInteger(row.linkedDeposit.id)
      if (linkedId) {
        const existing = db.prepare(`
          SELECT * FROM deposit_records
          WHERE id = ? AND COALESCE(deleted_at, '') = ''
        `).get(linkedId) as Record<string, unknown> | undefined
        if (!existing) throw createValidationError(`第 ${index + 1} 行关联定金不存在`, { rowIndex: index })
        if (normalizeDepositStatus(existing.status) !== 'PENDING_DEDUCTION') {
          // 幂等：如果提交的数据与数据库完全一致则跳过（允许无变更的重复提交）
          const isNoOp = String(existing.date ?? '') === clean.date
            && Number(existing.deposit_amount_cents) === clean.depositAmountCents
            && String(existing.payment_method ?? '') === clean.paymentMethod
            && String(existing.order_no ?? '') === clean.orderNo
            && String(existing.address ?? '') === (clean.address ?? '')
            && String(existing.contact ?? '') === (clean.contact ?? '')
            && String(existing.contact_phone ?? '') === (clean.contactPhone ?? '')
          if (!isNoOp) {
            throw createValidationError(`第 ${index + 1} 行只有待抵扣定金才能编辑`, { rowIndex: index })
          }
          // 数据无变更，跳过 UPDATE 直接设置 depositId
          row.depositId = linkedId
          continue
        }
        const previousDepositId = Number(previousByKey.get(row.syncKey)?.deposit_id ?? 0)
        if (row.depositId !== linkedId || (previousDepositId > 0 && previousDepositId !== linkedId)) {
          throw createValidationError(`第 ${index + 1} 行不能更换来源定金`, { rowIndex: index })
        }
        const expectedVersion = requirePositiveVersion(row.linkedDeposit.expectedVersion, `第 ${index + 1} 行定金版本`)
        const result = db.prepare(`
          UPDATE deposit_records
          SET date = ?, order_no = ?, deposit_amount_cents = ?, payment_method = ?, address = ?, contact = ?,
              contact_phone = ?, remark = ?, origin = 'ACCOUNT_ENTRY', version = version + 1, updated_at = ?
          WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
        `).run(
          clean.date,
          clean.orderNo,
          clean.depositAmountCents,
          clean.paymentMethod,
          clean.address,
          clean.contact,
          clean.contactPhone,
          clean.remark,
          now,
          linkedId,
          expectedVersion,
        )
        if (result.changes !== 1) {
          throw createConflictError(`第 ${index + 1} 行定金已被其他客户端修改`, 'DEPOSIT_EDIT_CONFLICT')
        }
        row.depositId = linkedId
      } else {
        if (row.depositId) {
          throw createValidationError(`第 ${index + 1} 行新增定金不能携带已有定金 ID`, { rowIndex: index })
        }
        const result = db.prepare(`
          INSERT INTO deposit_records
            (date, order_no, deposit_amount_cents, payment_method, address, contact, contact_phone,
             remark, status, origin, version, created_at, updated_at, deleted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_DEDUCTION', 'ACCOUNT_ENTRY', 1, ?, ?, '')
        `).run(
          clean.date,
          clean.orderNo,
          clean.depositAmountCents,
          clean.paymentMethod,
          clean.address,
          clean.contact,
          clean.contactPhone,
          clean.remark,
          now,
          now,
        )
        row.depositId = Number(result.lastInsertRowid)
      }

      row.subject = buildDepositEntrySubject(clean.orderNo, clean.address)
      row.amount = clean.depositAmount
      row.amountCents = clean.depositAmountCents
      row.direction = 'INCOME'
      row.paymentMethod = clean.paymentMethod
    } else {
      if (!row.depositId) {
        throw createValidationError(`第 ${index + 1} 行定金缺少关联的定金记录`, { rowIndex: index })
      }
      const deposit = db.prepare(`
        SELECT date, deposit_amount_cents, payment_method, deleted_at
        FROM deposit_records
        WHERE id = ?
      `).get(row.depositId) as Record<string, unknown> | undefined
      if (!deposit || String(deposit.deleted_at ?? '') !== '') {
        throw createValidationError(`第 ${index + 1} 行关联定金不存在或已删除`, { rowIndex: index })
      }
      if (
        String(deposit.date ?? '') !== date
        || Number(deposit.deposit_amount_cents) !== row.amountCents
        || String(deposit.payment_method ?? '') !== row.paymentMethod
      ) {
        throw createValidationError(`第 ${index + 1} 行定金信息只能通过定金弹窗修改`, { rowIndex: index })
      }
    }

    if (desiredDepositIds.has(Number(row.depositId))) {
      throw createValidationError(`第 ${index + 1} 行定金已被其他来源流水关联`, { rowIndex: index })
    }
    desiredDepositIds.add(Number(row.depositId))
  }

  for (const previous of previousRows) {
    const previousDepositId = Number(previous.deposit_id ?? 0)
    if (!previousDepositId || desiredDepositIds.has(previousDepositId)) continue
    const deposit = db.prepare(`
      SELECT status, deleted_at FROM deposit_records WHERE id = ?
    `).get(previousDepositId) as Record<string, unknown> | undefined
    if (!deposit || String(deposit.deleted_at ?? '') !== '') continue
    if (normalizeDepositStatus(deposit.status) !== 'PENDING_DEDUCTION') {
      throw createValidationError('已抵扣或已退款的来源定金不能随流水删除或改变类型')
    }
    db.prepare(`
      UPDATE deposit_records
      SET deleted_at = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `).run(now, now, previousDepositId)
  }
}

function reconcileSettlementDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  // Settlement fields are historical, read-only compatibility data. New
  // account rows cannot contain them, and saving/deleting another row must not
  // release or re-claim a deposit that an older reconciliation already used.
  void db
  void date
  void previousRows
  void rows
}

// Kept for historical migrations/tests only. Production account-entry saves
// intentionally use the no-op compatibility wrapper above.
export function legacyReconcileSettlementDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), Number(row.settlement_deposit_id ?? 0) || null]))
  const desiredByDeposit = new Map<number, string>()
  const now = nowLocal()

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const depositId = row.settlementDepositId
    if (!depositId) continue
    if (row.entryType !== '销售单' && row.entryType !== '欠款入账') {
      throw createValidationError(`第 ${index + 1} 行类型不支持定金抵扣`, { rowIndex: index })
    }
    if (row.amountCents < 0) {
      throw createValidationError(`第 ${index + 1} 行负数流水不能使用定金抵扣`, { rowIndex: index })
    }
    if (desiredByDeposit.has(depositId)) {
      throw createConflictError('同一笔定金不能被多条流水同时使用', 'DEPOSIT_ALREADY_USED')
    }
    desiredByDeposit.set(depositId, row.syncKey)

    const externalOwner = db.prepare(`
      SELECT sync_key, date
      FROM account_entries
      WHERE settlement_deposit_id = ? AND NOT (date = ? AND sync_key = ?)
      LIMIT 1
    `).get(depositId, date, row.syncKey) as { sync_key?: string, date?: string } | undefined
    if (externalOwner) {
      throw createConflictError('所选定金已被其他流水使用', 'DEPOSIT_ALREADY_USED')
    }
  }

  for (const previous of previousRows) {
    const syncKey = String(previous.sync_key ?? '')
    const previousDepositId = Number(previous.settlement_deposit_id ?? 0) || null
    const nextDepositId = rows.find(row => row.syncKey === syncKey)?.settlementDepositId ?? null
    if (!previousDepositId || previousDepositId === nextDepositId) continue
    const result = db.prepare(`
      UPDATE deposit_records
      SET status = 'PENDING_DEDUCTION', version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'DEDUCTED' AND COALESCE(deleted_at, '') = ''
    `).run(now, previousDepositId)
    if (result.changes !== 1) {
      throw createConflictError('原抵扣定金状态已变化，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
    }
  }

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const depositId = row.settlementDepositId
    if (!depositId) continue
    const previousDepositId = previousByKey.get(row.syncKey) ?? null
    const deposit = db.prepare(`
      SELECT deposit_amount_cents, status, deleted_at
      FROM deposit_records
      WHERE id = ?
    `).get(depositId) as Record<string, unknown> | undefined
    if (!deposit || String(deposit.deleted_at ?? '') !== '') {
      throw createValidationError(`第 ${index + 1} 行抵扣定金不存在或已删除`, { rowIndex: index })
    }
    if (Number(deposit.deposit_amount_cents) !== row.depositDeductionCents) {
      throw createValidationError(`第 ${index + 1} 行必须按整笔定金金额抵扣`, { rowIndex: index })
    }

    if (previousDepositId === depositId) {
      if (normalizeDepositStatus(deposit.status) !== 'DEDUCTED') {
        throw createConflictError('抵扣定金状态与流水不一致，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
      }
      continue
    }

    const result = db.prepare(`
      UPDATE deposit_records
      SET status = 'DEDUCTED', version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'PENDING_DEDUCTION' AND COALESCE(deleted_at, '') = ''
    `).run(now, depositId)
    if (result.changes !== 1) {
      throw createConflictError('所选定金已被其他流水使用', 'DEPOSIT_ALREADY_USED')
    }
  }
}

function buildDepositEntrySubject(orderNo: string, address: string) {
  return [`订单号：${orderNo}`, address ? `地址：${address}` : ''].filter(Boolean).join('，')
}

// Legacy compatibility helper. Kept for historical migrations/tests; production
// account-entry save paths intentionally no longer call it.
export function reconcileAccountDebtPayments(
  db: AppDatabase,
  date: string,
  rows: ReturnType<typeof normalizeAccountEntryInput>[],
) {
  const previousKeys = new Set((db.prepare(`
    SELECT sync_key
    FROM account_entries
    WHERE date = ? AND TRIM(COALESCE(sync_key, '')) <> ''
  `).all(date) as Array<{ sync_key: string }>).map(row => row.sync_key))

  for (const row of rows) {
    const owner = db.prepare('SELECT date FROM account_entries WHERE sync_key = ? AND date <> ? LIMIT 1')
      .get(row.syncKey, date) as { date?: string } | undefined
    if (owner) throw new Error(`流水同步标识已用于 ${owner.date || '其他日期'}，请刷新后重试`)
  }

  // 每条欠款入账最多产生 3 条 debt_transactions：
  //   syncKey           – 实际收款金额
  //   syncKey:deposit   – 定金抵扣金额（有 depositDeductionCents 时）
  //   syncKey:writeoff  – 抹零金额（有 writeOffAmountCents 时）
  type DesiredPayment = { ledgerId: number; amountCents: number; method: string | null; remark: string }
  const desired = new Map<string, DesiredPayment>()

  for (const row of rows) {
    if (row.entryType !== '欠款入账' || !row.debtLedgerId || row.amountCents <= 0) continue
    const ledgerId = Number(row.debtLedgerId)
    desired.set(row.syncKey, { ledgerId, amountCents: row.amountCents, method: row.paymentMethod || null, remark: '' })
    if (row.depositDeductionCents > 0) {
      desired.set(`${row.syncKey}:deposit`, { ledgerId, amountCents: row.depositDeductionCents, method: '定金抵扣', remark: '' })
    }
    if (row.writeOffAmountCents > 0) {
      desired.set(`${row.syncKey}:writeoff`, { ledgerId, amountCents: row.writeOffAmountCents, method: '抹零', remark: '' })
    }
  }

  const affectedLedgers = new Set<number>()
  let created = 0
  let updated = 0
  let removed = 0
  const now = nowLocal()

  const findSourceTx = db.prepare(`
    SELECT * FROM debt_transactions
    WHERE source_type = ? AND source_key = ?
    LIMIT 1
  `)
  const softDeleteSourceTx = db.prepare(`
    UPDATE debt_transactions
    SET deleted_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `)

  // 清理不再需要的记录：每个 syncKey 可能衍生出最多3个子键
  for (const syncKey of previousKeys) {
    for (const sourceKey of [syncKey, `${syncKey}:deposit`, `${syncKey}:writeoff`]) {
      if (desired.has(sourceKey)) continue
      const existing = findSourceTx.get(ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey) as Record<string, unknown> | undefined
      if (!existing || String(existing.deleted_at ?? '') !== '') continue
      const ledger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?')
        .get(Number(existing.ledger_id)) as { status?: string } | undefined
      if (ledger?.status === 'ARCHIVED') {
        throw new Error('已归档地址包含资金流水同步收款，不能撤销；请保留原流水记录')
      }
      softDeleteSourceTx.run(now, Number(existing.id))
      affectedLedgers.add(Number(existing.ledger_id))
      removed += 1
    }
  }

  const insertPayment = db.prepare(`
    INSERT INTO debt_transactions
      (ledger_id, type, amount_cents, date, order_no, method, deposit_order_no,
       source_type, source_key, remark, balance_cents, created_at, deleted_at)
    VALUES (?, 'PAYMENT', ?, ?, NULL, ?, NULL, ?, ?, ?, 0, ?, '')
  `)
  const updatePayment = db.prepare(`
    UPDATE debt_transactions
    SET ledger_id = ?, type = 'PAYMENT', amount_cents = ?, date = ?, order_no = NULL,
        method = ?, deposit_order_no = NULL, remark = ?, deleted_at = ''
    WHERE id = ?
  `)

  for (const [sourceKey, payment] of desired) {
    const { ledgerId: debtLedgerId, amountCents, method, remark } = payment
    const existing = findSourceTx.get(ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey) as Record<string, unknown> | undefined
    if (!existing) {
      const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?')
        .get(debtLedgerId) as { id: number, status: string } | undefined
      if (!ledger) throw new Error('欠款入账关联的地址账本不存在，请重新选择地址')
      if (ledger.status !== 'ACTIVE') throw new Error('欠款入账关联的地址账本已归档，请重新选择地址')
      insertPayment.run(debtLedgerId, amountCents, date, method, ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey, remark, now)
      affectedLedgers.add(debtLedgerId)
      created += 1
      continue
    }

    const existingLedgerId = Number(existing.ledger_id)
    const existingMethod = existing.method == null ? null : String(existing.method)
    const changed = existingLedgerId !== debtLedgerId
      || String(existing.type ?? '') !== 'PAYMENT'
      || Number(existing.amount_cents ?? 0) !== amountCents
      || String(existing.date ?? '') !== date
      || existingMethod !== method
      || String(existing.remark ?? '') !== remark
      || String(existing.deleted_at ?? '') !== ''
    if (!changed) continue

    const targetLedger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?')
      .get(debtLedgerId) as { id: number, status: string } | undefined
    if (!targetLedger) throw new Error('欠款入账关联的地址账本不存在，请重新选择地址')
    const existingLedger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?')
      .get(existingLedgerId) as { status?: string } | undefined
    if (targetLedger.status !== 'ACTIVE' || existingLedger?.status === 'ARCHIVED') {
      throw new Error('已归档地址的资金流水同步收款不可修改')
    }

    updatePayment.run(debtLedgerId, amountCents, date, method, remark, Number(existing.id))
    affectedLedgers.add(existingLedgerId)
    affectedLedgers.add(debtLedgerId)
    updated += 1
  }

  for (const ledgerId of affectedLedgers) recomputeDebtLedger(db, ledgerId)
  if (created || updated || removed) {
    writeLog(
      db,
      `同步欠款付款：新增 ${created} 条，更新 ${updated} 条，撤销 ${removed} 条`,
      'other',
    )
  }
}

function createConflictError(message: string, code = 'EDIT_CONFLICT') {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 409
  error.code = code
  return error
}

function createValidationError(message: string, details?: unknown) {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 422
  error.code = 'VALIDATION_ERROR'
  error.details = details
  return error
}

export function getAccountEntrySummary(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS income_cents,
      COALESCE(SUM(CASE WHEN amount_cents < 0 THEN ABS(amount_cents) ELSE 0 END), 0) AS expense_cents,
      COUNT(*) AS count
    FROM account_entries
    WHERE date = ?
  `).get(cleanDate) as { income_cents: number | null; expense_cents: number | null; count: number | null }
  const income = centsToMoney(Number(row.income_cents ?? 0))
  const expense = centsToMoney(Number(row.expense_cents ?? 0))
  return { income, expense, balance: income - expense, count: row.count ?? 0 }
}

export function getPurchases(db: AppDatabase, filters: PurchaseFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  // 备货型明细行（order_id 非空）只在采购单视图里出现，不混进直发进货列表。
  let sql = `
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.order_id IS NULL`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE pr.order_id IS NULL`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const stockStatus = readOptionalStatus(filters.stockStatus)
  const payStatus = readOptionalStatus(filters.payStatus)

  if (filters.dateFrom) {
    sql += ' AND pr.date >= ?'
    countSql += ' AND pr.date >= ?'
    params.push(filters.dateFrom)
  }
  if (filters.dateTo) {
    sql += ' AND pr.date <= ?'
    countSql += ' AND pr.date <= ?'
    params.push(filters.dateTo)
  }
  if (supplierId) {
    sql += ' AND pr.supplier_id = ?'
    countSql += ' AND pr.supplier_id = ?'
    params.push(supplierId)
  }
  if (stockStatus !== undefined) {
    sql += ' AND pr.stock_status = ?'
    countSql += ' AND pr.stock_status = ?'
    params.push(stockStatus)
  }
  if (payStatus !== undefined) {
    sql += ' AND pr.pay_status = ?'
    countSql += ' AND pr.pay_status = ?'
    params.push(payStatus)
  }
  if (filters.qtyDirection === 'in') {
    sql += ' AND pr.qty > 0'
    countSql += ' AND pr.qty > 0'
  }
  if (filters.qtyDirection === 'out') {
    sql += ' AND pr.qty < 0'
    countSql += ' AND pr.qty < 0'
  }
  if (filters.search) {
    const clause = ' AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?)'
    sql += clause
    countSql += clause
    params.push(...Array(5).fill(`%${filters.search}%`))
  }

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = (db.prepare(`${sql} ORDER BY pr.date DESC, pr.id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Record<string, unknown>[])
    .map(rowToPurchase)
  return { rows, total, page, pageSize }
}

export function getPurchaseAddresses(db: AppDatabase, query?: unknown) {
  const q = String(query ?? '').trim()
  if (q) {
    return (db.prepare(`
      SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
      FROM purchase_records
      WHERE address <> '' AND address LIKE ?
      GROUP BY address
      ORDER BY last_used DESC, uses DESC
      LIMIT 50
    `).all(`%${q}%`) as { address: string }[]).map(row => row.address)
  }
  return (db.prepare(`
    SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
    FROM purchase_records
    WHERE address <> ''
    GROUP BY address
    ORDER BY last_used DESC, uses DESC
    LIMIT 50
  `).all() as { address: string }[]).map(row => row.address)
}

export function getDashboardStats(db: AppDatabase, filters: PurchaseFilters = {}) {
  const now = new Date()
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`

  let where = ' WHERE pr.order_id IS NULL'
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const stockStatus = readOptionalStatus(filters.stockStatus)
  const payStatus = readOptionalStatus(filters.payStatus)

  if (filters.dateFrom) {
    where += ' AND pr.date >= ?'
    params.push(filters.dateFrom)
  }
  if (filters.dateTo) {
    where += ' AND pr.date <= ?'
    params.push(filters.dateTo)
  }
  if (supplierId) {
    where += ' AND pr.supplier_id = ?'
    params.push(supplierId)
  }
  if (stockStatus !== undefined) {
    where += ' AND pr.stock_status = ?'
    params.push(stockStatus)
  }
  if (payStatus !== undefined) {
    where += ' AND pr.pay_status = ?'
    params.push(payStatus)
  }
  if (filters.qtyDirection === 'in') {
    where += ' AND pr.qty > 0'
  }
  if (filters.qtyDirection === 'out') {
    where += ' AND pr.qty < 0'
  }
  if (filters.search) {
    where += ' AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?)'
    params.push(...Array(5).fill(`%${filters.search}%`))
  }

  const hasDateFilter = Boolean(filters.dateFrom || filters.dateTo)

  const statsSql = `
    SELECT
      COALESCE(SUM(CASE WHEN ${hasDateFilter ? '1=1' : 'pr.date >= ?'} AND pr.qty > 0 THEN pr.subtotal ELSE 0 END), 0) AS monthlyAmount,
      SUM(CASE WHEN pr.stock_status = 0 THEN 1 ELSE 0 END) AS unstockedCount,
      SUM(CASE WHEN pr.stock_status = 1 THEN 1 ELSE 0 END) AS uninvoicedCount,
      COALESCE(SUM(CASE WHEN pr.pay_status = 0 AND pr.qty > 0 THEN pr.subtotal ELSE 0 END), 0) AS unpaidAmount,
      COUNT(DISTINCT CASE WHEN pr.pay_status = 0 AND pr.qty > 0 THEN pr.supplier_id END) AS unpaidSupplierCount,
      COUNT(*) AS totalRecords,
      SUM(CASE WHEN ${hasDateFilter ? '1=1' : 'pr.date >= ?'} AND pr.qty > 0 THEN 1 ELSE 0 END) AS monthlyRecords,
      COALESCE(SUM(CASE WHEN pr.qty < 0 AND pr.pay_status = 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS unrefundedAmount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 AND pr.pay_status = 0 THEN 1 ELSE 0 END), 0) AS unrefundedCount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS totalReturnAmount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN 1 ELSE 0 END), 0) AS totalReturnCount
    FROM purchase_records pr
    ${where}
  `

  const statsParams = hasDateFilter ? params : [monthStart, monthStart, ...params]
  const row = db.prepare(statsSql).get(...statsParams) as {
    monthlyAmount: number | null
    unstockedCount: number | null
    uninvoicedCount: number | null
    unpaidAmount: number | null
    unpaidSupplierCount: number | null
    totalRecords: number | null
    monthlyRecords: number | null
    unrefundedAmount: number | null
    unrefundedCount: number | null
    totalReturnAmount: number | null
    totalReturnCount: number | null
  }

  // Top 3 suppliers in this filtered period
  const topSuppliersSql = `
    SELECT COALESCE(s.name, pr.supplier_name) AS supplier, COALESCE(SUM(pr.subtotal), 0) AS amount
    FROM purchase_records pr
    LEFT JOIN suppliers s ON pr.supplier_id = s.id
    ${where} ${where.includes('pr.qty') ? '' : 'AND pr.qty > 0'}
    GROUP BY COALESCE(s.name, pr.supplier_name)
    HAVING amount > 0
    ORDER BY amount DESC
    LIMIT 3
  `
  const topSuppliers = (db.prepare(topSuppliersSql).all(...params) as { supplier: string; amount: number }[])
    .filter(item => item.supplier && item.amount > 0)

  return {
    monthlyAmount: row.monthlyAmount ?? 0,
    unstockedCount: row.unstockedCount ?? 0,
    uninvoicedCount: row.uninvoicedCount ?? 0,
    unpaidAmount: row.unpaidAmount ?? 0,
    unpaidSupplierCount: row.unpaidSupplierCount ?? 0,
    totalRecords: row.totalRecords ?? 0,
    monthlyRecords: row.monthlyRecords ?? 0,
    unrefundedAmount: row.unrefundedAmount ?? 0,
    unrefundedCount: row.unrefundedCount ?? 0,
    totalReturnAmount: row.totalReturnAmount ?? 0,
    totalReturnCount: row.totalReturnCount ?? 0,
    topSuppliers,
  }
}

export function createPurchase(db: AppDatabase, data: PurchaseInput) {
  const createTx = db.transaction((input: PurchaseInput) => {
    const clean = normalizePurchaseInput(input, true)
    const subtotal = clean.qty * clean.price
    const result = db.prepare(`
      INSERT INTO purchase_records
        (date, goods_id, code, spec, spec_unit, color_code, unit, qty, supplier_id, supplier_name, price, subtotal,
         stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      clean.date, clean.goodsId, clean.code, clean.spec, lookupGoodsSpecUnit(db, clean.goodsId),
      clean.colorCode, clean.unit,
      clean.qty, clean.supplierId, clean.supplierName, clean.price, subtotal,
      clean.stockStatus, clean.payStatus, clean.payAmount, clean.payDate, clean.payMethod,
      clean.address, clean.remark,
    )
    const row = getPurchaseRow(db, Number(result.lastInsertRowid))
    writeLog(
      db,
      `新增进货记录：编号 <strong>${escapeHtml(clean.code)}</strong>，规格 ${escapeHtml(clean.spec)}，数量 ${clean.qty}，供应商 ${escapeHtml(clean.supplierName)}`,
      'purchase',
    )
    return rowToPurchase(row)
  })
  return createTx(data)
}

export function updatePurchase(db: AppDatabase, id: number, data: PurchaseInput) {
  const updateTx = db.transaction((purchaseId: number, input: PurchaseInput) => {
    const before = getPurchaseRow(db, purchaseId)
    const fields: string[] = []
    const params: unknown[] = []
    const map: Array<[keyof PurchaseInput, string, (value: unknown) => unknown]> = [
      ['date', 'date', value => String(value ?? '').trim()],
      ['goodsId', 'goods_id', value => readPositiveNumber(value) ?? 0],
      ['code', 'code', value => String(value ?? '').trim()],
      ['spec', 'spec', value => String(value ?? '').trim()],
      ['colorCode', 'color_code', value => String(value ?? '').trim()],
      ['unit', 'unit', value => String(value ?? '').trim()],
      ['qty', 'qty', readNumber],
      ['supplierId', 'supplier_id', value => readPositiveNumber(value) ?? 0],
      ['supplierName', 'supplier_name', value => String(value ?? '').trim()],
      ['price', 'price', readNumber],
      ['subtotal', 'subtotal', readNumber],
      ['stockStatus', 'stock_status', value => readOptionalStatus(value) ?? 0],
      ['payStatus', 'pay_status', value => readOptionalStatus(value) ?? 0],
      ['payAmount', 'pay_amount', readNullableNumber],
      ['payDate', 'pay_date', readNullableString],
      ['payMethod', 'pay_method', readNullableString],
      ['address', 'address', value => String(value ?? '').trim()],
      ['remark', 'remark', value => String(value ?? '').trim()],
    ]

    for (const [key, column, normalize] of map) {
      if (input[key] !== undefined) {
        fields.push(`${column} = ?`)
        params.push(normalize(input[key]))
      }
    }
    // 换了编号就换了商品，规格单位快照要跟着重取；spec 文本单独改不影响这一列。
    if (input.goodsId !== undefined) {
      fields.push('spec_unit = ?')
      params.push(lookupGoodsSpecUnit(db, input.goodsId))
    }
    if ((input.qty !== undefined || input.price !== undefined) && input.subtotal === undefined) {
      const qty = input.qty !== undefined ? readNumber(input.qty) : Number(before.qty ?? 0)
      const price = input.price !== undefined ? readNumber(input.price) : Number(before.price ?? 0)
      fields.push('subtotal = ?')
      params.push(qty * price)
    }
    if (fields.length === 0) return rowToPurchase(before)

    params.push(purchaseId)
    db.prepare(`UPDATE purchase_records SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    const after = getPurchaseRow(db, purchaseId)
    writePurchaseUpdateLog(db, before, after)
    return rowToPurchase(after)
  })
  return updateTx(id, data)
}

export function deletePurchase(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((purchaseId: number) => {
    const row = db.prepare('SELECT date, supplier_name, code, spec FROM purchase_records WHERE id = ?')
      .get(purchaseId) as { date: string; supplier_name: string; code: string; spec?: string } | undefined
    if (!row) throw new Error(`进货记录不存在（ID:${purchaseId}）`)
    db.prepare('DELETE FROM purchase_records WHERE id = ?').run(purchaseId)
    writeLog(
      db,
      `删除进货记录：${escapeHtml(row.date)} <strong>${escapeHtml(row.code)}</strong>，${escapeHtml(row.spec ?? '')}，${escapeHtml(row.supplier_name ?? '')}`,
      'purchase',
    )
  })
  deleteTx(id)
}

/* ─── 备货型采购单 ──────────────────────────────────────────────────────
   一次向供货商开单多个编号，货先存在供货商处，按需分批提货，整单结算。
   单头在 purchase_orders，明细复用 purchase_records（order_id 挂靠），
   每次提货写一条 purchase_pickups 流水并回写明细的 picked_qty。         */

/** 明细行聚合子查询：单据的编号数、开单总量、已提总量、货款、行级费用。 */
const PURCHASE_ORDER_ITEM_ROLLUP_SQL = `
  SELECT order_id,
    COUNT(*)              AS item_count,
    COALESCE(SUM(qty), 0)        AS total_qty,
    COALESCE(SUM(picked_qty), 0) AS picked_qty,
    COALESCE(SUM(subtotal), 0)   AS total_amount,
    COALESCE(SUM(fee_amount), 0) AS item_fee_amount
  FROM purchase_records
  WHERE order_id IS NOT NULL
  GROUP BY order_id`

/** 整单费用（送货费等）聚合子查询。 */
const PURCHASE_ORDER_FEE_ROLLUP_SQL = `
  SELECT order_id, COALESCE(SUM(amount), 0) AS order_fee_amount
  FROM purchase_order_fees
  GROUP BY order_id`

/** 单头三张表的连接：单头 + 明细汇总 + 整单费用汇总。 */
const PURCHASE_ORDER_JOIN_SQL = `
    FROM purchase_orders o
    LEFT JOIN (${PURCHASE_ORDER_ITEM_ROLLUP_SQL}) agg ON agg.order_id = o.id
    LEFT JOIN (${PURCHASE_ORDER_FEE_ROLLUP_SQL}) ofee ON ofee.order_id = o.id
    LEFT JOIN suppliers sup ON sup.id = o.supplier_id`

/** 金额三件套：货款、费用（行级 + 整单）、应付。列表、明细、统计共用一套口径。 */
const PURCHASE_ORDER_AMOUNT_COLUMNS_SQL = `
      sup.type AS supplier_type,
      COALESCE(agg.total_amount, 0)    AS total_amount,
      COALESCE(agg.item_fee_amount, 0) AS item_fee_amount,
      COALESCE(ofee.order_fee_amount, 0) AS order_fee_amount`

function buildPurchaseOrderWhere(filters: PurchaseOrderFilters) {
  let where = ' WHERE 1=1'
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const payStatus = readOptionalStatus(filters.payStatus)
  const search = String(filters.search ?? '').trim()

  if (filters.dateFrom) {
    where += ' AND o.date >= ?'
    params.push(String(filters.dateFrom))
  }
  if (filters.dateTo) {
    where += ' AND o.date <= ?'
    params.push(String(filters.dateTo))
  }
  if (supplierId) {
    where += ' AND o.supplier_id = ?'
    params.push(supplierId)
  }
  if (payStatus !== undefined) {
    where += ' AND o.pay_status = ?'
    params.push(payStatus)
  }
  if (search) {
    // 按编号搜索要能命中「含该编号的单」，所以走明细表的 EXISTS。
    where += ` AND (o.order_no LIKE ? OR o.supplier_name LIKE ? OR o.remark LIKE ?
      OR EXISTS (SELECT 1 FROM purchase_records r WHERE r.order_id = o.id AND (r.code LIKE ? OR r.spec LIKE ?)))`
    params.push(...Array(5).fill(`%${search}%`))
  }
  if (filters.pickState === 'pending') {
    where += ' AND COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0'
  }
  if (filters.pickState === 'done') {
    where += ' AND COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) <= 0'
  }
  return { where, params }
}

export function getPurchaseOrders(db: AppDatabase, filters: PurchaseOrderFilters = {}) {
  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.max(1, Math.min(200, Number(filters.pageSize) || 20))
  const { where, params } = buildPurchaseOrderWhere(filters)
  const fromSql = `${PURCHASE_ORDER_JOIN_SQL}
    ${where}`

  const total = (db.prepare(`SELECT COUNT(*) AS total ${fromSql}`).get(...params) as { total: number }).total
  const rows = db.prepare(`
    SELECT o.*,
      COALESCE(agg.item_count, 0)   AS item_count,
      COALESCE(agg.total_qty, 0)    AS total_qty,
      COALESCE(agg.picked_qty, 0)   AS picked_qty,
${PURCHASE_ORDER_AMOUNT_COLUMNS_SQL}
    ${fromSql}
    ORDER BY o.date DESC, o.id DESC
    LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[]

  return { rows: rows.map(rowToPurchaseOrder), total, page, pageSize }
}

/** 采购单视图顶部指标。未提货量/金额是这个页面的核心数字。 */
export function getPurchaseOrderStats(db: AppDatabase, filters: PurchaseOrderFilters = {}) {
  const { where, params } = buildPurchaseOrderWhere(filters)
  const row = db.prepare(`
    SELECT
      COUNT(*) AS totalOrders,
      COALESCE(SUM(CASE WHEN COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0 THEN 1 ELSE 0 END), 0) AS pendingOrders,
      COUNT(DISTINCT CASE WHEN COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0 THEN o.supplier_id END) AS pendingSupplierCount,
      COALESCE(SUM(agg.total_qty), 0)    AS totalQty,
      COALESCE(SUM(agg.picked_qty), 0)   AS pickedQty,
      COALESCE(SUM(agg.total_amount), 0) AS totalAmount,
      COALESCE(SUM(agg.item_fee_amount), 0)   AS itemFeeAmount,
      COALESCE(SUM(ofee.order_fee_amount), 0) AS orderFeeAmount,
      COALESCE(SUM(o.pay_amount), 0)     AS paidAmount
${PURCHASE_ORDER_JOIN_SQL}
    ${where}`).get(...params) as Record<string, number | null>

  // 未提货金额按各明细行的剩余量×单价算，不能用总金额比例估。
  const pendingAmountRow = db.prepare(`
    SELECT COALESCE(SUM((r.qty - r.picked_qty) * r.price), 0) AS pendingAmount
    FROM purchase_records r
    WHERE r.order_id IN (
      SELECT o.id
${PURCHASE_ORDER_JOIN_SQL}
      ${where}
    ) AND r.qty > r.picked_qty`).get(...params) as { pendingAmount: number | null }

  const totalQty = Number(row.totalQty || 0)
  const pickedQty = Number(row.pickedQty || 0)
  const totalAmount = roundMoney(Number(row.totalAmount || 0))
  const feeAmount = roundMoney(Number(row.itemFeeAmount || 0) + Number(row.orderFeeAmount || 0))
  const payableAmount = roundMoney(totalAmount + feeAmount)
  const paidAmount = roundMoney(Number(row.paidAmount || 0))
  return {
    totalOrders: Number(row.totalOrders || 0),
    pendingOrders: Number(row.pendingOrders || 0),
    pendingSupplierCount: Number(row.pendingSupplierCount || 0),
    totalQty,
    pickedQty,
    pendingQty: totalQty - pickedQty,
    pendingAmount: roundMoney(Number(pendingAmountRow.pendingAmount || 0)),
    totalAmount,
    feeAmount,
    payableAmount,
    paidAmount,
    unpaidAmount: roundMoney(Math.max(0, payableAmount - paidAmount)),
  }
}

export function getPurchaseOrder(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT o.*,
      COALESCE(agg.item_count, 0)   AS item_count,
      COALESCE(agg.total_qty, 0)    AS total_qty,
      COALESCE(agg.picked_qty, 0)   AS picked_qty,
${PURCHASE_ORDER_AMOUNT_COLUMNS_SQL}
${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.id = ?`).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`采购单不存在（ID:${id}）`)

  const items = db.prepare(`
    SELECT pr.*, g.spec_id AS goods_spec_id
    FROM purchase_records pr
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.order_id = ?
    ORDER BY pr.id`).all(id) as Record<string, unknown>[]

  const pickups = db.prepare(`
    SELECT p.*
    FROM purchase_pickups p
    JOIN purchase_records r ON r.id = p.record_id
    WHERE r.order_id = ?
    ORDER BY p.date DESC, p.id DESC`).all(id) as Record<string, unknown>[]

  const fees = db.prepare('SELECT * FROM purchase_order_fees WHERE order_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[]

  return {
    ...rowToPurchaseOrder(row),
    fees: fees.map(rowToPurchaseOrderFee),
    items: items.map(item => {
      const purchase = rowToPurchase(item)
      return { ...purchase, remainingQty: purchase.qty - purchase.pickedQty }
    }),
    pickups: pickups.map(rowToPurchasePickup),
  }
}

export function getNextPurchaseOrderNo(db: AppDatabase) {
  return buildPurchaseOrderNo(db)
}

/** CG-YYYYMMDD-NN，当天顺序递增。人要能念出来，所以不用随机串。 */
function buildPurchaseOrderNo(db: AppDatabase, requested = '') {
  const wanted = String(requested ?? '').trim().toUpperCase()
  const exists = db.prepare('SELECT 1 FROM purchase_orders WHERE order_no = ?')
  if (wanted && !exists.get(wanted)) return wanted

  const datePart = nowLocal().slice(0, 10).replace(/-/g, '')
  const prefix = `CG-${datePart}-`
  const last = db.prepare(
    'SELECT order_no FROM purchase_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  let seq = last?.order_no ? Number(last.order_no.slice(prefix.length)) || 0 : 0
  for (let attempt = 0; attempt < 200; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(2, '0')
    if (!exists.get(candidate)) return candidate
  }
  throw new Error('采购单号生成失败，请稍后重试')
}

function normalizePurchaseOrderItem(item: PurchaseOrderItemInput, index: number) {
  const code = String(item.code ?? '').trim()
  if (!code) throw createValidationError(`第 ${index + 1} 行商品编号不能为空`)
  const qty = readNumber(item.qty)
  if (!(qty > 0)) throw createValidationError(`编号 ${code} 的开单数量必须大于 0`)
  const price = readNumber(item.price)
  if (!(price > 0)) throw createValidationError(`编号 ${code} 的单价必须大于 0`)
  const unit = String(item.unit ?? '').trim()
  // 上车费按开单量收：金额在这里算死存库，之后即使单位口径变了，历史单也不会被重算。
  const feeRate = readNumber(item.feeRate)
  if (feeRate < 0) throw createValidationError(`编号 ${code} 的上车费不能为负数`)
  const feeUnit = String(item.feeUnit ?? '').trim() || unit
  return {
    id: readPositiveNumber(item.id) ?? 0,
    goodsId: readPositiveNumber(item.goodsId) ?? 0,
    code,
    spec: String(item.spec ?? '').trim(),
    // 色号选填，同一个编号不同色号是不同批次
    colorCode: String(item.colorCode ?? '').trim(),
    unit,
    qty,
    price,
    feeRate,
    feeUnit,
    feeAmount: roundMoney(qty * feeRate),
    remark: String(item.remark ?? '').trim(),
  }
}

/** 整单费用行：名目 + 金额，金额允许为负（抹零、优惠）。 */
function normalizePurchaseOrderFee(fee: PurchaseOrderFeeInput, index: number) {
  const name = String(fee.name ?? '').trim()
  const amount = roundMoney(readNumber(fee.amount))
  if (!name) throw createValidationError(`第 ${index + 1} 条费用还没填名目`)
  return { name, amount, remark: String(fee.remark ?? '').trim() }
}

function normalizePurchaseOrderInput(data: PurchaseOrderInput) {
  const date = String(data.date ?? '').trim()
  if (!date) throw createValidationError('开单日期不能为空')
  const supplierId = readPositiveNumber(data.supplierId) ?? 0
  const supplierName = String(data.supplierName ?? '').trim()
  if (!supplierName) throw createValidationError('供货商不能为空')
  const rawItems = Array.isArray(data.items) ? data.items as PurchaseOrderItemInput[] : []
  if (rawItems.length === 0) throw createValidationError('采购单至少需要一个编号')
  const items = rawItems.map(normalizePurchaseOrderItem)
  // 没传 fees 字段 = 这次调用不涉及整单费用，保持原样；传了空数组才是「清空」。
  // 名目和金额都空的行是 UI 里没填完的空行，直接丢掉，不当成错误。
  const fees = Array.isArray(data.fees)
    ? (data.fees as PurchaseOrderFeeInput[])
        .filter(fee => String(fee?.name ?? '').trim() !== '' || readNumber(fee?.amount) !== 0)
        .map(normalizePurchaseOrderFee)
    : null
  return { date, supplierId, supplierName, remark: String(data.remark ?? '').trim(), items, fees }
}

/** 整单费用整体重写：条目少、没有外部引用，删掉重插比逐条 diff 简单可靠。 */
function replacePurchaseOrderFees(
  db: AppDatabase,
  orderId: number,
  fees: { name: string; amount: number; remark: string }[],
) {
  db.prepare('DELETE FROM purchase_order_fees WHERE order_id = ?').run(orderId)
  const insert = db.prepare('INSERT INTO purchase_order_fees (order_id, name, amount, remark) VALUES (?, ?, ?, ?)')
  for (const fee of fees) insert.run(orderId, fee.name, fee.amount, fee.remark)
}

type NormalizedOrderItem = ReturnType<typeof normalizePurchaseOrderItem>

function insertPurchaseOrderItem(db: AppDatabase, orderId: number, order: { date: string; supplierId: number; supplierName: string }, item: NormalizedOrderItem) {
  db.prepare(`
    INSERT INTO purchase_records
      (order_id, date, goods_id, code, spec, spec_unit, color_code, unit, qty, picked_qty, supplier_id, supplier_name,
       price, subtotal, fee_rate, fee_unit, fee_amount,
       stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, '', ?)`).run(
    orderId, order.date, item.goodsId, item.code, item.spec,
    lookupGoodsSpecUnit(db, item.goodsId), item.colorCode, item.unit, item.qty,
    order.supplierId, order.supplierName, item.price, roundMoney(item.qty * item.price),
    item.feeRate, item.feeUnit, item.feeAmount, item.remark,
  )
}

export function createPurchaseOrder(db: AppDatabase, data: PurchaseOrderInput) {
  const createTx = db.transaction((input: PurchaseOrderInput) => {
    const draft = normalizePurchaseOrderInput(input)
    const orderNo = buildPurchaseOrderNo(db, String(input.orderNo ?? ''))
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO purchase_orders
        (order_no, date, supplier_id, supplier_name, pay_status, pay_amount, pay_date, pay_method, remark, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, ?, ?, ?)`).run(
      orderNo, draft.date, draft.supplierId, draft.supplierName, draft.remark, now, now,
    )
    const orderId = Number(result.lastInsertRowid)
    for (const item of draft.items) insertPurchaseOrderItem(db, orderId, draft, item)
    replacePurchaseOrderFees(db, orderId, draft.fees ?? [])
    const totalQty = draft.items.reduce((sum, item) => sum + item.qty, 0)
    writeLog(
      db,
      `新增采购单：<strong>${escapeHtml(orderNo)}</strong>，供货商 ${escapeHtml(draft.supplierName)}，${draft.items.length} 个编号共 ${totalQty}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return createTx(data)
}

export function updatePurchaseOrder(db: AppDatabase, id: number, data: PurchaseOrderInput) {
  const updateTx = db.transaction((orderId: number, input: PurchaseOrderInput) => {
    const current = db.prepare('SELECT order_no FROM purchase_orders WHERE id = ?').get(orderId) as { order_no?: string } | undefined
    if (!current) throw new Error(`采购单不存在（ID:${orderId}）`)
    const draft = normalizePurchaseOrderInput(input)

    const existing = db.prepare('SELECT id, code, picked_qty FROM purchase_records WHERE order_id = ?')
      .all(orderId) as { id: number; code: string; picked_qty: number }[]
    const existingById = new Map(existing.map(row => [row.id, row]))
    const keptIds = new Set<number>()

    for (const item of draft.items) {
      const prior = item.id ? existingById.get(item.id) : undefined
      if (!prior) {
        insertPurchaseOrderItem(db, orderId, draft, item)
        continue
      }
      // 已经提过货的编号不能把开单量改到低于已提量，否则剩余量会变成负数。
      if (item.qty < prior.picked_qty) {
        throw createValidationError(`编号 ${item.code} 已提货 ${prior.picked_qty}，开单量不能小于已提量`)
      }
      keptIds.add(prior.id)
      db.prepare(`
        UPDATE purchase_records
        SET date = ?, goods_id = ?, code = ?, spec = ?, spec_unit = ?, color_code = ?, unit = ?, qty = ?,
            supplier_id = ?, supplier_name = ?, price = ?, subtotal = ?,
            fee_rate = ?, fee_unit = ?, fee_amount = ?, remark = ?
        WHERE id = ?`).run(
        draft.date, item.goodsId, item.code, item.spec,
        lookupGoodsSpecUnit(db, item.goodsId), item.colorCode, item.unit, item.qty,
        draft.supplierId, draft.supplierName, item.price, roundMoney(item.qty * item.price),
        item.feeRate, item.feeUnit, item.feeAmount, item.remark, prior.id,
      )
    }

    for (const prior of existing) {
      if (keptIds.has(prior.id)) continue
      if (prior.picked_qty > 0) {
        throw createValidationError(`编号 ${prior.code} 已提货 ${prior.picked_qty}，不能从采购单中移除`)
      }
      db.prepare('DELETE FROM purchase_records WHERE id = ?').run(prior.id)
    }

    db.prepare(`
      UPDATE purchase_orders
      SET date = ?, supplier_id = ?, supplier_name = ?, remark = ?, updated_at = ?
      WHERE id = ?`).run(draft.date, draft.supplierId, draft.supplierName, draft.remark, nowLocal(), orderId)
    if (draft.fees) replacePurchaseOrderFees(db, orderId, draft.fees)

    syncPurchaseOrderPayStatus(db, orderId)
    writeLog(db, `更新采购单：<strong>${escapeHtml(String(current.order_no ?? ''))}</strong>`, 'purchase')
    return getPurchaseOrder(db, orderId)
  })
  return updateTx(id, data)
}

export function deletePurchaseOrder(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((orderId: number) => {
    const row = db.prepare('SELECT order_no, supplier_name FROM purchase_orders WHERE id = ?')
      .get(orderId) as { order_no?: string; supplier_name?: string } | undefined
    if (!row) throw new Error(`采购单不存在（ID:${orderId}）`)
    db.prepare('DELETE FROM purchase_pickups WHERE record_id IN (SELECT id FROM purchase_records WHERE order_id = ?)').run(orderId)
    db.prepare('DELETE FROM purchase_records WHERE order_id = ?').run(orderId)
    db.prepare('DELETE FROM purchase_order_fees WHERE order_id = ?').run(orderId)
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(orderId)
    writeLog(
      db,
      `删除采购单：<strong>${escapeHtml(String(row.order_no ?? ''))}</strong>，供货商 ${escapeHtml(String(row.supplier_name ?? ''))}`,
      'purchase',
    )
  })
  deleteTx(id)
}

/** 从流水重算某个明细行的已提量，避免累加漂移。 */
function recalcPickedQty(db: AppDatabase, recordId: number) {
  db.prepare(`
    UPDATE purchase_records
    SET picked_qty = COALESCE((SELECT SUM(qty) FROM purchase_pickups WHERE record_id = ?), 0)
    WHERE id = ?`).run(recordId, recordId)
}

export function createPurchasePickup(db: AppDatabase, data: PurchasePickupInput) {
  const createTx = db.transaction((input: PurchasePickupInput) => {
    const recordId = readPositiveNumber(input.recordId) ?? 0
    if (!recordId) throw createValidationError('提货登记缺少明细行')
    const record = db.prepare('SELECT id, order_id, code, qty, picked_qty FROM purchase_records WHERE id = ?')
      .get(recordId) as { id: number; order_id: number | null; code: string; qty: number; picked_qty: number } | undefined
    if (!record) throw new Error(`进货明细不存在（ID:${recordId}）`)
    if (record.order_id == null) throw createValidationError('直发型进货记录不需要登记提货')

    const qty = readNumber(input.qty)
    if (!(qty > 0)) throw createValidationError('提货数量必须大于 0')
    const remaining = record.qty - record.picked_qty
    if (qty > remaining) {
      throw createValidationError(`编号 ${record.code} 只剩 ${remaining} 未提，提货数量不能超出`)
    }

    const date = normalizeIsoDate(input.date)
    db.prepare('INSERT INTO purchase_pickups (record_id, date, qty, remark, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(recordId, date, qty, String(input.remark ?? '').trim(), nowLocal())
    recalcPickedQty(db, recordId)
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(nowLocal(), record.order_id)
    writeLog(
      db,
      `采购单提货：<strong>${escapeHtml(record.code)}</strong> 提货 ${qty}，剩余 ${remaining - qty}`,
      'purchase',
    )
    return getPurchaseOrder(db, record.order_id)
  })
  return createTx(data)
}

export function deletePurchasePickup(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((pickupId: number) => {
    const row = db.prepare(`
      SELECT p.record_id, p.qty, p.date, r.order_id, r.code
      FROM purchase_pickups p
      JOIN purchase_records r ON r.id = p.record_id
      WHERE p.id = ?`).get(pickupId) as
      { record_id: number; qty: number; date: string; order_id: number | null; code: string } | undefined
    if (!row) throw new Error(`提货记录不存在（ID:${pickupId}）`)
    db.prepare('DELETE FROM purchase_pickups WHERE id = ?').run(pickupId)
    recalcPickedQty(db, row.record_id)
    writeLog(
      db,
      `撤销提货记录：<strong>${escapeHtml(row.code)}</strong> ${escapeHtml(row.date)} 提货 ${row.qty}`,
      'purchase',
    )
    return row.order_id == null ? null : getPurchaseOrder(db, row.order_id)
  })
  return deleteTx(id)
}

/** 已付累计 >= 应付即视为结清。应付 = 货款 + 行级费用 + 整单费用，都不单独存在单头上。 */
function syncPurchaseOrderPayStatus(db: AppDatabase, orderId: number) {
  const row = db.prepare(`
    SELECT o.pay_amount,
      COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
        + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0) AS payable_amount
    FROM purchase_orders o WHERE o.id = ?`).get(orderId) as { pay_amount: number; payable_amount: number } | undefined
  if (!row) return
  const paid = roundMoney(Number(row.pay_amount ?? 0))
  const total = roundMoney(Number(row.payable_amount ?? 0))
  const payStatus = total > 0 && paid >= total ? 1 : 0
  db.prepare('UPDATE purchase_orders SET pay_status = ? WHERE id = ?').run(payStatus, orderId)
}

export function payPurchaseOrder(db: AppDatabase, id: number, data: PurchaseOrderPaymentInput) {
  const payTx = db.transaction((orderId: number, input: PurchaseOrderPaymentInput) => {
    // 应付按明细现算：pay_status 有可能是改单前留下的旧值，不能拿它判断结清
    const order = db.prepare(`
      SELECT o.order_no, o.pay_amount,
        COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
          + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0) AS payable_amount
      FROM purchase_orders o WHERE o.id = ?`)
      .get(orderId) as { order_no: string; pay_amount: number; payable_amount: number } | undefined
    if (!order) throw new Error(`采购单不存在（ID:${orderId}）`)

    // 金额 0 = 只改付款方式/日期。已结清的单子还要能纠正结算信息，
    // 不能被「付款金额不能为 0」堵死。
    const amount = roundMoney(readNumber(input.amount))
    const paidBefore = roundMoney(Number(order.pay_amount ?? 0))
    const payable = roundMoney(Number(order.payable_amount ?? 0))
    // 已结清的单子再记一笔金额只会记成多付，一定是误操作：只放过金额 0。
    // 要继续付款得先把应付改上去（改单 / 加费用），那时它自然不再是结清状态。
    if (amount !== 0 && payable > 0 && paidBefore >= payable) {
      throw createValidationError('本单已结清，只能修改付款方式与付款日期')
    }
    const paid = roundMoney(paidBefore + amount)
    if (paid < 0) throw createValidationError('累计已付金额不能为负数')

    db.prepare('UPDATE purchase_orders SET pay_amount = ?, pay_date = ?, pay_method = ?, updated_at = ? WHERE id = ?')
      .run(paid, normalizeIsoDate(input.date), readNullableString(input.method), nowLocal(), orderId)
    syncPurchaseOrderPayStatus(db, orderId)
    writeLog(
      db,
      amount === 0
        ? `采购单结算信息更新：<strong>${escapeHtml(order.order_no)}</strong>，累计已付 ${paid}`
        : `采购单付款：<strong>${escapeHtml(order.order_no)}</strong> 本次 ${amount}，累计已付 ${paid}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return payTx(id, data)
}

/**
 * 更正累计已付：直接改写 pay_amount，不走累加，也不产生付款流水。
 * 专门给「金额录错了」用——已结清的单子 payPurchaseOrder 只收金额 0，
 * 录错的数字没有别的地方能改回来。
 */
export function correctPurchaseOrderPayAmount(
  db: AppDatabase,
  id: number,
  data: PurchaseOrderPayCorrectionInput,
) {
  const correctTx = db.transaction((orderId: number, input: PurchaseOrderPayCorrectionInput) => {
    const order = db.prepare('SELECT order_no, pay_amount FROM purchase_orders WHERE id = ?')
      .get(orderId) as { order_no: string; pay_amount: number } | undefined
    if (!order) throw new Error(`采购单不存在（ID:${orderId}）`)

    const paidBefore = roundMoney(Number(order.pay_amount ?? 0))
    const paid = roundMoney(readNumber(input.paidAmount))
    if (paid < 0) throw createValidationError('累计已付金额不能为负数')

    db.prepare('UPDATE purchase_orders SET pay_amount = ?, pay_date = ?, pay_method = ?, updated_at = ? WHERE id = ?')
      .run(paid, normalizeIsoDate(input.date), readNullableString(input.method), nowLocal(), orderId)
    syncPurchaseOrderPayStatus(db, orderId)
    // 改写金额这种事必须留痕：原值和新值都写进日志
    writeLog(
      db,
      `采购单累计已付更正：<strong>${escapeHtml(order.order_no)}</strong>，${paidBefore} → ${paid}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return correctTx(id, data)
}

function rowToPurchaseOrder(row: Record<string, unknown>) {
  const totalQty = Number(row.total_qty ?? 0)
  const pickedQty = Number(row.picked_qty ?? 0)
  const totalAmount = roundMoney(Number(row.total_amount ?? 0))
  const feeAmount = roundMoney(Number(row.item_fee_amount ?? 0) + Number(row.order_fee_amount ?? 0))
  const payableAmount = roundMoney(totalAmount + feeAmount)
  const payAmount = roundMoney(Number(row.pay_amount ?? 0))
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    date: String(row.date ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    // 未建档的供货商（supplier_id = 0）没有类型，前端不显示胶囊
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
    itemCount: Number(row.item_count ?? 0),
    totalQty,
    pickedQty,
    remainingQty: totalQty - pickedQty,
    totalAmount,
    itemFeeAmount: roundMoney(Number(row.item_fee_amount ?? 0)),
    orderFeeAmount: roundMoney(Number(row.order_fee_amount ?? 0)),
    feeAmount,
    payableAmount,
    payStatus: Number(row.pay_status ?? 0),
    payAmount,
    unpaidAmount: roundMoney(Math.max(0, payableAmount - payAmount)),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToPurchaseOrderFee(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    orderId: Number(row.order_id ?? 0),
    name: String(row.name ?? ''),
    amount: roundMoney(Number(row.amount ?? 0)),
    remark: String(row.remark ?? ''),
  }
}

function rowToPurchasePickup(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    recordId: Number(row.record_id ?? 0),
    date: String(row.date ?? ''),
    qty: Number(row.qty ?? 0),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
  }
}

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
      ) AS debt_since
    FROM debt_customers c
    WHERE (? = 1 OR c.status = 'ACTIVE')
    ORDER BY c.id DESC
  `).all(includeInactive) as Record<string, unknown>[]
  return rows.map(rowToDebtCustomer)
}

export function getDebtLedgers(db: AppDatabase) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) ORDER BY last_tx DESC, id DESC`).all() as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

export function getDebtLedgersByCustomer(db: AppDatabase, customerId: number) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE customer_id = ? ORDER BY last_tx DESC, id DESC`)
    .all(customerId) as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

export function getDebtLedgerTransactions(db: AppDatabase, ledgerId: number) {
  return (db.prepare(`
    SELECT t.*, d.version AS deposit_version
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
    WHERE t.ledger_id = ? AND COALESCE(t.deleted_at, '') = ''
    ORDER BY t.date DESC, t.id DESC
  `).all(ledgerId) as Record<string, unknown>[]).map(rowToDebtTx)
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
      COUNT(CASE WHEN type = 'PAYMENT' THEN 1 END) AS month_payment_count
    FROM debt_transactions
    WHERE (substr(date, 1, 7) = ? OR date LIKE ?) AND COALESCE(deleted_at, '') = ''
  `).get(currentMonth, monthLike) as {
    month_debt_cents: number
    month_debt_count: number
    month_payment_cents: number
    month_payment_count: number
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

export function createDebtCustomer(db: AppDatabase, data: DebtCustomerInput) {
  const clean = normalizeDebtCustomerInput(data)
  const result = db.prepare(`
    INSERT INTO debt_customers (type, name, phone, remark, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(clean.type, clean.name, clean.phone, clean.remark, nowLocal().slice(0, 10))
  writeLog(db, `新增欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, Number(result.lastInsertRowid))
}

export function updateDebtCustomer(db: AppDatabase, id: number, data: DebtCustomerInput) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id)
  if (!before) throw new Error('客户不存在')
  const clean = normalizeDebtCustomerInput(data)
  db.prepare(`
    UPDATE debt_customers
    SET type = ?, name = ?, phone = ?, remark = ?
    WHERE id = ?
  `).run(clean.type, clean.name, clean.phone, clean.remark, id)
  writeLog(db, `更新欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function setDebtCustomerActive(db: AppDatabase, id: number, active: boolean) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id) as { name: string } | undefined
  if (!before) throw new Error('客户不存在')
  const status = active ? 'ACTIVE' : 'INACTIVE'
  db.prepare('UPDATE debt_customers SET status = ? WHERE id = ?').run(status, id)
  writeLog(db, `${active ? '恢复活跃客户' : '设为不活跃客户'}：<strong>${escapeHtml(before.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function createDebtLedger(db: AppDatabase, data: DebtLedgerInput) {
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw new Error('客户不存在')
  const result = db.prepare(`
    INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, nowLocal().slice(0, 10), clean.remark)
  writeLog(db, `新增欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, Number(result.lastInsertRowid))
}

export function updateDebtLedger(db: AppDatabase, id: number, data: DebtLedgerInput) {
  const before = db.prepare('SELECT * FROM debt_ledgers WHERE id = ?').get(id)
  if (!before) throw new Error('账本不存在')
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw new Error('客户不存在')
  db.prepare(`
    UPDATE debt_ledgers
    SET customer_id = ?, address = ?, recipient = ?, recipient_phone = ?, remark = ?
    WHERE id = ?
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, clean.remark, id)
  writeLog(db, `更新欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, id)
}

export function createDebtTransaction(db: AppDatabase, data: DebtTransactionInput) {
  const createTx = db.transaction((input: DebtTransactionInput) => {
    const clean = normalizeDebtTransactionInput(input)
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw new Error('账本不存在')
    if (ledger.status === 'ARCHIVED') throw new Error('已归档账本不可记账')
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo)
    const reminderSource = clean.sourceType === ACCOUNT_PAYMENT_REMINDER_SOURCE
      ? assertAccountPaymentReminderSource(db, clean)
      : null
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
        (ledger_id, type, amount_cents, date, order_no, method, deposit_order_no, deposit_id, remark, balance_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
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
    writeLog(db, `新增欠款流水：账本 ID ${clean.ledgerId}`, 'other')
    const row = getDebtTransactionRow(db, Number(result.lastInsertRowid))
    return rowToDebtTx(row)
  })
  return createTx(data)
}

export function updateDebtTransaction(db: AppDatabase, txId: number | string, data: DebtTransactionInput) {
  const updateTx = db.transaction((rawTxId: number | string, input: DebtTransactionInput) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown> | undefined
    if (!before) throw new Error('流水不存在')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw new Error('该收款由资金流水自动同步，请在资金流水中修改')
    }
    const clean = normalizeDebtTransactionInput({
      ...input,
      sourceType: input.sourceType ?? before.source_type,
      sourceKey: input.sourceKey ?? before.source_key,
    })
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw new Error('账本不存在')
    if (ledger.status === 'ARCHIVED') throw new Error('已归档账本不可编辑')
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo, id)
    if (String(before.source_type ?? '') !== ACCOUNT_PAYMENT_REMINDER_SOURCE && clean.sourceType) {
      throw createValidationError('普通账本流水不能伪造资金流水待办来源')
    }
    if (String(before.source_type ?? '') === ACCOUNT_PAYMENT_REMINDER_SOURCE) {
      assertAccountPaymentReminderSource(db, clean, id)
    }
    const previousDepositId = readPositiveInteger(before.deposit_id) ?? null
    if (previousDepositId && !clean.depositId) {
      throw createValidationError('定金抵扣流水只能更换定金，不能取消定金抵扣')
    }
    if (previousDepositId === clean.depositId && previousDepositId) {
      const previousMethod = before.method == null ? null : String(before.method)
      if (Number(before.amount_cents) !== clean.amountCents || previousMethod !== clean.method) {
        throw createValidationError('定金抵扣流水的支付方式和金额不可修改')
      }
    }
    if (previousDepositId !== clean.depositId) {
      if (previousDepositId) releaseDepositFromDebtTransaction(db, previousDepositId)
      claimDepositForDebtTransaction(db, clean)
    } else if (previousDepositId) {
      assertDebtTransactionDepositStillValid(db, previousDepositId, clean.amountCents)
    }
    db.prepare(`
      UPDATE debt_transactions
      SET ledger_id = ?, type = ?, amount_cents = ?, date = ?, order_no = ?, method = ?, deposit_order_no = ?, deposit_id = ?, remark = ?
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
      id,
    )
    const beforeLedgerId = Number(before.ledger_id)
    recomputeDebtLedger(db, beforeLedgerId)
    if (beforeLedgerId !== clean.ledgerId) recomputeDebtLedger(db, clean.ledgerId)
    writeLog(db, `更新欠款流水：ID ${id}`, 'other')
    const row = getDebtTransactionRow(db, id)
    return rowToDebtTx(row)
  })
  return updateTx(txId, data)
}

export function deleteDebtTransaction(db: AppDatabase, ledgerId: number, txId: number | string) {
  const deleteTx = db.transaction((rawLedgerId: number, rawTxId: number | string) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND ledger_id = ? AND COALESCE(deleted_at, '') = ''").get(id, rawLedgerId) as Record<string, unknown> | undefined
    if (!before) throw new Error('流水不存在')
    if (String(before.source_type ?? '') === ACCOUNT_ENTRY_DEBT_SOURCE) {
      throw new Error('该收款由资金流水自动同步，请在资金流水中删除')
    }
    const ledger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?').get(rawLedgerId) as { status?: string } | undefined
    if (ledger?.status === 'ARCHIVED') throw new Error('已归档账本不可删除流水')
    const depositId = readPositiveInteger(before.deposit_id)
    if (depositId) releaseDepositFromDebtTransaction(db, depositId)
    db.prepare("UPDATE debt_transactions SET deleted_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''").run(nowLocal(), id)
    recomputeDebtLedger(db, rawLedgerId)
    writeLog(db, `删除欠款流水：ID ${id}`, 'other')
    return { depositId: depositId ?? null }
  })
  return deleteTx(ledgerId, txId)
}

type NormalizedDebtTransaction = ReturnType<typeof normalizeDebtTransactionInput>

function getDebtTransactionRow(db: AppDatabase, id: number) {
  return db.prepare(`
    SELECT t.*, d.version AS deposit_version
    FROM debt_transactions t
    LEFT JOIN deposit_records d ON d.id = t.deposit_id
    WHERE t.id = ? AND COALESCE(t.deleted_at, '') = ''
  `).get(id) as Record<string, unknown>
}

function claimDepositForDebtTransaction(db: AppDatabase, transaction: NormalizedDebtTransaction) {
  if (!transaction.depositId) return
  const deposit = db.prepare(`
    SELECT deposit_amount_cents, status, version, deleted_at
    FROM deposit_records
    WHERE id = ?
  `).get(transaction.depositId) as Record<string, unknown> | undefined
  if (!deposit || String(deposit.deleted_at ?? '') !== '') {
    throw createValidationError('所选定金不存在或已删除')
  }
  if (Number(deposit.deposit_amount_cents) !== transaction.amountCents) {
    throw createValidationError('欠款台账中的定金必须按整笔金额抵扣')
  }
  const result = db.prepare(`
    UPDATE deposit_records
    SET status = 'DEDUCTED', version = version + 1, updated_at = ?
    WHERE id = ? AND version = ? AND status = 'PENDING_DEDUCTION' AND COALESCE(deleted_at, '') = ''
  `).run(nowLocal(), transaction.depositId, transaction.expectedDepositVersion)
  if (result.changes !== 1) {
    throw createConflictError('所选定金已被其他流水使用或已被修改', 'DEPOSIT_ALREADY_USED')
  }
}

function assertDebtTransactionDepositStillValid(db: AppDatabase, depositId: number, amountCents: number) {
  const deposit = db.prepare(`
    SELECT deposit_amount_cents, status, deleted_at
    FROM deposit_records
    WHERE id = ?
  `).get(depositId) as Record<string, unknown> | undefined
  if (!deposit || String(deposit.deleted_at ?? '') !== '' || normalizeDepositStatus(deposit.status) !== 'DEDUCTED') {
    throw createConflictError('抵扣定金状态与欠款流水不一致，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
  }
  if (Number(deposit.deposit_amount_cents) !== amountCents) {
    throw createValidationError('欠款台账中的定金必须按整笔金额抵扣')
  }
}

function releaseDepositFromDebtTransaction(db: AppDatabase, depositId: number) {
  const accountOwner = db.prepare('SELECT sync_key FROM account_entries WHERE settlement_deposit_id = ? LIMIT 1')
    .get(depositId)
  if (accountOwner) {
    throw createConflictError('该定金同时被资金流水占用，不能从欠款台账释放', 'DEPOSIT_EDIT_CONFLICT')
  }
  const result = db.prepare(`
    UPDATE deposit_records
    SET status = 'PENDING_DEDUCTION', version = version + 1, updated_at = ?
    WHERE id = ? AND status = 'DEDUCTED' AND COALESCE(deleted_at, '') = ''
  `).run(nowLocal(), depositId)
  if (result.changes !== 1) {
    throw createConflictError('抵扣定金状态已变化，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
  }
}

export function getTodoTasks(db: AppDatabase, filters: TodoFilters = {}) {
  const params: unknown[] = []
  let where = "WHERE COALESCE(deleted_at, '') = ''"

  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (title LIKE ? OR description LIKE ? OR assignee LIKE ?)'
    const like = `%${search}%`
    params.push(like, like, like)
  }

  const status = normalizeOptionalTodoStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  const priority = normalizeOptionalTodoPriority(filters.priority)
  if (priority) {
    where += ' AND priority = ?'
    params.push(priority)
  }

  const assignee = String(filters.assignee ?? '').trim()
  if (assignee) {
    where += ' AND assignee = ?'
    params.push(assignee)
  }

  const dueFrom = normalizeOptionalIsoDate(filters.dueFrom)
  if (dueFrom) {
    where += ' AND COALESCE(due_date, "") >= ?'
    params.push(dueFrom)
  }

  const dueTo = normalizeOptionalIsoDate(filters.dueTo)
  if (dueTo) {
    where += ' AND COALESCE(due_date, "") <= ?'
    params.push(dueTo)
  }

  return (db.prepare(`
    SELECT * FROM todo_tasks
    ${where}
    ORDER BY
      CASE status
        WHEN 'TODO' THEN 0
        WHEN 'IN_PROGRESS' THEN 1
        WHEN 'DONE' THEN 2
        ELSE 3
      END ASC,
      sort_order ASC,
      id ASC
  `).all(...params) as Record<string, unknown>[]).map(rowToTodoTask)
}

export function createTodoTask(db: AppDatabase, data: TodoTaskInput) {
  const clean = normalizeTodoTaskInput(data, true)
  const now = nowLocal()
  const sortOrder = clean.sortOrder ?? nextTodoSortOrder(db, clean.status)
  const completedAt = clean.status === 'DONE' ? now : null
  const result = db.prepare(`
    INSERT INTO todo_tasks
      (title, description, status, priority, assignee, due_date, sort_order, created_at, updated_at, completed_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')
  `).run(clean.title, clean.description, clean.status, clean.priority, clean.assignee, clean.dueDate, sortOrder, now, now, completedAt)
  writeLog(db, `新增待办任务：<strong>${escapeHtml(clean.title)}</strong>`, 'system')
  return getTodoTask(db, Number(result.lastInsertRowid))
}

export function updateTodoTask(db: AppDatabase, id: number, data: TodoTaskInput) {
  const before = getTodoTask(db, id)
  const clean = normalizeTodoTaskInput({ ...before, ...data }, true)
  const now = nowLocal()
  const completedAt = clean.status === 'DONE'
    ? (before.completedAt || now)
    : null
  db.prepare(`
    UPDATE todo_tasks
    SET title = ?, description = ?, status = ?, priority = ?, assignee = ?, due_date = ?,
        sort_order = ?, updated_at = ?, completed_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(
    clean.title,
    clean.description,
    clean.status,
    clean.priority,
    clean.assignee,
    clean.dueDate,
    clean.sortOrder ?? before.sortOrder,
    now,
    completedAt,
    id,
  )
  return getTodoTask(db, id)
}

export function deleteTodoTask(db: AppDatabase, id: number) {
  const before = getTodoTask(db, id)
  db.prepare("UPDATE todo_tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''")
    .run(nowLocal(), nowLocal(), id)
  writeLog(db, `删除待办任务：<strong>${escapeHtml(before.title)}</strong>`, 'system')
  return null
}

export function reorderTodoTasks(db: AppDatabase, items: unknown) {
  const rows = Array.isArray(items) ? items : []
  const cleanRows = rows.map(item => {
    const row = item && typeof item === 'object' ? item as TodoReorderInput : {}
    const id = readPositiveNumber(row.id) ?? 0
    if (!id) throw new Error('无效的待办任务 ID')
    return {
      id,
      status: normalizeTodoStatus(row.status),
      sortOrder: Math.max(0, Math.trunc(readNumber(row.sortOrder))),
    }
  })
  const tx = db.transaction(() => {
    const update = db.prepare(`
      UPDATE todo_tasks
      SET status = ?, sort_order = ?, updated_at = ?,
          completed_at = CASE
            WHEN ? = 'DONE' AND completed_at IS NULL THEN ?
            WHEN ? <> 'DONE' THEN NULL
            ELSE completed_at
          END
      WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `)
    const now = nowLocal()
    for (const row of cleanRows) {
      update.run(row.status, row.sortOrder, now, row.status, now, row.status, row.id)
    }
  })
  tx()
  return getTodoTasks(db)
}

export function archiveDebtLedger(db: AppDatabase, ledgerId: number) {
  const ledger = getDebtLedger(db, ledgerId)
  if (moneyToCents(ledger.total) !== 0) throw new Error('仅欠款为 0 的账本可归档')
  db.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(ledgerId)
  writeLog(db, `归档欠款账本：<strong>${escapeHtml(ledger.address)}</strong>`, 'other')
  return getDebtLedger(db, ledgerId)
}

export function getAttendanceEmployees(db: AppDatabase) {
  return (db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE COALESCE(deleted_at, '') = ''
    ORDER BY id ASC
  `).all() as Record<string, unknown>[]).map(rowToAttendanceEmployee)
}

export function createAttendanceEmployee(db: AppDatabase, data: AttendanceEmployeeInput) {
  const clean = normalizeAttendanceEmployeeInput(data)
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO attendance_employees (employee_no, name, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, '')
  `).run(clean.employeeNo, clean.name, now, now)
  writeLog(db, `新增考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, Number(result.lastInsertRowid))
}

export function updateAttendanceEmployee(db: AppDatabase, id: number, data: AttendanceEmployeeInput) {
  const before = getAttendanceEmployee(db, id)
  const clean = normalizeAttendanceEmployeeInput({
    employeeNo: data.employeeNo ?? before.employeeNo,
    name: data.name ?? before.name,
  })
  db.prepare(`
    UPDATE attendance_employees
    SET employee_no = ?, name = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(clean.employeeNo, clean.name, nowLocal(), id)
  writeLog(db, `更新考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, id)
}

export function deleteAttendanceEmployee(db: AppDatabase, id: number) {
  const before = getAttendanceEmployee(db, id)
  const now = nowLocal()
  db.prepare(`
    UPDATE attendance_employees
    SET deleted_at = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(now, now, id)
  writeLog(db, `删除考勤员工：<strong>${escapeHtml(before.name)}</strong>`, 'system')
  return null
}

export function getAttendanceRecords(db: AppDatabase, month: unknown) {
  const cleanMonth = normalizeAttendanceMonth(month)
  return (db.prepare(`
    SELECT r.*
    FROM attendance_records r
    JOIN attendance_employees e ON e.id = r.employee_id
    WHERE r.date >= ? AND r.date <= ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY r.date ASC, r.employee_id ASC
  `).all(`${cleanMonth}-01`, `${cleanMonth}-31`) as Record<string, unknown>[]).map(rowToAttendanceRecord)
}

export function saveAttendanceRecord(db: AppDatabase, data: AttendanceRecordInput) {
  const clean = normalizeAttendanceRecordInput(data)
  const employee = db.prepare(`
    SELECT id FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(clean.employeeId)
  if (!employee) throw new Error('员工不存在')

  db.prepare(`
    INSERT INTO attendance_records (employee_id, date, status, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(employee_id, date) DO UPDATE SET
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(clean.employeeId, clean.date, clean.status, nowLocal())
  return getAttendanceRecord(db, clean.employeeId, clean.date)
}

const ATTENDANCE_SALARY_PASSWORD_SETTING = 'attendance_salary_password'

export function getAttendanceSalaryAccessStatus(db: AppDatabase) {
  return { passwordSet: !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING) }
}

export function setAttendanceSalaryPassword(db: AppDatabase, password: unknown) {
  const clean = String(password ?? '')
  if (getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)) throw new Error('管理访问密码已设置')
  if (clean.length < 6) throw new Error('密码至少需要 6 位')
  setSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING, hashPassword(clean))
  writeLog(db, '首次设置清空日志与工资管理密码', 'system')
}

export function changeAttendanceSalaryPassword(db: AppDatabase, oldPassword: unknown, newPassword: unknown) {
  const isSet = !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (isSet) {
    requireAttendanceSalaryPassword(db, oldPassword)
  }
  const cleanNew = String(newPassword ?? '')
  if (cleanNew.length < 6) throw new Error('新密码至少需要 6 位')
  setSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING, hashPassword(cleanNew))
  writeLog(db, isSet ? '修改清空日志与工资管理密码' : '首次设置清空日志与工资管理密码', 'system')
}

export function getAttendanceSalaryConfigs(db: AppDatabase, month: unknown, password: unknown) {
  requireAttendanceSalaryPassword(db, password)
  const cleanMonth = normalizeAttendanceMonth(month)
  const currentConfigs = (db.prepare(`
    SELECT c.*
    FROM attendance_salary_configs c
    JOIN attendance_employees e ON e.id = c.employee_id
    WHERE c.month = ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY c.employee_id ASC
  `).all(cleanMonth) as Record<string, unknown>[]).map(rowToAttendanceSalaryConfig)
  const configuredEmployeeIds = new Set(currentConfigs.map(config => config.employeeId))
  const previousMonth = previousAttendanceMonth(cleanMonth)
  const inheritedConfigs = (db.prepare(`
    SELECT c.*
    FROM attendance_salary_configs c
    JOIN attendance_employees e ON e.id = c.employee_id
    WHERE c.month = ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY c.employee_id ASC
  `).all(previousMonth) as Record<string, unknown>[])
    .map(rowToAttendanceSalaryConfig)
    .filter(config => !configuredEmployeeIds.has(config.employeeId))
    .map(config => ({
      ...config,
      id: 0,
      month: cleanMonth,
      inheritedFromMonth: previousMonth,
    }))

  return [...currentConfigs, ...inheritedConfigs]
    .sort((left, right) => left.employeeId - right.employeeId)
}

export function saveAttendanceSalaryConfig(
  db: AppDatabase,
  data: AttendanceSalaryConfigInput,
  password: unknown,
) {
  requireAttendanceSalaryPassword(db, password)
  const clean = normalizeAttendanceSalaryConfigInput(data)
  const employee = getAttendanceEmployee(db, clean.employeeId)
  db.prepare(`
    INSERT INTO attendance_salary_configs (
      employee_id, month, monthly_salary, entitled_rest_days, updated_at
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, month) DO UPDATE SET
      monthly_salary = excluded.monthly_salary,
      entitled_rest_days = excluded.entitled_rest_days,
      updated_at = excluded.updated_at
  `).run(
    clean.employeeId,
    clean.month,
    clean.monthlySalary,
    clean.entitledRestDays,
    nowLocal(),
  )
  writeLog(db, `更新工资配置：<strong>${escapeHtml(employee.name)}</strong>（${clean.month}）`, 'system')
  return getAttendanceSalaryConfig(db, clean.employeeId, clean.month)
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

export function getDatabaseRebuildStatus(db: AppDatabase) {
  return { passwordSet: !!getSetting(db, 'database_rebuild_password') }
}

export function setDatabaseRebuildPassword(db: AppDatabase, password: unknown) {
  const clean = String(password ?? '')
  if (getSetting(db, 'database_rebuild_password')) throw new Error('数据库重建密码已设置')
  if (clean.length < 6) throw new Error('密码至少需要 6 位')
  setSetting(db, 'database_rebuild_password', hashPassword(clean))
  writeLog(db, '首次设置数据库重建密码', 'system')
}

export function rebuildDatabase(db: AppDatabase, password: unknown) {
  const rebuildTx = db.transaction((rawPassword: unknown) => {
    const stored = getSetting(db, 'database_rebuild_password')
    if (!stored) throw new Error('请先设置数据库重建密码')
    if (!verifyPassword(String(rawPassword ?? ''), stored)) throw new Error('密码错误，不能重建数据库')

    db.exec(`
      DELETE FROM account_entries;
      DELETE FROM debt_transactions;
      DELETE FROM deposit_records;
      DELETE FROM account_day_revisions;
      DELETE FROM command_receipts;
      DELETE FROM debt_ledgers;
      DELETE FROM debt_customers;
      DELETE FROM attendance_salary_configs;
      DELETE FROM attendance_records;
      DELETE FROM attendance_employees;
      DELETE FROM todo_tasks;
      DELETE FROM purchase_records;
      DELETE FROM goods;
      DELETE FROM suppliers;
      DELETE FROM goods_specs;
      DELETE FROM goods_spec_profiles;
      DELETE FROM goods_units;
      DELETE FROM supplier_types;
      DELETE FROM payment_methods;
      DELETE FROM operation_logs;
      DELETE FROM sqlite_sequence
        WHERE name IN (
          'debt_transactions', 'debt_ledgers', 'debt_customers', 'todo_tasks',
          'attendance_salary_configs', 'attendance_records', 'attendance_employees',
          'account_entries', 'deposit_records', 'purchase_records', 'goods', 'goods_spec_profiles',
          'suppliers', 'operation_logs'
        );
    `)
    rotateDatabaseGeneration(db)
    seedDefaultLookupData(db, true)
    writeLog(db, '数据库已重建', 'system')
  })
  rebuildTx(password)
  return true
}

const BACKUP_CUSTOM_DIR_SETTING = 'backup_custom_dir'
const BACKUP_KEEP_SETTING = 'backup_keep'
const BACKUP_LAST_AUTO_SETTING = 'backup_last_auto'
const DEFAULT_BACKUP_KEEP = 10
const MIN_BACKUP_KEEP = 1
const MAX_BACKUP_KEEP = 100

/** 自动与手动备份都收在这里；迁移备份（procurement-migration-*）不归这套规则管，不会被清 */
const BACKUP_FILE_PATTERN = /^procurement-backup-(auto|manual)-(.+?)\.db(\.gz)?$/

function defaultBackupDir(dbPath: string) {
  return path.join(path.dirname(dbPath), 'backups')
}

function normalizeBackupKeep(raw: unknown) {
  const value = Math.trunc(Number(raw))
  if (!Number.isFinite(value)) return DEFAULT_BACKUP_KEEP
  return Math.min(MAX_BACKUP_KEEP, Math.max(MIN_BACKUP_KEEP, value))
}

function listBackupFiles(dir: string, mode?: 'manual' | 'auto') {
  let entries: string[]
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return [] as Array<{ name: string; fullPath: string; size: number }>
  }
  return entries
    .map(name => ({ name, match: BACKUP_FILE_PATTERN.exec(name) }))
    .filter(item => item.match && (!mode || item.match[1] === mode))
    // 文件名里的时间戳是定长的，字典序就是时间序
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(item => {
      const fullPath = path.join(dir, item.name)
      let size = 0
      try { size = fs.statSync(fullPath).size } catch { /* 刚被别人删掉就当 0 */ }
      return { name: item.name, fullPath, size }
    })
}

/** 只清理同一种模式的旧备份：手动备份是人主动留的，不该被自动备份挤掉 */
function pruneBackups(dir: string, mode: 'manual' | 'auto', keep: number) {
  const files = listBackupFiles(dir, mode)
  const stale = files.slice(0, Math.max(0, files.length - keep))
  let removed = 0
  for (const file of stale) {
    try {
      fs.rmSync(file.fullPath, { force: true })
      removed += 1
    } catch {
      // 删不掉（被占用 / 只读）不该让备份本身失败
    }
  }
  return removed
}

function gzipFile(sourcePath: string, targetPath: string) {
  return new Promise<void>((resolve, reject) => {
    pipeline(
      fs.createReadStream(sourcePath),
      zlib.createGzip({ level: 6 }),
      fs.createWriteStream(targetPath),
      error => (error ? reject(error) : resolve()),
    )
  })
}

type LastAutoBackup = { date: string; sequence: number; path: string; createdAt: string }

function readLastAutoBackup(db: AppDatabase): LastAutoBackup | null {
  const raw = getSetting(db, BACKUP_LAST_AUTO_SETTING)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<LastAutoBackup>
    if (!parsed?.path || !parsed.date) return null
    return {
      date: String(parsed.date),
      sequence: Number(parsed.sequence ?? 0),
      path: String(parsed.path),
      createdAt: String(parsed.createdAt ?? ''),
    }
  } catch {
    return null
  }
}

export function getDatabaseBackupConfig(db: AppDatabase, dbPath: string): DatabaseBackupConfig {
  const defaultDir = defaultBackupDir(dbPath)
  const customDir = String(getSetting(db, BACKUP_CUSTOM_DIR_SETTING) ?? '').trim()
  const dir = customDir || defaultDir
  const files = listBackupFiles(dir)
  const latest = files.length > 0 ? files[files.length - 1] : null
  return {
    defaultDir,
    customDir,
    dir,
    keep: normalizeBackupKeep(getSetting(db, BACKUP_KEEP_SETTING) ?? DEFAULT_BACKUP_KEEP),
    fileCount: files.length,
    totalSize: files.reduce((sum, file) => sum + file.size, 0),
    latest: latest
      ? { fileName: latest.name, size: latest.size, createdAt: backupCreatedAtFromName(latest.name) }
      : null,
  }
}

/** 从 procurement-backup-auto-20260912-101530.db.gz 还原出 2026-09-12 10:15:30 */
function backupCreatedAtFromName(fileName: string) {
  const match = /-(\d{8})-(\d{6})\./.exec(fileName)
  if (!match) return ''
  const [, day, time] = match
  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)} `
    + `${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`
}

export function setDatabaseBackupConfig(
  db: AppDatabase,
  dbPath: string,
  input: { dir?: unknown; keep?: unknown },
): DatabaseBackupConfig {
  if (input.dir !== undefined) {
    const dir = String(input.dir ?? '').trim()
    if (dir) {
      if (!path.isAbsolute(dir)) throw new Error('备份目录必须是绝对路径')
      // 先建目录再试写：路径不存在或没有写权限要当场报出来，不能等到关软件时才失败
      try {
        fs.mkdirSync(dir, { recursive: true })
        const probePath = path.join(dir, '.backup-write-probe')
        fs.writeFileSync(probePath, '')
        fs.rmSync(probePath, { force: true })
      } catch (error) {
        throw new Error(`备份目录不可写：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    setSetting(db, BACKUP_CUSTOM_DIR_SETTING, dir)
  }

  if (input.keep !== undefined) {
    const keep = Math.trunc(Number(input.keep))
    if (!Number.isFinite(keep) || keep < MIN_BACKUP_KEEP || keep > MAX_BACKUP_KEEP) {
      throw new Error(`保留份数需在 ${MIN_BACKUP_KEEP}~${MAX_BACKUP_KEEP} 之间`)
    }
    setSetting(db, BACKUP_KEEP_SETTING, String(keep))
  }

  return getDatabaseBackupConfig(db, dbPath)
}

/**
 * 备份策略（2026-09-12）：整库压缩成 .db.gz，每种模式各只保留最近 keep 份。
 * 自动备份还会先判断「当天是否已备过且这之后数据没变过」——软件一天开关好几次时，
 * 后面那些次复制的是完全相同的内容，白占几十 MB。
 */
export async function backupDatabase(db: AppDatabase, dbPath: string, mode: 'manual' | 'auto' = 'manual'): Promise<DatabaseBackupResult> {
  if (!dbPath) throw new Error('数据库路径不存在，无法备份')

  const config = getDatabaseBackupConfig(db, dbPath)
  const backupDir = config.dir
  fs.mkdirSync(backupDir, { recursive: true })

  const createdAt = nowLocal()
  const today = createdAt.slice(0, 10)
  // 业务数据每变一次这个序号就前进一格；writeLog 不会推动它，所以能当「有没有新数据」用
  const sequence = getLatestDataChangeSequence(db)

  if (mode === 'auto') {
    const last = readLastAutoBackup(db)
    if (last && last.date === today && last.sequence === sequence && fs.existsSync(last.path)) {
      let size = 0
      try { size = fs.statSync(last.path).size } catch { /* 取不到大小不影响跳过 */ }
      return {
        fileName: path.basename(last.path),
        path: last.path,
        size,
        createdAt: last.createdAt || createdAt,
        skipped: true,
        removed: 0,
      }
    }
  }

  const timestamp = createdAt.replace(/[-:]/g, '').replace(' ', '-')
  const fileName = `procurement-backup-${mode}-${timestamp}.db.gz`
  const targetPath = path.join(backupDir, fileName)
  // db.backup 只能写未压缩的整库，先落一个临时文件再压，压完即删
  const stagingPath = path.join(backupDir, `.${fileName}.tmp`)

  writeLog(db, mode === 'manual' ? '手动备份数据库' : '关闭软件时自动备份数据库', 'system')
  await db.backup(stagingPath)
  try {
    await gzipFile(stagingPath, targetPath)
  } catch (error) {
    fs.rmSync(targetPath, { force: true })
    throw error
  } finally {
    fs.rmSync(stagingPath, { force: true })
  }

  const stat = fs.statSync(targetPath)
  const removed = pruneBackups(backupDir, mode, config.keep)

  if (mode === 'auto') {
    setSetting(db, BACKUP_LAST_AUTO_SETTING, JSON.stringify({
      date: today,
      sequence,
      path: targetPath,
      createdAt,
    } satisfies LastAutoBackup))
  }

  return {
    fileName,
    path: targetPath,
    size: stat.size,
    createdAt,
    skipped: false,
    removed,
  }
}

function seedDefaultLookupData(db: AppDatabase, force = false) {
  if (force || !getSetting(db, 'payment_methods_seeded')) {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM payment_methods').get() as { count: number }
    if (force || !countRow || countRow.count === 0) {
      const insertPayment = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)')
      for (const method of DEFAULT_PAYMENT_METHODS) insertPayment.run(method)
    }
    setSetting(db, 'payment_methods_seeded', '1')
  }
}

function normalizeSupplierBrands(value: unknown) {
  let source: unknown = value
  if (typeof value === 'string') {
    try { source = JSON.parse(value) } catch { source = value.split(/[、,，]/) }
  }
  if (!Array.isArray(source)) return []
  return Array.from(new Set(source.map(item => String(item ?? '').trim()).filter(Boolean))).slice(0, 100)
}

function normalizeSupplierInput(data: SupplierInput, requireName: boolean) {
  const name = String(data.name ?? '').trim()
  const type = String(data.type ?? '').trim()
  if (requireName && !name) throw new Error('供应商名称不能为空')
  if (!type) throw new Error('供应商类型不能为空')
  return {
    name,
    type,
    contact: String(data.contact ?? '').trim(),
    address: String(data.address ?? '').trim(),
    phone: String(data.phone ?? '').trim(),
    brands: normalizeSupplierBrands(data.brands),
    remark: String(data.remark ?? '').trim(),
  }
}

function getSupplierRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`供应商不存在（ID:${id}）`)
  return row
}

function rowToSupplier(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    type: String(row.type ?? ''),
    contact: String(row.contact ?? ''),
    address: String(row.address ?? ''),
    phone: String(row.phone ?? ''),
    brands: normalizeSupplierBrands(row.brands),
    remark: String(row.remark ?? ''),
    goodsCount: Number(row.goods_count ?? 0),
  }
}

function normalizeGoodsInput(data: GoodsInput, requireCode: boolean) {
  const code = String(data.code ?? '').trim()
  if (requireCode && !code) throw new Error('商品编号不能为空')
  return {
    code,
    brand: String(data.brand ?? '').trim(),
    spec: String(data.spec ?? '').trim(),
    specUnit: String(data.specUnit ?? '').trim(),
    specId: readPositiveNumber(data.specId) ?? 0,
    unit: String(data.unit ?? '').trim(),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    price: readNumber(data.price),
    remark: String(data.remark ?? '').trim(),
  }
}

function getGoodsRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`商品不存在（ID:${id}）`)
  return row
}

function rowToGoods(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    code: String(row.code ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    // 0 = 跟随该尺寸的默认规格，> 0 = 人工显式绑定
    specId: Number(row.spec_id ?? 0),
    unit: String(row.unit ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    price: Number(row.price ?? 0),
    remark: String(row.remark ?? ''),
  }
}

function rowToQuote(row: Record<string, unknown>) {
  let pdfColumns: string[] = []
  let feeItems: Array<{ description: string, amount: number }> = []
  try {
    const parsed = JSON.parse(String(row.pdf_columns ?? '[]'))
    if (Array.isArray(parsed)) pdfColumns = parsed.map(item => String(item)).filter(item => QUOTE_PDF_COLUMNS.has(item))
  } catch {}
  try {
    const parsed = JSON.parse(String(row.fee_items ?? '[]'))
    if (Array.isArray(parsed)) feeItems = parsed
      .map(item => item as Record<string, unknown>)
      .map(item => ({ description: String(item.description ?? '').trim(), amount: Number(item.amount ?? 0) || 0 }))
      .filter(item => item.description || item.amount !== 0)
  } catch {}
  if (feeItems.length === 0) {
    const legacy = [
      { description: String(row.freight_desc ?? '').trim(), amount: Number(row.freight_amount ?? 0) || 0 },
      { description: String(row.other_desc ?? '').trim(), amount: Number(row.other_amount ?? 0) || 0 },
    ]
    feeItems = legacy.filter(item => item.description || item.amount !== 0)
  }
  return {
    id: Number(row.id),
    quoteNo: String(row.quote_no ?? ''),
    status: String(row.status ?? 'DRAFT'),
    customerName: String(row.customer_name ?? ''),
    contact: String(row.contact ?? ''),
    contactPhone: String(row.contact_phone ?? ''),
    address: String(row.address ?? ''),
    customerRemark: String(row.customer_remark ?? ''),
    quoteDate: String(row.quote_date ?? ''),
    validUntil: String(row.valid_until ?? ''),
    preparedBy: String(row.prepared_by ?? ''),
    remark: String(row.remark ?? ''),
    freightDesc: String(row.freight_desc ?? ''),
    freightAmount: Number(row.freight_amount ?? 0),
    otherDesc: String(row.other_desc ?? ''),
    otherAmount: Number(row.other_amount ?? 0),
    feeItems,
    itemSubtotal: Number(row.item_subtotal ?? 0),
    totalAmount: Number(row.total_amount ?? 0),
    itemCount: Number(row.item_count ?? 0),
    pdfColumns: pdfColumns.length > 0 ? pdfColumns : ['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark'],
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToQuoteItem(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    goodsId: Number(row.goods_id ?? 0),
    area: String(row.area ?? ''),
    brand: String(row.brand ?? ''),
    model: String(row.model ?? ''),
    specification: String(row.specification ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    unitPrice: Number(row.unit_price ?? 0),
    remark: String(row.remark ?? ''),
    amount: Number(row.amount ?? 0),
    sortOrder: Number(row.sort_order ?? 0),
  }
}

// 写入 purchase_records 时给 spec_unit 快照取值。goods_id = 0（手填编号查不到商品）时存空串，
// 与这一列上线前 LEFT JOIN 取到 NULL 的表现一致。
function lookupGoodsSpecUnit(db: AppDatabase, goodsId: unknown) {
  const id = readPositiveNumber(goodsId) ?? 0
  if (!id) return ''
  const row = db.prepare('SELECT spec_unit FROM goods WHERE id = ?').get(id) as { spec_unit?: string } | undefined
  return String(row?.spec_unit ?? '')
}

function getPurchaseRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`进货记录不存在（ID:${id}）`)
  return row
}

function rowToPurchase(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    orderId: row.order_id == null ? null : Number(row.order_id),
    date: String(row.date ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    // 下单当时的快照，不再随商品档案变
    specUnit: String(row.spec_unit ?? ''),
    // 色号（批次号）：同编号不同色号有色差，是这一笔进货的事实，不来自商品档案
    colorCode: String(row.color_code ?? ''),
    // 该编号当前绑定的规格（0 = 跟随尺寸默认）。换算显示用，不是单据事实，见备忘录 4.3
    goodsSpecId: Number(row.goods_spec_id ?? 0),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    pickedQty: Number(row.picked_qty ?? 0),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
    price: Number(row.price ?? 0),
    subtotal: Number(row.subtotal ?? 0),
    feeRate: Number(row.fee_rate ?? 0),
    feeUnit: String(row.fee_unit ?? ''),
    feeAmount: Number(row.fee_amount ?? 0),
    stockStatus: Number(row.stock_status ?? 0),
    payStatus: Number(row.pay_status ?? 0),
    payAmount: row.pay_amount == null ? null : Number(row.pay_amount),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    address: String(row.address ?? ''),
    remark: String(row.remark ?? ''),
  }
}

function rowToAccountEntry(row: Record<string, unknown>) {
  const depositId = Number(row.deposit_id ?? 0)
  const debtLedgerId = Number(row.debt_ledger_id ?? 0)
  const orderAmountCents = row.order_amount_cents == null ? null : Number(row.order_amount_cents)
  const settlementDepositId = Number(row.settlement_deposit_id ?? 0)
  return {
    id: Number(row.id),
    syncKey: String(row.sync_key ?? ''),
    version: Math.max(1, Number(row.version ?? 1)),
    sortOrder: Math.max(0, Number(row.sort_order ?? 0)),
    date: String(row.date ?? ''),
    direction: String(row.direction ?? 'EXPENSE') === 'INCOME' ? 'INCOME' : 'EXPENSE',
    entryType: normalizeAccountEntryType(row.entry_type),
    subject: String(row.subject ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    depositId: Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    debtLedgerId: Number.isFinite(debtLedgerId) && debtLedgerId > 0 ? debtLedgerId : null,
    orderAmount: orderAmountCents != null && Number.isSafeInteger(orderAmountCents) && orderAmountCents > 0
      ? centsToMoney(orderAmountCents)
      : null,
    settlementDepositId: Number.isFinite(settlementDepositId) && settlementDepositId > 0 ? settlementDepositId : null,
    depositDeduction: centsToMoney(Number(row.deposit_deduction_cents ?? 0)),
    writeOffAmount: centsToMoney(Number(row.write_off_amount_cents ?? 0)),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToDepositRecord(row: Record<string, unknown>) {
  const status = normalizeDepositStatus(row.status)
  const updatedAt = String(row.updated_at ?? '')
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    orderNo: String(row.order_no ?? ''),
    depositAmount: centsToMoney(Number(row.deposit_amount_cents ?? 0)),
    paymentMethod: String(row.payment_method ?? ''),
    address: String(row.address ?? ''),
    contact: String(row.contact ?? ''),
    contactPhone: String(row.contact_phone ?? ''),
    remark: String(row.remark ?? ''),
    status,
    origin: String(row.origin ?? 'MANUAL') === 'ACCOUNT_ENTRY' ? 'ACCOUNT_ENTRY' : 'MANUAL',
    version: Math.max(1, Number(row.version ?? 1)),
    createdAt: String(row.created_at ?? ''),
    updatedAt,
    statusChangedAt: status === 'PENDING_DEDUCTION' ? '' : updatedAt,
  }
}

function attachDepositStatusChangeReasons<T extends { id: number, status: DepositStatus }>(
  db: AppDatabase,
  records: T[],
) {
  const targets = new Map(records
    .filter(record => record.status !== 'PENDING_DEDUCTION')
    .map(record => [record.id, record.status] as const))
  const reasons = new Map<number, string>()
  if (targets.size > 0) {
    const rows = db.prepare(`
      SELECT details_json
      FROM api_request_events
      WHERE outcome = 'SUCCESS'
        AND details_json LIKE '%"entity":"deposit"%'
        AND details_json LIKE '%"action":"STATUS_CHANGE"%'
      ORDER BY id DESC
    `).all() as Array<{ details_json?: string }>
    for (const row of rows) {
      const details = parseJsonObject(row.details_json)
      const entityId = Math.trunc(Number(details.entityId))
      const targetStatus = targets.get(entityId)
      if (!targetStatus || reasons.has(entityId)) continue
      if (normalizeDepositStatus(details.afterStatus) !== targetStatus) continue
      const reason = String(details.reason ?? '').trim()
      if (reason) reasons.set(entityId, reason)
      if (reasons.size === targets.size) break
    }
  }
  return records.map(record => ({
    ...record,
    statusChangeReason: record.status === 'PENDING_DEDUCTION' ? '' : (reasons.get(record.id) ?? ''),
  }))
}

function getTodoTask(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT * FROM todo_tasks
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('待办任务不存在')
  return rowToTodoTask(row)
}

function rowToTodoTask(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    status: normalizeTodoStatus(row.status),
    priority: normalizeTodoPriority(row.priority),
    assignee: String(row.assignee ?? ''),
    dueDate: row.due_date == null || row.due_date === '' ? null : String(row.due_date),
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    completedAt: row.completed_at == null || row.completed_at === '' ? null : String(row.completed_at),
  }
}

function getDebtCustomer(db: AppDatabase, id: number) {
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
      ) AS debt_since
    FROM debt_customers c
    WHERE c.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('客户不存在')
  return rowToDebtCustomer(row)
}

function getDebtLedger(db: AppDatabase, id: number) {
  const row = db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE id = ?`).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('账本不存在')
  return rowToDebtLedger(row)
}

function getAttendanceEmployee(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('员工不存在')
  return rowToAttendanceEmployee(row)
}

function getAttendanceRecord(db: AppDatabase, employeeId: number, date: string) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_records
    WHERE employee_id = ? AND date = ?
  `).get(employeeId, date) as Record<string, unknown> | undefined
  if (!row) throw new Error('考勤记录不存在')
  return rowToAttendanceRecord(row)
}

function getAttendanceSalaryConfig(db: AppDatabase, employeeId: number, month: string) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_salary_configs
    WHERE employee_id = ? AND month = ?
  `).get(employeeId, month) as Record<string, unknown> | undefined
  if (!row) throw new Error('工资配置不存在')
  return rowToAttendanceSalaryConfig(row)
}

function rowToAttendanceEmployee(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeNo: String(row.employee_no ?? ''),
    name: String(row.name ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToAttendanceRecord(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id ?? 0),
    date: String(row.date ?? ''),
    status: normalizeAttendanceStatus(row.status),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToAttendanceSalaryConfig(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id ?? 0),
    month: String(row.month ?? ''),
    monthlySalary: Number(row.monthly_salary ?? 0),
    entitledRestDays: Number(row.entitled_rest_days ?? 0),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToDebtCustomer(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    type: String(row.type ?? 'INDIVIDUAL'),
    name: String(row.name ?? ''),
    phone: String(row.phone ?? ''),
    remark: String(row.remark ?? ''),
    status: String(row.status ?? 'ACTIVE'),
    activeLedgers: Number(row.active_ledgers ?? 0),
    totalDebt: centsToMoney(Number(row.total_debt_cents ?? 0)),
    createdAt: String(row.created_at ?? ''),
    debtSince: row.debt_since == null ? undefined : String(row.debt_since),
  }
}

function rowToDebtLedger(row: Record<string, unknown>) {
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

function rowToDebtTx(row: Record<string, unknown>) {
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
    sourceType: row.source_type == null ? undefined : String(row.source_type),
    sourceKey: row.source_key == null ? undefined : String(row.source_key),
    remark: row.remark ? String(row.remark) : undefined,
    balance: centsToMoney(Number(row.balance_cents ?? 0)),
    createdAt: row.created_at == null ? undefined : String(row.created_at),
  }
}

function recomputeDebtLedger(db: AppDatabase, ledgerId: number) {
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

function normalizeAttendanceEmployeeInput(data: AttendanceEmployeeInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw new Error('员工姓名不能为空')
  return {
    employeeNo: String(data.employeeNo ?? '').trim(),
    name,
  }
}

function normalizeAttendanceRecordInput(data: AttendanceRecordInput) {
  const employeeId = readPositiveNumber(data.employeeId) ?? 0
  const date = normalizeIsoDate(data.date)
  if (!employeeId) throw new Error('员工不能为空')
  return {
    employeeId,
    date,
    status: normalizeAttendanceStatus(data.status),
  }
}

function normalizeAttendanceSalaryConfigInput(data: AttendanceSalaryConfigInput) {
  const employeeId = readPositiveNumber(data.employeeId) ?? 0
  const month = normalizeAttendanceMonth(data.month)
  const monthlySalary = Math.round(readNumber(data.monthlySalary) * 100) / 100
  const entitledRestDays = Math.round(readNumber(data.entitledRestDays) * 2) / 2
  if (!employeeId) throw new Error('员工不能为空')
  if (monthlySalary < 0) throw new Error('月工资不能小于 0')
  if (entitledRestDays < 0 || entitledRestDays > 31) throw new Error('应休天数必须在 0 到 31 天之间')
  return { employeeId, month, monthlySalary, entitledRestDays }
}

function requireAttendanceSalaryPassword(db: AppDatabase, password: unknown) {
  const stored = getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (!stored) throw new Error('请先设置工资访问密码')
  if (!verifyPassword(String(password ?? ''), stored)) throw new Error('工资访问密码错误')
}

/** 系统安全码有没有设过。UI 拿它决定是提示「请先去设置」还是直接要求输入。 */
export function isSecurityCodeSet(db: AppDatabase) {
  return !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
}

/**
 * 校验系统安全码。**和「清空日志 / 工资管理」用的是同一个口令**——
 * 系统里只该有一个安全码，再引入第二套只会让人记不住哪个是哪个。
 * 这里的报错文案按「安全码」写，不沿用工资那套措辞。
 */
function requireSecurityCode(db: AppDatabase, code: unknown) {
  const stored = getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (!stored) throw createValidationError('尚未设置系统安全码，请先到「设置 → 系统安全码管理」设置')
  if (!verifyPassword(String(code ?? ''), stored)) throw createValidationError('系统安全码不正确')
}

function normalizeAttendanceStatus(value: unknown): AttendanceStatus {
  const text = String(value ?? '').trim()
  if (text === 'HALF') return 'HALF'
  if (text === 'REST') return 'REST'
  return 'FULL'
}

function normalizeAttendanceMonth(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 7)
}

function previousAttendanceMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  if (monthNumber === 1) return `${year - 1}-12`
  return `${year}-${String(monthNumber - 1).padStart(2, '0')}`
}

function normalizeDebtCustomerInput(data: DebtCustomerInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw new Error('客户名称不能为空')
  return {
    type: String(data.type ?? 'INDIVIDUAL').trim() || 'INDIVIDUAL',
    name,
    phone: String(data.phone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeDebtLedgerInput(data: DebtLedgerInput) {
  const customerId = readPositiveNumber(data.customerId) ?? 0
  const address = String(data.address ?? '').trim()
  if (!customerId) throw new Error('客户不能为空')
  if (!address) throw new Error('账本地址不能为空')
  return {
    customerId,
    address,
    recipient: String(data.recipient ?? '').trim(),
    recipientPhone: String(data.recipientPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeDebtTransactionInput(data: DebtTransactionInput) {
  const ledgerId = readPositiveNumber(data.ledgerId) ?? 0
  const type = String(data.type ?? 'DEBT').trim() || 'DEBT'
  const date = String(data.date ?? '').trim()
  if (!ledgerId) throw new Error('账本不能为空')
  if (!date) throw new Error('流水日期不能为空')
  if (type !== 'DEBT' && type !== 'PAYMENT') throw new Error('流水类型无效')
  const amountCents = moneyToCents(data.amount)
  if (type === 'PAYMENT' && amountCents <= 0) throw createValidationError('收款金额必须大于 0')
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
    orderNo: readNullableString(data.orderNo),
    method: readNullableString(data.method),
    depositOrderNo: type === 'PAYMENT' ? readNullableString(data.depositOrderNo) : null,
    depositId,
    expectedDepositVersion,
    sourceType,
    sourceKey,
    remark: String(data.remark ?? '').trim(),
  }
}

function preservedLegacySettlement(previous: Record<string, unknown>, row: NormalizedAccountEntry) {
  const hasHistoricalSettlement = previous.order_amount_cents != null
    || previous.settlement_deposit_id != null
    || Number(previous.deposit_deduction_cents ?? 0) !== 0
    || Number(previous.write_off_amount_cents ?? 0) !== 0
  const rowHasSettlement = row.orderAmountCents > 0
    || row.settlementDepositId != null
    || row.depositDeductionCents !== 0
    || row.writeOffAmountCents !== 0
  if (!hasHistoricalSettlement || rowHasSettlement) {
    return {
      orderAmountCents: row.orderAmountCents,
      settlementDepositId: row.settlementDepositId,
      depositDeductionCents: row.depositDeductionCents,
      writeOffAmountCents: row.writeOffAmountCents,
    }
  }
  return {
    orderAmountCents: Number(previous.order_amount_cents ?? 0),
    settlementDepositId: Number(previous.settlement_deposit_id ?? 0) || null,
    depositDeductionCents: Number(previous.deposit_deduction_cents ?? 0),
    writeOffAmountCents: Number(previous.write_off_amount_cents ?? 0),
  }
}

function assertAccountPaymentReminderSource(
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

function normalizeDepositRecordInput(data: DepositRecordInput) {
  const date = requireIsoDate(data.date, '定金日期')
  const orderNo = String(data.orderNo ?? '').trim()
  if (!orderNo) throw createValidationError('订单号不能为空')
  const depositAmountCents = moneyToCents(data.depositAmount)
  return {
    date,
    orderNo,
    depositAmount: centsToMoney(depositAmountCents),
    depositAmountCents,
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    address: String(data.address ?? '').trim(),
    contact: String(data.contact ?? '').trim(),
    contactPhone: String(data.contactPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    status: normalizeDepositStatus(data.status),
    statusChangeReason: String(data.statusChangeReason ?? '').trim(),
  }
}

function normalizeTodoTaskInput(data: TodoTaskInput, requireTitle: boolean) {
  const title = String(data.title ?? '').trim()
  if (requireTitle && !title) throw new Error('任务标题不能为空')
  return {
    title,
    description: String(data.description ?? '').trim(),
    status: normalizeTodoStatus(data.status),
    priority: normalizeTodoPriority(data.priority),
    assignee: String(data.assignee ?? '').trim(),
    dueDate: normalizeOptionalIsoDate(data.dueDate),
    sortOrder: data.sortOrder === undefined ? undefined : Math.max(0, Math.trunc(readNumber(data.sortOrder))),
  }
}

function normalizeTodoStatus(value: unknown): TodoStatus {
  const text = String(value ?? '').trim()
  if (text === 'IN_PROGRESS') return 'IN_PROGRESS'
  if (text === 'DONE') return 'DONE'
  return 'TODO'
}

function normalizeOptionalTodoStatus(value: unknown): TodoStatus | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoStatus(text)
}

function normalizeTodoPriority(value: unknown): TodoPriority {
  const text = String(value ?? '').trim()
  if (text === 'HIGH') return 'HIGH'
  if (text === 'LOW') return 'LOW'
  return 'MEDIUM'
}

function normalizeOptionalTodoPriority(value: unknown): TodoPriority | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoPriority(text)
}

function nextTodoSortOrder(db: AppDatabase, status: TodoStatus) {
  const row = db.prepare(`
    SELECT COALESCE(MAX(sort_order), 0) AS max_sort
    FROM todo_tasks
    WHERE status = ? AND COALESCE(deleted_at, '') = ''
  `).get(status) as { max_sort?: number } | undefined
  return Number(row?.max_sort ?? 0) + 1000
}

function normalizeDepositStatus(status: unknown): DepositStatus {
  const value = String(status ?? '').trim()
  if (value === 'DEDUCTED') return 'DEDUCTED'
  if (value === 'REFUNDED') return 'REFUNDED'
  return 'PENDING_DEDUCTION'
}

function normalizeOptionalDepositStatus(status: unknown): DepositStatus | '' {
  const value = String(status ?? '').trim()
  if (!value) return ''
  return normalizeDepositStatus(value)
}

function isSalesOrderNo(orderNo: unknown) {
  const value = String(orderNo ?? '').trim()
  return !!value && !value.startsWith('[')
}

function assertUniqueDebtOrderNo(db: AppDatabase, orderNo: unknown, excludeTxId?: number | string) {
  const value = String(orderNo ?? '').trim()
  if (debtOrderNoExists(db, value, excludeTxId)) {
    throw new Error(`销售单号 ${value} 已经录入过，不能重复记欠款`)
  }
}

function normalizePurchaseInput(data: PurchaseInput, requireDate: boolean) {
  const date = String(data.date ?? '').trim()
  const code = String(data.code ?? '').trim()
  if (requireDate && !date) throw new Error('进货日期不能为空')
  if (!code) throw new Error('商品编号不能为空')
  return {
    date,
    goodsId: readPositiveNumber(data.goodsId) ?? 0,
    code,
    spec: String(data.spec ?? '').trim(),
    // 色号是选填的：很多货没有色号，留空是常态，不做任何校验
    colorCode: String(data.colorCode ?? '').trim(),
    unit: String(data.unit ?? '').trim(),
    qty: readNumber(data.qty),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    supplierName: String(data.supplierName ?? '').trim(),
    price: readNumber(data.price),
    stockStatus: readOptionalStatus(data.stockStatus) ?? 0,
    payStatus: readOptionalStatus(data.payStatus) ?? 0,
    payAmount: readNullableNumber(data.payAmount),
    payDate: readNullableString(data.payDate),
    payMethod: readNullableString(data.payMethod),
    address: String(data.address ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 10)
}

function normalizeOptionalIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (!text) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
}

function normalizeAccountEntryInput(data: AccountEntryInput, date: string) {
  const amountCents = moneyToCents(data.amount)
  const cleanAmount = centsToMoney(amountCents)
  const depositId = Number(data.depositId ?? 0)
  const debtLedgerId = Number(data.debtLedgerId ?? 0)
  const orderAmountCents = moneyToCents(data.orderAmount)
  const settlementDepositId = Number(data.settlementDepositId ?? 0)
  const depositDeductionCents = moneyToCents(data.depositDeduction)
  const writeOffAmountCents = moneyToCents(data.writeOffAmount)
  const entryType = normalizeAccountEntryType(data.entryType)
  if (depositDeductionCents < 0 || writeOffAmountCents < 0) {
    throw createValidationError('抵扣和抹零金额不能为负数')
  }
  if (
    orderAmountCents > 0
    || settlementDepositId > 0
    || depositDeductionCents !== 0
    || writeOffAmountCents !== 0
  ) {
    throw createValidationError('资金流水已不支持结算，请在地址账本中操作付款和定金抵扣')
  }
  if (entryType !== '定金' && Number.isFinite(depositId) && depositId > 0) {
    throw createValidationError('非定金流水不能携带来源定金 ID')
  }
  const rawSyncKey = String(data.syncKey ?? '').trim()
  const syncKey = rawSyncKey
  if (syncKey.length > 128) throw createValidationError('流水同步标识无效')
  const linkedDeposit = data.linkedDeposit && typeof data.linkedDeposit === 'object' && !Array.isArray(data.linkedDeposit)
    ? data.linkedDeposit as LinkedDepositInput
    : null
  return {
    syncKey,
    sortOrder: Number.isSafeInteger(Number(data.sortOrder)) && Number(data.sortOrder) >= 0
      ? Number(data.sortOrder)
      : 0,
    date,
    direction: cleanAmount >= 0 ? 'INCOME' : 'EXPENSE',
    entryType,
    subject: String(data.subject ?? '').trim(),
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    depositId: entryType === '定金' && Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    debtLedgerId: entryType === '欠款入账' && Number.isFinite(debtLedgerId) && debtLedgerId > 0 ? debtLedgerId : null,
    orderAmount: null,
    orderAmountCents: 0,
    settlementDepositId: null,
    depositDeduction: 0,
    depositDeductionCents: 0,
    writeOffAmount: 0,
    writeOffAmountCents: 0,
    amount: cleanAmount,
    amountCents,
    remark: String(data.remark ?? '').trim(),
    linkedDeposit,
  }
}

function normalizeAccountEntryType(value: unknown) {
  const text = String(value ?? '').trim()
  if (text === '定金') return '定金'
  if (text === '单据号') return '销售单'
  return ['费用', '销售单', '欠款入账', '其他'].includes(text) ? text : '费用'
}

function writePurchaseUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const money = (value: unknown) => value == null ? '' : `¥${Number(value).toFixed(2)}`
  const plain = (value: unknown) => value == null ? '' : String(value)
  const stockLabels = ['未入库', '已入库', '已打单']
  const payLabels = ['未付款', '已付款']
  const changeDefs = [
    { label: '进货日期', before: before.date, after: after.date },
    { label: '商品编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '色号', before: before.color_code, after: after.color_code },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '数量', before: plain(before.qty), after: plain(after.qty) },
    { label: '供货商', before: before.supplier_name, after: after.supplier_name },
    { label: '单价', before: money(before.price), after: money(after.price) },
    { label: '小计', before: money(before.subtotal), after: money(after.subtotal) },
    { label: '入库状态', before: stockLabels[Number(before.stock_status)] ?? before.stock_status, after: stockLabels[Number(after.stock_status)] ?? after.stock_status },
    { label: '付款状态', before: payLabels[Number(before.pay_status)] ?? before.pay_status, after: payLabels[Number(after.pay_status)] ?? after.pay_status },
    { label: '付款金额', before: money(before.pay_amount), after: money(after.pay_amount) },
    { label: '付款日期', before: before.pay_date, after: after.pay_date },
    { label: '付款方式', before: before.pay_method ?? '', after: after.pay_method ?? '' },
    { label: '客户地址', before: before.address, after: after.address },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)
  const tag = `<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}`
  writeLog(
    db,
    changes.length > 0
      ? `更新进货记录：${tag}；${changes.join('；')}`
      : `更新进货记录：${tag}；字段值未变化`,
    'purchase',
  )
}

function writeGoodsUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const changeDefs = [
    { label: '编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '供应商', before: before.supplier_name ?? '', after: after.supplier_name ?? '' },
    { label: '单价', before: Number(before.price ?? 0).toFixed(2), after: Number(after.price ?? 0).toFixed(2) },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)

  if (changes.length === 0) return
  writeLog(
    db,
    `更新商品：<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}；${changes.join('；')}`,
    'goods',
  )
}

function readPositiveNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function readPositiveInteger(value: unknown) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

function requirePositiveVersion(value: unknown, label = '版本号') {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw createValidationError(`${label}不能为空`)
  }
  return number
}

function requireAccountEntryVersion(value: unknown, allowCreate = true) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw createValidationError('expectedVersion 不能为空')
  }
  const version = Number(value)
  const minimum = allowCreate ? 0 : 1
  if (!Number.isSafeInteger(version) || version < minimum) {
    throw createValidationError('expectedVersion 无效')
  }
  return version
}

function requireAccountSyncKey(value: unknown) {
  const syncKey = String(value ?? '').trim()
  if (!syncKey || syncKey.length > 128) throw createValidationError('流水同步标识无效')
  return syncKey
}

function requireRevision(value: unknown) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw createValidationError('expectedDayRevision 不能为空')
  }
  const revision = Number(value)
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw createValidationError('expectedDayRevision 无效')
  }
  return revision
}

function requireCommandId(value: unknown) {
  const commandId = String(value ?? '').trim()
  if (commandId.length < 8 || commandId.length > 128) {
    throw createValidationError('commandId 无效')
  }
  return commandId
}

function requireDatabaseGeneration(value: unknown) {
  const generation = String(value ?? '').trim()
  if (generation.length < 8 || generation.length > 128) {
    throw createValidationError('expectedDatabaseGeneration 无效')
  }
  return generation
}

function requireIsoDate(value: unknown, label = '日期') {
  const text = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw createValidationError(`${label}格式无效`)
  return text
}

function moneyToCents(value: unknown) {
  try {
    return parseMoneyToCents(value)
  } catch (error) {
    throw createValidationError(error instanceof Error ? error.message : '金额格式无效')
  }
}

function centsToMoney(cents: number) {
  return centsToMoneyValue(cents)
}

function readNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function readOptionalStatus(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

function readNullableNumber(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return readNumber(value)
}

function readNullableString(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return String(value).trim()
}

function getSetting(db: AppDatabase, key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value?: string } | undefined
  return row?.value ?? ''
}

function hasPaymentInitialBalances(db: AppDatabase) {
  return getSetting(db, 'payment_initial_balances') !== ''
}

function setSetting(db: AppDatabase, key: string, value: string) {
  db.prepare(`
    INSERT INTO app_settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

function safeParseJson(value: string) {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 120_000, 32, 'sha256').toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const candidate = hashPassword(password, salt).split(':')[1]
  if (hash.length !== candidate.length) return false
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'))
}

function writeLog(db: AppDatabase, content: string, category = 'other', operatorName?: string) {
  // Entire body is wrapped in try/catch so logging failures NEVER
  // propagate up and roll back a parent business transaction.
  try {
    const resolvedOperator = resolveOperatorName(category, operatorName)
    try {
      db.prepare('INSERT INTO operation_logs (datetime, content, category, operator_name) VALUES (?, ?, ?, ?)')
        .run(nowLocal(), content, category, resolvedOperator)
    } catch {
      db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
        .run(nowLocal(), content, category)
    }
  } catch {
    // Silently swallow — never let log writing crash business operations
  }
}

function nowLocal() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function escapeHtml(input: string) {
  return input.replace(/[&<>"']/g, char => {
    switch (char) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      case "'": return '&#39;'
      default: return char
    }
  })
}

export function ensureDefaultOrganization(db: AppDatabase, customName?: string): Organization {
  const name = (typeof customName === 'string' && customName.trim()) ? customName.trim() : '默认组织'
  const now = nowLocal()
  let row = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE name = ?').get(name) as any
  if (row) {
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      isActive: Boolean(row.isActive),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }
  const result = db.prepare(`
    INSERT INTO organizations (name, code, is_active, created_at, updated_at)
    VALUES (?, 'DEFAULT', 1, ?, ?)
  `).run(name, now, now)

  return {
    id: Number(result.lastInsertRowid),
    name,
    code: 'DEFAULT',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }
}

export function getOrganizations(db: AppDatabase): Organization[] {
  const rows = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations ORDER BY id ASC').all() as any[]
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    code: r.code,
    isActive: Boolean(r.isActive),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }))
}

export function createOrganization(db: AppDatabase, input: { name?: unknown; code?: unknown }): Organization {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const code = typeof input.code === 'string' ? input.code.trim() : ''
  if (!name) throw new Error('组织名称不能为空')

  const existing = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE LOWER(name) = LOWER(?)').get(name) as any
  if (existing) {
    return {
      id: existing.id,
      name: existing.name,
      code: existing.code,
      isActive: Boolean(existing.isActive),
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    }
  }

  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO organizations (name, code, is_active, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
  `).run(name, code || 'ORG', now, now)

  return {
    id: Number(result.lastInsertRowid),
    name,
    code: code || 'ORG',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }
}

export function updateOrganization(db: AppDatabase, id: unknown, input: { name?: unknown; code?: unknown }): Organization {
  const orgId = Number(id)
  if (!orgId) throw new Error('无效的组织 ID')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw new Error('组织名称不能为空')
  const existing = db.prepare('SELECT id FROM organizations WHERE LOWER(name) = LOWER(?) AND id != ?').get(name, orgId)
  if (existing) throw new Error('已存在同名组织')
  const now = nowLocal()
  db.prepare('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?').run(name, now, orgId)
  const row = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE id = ?').get(orgId) as any
  if (!row) throw new Error('组织不存在')
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function deleteOrganization(db: AppDatabase, id: unknown): { success: boolean } {
  const orgId = Number(id)
  if (!orgId) throw new Error('无效的组织 ID')
  const userCountRow = db.prepare('SELECT COUNT(*) as count FROM users WHERE organization_id = ?').get(orgId) as { count: number }
  if (userCountRow && userCountRow.count > 0) {
    throw new Error(`该组织下仍有 ${userCountRow.count} 名用户，无法删除`)
  }
  const totalOrgs = db.prepare('SELECT COUNT(*) as count FROM organizations').get() as { count: number }
  if (totalOrgs && totalOrgs.count <= 1) {
    throw new Error('系统至少需要保留一个组织')
  }
  db.prepare('DELETE FROM organizations WHERE id = ?').run(orgId)
  return { success: true }
}

export function countUsers(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number }
  return row?.count ?? 0
}

function mapUserRow(row: any): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatar: row.avatar || '',
    organizationId: row.organizationId,
    organizationName: row.organizationName || '默认组织',
    isActive: Boolean(row.isActive),
    isSystemAdmin: Boolean(row.isSystemAdmin),
    lastLoginAt: row.lastLoginAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function getUsers(db: AppDatabase): User[] {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    ORDER BY u.id ASC
  `).all()
  return rows.map(mapUserRow)
}

export function getUserById(db: AppDatabase, id: number): User | null {
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE u.id = ?
  `).get(id)
  return row ? mapUserRow(row) : null
}

export function getUserByUsername(db: AppDatabase, username: string): (User & { passwordHash: string }) | null {
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, u.password_hash as passwordHash,
           u.organization_id as organizationId, o.name as organizationName, u.is_active as isActive,
           u.is_system_admin as isSystemAdmin, u.last_login_at as lastLoginAt, u.created_at as createdAt,
           u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE LOWER(u.username) = LOWER(?)
  `).get(username) as any
  if (!row) return null
  return {
    ...mapUserRow(row),
    passwordHash: row.passwordHash,
  }
}

export function setupInitialAdmin(
  db: AppDatabase,
  input: AuthSetupInput,
  passwordHash: string,
): User {
  const totalUsers = countUsers(db)
  if (totalUsers > 0) {
    const err = new Error('系统已有用户，不能进行重复初始化')
    ;(err as any).statusCode = 409
    ;(err as any).errorCode = 'SETUP_NOT_ALLOWED'
    throw err
  }

  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  const orgName = typeof input.organizationName === 'string' ? input.organizationName.trim() : ''

  if (!username) throw new Error('用户名不能为空')
  if (!displayName) throw new Error('显示名称不能为空')

  const now = nowLocal()

  return db.transaction(() => {
    const org = ensureDefaultOrganization(db, orgName)
    const result = db.prepare(`
      INSERT INTO users (
        username, display_name, password_hash, organization_id, is_active, is_system_admin, last_login_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?)
    `).run(username, displayName, passwordHash, org.id, now, now, now)

    const userId = Number(result.lastInsertRowid)
    writeLog(db, `初始化系统管理员用户: ${username} (${displayName})`, 'auth')
    return getUserById(db, userId)!
  })()
}

export function createUser(
  db: AppDatabase,
  input: CreateUserInput,
  passwordHash: string,
): User {
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  const avatar = typeof input.avatar === 'string' ? input.avatar : ''
  const orgIdInput = Number(input.organizationId)
  const isSystemAdmin = input.isSystemAdmin === true || input.isSystemAdmin === 1 ? 1 : 0

  if (!username) throw new Error('用户名不能为空')
  if (!displayName) throw new Error('显示名称不能为空')

  const existing = getUserByUsername(db, username)
  if (existing) {
    const err = new Error('用户名已存在')
    ;(err as any).statusCode = 422
    ;(err as any).errorCode = 'VALIDATION_ERROR'
    throw err
  }

  const org = orgIdInput > 0 ? { id: orgIdInput } : ensureDefaultOrganization(db)
  const now = nowLocal()

  const result = db.prepare(`
    INSERT INTO users (
      username, display_name, avatar, password_hash, organization_id, is_active, is_system_admin, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).run(username, displayName, avatar, passwordHash, org.id, isSystemAdmin, now, now)

  const userId = Number(result.lastInsertRowid)
  writeLog(db, `创建新用户: ${username} (${displayName})`, 'auth')
  return getUserById(db, userId)!
}

export function updateUser(
  db: AppDatabase,
  id: number,
  input: UpdateUserInput,
): User {
  const user = getUserById(db, id)
  if (!user) throw new Error(`用户 ID ${id} 不存在`)

  const displayName = typeof input.displayName === 'string' && input.displayName.trim() ? input.displayName.trim() : user.displayName
  const avatar = typeof input.avatar === 'string' ? input.avatar : user.avatar || ''
  const orgId = Number(input.organizationId) > 0 ? Number(input.organizationId) : user.organizationId
  const isSystemAdmin = typeof input.isSystemAdmin === 'boolean' ? (input.isSystemAdmin ? 1 : 0) : (user.isSystemAdmin ? 1 : 0)

  if (user.isSystemAdmin && isSystemAdmin === 0) {
    const adminCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE is_system_admin = 1 AND is_active = 1 AND id <> ?').get(id) as { count: number }
    if (adminCount.count < 1) {
      throw new Error('无法取消管理员权限，至少需保留一个启用的系统管理员')
    }
  }

  const now = nowLocal()
  db.prepare(`
    UPDATE users
    SET display_name = ?, avatar = ?, organization_id = ?, is_system_admin = ?, updated_at = ?
    WHERE id = ?
  `).run(displayName, avatar, orgId, isSystemAdmin, now, id)

  writeLog(db, `更新用户信息: ID ${id} (${displayName})`, 'auth')
  return getUserById(db, id)!
}

export function setUserStatus(
  db: AppDatabase,
  targetUserId: number,
  isActive: boolean,
  operatorUserId: number,
): User {
  const targetUser = getUserById(db, targetUserId)
  if (!targetUser) throw new Error(`用户 ID ${targetUserId} 不存在`)

  if (!isActive) {
    if (targetUserId === operatorUserId) {
      throw new Error('不能禁用自己')
    }
    if (targetUser.isSystemAdmin) {
      const activeAdminCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE is_system_admin = 1 AND is_active = 1 AND id <> ?').get(targetUserId) as { count: number }
      if (activeAdminCount.count < 1) {
        throw new Error('不能禁用最后一个启用的系统管理员')
      }
    }
  }

  const now = nowLocal()
  const activeValue = isActive ? 1 : 0
  db.prepare(`
    UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?
  `).run(activeValue, now, targetUserId)

  if (!isActive) {
    revokeAllUserSessions(db, targetUserId)
  }

  writeLog(db, `${isActive ? '启用' : '禁用'}用户: ${targetUser.username} (ID ${targetUserId})`, 'auth')
  return getUserById(db, targetUserId)!
}

export function setUserPassword(
  db: AppDatabase,
  userId: number,
  passwordHash: string,
): void {
  const user = getUserById(db, userId)
  if (!user) throw new Error(`用户 ID ${userId} 不存在`)

  const now = nowLocal()
  db.prepare(`
    UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?
  `).run(passwordHash, now, userId)

  revokeAllUserSessions(db, userId)
  writeLog(db, `重置/修改用户密码: ${user.username} (ID ${userId})`, 'auth')
}

export function updateUserLastLogin(db: AppDatabase, userId: number): void {
  const now = nowLocal()
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, userId)
}

export function createUserSession(
  db: AppDatabase,
  userId: number,
  tokenHash: string,
  expiresAt: string,
  userAgent = '',
  clientAddress = '',
): UserSession {
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO user_sessions (
      user_id, token_hash, expires_at, created_at, last_seen_at, revoked_at, user_agent, client_address
    ) VALUES (?, ?, ?, ?, ?, '', ?, ?)
  `).run(userId, tokenHash, expiresAt, now, now, userAgent, clientAddress)

  return {
    id: Number(result.lastInsertRowid),
    userId,
    tokenHash,
    expiresAt,
    createdAt: now,
    lastSeenAt: now,
    revokedAt: '',
    userAgent,
    clientAddress,
  }
}

export function findValidSessionByTokenHash(
  db: AppDatabase,
  tokenHash: string,
): (UserSession & { user: User }) | null {
  const nowIso = new Date().toISOString()
  const row = db.prepare(`
    SELECT s.id as sessionId, s.user_id as userId, s.token_hash as tokenHash, s.expires_at as expiresAt,
           s.created_at as sessionCreatedAt, s.last_seen_at as lastSeenAt, s.revoked_at as revokedAt,
           s.user_agent as userAgent, s.client_address as clientAddress,
           u.id as id, u.username as username, u.display_name as displayName, u.avatar as avatar, u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE s.token_hash = ? AND s.revoked_at = '' AND s.expires_at > ? AND u.is_active = 1
  `).get(tokenHash, nowIso) as any

  if (!row) return null

  const session: UserSession = {
    id: row.sessionId,
    userId: row.userId,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    createdAt: row.sessionCreatedAt,
    lastSeenAt: row.lastSeenAt,
    revokedAt: row.revokedAt,
    userAgent: row.userAgent,
    clientAddress: row.clientAddress,
  }

  const user = mapUserRow(row)

  return { ...session, user }
}

export function touchUserSession(db: AppDatabase, sessionId: number): void {
  const now = nowLocal()
  db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(now, sessionId)
}

export function revokeSession(db: AppDatabase, tokenHash: string): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at = ''").run(now, tokenHash)
}

export function revokeAllUserSessions(db: AppDatabase, userId: number): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at = ''").run(now, userId)
}

export function revokeOtherUserSessions(db: AppDatabase, userId: number, currentTokenHash: string): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND token_hash <> ? AND revoked_at = ''").run(now, userId, currentTokenHash)
}

