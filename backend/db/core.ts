/**
 * 全域通用底座：类型、错误构造、入参校验/归一、金额换算、app_settings 读写、
 * 表结构探测、数据库世代号、账期 revision 计数器。
 *
 * 这一层只依赖 better-sqlite3 与 src/utils/money，不得 import 任何业务模块——
 * 它是拆分后依赖图的根，反向依赖会立刻把环带回来。
 */
import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import { centsToMoney as centsToMoneyValue, moneyToCents as parseMoneyToCents } from '../../src/utils/money'

export type AppDatabase = Database.Database

/* ── 表结构探测 ───────────────────────────────────────────── */
export function tableColumns(db: AppDatabase, table: string) {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>)
    .map(row => String(row.name ?? ''))
    .filter(Boolean))
}

/* ── 数据库世代号：库被还原/重建后作废所有在途编辑 ────────── */
export function rotateDatabaseGeneration(db: AppDatabase) {
  const generation = crypto.randomUUID()
  setSetting(db, 'database_generation', generation)
  return generation
}

export function ensureDatabaseGeneration(db: AppDatabase) {
  const existing = getSetting(db, 'database_generation').trim()
  if (existing) return existing
  const generation = crypto.randomUUID()
  setSetting(db, 'database_generation', generation)
  return generation
}

export function getDatabaseGeneration(db: AppDatabase) {
  return ensureDatabaseGeneration(db)
}

/* ── JSON 宽容解析 ────────────────────────────────────────── */
export function parseJsonArray(value: unknown): unknown[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function parseJsonObject(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? '{}'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

export function addColumnIfMissing(db: AppDatabase, table: string, column: string, definition: string) {
  if (!tableExists(db, table)) return
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!cols.some(col => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

export function tableExists(db: AppDatabase, table: string) {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(table)
  return !!row
}

/* ── 金额 ─────────────────────────────────────────────────── */
export function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100
}

/* ── 账期 revision 计数器 ─────────────────────────────────────
   放在 core 而不是 account：定金模块要在改动后给对应日期递增版本号，
   若留在 account 里就会形成 deposit ←→ account 的循环依赖。          */
export function getAccountEntriesRevision(db: AppDatabase, date: string) {
  const row = db.prepare('SELECT revision FROM account_day_revisions WHERE date = ?')
    .get(date) as { revision?: number } | undefined
  return Number(row?.revision ?? 0)
}

export function incrementAccountDayRevision(db: AppDatabase, date: string) {
  db.prepare(`
    INSERT INTO account_day_revisions(date, revision)
    VALUES (?, 1)
    ON CONFLICT(date) DO UPDATE SET revision = account_day_revisions.revision + 1
  `).run(date)
  return getAccountEntriesRevision(db, date)
}

export function assertDatabaseGeneration(db: AppDatabase, expectedGeneration: string) {
  if (expectedGeneration !== getDatabaseGeneration(db)) {
    throw createConflictError('数据库已还原或重新启动，请重新加载后再保存', 'DATABASE_GENERATION_CHANGED')
  }
}

/* ── 错误构造（statusCode 会被 HTTP 层直接取用） ──────────── */
export function createConflictError(message: string, code = 'EDIT_CONFLICT', details?: unknown) {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 409
  error.code = code
  if (details !== undefined) error.details = details
  return error
}

export function createValidationError(message: string, details?: unknown) {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 422
  error.code = 'VALIDATION_ERROR'
  error.details = details
  return error
}

/* ── 日期归一 ─────────────────────────────────────────────── */
export function normalizeIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 10)
}

export function normalizeOptionalIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (!text) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
}

/* ── 入参读取与校验 ───────────────────────────────────────── */
export function readPositiveNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

export function readPositiveInteger(value: unknown) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

export function requirePositiveVersion(value: unknown, label = '版本号') {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw createValidationError(`${label}不能为空`)
  }
  return number
}

export function requireAccountEntryVersion(value: unknown, allowCreate = true) {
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

export function requireAccountSyncKey(value: unknown) {
  const syncKey = String(value ?? '').trim()
  if (!syncKey || syncKey.length > 128) throw createValidationError('流水同步标识无效')
  return syncKey
}

export function requireRevision(value: unknown) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw createValidationError('expectedDayRevision 不能为空')
  }
  const revision = Number(value)
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw createValidationError('expectedDayRevision 无效')
  }
  return revision
}

export function requireCommandId(value: unknown) {
  const commandId = String(value ?? '').trim()
  if (commandId.length < 8 || commandId.length > 128) {
    throw createValidationError('commandId 无效')
  }
  return commandId
}

export function requireDatabaseGeneration(value: unknown) {
  const generation = String(value ?? '').trim()
  if (generation.length < 8 || generation.length > 128) {
    throw createValidationError('expectedDatabaseGeneration 无效')
  }
  return generation
}

export function requireIsoDate(value: unknown, label = '日期') {
  const text = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw createValidationError(`${label}格式无效`)
  return text
}

export function moneyToCents(value: unknown) {
  try {
    return parseMoneyToCents(value)
  } catch (error) {
    throw createValidationError(error instanceof Error ? error.message : '金额格式无效')
  }
}

export function centsToMoney(cents: number) {
  return centsToMoneyValue(cents)
}

export function readNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

export function readOptionalStatus(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

export function readNullableNumber(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return readNumber(value)
}

export function readNullableString(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return String(value).trim()
}

/* ── app_settings 键值存取 ────────────────────────────────── */
export function getSetting(db: AppDatabase, key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value?: string } | undefined
  return row?.value ?? ''
}

export function setSetting(db: AppDatabase, key: string, value: string) {
  db.prepare(`
    INSERT INTO app_settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

export function safeParseJson(value: string) {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

/* ── 杂项 ─────────────────────────────────────────────────── */

/**
 * 时间戳约定（两种格式并存，各管一摊，不要混着比较）：
 *
 * · 业务时间用 nowLocal()：本地时间「YYYY-MM-DD HH:mm:ss」，不带时区。
 *   单据、流水、日志、created_at / updated_at / last_seen_at 等。店铺只在一个时区，
 *   按本地日期切日、显示都直接可用。
 * · 系统时间用 new Date().toISOString()：UTC，带 Z。会话过期时间 user_sessions.expires_at、
 *   请求记录与客户端观测（api_request_events / api_client_observations）、同步事件。
 *   这些只和同类字段或 new Date().toISOString() 比较。
 *
 * 两者相差 8 小时：把本地时间字段和 ISO 字段直接做字符串比较会得出错误结果。
 */
export function nowLocal() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function escapeHtml(input: string) {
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
