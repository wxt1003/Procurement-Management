/**
 * 多门店（2026-10-05 用户定：各门店独立核算，除账号外不共享任何数据）。
 *
 * 文件布局（都在主库 procurement.db 所在目录）：
 * · accounts.db              —— 共用的账号库：organizations（= 门店）/ users / user_sessions / user_permissions
 * · procurement.db           —— 第一个门店（渝北店）的业务库，原来的单店库原地沿用，数据不动
 * · stores/store-<id>.db     —— 其他门店的业务库，第一次用到时新建
 *
 * organizations.db_file 记着门店用哪个文件（相对数据目录）；空 = 默认 stores/store-<id>.db。
 *
 * 升级（一次性）：账号库还是空的、主库里有账号表 → 原样复制过来（id 不变，会话、权限照旧有效），
 * 主库指给「最早的系统管理员所在门店」（没有就是 id 最小的门店）。主库里的账号表随后由
 * open.ts 的 retireLegacyAuthTables 改名成 legacy_* 留底。
 */
import fs from 'node:fs'
import path from 'node:path'
import { type AppDatabase, tableExists } from './core'
import { AUTH_TABLE_NAMES } from '../schema'

export const ACCOUNTS_FILE_NAME = 'accounts.db'
export const STORES_DIR_NAME = 'stores'

export interface StoreInfo {
  id: number
  name: string
  isActive: boolean
  /** 相对数据目录的库文件名，空 = 还没定（用默认路径） */
  dbFile: string
}

export function accountsPathFor(primaryDbPath: string) {
  return path.join(path.dirname(primaryDbPath), ACCOUNTS_FILE_NAME)
}

/** 门店库的绝对路径 */
export function storeDbPath(primaryDbPath: string, store: Pick<StoreInfo, 'id' | 'dbFile'>) {
  const file = store.dbFile || path.join(STORES_DIR_NAME, `store-${store.id}.db`)
  return path.resolve(path.dirname(primaryDbPath), file)
}

export function listStores(accountsDb: AppDatabase): StoreInfo[] {
  return (accountsDb.prepare(`
    SELECT id, name, is_active, db_file FROM organizations ORDER BY id
  `).all() as Array<Record<string, unknown>>).map(row => ({
    id: Number(row.id),
    name: String(row.name ?? ''),
    isActive: Number(row.is_active ?? 0) === 1,
    dbFile: String(row.db_file ?? ''),
  }))
}

export function getStore(accountsDb: AppDatabase, id: number): StoreInfo | null {
  return listStores(accountsDb).find(store => store.id === id) ?? null
}

/** 用户默认进哪个门店：自己所在的门店 */
export function storeIdOfUser(user: { organizationId?: number }) {
  return Number(user.organizationId) || 0
}

function columnsOf(db: AppDatabase, schema: string, table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as Array<{ name: string }>).map(col => col.name)
}

/**
 * 一次性：账号库是空的、主库里有账号表 → 复制过来。返回是否复制了。
 * 主库里的表可能已经改名成 legacy_*（账号库被人删掉后重启），两种名字都认。
 */
export function migrateAccountsFromLegacyStore(accountsDb: AppDatabase, primaryDbPath: string): boolean {
  const userCount = (accountsDb.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
  if (userCount > 0 || !fs.existsSync(primaryDbPath)) return false

  accountsDb.prepare('ATTACH DATABASE ? AS legacy').run(primaryDbPath)
  try {
    const sourceOf = (table: string) => {
      const exists = (name: string) => Boolean(accountsDb.prepare(
        "SELECT 1 FROM legacy.sqlite_master WHERE type = 'table' AND name = ?",
      ).get(name))
      if (exists(table)) return table
      if (exists(`legacy_${table}`)) return `legacy_${table}`
      return null
    }
    if (!sourceOf('users')) return false
    accountsDb.transaction(() => {
      // 先父后子：organizations → users → sessions / permissions
      for (const table of AUTH_TABLE_NAMES) {
        const source = sourceOf(table)
        if (!source) continue
        const targetCols = columnsOf(accountsDb, 'main', table)
        const shared = columnsOf(accountsDb, 'legacy', source).filter(col => targetCols.includes(col))
        const cols = shared.join(', ')
        accountsDb.exec(`INSERT OR IGNORE INTO main.${table} (${cols}) SELECT ${cols} FROM legacy.${source}`)
      }
    })()
  } finally {
    accountsDb.exec('DETACH DATABASE legacy')
  }
  return true
}

/**
 * 主库（procurement.db）必须有且只有一个门店认领。还没人认领就给「最早的系统管理员所在门店」，
 * 没有管理员就给 id 最小的门店。升级和首次初始化（建完第一个组织后）都调它；幂等。
 */
export function ensurePrimaryStore(accountsDb: AppDatabase, primaryDbPath: string) {
  const primaryFile = path.basename(primaryDbPath)
  const claimed = accountsDb.prepare('SELECT id FROM organizations WHERE db_file = ?').get(primaryFile)
  if (claimed) return
  const owner = (accountsDb.prepare(`
    SELECT organization_id AS id FROM users WHERE is_system_admin = 1 ORDER BY id LIMIT 1
  `).get() as { id?: number } | undefined)?.id
    ?? (accountsDb.prepare('SELECT id FROM organizations ORDER BY id LIMIT 1').get() as { id?: number } | undefined)?.id
  if (!owner) return
  accountsDb.prepare('UPDATE organizations SET db_file = ? WHERE id = ?').run(primaryFile, owner)
}

/** 门店库文件是否已经存在（有就不能删门店） */
export function storeDbExists(primaryDbPath: string, store: Pick<StoreInfo, 'id' | 'dbFile'>) {
  return fs.existsSync(storeDbPath(primaryDbPath, store))
}

/** 单元测试里账号表和业务表在同一个文件：不是多门店布局 */
export function isCombinedDatabase(db: AppDatabase) {
  return tableExists(db, 'users') && tableExists(db, 'goods')
}
