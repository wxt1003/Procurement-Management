/**
 * 数据库维护：重建（清表回到初始状态）与备份（手动 / 自动、gzip、按模式分别保留份数）。
 *
 * 手动备份与自动备份各自独立计数清理——手动备份是人主动留的，不该被自动备份挤掉。
 * 迁移备份（procurement-migration-*）不归这套规则管，不会被清。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { pipeline } from 'node:stream'
import {
  type AppDatabase,
  getSetting,
  nowLocal,
  rotateDatabaseGeneration,
  setSetting,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'
import {
  getLatestDataChangeSequence,
} from './observability'
import {
  hashPassword,
  verifySecretWithLimit,
} from './security'
import {
  seedDefaultLookupData,
} from './seed'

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

export function getDatabaseRebuildStatus(db: AppDatabase) {
  return { passwordSet: !!getSetting(db, 'database_rebuild_password') }
}

export function setDatabaseRebuildPassword(db: AppDatabase, password: unknown) {
  const clean = String(password ?? '')
  if (getSetting(db, 'database_rebuild_password')) throw createValidationError('数据库重建密码已设置')
  if (clean.length < 6) throw createValidationError('密码至少需要 6 位')
  setSetting(db, 'database_rebuild_password', hashPassword(clean))
  writeLog(db, '首次设置数据库重建密码', 'system')
}

/**
 * 重建时保留的表：系统设置（含各种口令、备份目录、单据打印等配置）、门店仓库、lk361 销售汇总、
 * 账号四张表（单店合一库 / 测试库里和业务表在同一个文件）、请求与同步的观测记录。
 * 以 legacy_ 开头的是多门店改造时留底的老账号表，也不动。
 *
 * **其余所有表一律清空。** 以前是手写的 20 张表清单，进销存模块上线后没跟着更新，
 * 漏了销售、库存、采购单、报价等 20 多张表：有报价单时 quote_items 外键挡住
 * DELETE FROM goods，整个重建失败；没有报价单时又会留下引用已删商品的库存和销售单。
 * 改成从 sqlite_master 动态取，以后加表不用再记得来改这里。
 */
export const REBUILD_KEEP_TABLES = new Set([
  'app_settings',
  'warehouses',
  'users',
  'user_sessions',
  'user_permissions',
  'organizations',
  'api_request_events',
  'api_client_observations',
  'data_change_events',
  // lk361 旧系统的销售汇总：是历史参考数据，不是新系统的业务单据，重建不清
  'lk361_sales_daily',
  'lk361_sales_goods_month',
  'lk361_sales_goods_day',
])

export function listRebuildTables(db: AppDatabase) {
  return (db.prepare(`
    SELECT name FROM main.sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'legacy_%'
    ORDER BY name
  `).all() as Array<{ name: string }>)
    .map(row => row.name)
    .filter(name => !REBUILD_KEEP_TABLES.has(name))
}

export function rebuildDatabase(db: AppDatabase, password: unknown) {
  const rebuildTx = db.transaction((rawPassword: unknown) => {
    const stored = getSetting(db, 'database_rebuild_password')
    if (!stored) throw createValidationError('请先设置数据库重建密码')
    if (!verifySecretWithLimit('database-rebuild', String(rawPassword ?? ''), stored)) throw createValidationError('密码错误，不能重建数据库')

    // 外键检查推迟到提交时：表之间互相引用，按什么顺序删都会有中间态违反约束，
    // 全部删完之后引用关系是空的，提交时检查自然通过
    db.pragma('defer_foreign_keys = ON')
    const tables = listRebuildTables(db)
    for (const table of tables) db.prepare(`DELETE FROM main."${table.replace(/"/g, '""')}"`).run()
    const placeholders = tables.map(() => '?').join(', ')
    if (tables.length > 0) {
      db.prepare(`DELETE FROM main.sqlite_sequence WHERE name IN (${placeholders})`).run(...tables)
    }
    rotateDatabaseGeneration(db)
    seedDefaultLookupData(db, true)
    writeLog(db, '数据库已重建', 'system')
  })
  rebuildTx(password)
  return true
}

export const BACKUP_CUSTOM_DIR_SETTING = 'backup_custom_dir'
export const BACKUP_KEEP_SETTING = 'backup_keep'
export const BACKUP_LAST_AUTO_SETTING = 'backup_last_auto'
export const DEFAULT_BACKUP_KEEP = 10
export const MIN_BACKUP_KEEP = 1
export const MAX_BACKUP_KEEP = 100

/** 自动与手动备份都收在这里；迁移备份（procurement-migration-*）不归这套规则管，不会被清 */
export const BACKUP_FILE_PATTERN = /^procurement-backup-(auto|manual)-(.+?)\.db(\.gz)?$/

export function defaultBackupDir(dbPath: string) {
  return path.join(path.dirname(dbPath), 'backups')
}

export function normalizeBackupKeep(raw: unknown) {
  const value = Math.trunc(Number(raw))
  if (!Number.isFinite(value)) return DEFAULT_BACKUP_KEEP
  return Math.min(MAX_BACKUP_KEEP, Math.max(MIN_BACKUP_KEEP, value))
}

export function listBackupFiles(dir: string, mode?: 'manual' | 'auto') {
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
export function pruneBackups(dir: string, mode: 'manual' | 'auto', keep: number) {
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

export function gzipFile(sourcePath: string, targetPath: string) {
  return new Promise<void>((resolve, reject) => {
    pipeline(
      fs.createReadStream(sourcePath),
      zlib.createGzip({ level: 6 }),
      fs.createWriteStream(targetPath),
      error => (error ? reject(error) : resolve()),
    )
  })
}

export type LastAutoBackup = { date: string; sequence: number; path: string; createdAt: string }

export function readLastAutoBackup(db: AppDatabase): LastAutoBackup | null {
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
export function backupCreatedAtFromName(fileName: string) {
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
      if (!path.isAbsolute(dir)) throw createValidationError('备份目录必须是绝对路径')
      // 先建目录再试写：路径不存在或没有写权限要当场报出来，不能等到关软件时才失败
      try {
        fs.mkdirSync(dir, { recursive: true })
        const probePath = path.join(dir, '.backup-write-probe')
        fs.writeFileSync(probePath, '')
        fs.rmSync(probePath, { force: true })
      } catch (error) {
        throw createValidationError(`备份目录不可写：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    setSetting(db, BACKUP_CUSTOM_DIR_SETTING, dir)
  }

  if (input.keep !== undefined) {
    const keep = Math.trunc(Number(input.keep))
    if (!Number.isFinite(keep) || keep < MIN_BACKUP_KEEP || keep > MAX_BACKUP_KEEP) {
      throw createValidationError(`保留份数需在 ${MIN_BACKUP_KEEP}~${MAX_BACKUP_KEEP} 之间`)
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
export async function backupDatabase(
  db: AppDatabase,
  dbPath: string,
  mode: 'manual' | 'auto' = 'manual',
  /**
   * 多门店（2026-10-05）：备份目录和保留份数统一取主库的设置，其他门店备份到它下面的子目录。
   * 不传就用这个库自己的设置（单店 / 主库）。
   */
  target?: { dir: string; keep: number },
): Promise<DatabaseBackupResult> {
  if (!dbPath) throw new Error('数据库路径不存在，无法备份')

  const config = target ?? getDatabaseBackupConfig(db, dbPath)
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

/**
 * 账号库备份：库里没有 app_settings / 操作日志 / 同步序号，不做「当天已备且没变就跳过」，
 * 每次都备，按同样的文件名规则放在自己的子目录里、按份数清理。
 */
export async function backupPlainDatabase(db: AppDatabase, dir: string, mode: 'manual' | 'auto', keep: number) {
  fs.mkdirSync(dir, { recursive: true })
  const timestamp = nowLocal().replace(/[-:]/g, '').replace(' ', '-')
  const fileName = `procurement-backup-${mode}-${timestamp}.db.gz`
  const targetPath = path.join(dir, fileName)
  const stagingPath = path.join(dir, `.${fileName}.tmp`)
  await db.backup(stagingPath)
  try {
    await gzipFile(stagingPath, targetPath)
  } catch (error) {
    fs.rmSync(targetPath, { force: true })
    throw error
  } finally {
    fs.rmSync(stagingPath, { force: true })
  }
  pruneBackups(dir, mode, keep)
  return targetPath
}
