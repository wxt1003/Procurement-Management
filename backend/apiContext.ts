/**
 * 门店上下文与路由处理函数共用的小工具。从 server.ts 拆出来，
 * 是为了让 backend/routes/*.ts 能用到它们，又不和 server.ts 互相引用。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { URL } from 'node:url'
import {
  backupDatabase,
  createUpgradeSnapshot,
  getDatabaseBackupConfig,
  getLatestDataChangeSequence,
  type AppDatabase,
} from './db'
import { openStoreDatabase } from './db/open'
import { backupPlainDatabase } from './db/backup'
import {
  STORES_DIR_NAME,
  getStore,
  listStores,
  storeDbExists,
  storeDbPath,
  storeIdOfUser,
} from './db/stores'
import type { User } from './models'

export interface ApiTestHooks {
  beforePublishDataChange?: () => void
  beforeAccountSaveCommit?: (command: { commandId: string, date: string }) => void
}

/*
 * 多门店（2026-10-05）：每个门店一个业务库，账号放共用的 accounts.db（见 db/stores.ts）。
 * ApiContext 是「一个门店」的上下文：业务库连接、同步序号、SSE 订阅、同步异常标记都按门店各一份；
 * 账号库、在线客户端 / 用户是全服务共用的（ServerShared）。门店库懒打开，按库文件路径缓存，
 * 所以首次初始化前后（主库还没归属门店 → 归属第一个门店）用的是同一个连接。
 */
export interface ServerShared {
  accountsDb: AppDatabase
  accountsPath: string
  /** 主库（procurement.db）：第一个门店的业务库，也是备份设置所在的库 */
  primaryDbPath: string
  clients: Map<string, number>
  onlineUsers: Map<number, { userId: number, username: string, displayName: string, lastSeenAt: number }>
  /** 按库文件绝对路径缓存的门店上下文 */
  contexts: Map<string, ApiContext>
  /** 会话 id → 上次写 last_seen_at 的时间（毫秒），用来节流 */
  sessionTouches: Map<number, number>
  /** 分发给客户端的安装包目录（clientUpdate.ts） */
  updatesDir?: string
  testHooks?: ApiTestHooks
}

export interface ApiContext {
  db: AppDatabase
  dbPath: string
  shared: ServerShared
  clients: Map<string, number>
  onlineUsers: Map<number, { userId: number, username: string, displayName: string, lastSeenAt: number }>
  changeStreams: Map<ServerResponse, string>
  changeRevision: number
  syncRecoveryRequired: boolean
  syncRecoveryReason: string
  syncRecoverySince: string
  /** 还没落库的客户端访问记录，按客户端聚合，定时批量写入 */
  pendingClientObservations: Map<string, PendingClientObservation>
  testHooks?: ApiTestHooks
}

export interface PendingClientObservation {
  clientId: string
  clientVersion: string
  clientAddress: string
  requestCount: number
  observedAt: string
}

export function openStoreContext(shared: ServerShared, dbPath: string, newStoreName?: string): ApiContext {
  const key = path.resolve(dbPath)
  const existing = shared.contexts.get(key)
  if (existing) return existing
  const db = openStoreDatabase(key, shared.accountsPath, { newStoreName })
  const context: ApiContext = {
    db,
    dbPath: key,
    shared,
    clients: shared.clients,
    onlineUsers: shared.onlineUsers,
    changeStreams: new Map(),
    changeRevision: getLatestDataChangeSequence(db),
    syncRecoveryRequired: false,
    syncRecoveryReason: '',
    syncRecoverySince: '',
    pendingClientObservations: new Map(),
    testHooks: shared.testHooks,
  }
  shared.contexts.set(key, context)
  return context
}

export function httpError(statusCode: number, code: string, message: string) {
  const err = new Error(message) as Error & { statusCode: number; code: string }
  err.statusCode = statusCode
  err.code = code
  return err
}

/** 某个门店的上下文；库文件第一次用到时新建，并把文件名记回 organizations.db_file */
export function storeContextFor(shared: ServerShared, storeId: number): ApiContext {
  const store = getStore(shared.accountsDb, storeId)
  if (!store) throw httpError(404, 'STORE_NOT_FOUND', '门店不存在')
  const dbPath = storeDbPath(shared.primaryDbPath, store)
  const isNew = !fs.existsSync(dbPath)
  const context = openStoreContext(shared, dbPath, isNew ? store.name : undefined)
  if (!store.dbFile) {
    shared.accountsDb.prepare('UPDATE organizations SET db_file = ? WHERE id = ?')
      .run(`${STORES_DIR_NAME}/store-${store.id}.db`, store.id)
  }
  return context
}

/**
 * 这次请求用哪个门店：普通用户永远是自己的门店，请求头 X-Store-Id（SSE 用查询参数 storeId）
 * 指向别的门店 → 403；系统管理员按请求头选，没带就用自己所在的门店。
 */
export function resolveRequestStore(shared: ServerShared, req: IncomingMessage, url: URL, user: User): ApiContext {
  const raw = String(req.headers['x-store-id'] ?? url.searchParams.get('storeId') ?? '').trim()
  const requested = Number(raw) || 0
  const own = storeIdOfUser(user)
  if (requested && requested !== own && !user.isSystemAdmin) {
    throw httpError(403, 'FORBIDDEN', '只能使用自己所在门店的数据')
  }
  return storeContextFor(shared, user.isSystemAdmin ? (requested || own) : own)
}

/** 备份：主库按自己的设置；其他门店和账号库放到同一个备份目录下的子目录，保留份数相同 */
export async function backupAllStores(shared: ServerShared, mode: 'manual' | 'auto', includeUnopened: boolean) {
  const primary = openStoreContext(shared, shared.primaryDbPath)
  const config = getDatabaseBackupConfig(primary.db, shared.primaryDbPath)
  if (includeUnopened) {
    for (const store of listStores(shared.accountsDb)) {
      if (storeDbExists(shared.primaryDbPath, store)) storeContextFor(shared, store.id)
    }
  }
  // 备份与关服（含退出静默升级）前自动拍摄核心账目快照，供新版本启动后自动逐项核对
  const snapshotTrigger = mode === 'manual' ? 'backup' : 'auto-shutdown'
  const snapshotNote = mode === 'manual' ? '手动备份前自动记录' : '关闭软件前自动记录'
  for (const context of shared.contexts.values()) {
    try {
      createUpgradeSnapshot(context.db, { trigger: snapshotTrigger, note: snapshotNote })
    } catch (error) {
      console.warn('[upgrade-reconcile] pre-backup snapshot failed:', error)
    }
  }
  const result = await backupDatabase(primary.db, shared.primaryDbPath, mode)
  for (const context of shared.contexts.values()) {
    if (context === primary) continue
    const sub = path.basename(context.dbPath, '.db')
    await backupDatabase(context.db, context.dbPath, mode, { dir: path.join(config.dir, sub), keep: config.keep })
  }
  await backupPlainDatabase(shared.accountsDb, path.join(config.dir, 'accounts'), mode, config.keep)
  return result
}

export interface MutationMetadata {
  suppressChangeEvent?: boolean
  commandId?: string
  affectedDates?: string[]
  accountSyncKeys?: string[]
  depositIds?: number[]
  receiptLedgerIds?: number[]
  auditDetails?: unknown
}

export type MutationRequest = IncomingMessage & { mutationMetadata?: MutationMetadata }

export function setMutationMetadata(req: IncomingMessage, metadata: MutationMetadata) {
  const request = req as MutationRequest
  request.mutationMetadata = { ...(request.mutationMetadata ?? {}), ...metadata }
}

export function createRequestValidationError(message: string, details?: unknown) {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 422
  error.code = 'VALIDATION_ERROR'
  error.details = details
  return error
}
