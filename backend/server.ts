import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import crypto from 'node:crypto'
import packageJson from '../package.json'
import {
  PERMISSION_DEFINITIONS,
  PERMISSION_KEYS,
  assertPermission,
  approveInbound,
  createStockCountOrder,
  getInboundOrder,
  getInboundOrders,
  getPendingInbound,
  getPendingInboundStats,
  deleteStockCountOrder,
  getNextStockCountNo,
  getStockCountOrder,
  getStockCountOrders,
  getStockNegativePolicy,
  getStockAlerts,
  getStockAlertRules,
  getStockSummaryReport,
  postStockCountOrder,
  previewStockCountImport,
  setStockNegativePolicy,
  setStockAlertRules,
  updateStockCountOrder,
  voidStockCountOrder,
  createPriceTier,
  deletePriceTier,
  getGoodsPrices,
  getPriceTiers,
  resolvePrice,
  setGoodsPrices,
  updatePriceTier,
  createSalesOrder,
  createSalesReturn,
  updateSalesReturn,
  createPurchaseReturn,
  preparePurchaseReturn,
  previewInboundReversal,
  reverseInboundOrder,
  prepareLedgerReturn,
  previewSalesReversal,
  reverseSalesOrder,
  deleteSalesOrder,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  getWalkInLedger,
  markSalesOrderPaid,
  postSalesOrder,
  searchSalesGoods,
  searchSalesLedgers,
  updateSalesOrder,
  voidSalesOrder,
  addGoodsSpec,
  addGoodsUnit,
  addLog,
  addPaymentMethod,
  addSupplierType,
  appendDataChangeEvent,
  archiveDebtLedger,
  backupDatabase,
  countUsersWithPermission,
  getStockBalances,
  updateBatchLocation,
  setBatchDisabled,
  getStockMovements,
  getStockStats,
  getUserPermissions,
  setUserPermissions,
  createAttendanceEmployee,
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  createDebtCustomer,
  createDebtCustomerWithLedger,
  createDebtLedger,
  createDebtTransaction,
  createDepositRecord,
  deleteAccountEntry,
  createSpecProfile,
  createSupplier,
  clearLogs,
  createTodoTask,
  createQuote,
  deleteGoods,
  deleteAttendanceEmployee,
  deleteGoodsSpec,
  deleteSpecProfile,
  deleteGoodsUnit,
  deletePurchase,
  deletePurchaseOrder,
  deletePurchasePickup,
  deleteDebtTransaction,
  deleteDepositRecord,
  deleteSupplier,
  deletePaymentMethod,
  deleteSupplierType,
  updateSupplierType,
  deleteTodoTask,
  getGoods,
  getAttendanceEmployees,
  getAttendanceRecords,
  getAttendanceSalaryAccessStatus,
  getAttendanceSalaryConfigs,
  getGoodsStats,
  getGoodsSpecs,
  getSpecProfiles,
  getSpecSizeCoverage,
  setDefaultSpecProfile,
  previewRenameSpecSize,
  renameSpecSize,
  getGoodsUnits,
  getLogs,
  getDatabaseBackupConfig,
  setDatabaseBackupConfig,
  getDatabaseRebuildStatus,
  getDatabaseGeneration,
  getDataChangeEventsAfter,
  getDashboardStats,
  getPurchaseOrder,
  getPurchaseOrders,
  getPurchaseOrderStats,
  getNextPurchaseOrderNo,
  correctPurchaseOrderPayAmount,
  payPurchaseOrder,
  updatePurchaseOrder,
  getDebtCustomers,
  getDebtDashboardStats,
  getDebtLedgerTransactions,
  getDebtLedgers,
  getDebtLedgersByCustomer,
  getDebtSalesOrders,
  getDepositRecord,
  getDepositRecords,
  getDepositSourceDates,
  getAccountEntriesByDate,
  getAccountEntriesSnapshot,
  getAccountEntrySummary,
  getAccountPaymentReminders,
  getUnlinkedLedgerPayments,
  ignoreAccountPaymentReminder,
  restoreAccountPaymentReminder,
  getLinkedDebtOrderRefs,
  getLatestDataChangeSequence,
  getApiObservabilitySummary,
  getPaymentBalancesBeforeDate,
  getPaymentInitialBalanceStatus,
  getPaymentMethodUsageMap,
  getPaymentMethods,
  getStorageLocations,
  getStorageLocationUsageMap,
  addStorageLocation,
  reorderStorageLocations,
  deleteStorageLocation,
  getSalesFeeNames,
  getSalesFeeNameUsageMap,
  addSalesFeeName,
  reorderSalesFeeNames,
  deleteSalesFeeName,
  getQuoteCompanyInfo,
  getDocPrintSettings,
  setDocPrintSettings,
  getPaymentInitialBalances,
  getPurchase,
  getPurchaseAddresses,
  getNextQuoteNo,
  getQuoteStats,
  getQuote,
  getQuotes,
  getPurchases,
  getSupplierTypes,
  getSuppliers,
  getTodoTasks,
  recordApiClientObservation,
  recordApiRequestEvent,
  rebuildDatabase,
  reorderAccountEntries,
  reorderPaymentMethods,
  reorderTodoTasks,
  searchGoodsByCode,
  saveAccountEntriesForDate,
  patchAccountEntry,
  saveAttendanceRecord,
  saveAttendanceSalaryConfig,
  setDatabaseRebuildPassword,
  setPaymentInitialBalances,
  setAttendanceSalaryPassword,
  changeAttendanceSalaryPassword,
  setQuoteCompanyInfo,
  setDebtCustomerActive,
  updateDebtCustomer,
  updateDebtLedger,
  updateDebtTransaction,
  updateDepositRecord,
  updateAttendanceEmployee,
  updateGoods,
  updatePurchase,
  updateSpecProfile,
  updateSupplier,
  updateTodoTask,
  updateQuote,
  updateQuoteStatus,
  deleteQuote,
  debtOrderNoExists,
  countUsers,
  createUser,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  createUserSession,
  findValidSessionByTokenHash,
  getUserByUsername,
  getUsers,
  getOrganizations,
  getManagedWarehouses,
  getWarehouses,
  updateWarehouse,
  revokeSession,
  setUserPassword,
  setUserStatus,
  setupInitialAdmin,
  touchUserSession,
  updateUser,
  updateUserLastLogin,
  type ApiRequestOutcome,
  type AppDatabase,
} from './db'
import {
  checkLoginRateLimit,
  extractBearerToken,
  generateToken,
  hashPassword,
  hashToken,
  recordFailedLoginAttempt,
  resetFailedLoginAttempt,
  validatePassword,
  verifyPassword,
} from './auth'
import type { User } from './models'
import { requestContextStore } from './requestContext'
import { readJsonBody, readOptionalNumber, readRouteId, sendJson, setCorsHeaders } from './http'
import fs from 'node:fs'
import path from 'node:path'
import { openAccountsDatabase, openStoreDatabase } from './db/open'
import { backupPlainDatabase } from './db/backup'
import {
  STORES_DIR_NAME,
  accountsPathFor,
  ensurePrimaryStore,
  getStore,
  listStores,
  migrateAccountsFromLegacyStore,
  storeDbExists,
  storeDbPath,
  storeIdOfUser,
} from './db/stores'
import {
  readDepositFilters,
  readGoodsFilters,
  readLogFilters,
  readPurchaseFilters,
  readPurchaseOrderFilters,
  readSalesOrderFilters,
  readStockBalanceFilters,
  readStockCountFilters,
  readStockInboundFilters,
  readStockMovementFilters,
  readQuoteFilters,
  readSupplierFilters,
  readTodoFilters,
} from './requestFilters'
export interface ApiServerOptions {
  dbPath: string
  host?: string
  port?: number
  testHooks?: {
    beforePublishDataChange?: () => void
    beforeAccountSaveCommit?: (command: { commandId: string, date: string }) => void
  }
}

export interface ApiServerHandle {
  baseUrl: string
  close: () => Promise<void>
}

/*
 * 多门店（2026-10-05）：每个门店一个业务库，账号放共用的 accounts.db（见 db/stores.ts）。
 * ApiContext 是「一个门店」的上下文：业务库连接、同步序号、SSE 订阅、同步异常标记都按门店各一份；
 * 账号库、在线客户端 / 用户是全服务共用的（ServerShared）。门店库懒打开，按库文件路径缓存，
 * 所以首次初始化前后（主库还没归属门店 → 归属第一个门店）用的是同一个连接。
 */
interface ServerShared {
  accountsDb: AppDatabase
  accountsPath: string
  /** 主库（procurement.db）：第一个门店的业务库，也是备份设置所在的库 */
  primaryDbPath: string
  clients: Map<string, number>
  onlineUsers: Map<number, { userId: number, username: string, displayName: string, lastSeenAt: number }>
  /** 按库文件绝对路径缓存的门店上下文 */
  contexts: Map<string, ApiContext>
  testHooks?: ApiServerOptions['testHooks']
}

interface ApiContext {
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
  testHooks?: ApiServerOptions['testHooks']
}

const DEFAULT_HOST = '0.0.0.0'
const DEFAULT_PORT = 31230

function openStoreContext(shared: ServerShared, dbPath: string, newStoreName?: string): ApiContext {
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
    testHooks: shared.testHooks,
  }
  shared.contexts.set(key, context)
  return context
}

function httpError(statusCode: number, code: string, message: string) {
  const err = new Error(message) as Error & { statusCode: number; code: string }
  err.statusCode = statusCode
  err.code = code
  return err
}

/** 某个门店的上下文；库文件第一次用到时新建，并把文件名记回 organizations.db_file */
function storeContextFor(shared: ServerShared, storeId: number): ApiContext {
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
function resolveRequestStore(shared: ServerShared, req: IncomingMessage, url: URL, user: User): ApiContext {
  const raw = String(req.headers['x-store-id'] ?? url.searchParams.get('storeId') ?? '').trim()
  const requested = Number(raw) || 0
  const own = storeIdOfUser(user)
  if (requested && requested !== own && !user.isSystemAdmin) {
    throw httpError(403, 'FORBIDDEN', '只能使用自己所在门店的数据')
  }
  return storeContextFor(shared, user.isSystemAdmin ? (requested || own) : own)
}

/** 备份：主库按自己的设置；其他门店和账号库放到同一个备份目录下的子目录，保留份数相同 */
async function backupAllStores(shared: ServerShared, mode: 'manual' | 'auto', includeUnopened: boolean) {
  const primary = openStoreContext(shared, shared.primaryDbPath)
  const config = getDatabaseBackupConfig(primary.db, shared.primaryDbPath)
  if (includeUnopened) {
    for (const store of listStores(shared.accountsDb)) {
      if (storeDbExists(shared.primaryDbPath, store)) storeContextFor(shared, store.id)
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

export async function startApiServer(options: ApiServerOptions): Promise<ApiServerHandle> {
  const host = options.host ?? DEFAULT_HOST
  const port = options.port ?? Number(process.env.PROCUREMENT_API_PORT || DEFAULT_PORT)
  const primaryDbPath = path.resolve(options.dbPath)
  const accountsPath = accountsPathFor(primaryDbPath)
  // 顺序要紧：先把老库里的账号复制到账号库，再打开主库（打开时会把老库里的账号表改名留底）
  const accountsDb = openAccountsDatabase(accountsPath)
  migrateAccountsFromLegacyStore(accountsDb, primaryDbPath)
  ensurePrimaryStore(accountsDb, primaryDbPath)
  const shared: ServerShared = {
    accountsDb,
    accountsPath,
    primaryDbPath,
    clients: new Map(),
    onlineUsers: new Map(),
    contexts: new Map(),
    testHooks: options.testHooks,
  }
  const primary = openStoreContext(shared, primaryDbPath)

  const server = http.createServer((req, res) => {
    const startedAt = Date.now()
    const requestId = String(req.headers['x-request-id'] ?? '').trim() || crypto.randomUUID()
    res.setHeader('X-Request-Id', requestId)
    // 请求记录、变更推送都落到这次请求所在的门店；还没解析出门店（登录前、失败）就记在主库
    const contextOf = () => ((req as any).storeContext as ApiContext | undefined) ?? primary
    routeRequest(shared, req, res)
      .then(() => {
        const context = contextOf()
        if (isMutationRequest(req)) {
          if (res.statusCode >= 400) {
            safelyRecordRequestEvent(context, req, requestId, startedAt, {
              outcome: 'TRANSACTION_ERROR',
              statusCode: res.statusCode,
              errorCode: `HTTP_${res.statusCode}`,
            })
            return
          }
          safelyRecordRequestEvent(context, req, requestId, startedAt, {
            outcome: 'SUCCESS',
            statusCode: res.statusCode,
          })
        }
        const topics = getMutationTopics(req)
        if (topics.length > 0) publishDataChangeSafely(context, topics, req, requestId, startedAt)
      })
      .catch(error => {
        const statusCode = Number(error?.statusCode) || 500
        if (isMutationRequest(req)) {
          safelyRecordRequestEvent(contextOf(), req, requestId, startedAt, {
            outcome: classifyRequestFailure(statusCode),
            statusCode,
            errorCode: error?.code || 'INTERNAL_ERROR',
            details: error?.details,
          })
        }
        if (!res.headersSent) {
          sendJson(res, statusCode, {
            ok: false,
            error: {
              code: error?.code || 'INTERNAL_ERROR',
              message: error?.message ?? String(error),
              details: withRequestId(error?.details, requestId),
            },
          })
        } else {
          res.end()
        }
      })
  })

  const heartbeatTimer = setInterval(() => {
    for (const context of shared.contexts.values()) {
      for (const response of context.changeStreams.keys()) {
        if (response.destroyed) {
          context.changeStreams.delete(response)
          continue
        }
        response.write(': heartbeat\n\n')
      }
    }
  }, 20_000)
  heartbeatTimer.unref()

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  return {
    baseUrl: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise(resolve => {
      clearInterval(heartbeatTimer)
      for (const context of shared.contexts.values()) {
        for (const response of context.changeStreams.keys()) response.end()
        context.changeStreams.clear()
      }
      server.close(async () => {
        try {
          // 关服自动备份：只备这次打开过的门店（没打开的门店这次没变）
          await backupAllStores(shared, 'auto', false)
        } catch (error) {
          console.error('[db] auto backup failed:', error)
        } finally {
          for (const context of shared.contexts.values()) context.db.close()
          shared.contexts.clear()
          accountsDb.close()
        }
        resolve()
      })
    }),
  }
}

function getClientAddress(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim()
  }
  return req.socket?.remoteAddress || '127.0.0.1'
}

function requireAuth(req: IncomingMessage): User {
  const user = (req as any).currentUser as User | undefined
  if (!user) {
    const err = new Error('需要身份认证')
    ;(err as any).statusCode = 401
    ;(err as any).code = 'AUTH_REQUIRED'
    throw err
  }
  return user
}

function requireAdmin(req: IncomingMessage): User {
  const user = requireAuth(req)
  if (!user.isSystemAdmin) {
    const err = new Error('无权限执行此操作')
    ;(err as any).statusCode = 403
    ;(err as any).code = 'FORBIDDEN'
    throw err
  }
  return user
}

async function routeRequest(shared: ServerShared, req: IncomingMessage, res: ServerResponse) {
  // 登录前的入口（健康检查、初始化、登录、会话校验）用主库连接：它 ATTACH 了账号库，读写账号表都落到账号库
  const context = openStoreContext(shared, shared.primaryDbPath)
  setCorsHeaders(res)
  trackClient(context, req)
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = decodeURIComponent(url.pathname)

  if (req.method === 'GET' && pathname === '/api/health') {
    // Try to authenticate if token is provided (optional for health endpoint)
    const token = extractBearerToken(req, url)
    if (token) {
      const tokenHash = hashToken(token)
      const validSession = findValidSessionByTokenHash(context.db, tokenHash)
      if (validSession) {
        touchUserSession(context.db, validSession.id)
        ;(req as any).currentUser = validSession.user
        trackClient(context, req)
      }
    }
    // 带了有效会话：返回这个人当前门店的库版本（前端按门店存）
    let healthContext = context
    const healthUser = (req as any).currentUser as User | undefined
    if (healthUser) {
      try { healthContext = resolveRequestStore(shared, req, url, healthUser) } catch { /* 门店不对就按主库答 */ }
    }
    sendJson(res, 200, { ok: true, data: getHealthStatus(healthContext, req) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/auth/status') {
    sendJson(res, 200, { ok: true, data: { setupRequired: countUsers(context.db) === 0 } })
    return
  }

  if (req.method === 'POST' && pathname === '/api/auth/setup') {
    if (countUsers(context.db) > 0) {
      sendJson(res, 409, { ok: false, error: { code: 'SETUP_NOT_ALLOWED', message: '系统已有用户，不能进行重复初始化' } })
      return
    }
    const body = await readJsonBody(req)
    const passwordValidation = validatePassword(body?.password)
    if (!passwordValidation.valid) {
      sendJson(res, 422, { ok: false, error: { code: 'VALIDATION_ERROR', message: passwordValidation.message } })
      return
    }
    const pwdHash = hashPassword(String(body.password))
    const admin = setupInitialAdmin(context.db, body, pwdHash)
    // 第一个组织（门店）认领主库
    ensurePrimaryStore(shared.accountsDb, shared.primaryDbPath)
    const token = generateToken()
    const tokenHash = hashToken(token)
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
    const clientAddr = getClientAddress(req)
    const userAgent = String(req.headers['user-agent'] ?? '')
    createUserSession(context.db, admin.id, tokenHash, expiresAt, userAgent, clientAddr)

    sendJson(res, 200, {
      ok: true,
      data: {
        user: admin,
        token,
        expiresAt,
      },
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const clientAddr = getClientAddress(req)
    const rateLimit = checkLoginRateLimit(clientAddr)
    if (!rateLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: `尝试失败次数过多，请 ${rateLimit.remainingSeconds} 秒后再试`,
        },
      })
      return
    }

    const body = await readJsonBody(req)
    const username = String(body?.username ?? '').trim()
    const password = String(body?.password ?? '')

    const userWithHash = getUserByUsername(context.db, username)
    if (!userWithHash || !verifyPassword(password, userWithHash.passwordHash)) {
      recordFailedLoginAttempt(clientAddr)
      sendJson(res, 401, {
        ok: false,
        error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码错误' },
      })
      return
    }

    if (!userWithHash.isActive) {
      sendJson(res, 403, {
        ok: false,
        error: { code: 'ACCOUNT_DISABLED', message: '账号已被禁用' },
      })
      return
    }

    resetFailedLoginAttempt(clientAddr)
    updateUserLastLogin(context.db, userWithHash.id)

    const token = generateToken()
    const tokenHash = hashToken(token)
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
    const userAgent = String(req.headers['user-agent'] ?? '')
    createUserSession(context.db, userWithHash.id, tokenHash, expiresAt, userAgent, clientAddr)

    const { passwordHash: _, ...safeUser } = userWithHash
    sendJson(res, 200, {
      ok: true,
      data: {
        user: safeUser,
        token,
        expiresAt,
      },
    })
    return
  }

  // --- Auth Middleware for Protected Routes ---
  const token = extractBearerToken(req, url)
  if (!token) {
    sendJson(res, 401, {
      ok: false,
      error: { code: 'AUTH_REQUIRED', message: '需要身份认证' },
    })
    return
  }

  const tokenHash = hashToken(token)
  const validSession = findValidSessionByTokenHash(context.db, tokenHash)
  if (!validSession) {
    sendJson(res, 401, {
      ok: false,
      error: { code: 'INVALID_SESSION', message: '会话无效或已过期' },
    })
    return
  }

  touchUserSession(context.db, validSession.id)
  ;(req as any).currentUser = validSession.user
  ;(req as any).currentTokenHash = tokenHash

  // 登录后的一切都在这个人当前门店的库里做
  const storeContext = resolveRequestStore(shared, req, url, validSession.user)
  ;(req as any).storeContext = storeContext

  // Track authenticated user activity
  trackClient(storeContext, req)

  return requestContextStore.run({ currentUser: validSession.user }, () =>
    routeProtectedRequest(storeContext, req, res, url, pathname),
  )
}

async function routeProtectedRequest(
  context: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  pathname: string,
) {
  // --- Protected Auth & User Routes ---
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    sendJson(res, 200, { ok: true, data: (req as any).currentUser })
    return
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const curTokenHash = (req as any).currentTokenHash
    if (curTokenHash) revokeSession(context.db, curTokenHash)
    sendJson(res, 200, { ok: true, data: { success: true } })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/auth/password') {
    const currentUser = (req as any).currentUser as User
    const body = await readJsonBody(req)
    const oldPassword = String(body?.oldPassword ?? '')
    const newPassword = String(body?.newPassword ?? '')

    const passwordValidation = validatePassword(newPassword)
    if (!passwordValidation.valid) {
      sendJson(res, 422, { ok: false, error: { code: 'VALIDATION_ERROR', message: passwordValidation.message } })
      return
    }

    const userWithHash = getUserByUsername(context.db, currentUser.username)
    if (!userWithHash || !verifyPassword(oldPassword, userWithHash.passwordHash)) {
      sendJson(res, 401, { ok: false, error: { code: 'INVALID_CREDENTIALS', message: '原密码错误' } })
      return
    }

    const newHash = hashPassword(newPassword)
    setUserPassword(context.db, currentUser.id, newHash)
    sendJson(res, 200, { ok: true, data: { success: true } })
    return
  }

  if (req.method === 'GET' && pathname === '/api/organizations') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getOrganizations(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/organizations') {
    requireAdmin(req)
    const body = await readJsonBody(req)
    const newOrg = createOrganization(context.db, body)
    sendJson(res, 200, { ok: true, data: newOrg })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/organizations/')) {
    requireAdmin(req)
    const id = readRouteId(pathname, '/api/organizations/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateOrganization(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/organizations/')) {
    requireAdmin(req)
    const id = readRouteId(pathname, '/api/organizations/')
    // 组织就是门店：已经有业务库（开过单、建过档）的门店不能删，删了那个库就成了孤儿
    const store = getStore(context.shared.accountsDb, id)
    if (store && storeDbExists(context.shared.primaryDbPath, store)) {
      throw httpError(422, 'VALIDATION_ERROR', `「${store.name}」已经有业务数据，不能删除，只能改名`)
    }
    sendJson(res, 200, { ok: true, data: deleteOrganization(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/users') {
    requireAdmin(req)
    sendJson(res, 200, { ok: true, data: getUsers(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/users') {
    requireAdmin(req)
    const body = await readJsonBody(req)
    const passwordValidation = validatePassword(body?.password)
    if (!passwordValidation.valid) {
      sendJson(res, 422, { ok: false, error: { code: 'VALIDATION_ERROR', message: passwordValidation.message } })
      return
    }
    const pwdHash = hashPassword(String(body.password))
    const newUser = createUser(context.db, body, pwdHash)
    sendJson(res, 200, { ok: true, data: newUser })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/users/') && pathname.endsWith('/status')) {
    const admin = requireAdmin(req)
    const idStr = pathname.slice('/api/users/'.length, -'/status'.length)
    const targetId = Number(idStr)
    if (!Number.isInteger(targetId) || targetId <= 0) throw new Error('无效的用户 ID')

    const body = await readJsonBody(req)
    const isActive = Boolean(body?.isActive)
    const updatedUser = setUserStatus(context.db, targetId, isActive, admin.id)
    sendJson(res, 200, { ok: true, data: updatedUser })
    return
  }

  if (req.method === 'POST' && pathname.startsWith('/api/users/') && pathname.endsWith('/password')) {
    requireAdmin(req)
    const idStr = pathname.slice('/api/users/'.length, -'/password'.length)
    const targetId = Number(idStr)
    if (!Number.isInteger(targetId) || targetId <= 0) throw new Error('无效的用户 ID')

    const body = await readJsonBody(req)
    const newPassword = String(body?.newPassword ?? '')
    const passwordValidation = validatePassword(newPassword)
    if (!passwordValidation.valid) {
      sendJson(res, 422, { ok: false, error: { code: 'VALIDATION_ERROR', message: passwordValidation.message } })
      return
    }
    const pwdHash = hashPassword(newPassword)
    setUserPassword(context.db, targetId, pwdHash)
    sendJson(res, 200, { ok: true, data: { success: true } })
    return
  }

  // 权限点清单 + 各权限的持有人数。人数给前端做「没人能审核入库」的警告用
  if (req.method === 'GET' && pathname === '/api/permissions/definitions') {
    requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: PERMISSION_DEFINITIONS.map(item => ({
        ...item,
        holderCount: countUsersWithPermission(context.db, item.key),
      })),
    })
    return
  }

  // 自查权限：任何登录用户都能问「我有什么权限」。前端据此隐藏成本列、
  // 置灰无权限的按钮。真正的拦截在后端，前端只是别让用户点了才被拒。
  if (req.method === 'GET' && pathname === '/api/auth/me/permissions') {
    const user = requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: user.isSystemAdmin
        ? PERMISSION_DEFINITIONS.map(item => item.key)
        : getUserPermissions(context.db, user.id),
    })
    return
  }

  // 必须排在下面的 PUT /api/users/ 前缀路由之前，否则 /api/users/2/permissions 会被它吃掉
  if (req.method === 'GET' && pathname.startsWith('/api/users/') && pathname.endsWith('/permissions')) {
    requireAdmin(req)
    const targetId = readRouteId(pathname.slice(0, -'/permissions'.length), '/api/users/')
    sendJson(res, 200, { ok: true, data: getUserPermissions(context.db, targetId) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/users/') && pathname.endsWith('/permissions')) {
    requireAdmin(req)
    const targetId = readRouteId(pathname.slice(0, -'/permissions'.length), '/api/users/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setUserPermissions(context.db, targetId, body?.permissions) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/users/')) {
    requireAdmin(req)
    const targetId = readRouteId(pathname, '/api/users/')
    const body = await readJsonBody(req)
    const updatedUser = updateUser(context.db, targetId, body)
    sendJson(res, 200, { ok: true, data: updatedUser })
    return
  }

  /* ── 进销存 · 库存（M0 只读；写入口随 M1 的过账统一入口一起开） ── */

  // 顶栏能切的仓库：当前门店启用中的仓库
  if (req.method === 'GET' && pathname === '/api/warehouses') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getWarehouses(context.db) })
    return
  }

  // 门店列表（顶栏门店切换）：管理员是全部启用中的门店，普通用户只有自己的门店
  if (req.method === 'GET' && pathname === '/api/stores') {
    const user = requireAuth(req)
    const own = storeIdOfUser(user)
    const stores = listStores(context.shared.accountsDb)
      .filter(store => (user.isSystemAdmin ? store.isActive : store.id === own))
      .map(store => ({ id: store.id, name: store.name }))
    sendJson(res, 200, { ok: true, data: stores })
    return
  }

  // 当前门店的仓库（含停用的），只给系统管理员：门店仓库改名、停用以前多建的仓库；不能新增（一店一仓）
  if (req.method === 'GET' && pathname === '/api/admin/warehouses') {
    requireAdmin(req)
    sendJson(res, 200, { ok: true, data: getManagedWarehouses(context.db) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/admin/warehouses/')) {
    requireAdmin(req)
    const id = readRouteId(pathname, '/api/admin/warehouses/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateWarehouse(context.db, id, body ?? {}) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock/stats') {
    requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: getStockStats(context.db, readOptionalNumber(url.searchParams.get('warehouseId'))),
    })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock/balances') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockBalances(context.db, readStockBalanceFilters(url)) })
    return
  }

  // 台账上改批次库位（货挪了地方）。只动位置不动数量；谁能在入库时定库位，谁就能改
  if (req.method === 'PUT' && pathname === '/api/stock/batch-location') {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: updateBatchLocation(context.db, body?.goodsId, body?.colorCode, body?.warehouseId, body?.location),
    })
    return
  }

  // 台账上禁用 / 启用批次（这批不会再到货）。只拦入库，所以和改库位一样归「审核采购入库」
  if (req.method === 'PUT' && pathname === '/api/stock/batch-disabled') {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: setBatchDisabled(context.db, body?.goodsId, body?.colorCode, body?.warehouseId, body?.disabled, user.id),
    })
    return
  }

  // 进销存汇总表（M6）。毛利、盘盈亏金额按「看成本」权限在 db 层脱敏
  if (req.method === 'GET' && pathname === '/api/stock/report/summary') {
    requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: getStockSummaryReport(context.db, {
        dateFrom: url.searchParams.get('dateFrom') || undefined,
        dateTo: url.searchParams.get('dateTo') || undefined,
        groupBy: url.searchParams.get('groupBy') || undefined,
        warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
        search: url.searchParams.get('search') || undefined,
        hideIdle: url.searchParams.get('hideIdle') ?? undefined,
      }),
    })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock/movements') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockMovements(context.db, readStockMovementFilters(url)) })
    return
  }

  // 负库存策略：全局生效，不按客户区分。读给所有登录用户（开单界面要据此决定拦还是提示），
  // 写只给管理员
  if (req.method === 'GET' && pathname === '/api/stock/settings/negative-policy') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockNegativePolicy(context.db) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/stock/settings/negative-policy') {
    requireAdmin(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setStockNegativePolicy(context.db, body?.policy) })
    return
  }

  // 库存预警页签（M6）：负库存 / 呆滞 / DF 混池 / 低库存 + 规则，一次取齐。呆滞占用资金按看成本权限脱敏
  if (req.method === 'GET' && pathname === '/api/stock/alerts') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockAlerts(context.db, Number(url.searchParams.get('warehouseId')) || undefined) })
    return
  }

  // 预警规则（含 DF 的显示名称）。所有显示色号的页面都要读显示名称，所以读给所有登录用户
  if (req.method === 'GET' && pathname === '/api/stock/alert-rules') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockAlertRules(context.db) })
    return
  }

  // 预警规则全局生效，和负库存策略一样只给管理员改
  if (req.method === 'PUT' && pathname === '/api/stock/alert-rules') {
    requireAdmin(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setStockAlertRules(context.db, body) })
    return
  }

  /* ── 进销存 · 采购入库审核流 ──
     没有「提交」接口：记录一有可入库量就自动进队列（见 db/inboundStatus.ts） */

  if (req.method === 'GET' && pathname === '/api/stock-inbound/pending') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getPendingInbound(context.db, readStockInboundFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock-inbound/pending/stats') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getPendingInboundStats(context.db, Number(url.searchParams.get('warehouseId')) || undefined) })
    return
  }

  // 审核过账。要 stock.inbound.approve——持有即可审，包括自己录的单。没有驳回（2026-09-23 去掉）
  if (req.method === 'POST' && pathname === '/api/stock-inbound/approve') {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: approveInbound(context.db, body, user.id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock-inbound/orders') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getInboundOrders(context.db, readStockInboundFilters(url)) })
    return
  }

  /* 采购退货与入库单红冲。全部排在 /api/stock-inbound/orders/:id 之前 */

  if (req.method === 'GET' && /^\/api\/stock-inbound\/orders\/\d+\/returnable$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/returnable'.length), '/api/stock-inbound/orders/')
    sendJson(res, 200, { ok: true, data: preparePurchaseReturn(context.db, id) })
    return
  }

  if (req.method === 'GET' && /^\/api\/stock-inbound\/orders\/\d+\/reversal-preview$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/reversal-preview'.length), '/api/stock-inbound/orders/')
    sendJson(res, 200, { ok: true, data: previewInboundReversal(context.db, id) })
    return
  }

  // 红冲入库单会扣库存，而且是「货已卖出后冲销」这类最易打负的场景
  if (req.method === 'POST' && /^\/api\/stock-inbound\/orders\/\d+\/reverse$/.test(pathname)) {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_REVERSE)
    const id = readRouteId(pathname.slice(0, -'/reverse'.length), '/api/stock-inbound/orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reverseInboundOrder(context.db, id, body ?? {}, user.id) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/stock-inbound/orders/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/stock-inbound/orders/')
    sendJson(res, 200, { ok: true, data: getInboundOrder(context.db, id) })
    return
  }

  // 采购退货 = 货出库，和开销售出库单同一类权力
  if (req.method === 'POST' && pathname === '/api/purchase-returns') {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_OUTBOUND_CREATE)
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createPurchaseReturn(context.db, body ?? {}, user.id) })
    return
  }

  /* ── 进销存 · 盘点单 ── */

  if (req.method === 'GET' && pathname === '/api/stock-counts/next-number') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getNextStockCountNo(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/stock-counts/import-preview') {
    requireAuth(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: previewStockCountImport(context.db, body?.rows, body?.warehouseId),
    })
    return
  }

  if (req.method === 'GET' && pathname === '/api/stock-counts') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getStockCountOrders(context.db, readStockCountFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/stock-counts/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/stock-counts/')
    sendJson(res, 200, { ok: true, data: getStockCountOrder(context.db, id) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/stock-counts') {
    const user = requireAuth(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: createStockCountOrder(context.db, { ...body, operatorId: user.id }),
    })
    return
  }

  // 过账会直接改库存，所以要 stock.count.approve；建单/改草稿不需要
  if (req.method === 'POST' && /^\/api\/stock-counts\/\d+\/post$/.test(pathname)) {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_COUNT_APPROVE)
    const id = readRouteId(pathname.slice(0, -'/post'.length), '/api/stock-counts/')
    sendJson(res, 200, { ok: true, data: postStockCountOrder(context.db, id, user.id) })
    return
  }

  if (req.method === 'POST' && /^\/api\/stock-counts\/\d+\/void$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/void'.length), '/api/stock-counts/')
    sendJson(res, 200, { ok: true, data: voidStockCountOrder(context.db, id) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/stock-counts/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/stock-counts/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateStockCountOrder(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/stock-counts/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/stock-counts/')
    deleteStockCountOrder(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  /* ── 进销存 · 价位 ── */

  if (req.method === 'GET' && pathname === '/api/price-tiers') {
    requireAuth(req)
    const includeInactive = url.searchParams.get('includeInactive') === 'true'
    sendJson(res, 200, { ok: true, data: getPriceTiers(context.db, includeInactive) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/price-tiers') {
    requireAuth(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createPriceTier(context.db, body ?? {}) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/price-tiers/')) {
    requireAuth(req)
    const code = decodeURIComponent(pathname.slice('/api/price-tiers/'.length))
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updatePriceTier(context.db, code, body ?? {}) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/price-tiers/')) {
    requireAuth(req)
    const code = decodeURIComponent(pathname.slice('/api/price-tiers/'.length))
    deletePriceTier(context.db, code)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && /^\/api\/goods\/\d+\/prices$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/prices'.length), '/api/goods/')
    sendJson(res, 200, { ok: true, data: getGoodsPrices(context.db, id) })
    return
  }

  if (req.method === 'PUT' && /^\/api\/goods\/\d+\/prices$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/prices'.length), '/api/goods/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setGoodsPrices(context.db, id, body?.prices) })
    return
  }

  // 开单时按 (客户, 商品) 取价。客户没指定价位就落到最近成交价，由 resolvePrice 决定
  if (req.method === 'GET' && pathname === '/api/sales-orders/resolve-price') {
    requireAuth(req)
    const customerId = readOptionalNumber(url.searchParams.get('customerId')) ?? 0
    const goodsId = readOptionalNumber(url.searchParams.get('goodsId')) ?? 0
    sendJson(res, 200, { ok: true, data: resolvePrice(context.db, customerId, goodsId) })
    return
  }

  /* ── 进销存 · 销售出库单 ── */

  if (req.method === 'GET' && pathname === '/api/sales-orders/stats') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getSalesStats(context.db, url.searchParams.get('month'), url.searchParams.get('warehouseId')) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/sales-orders/goods') {
    requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: searchSalesGoods(
        context.db,
        url.searchParams.get('code'),
        readOptionalNumber(url.searchParams.get('customerId')),
        readOptionalNumber(url.searchParams.get('warehouseId')),
        {
          brand: url.searchParams.get('brand'),
          supplier: url.searchParams.get('supplier'),
          spec: url.searchParams.get('spec'),
          colorCode: url.searchParams.get('colorCode'),
          inStock: url.searchParams.get('inStock'),
        },
      ),
    })
    return
  }

  // 送货地址搜索：只回前 N 条，不整表下发（排在 /api/sales-orders/:id 之前，否则被那条前缀路由吃掉）
  if (req.method === 'GET' && pathname === '/api/sales-orders/ledgers') {
    requireAuth(req)
    sendJson(res, 200, {
      ok: true,
      data: searchSalesLedgers(context.db, {
        keyword: url.searchParams.get('keyword'),
        customerId: readOptionalNumber(url.searchParams.get('customerId')),
        ledgerId: readOptionalNumber(url.searchParams.get('ledgerId')),
        includeArchived: url.searchParams.get('includeArchived') === '1',
        excludeWalkIn: url.searchParams.get('excludeWalkIn') === '1',
        limit: readOptionalNumber(url.searchParams.get('limit')),
      }),
    })
    return
  }

  // 系统内置的「散客」地址（首次访问时建档）
  if (req.method === 'GET' && pathname === '/api/sales-orders/walk-in') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getWalkInLedger(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/sales-orders') {
    requireAuth(req)
    sendJson(res, 200, { ok: true, data: getSalesOrders(context.db, readSalesOrderFilters(url)) })
    return
  }

  /* ── 进销存 · 销售退货与红冲 ──
     全部排在 /api/sales-orders/:id 之前，否则会被那条前缀路由吃掉 */

  // 退货按地址开：列出这个地址卖出过、还能退的「编号 × 色号」，附各自的来源原单
  if (req.method === 'GET' && pathname === '/api/sales-returns/returnable') {
    requireAuth(req)
    const ledgerId = readOptionalNumber(url.searchParams.get('ledgerId')) ?? 0
    sendJson(res, 200, {
      ok: true,
      data: prepareLedgerReturn(
        context.db, ledgerId, url.searchParams.get('code'), readOptionalNumber(url.searchParams.get('warehouseId')),
      ),
    })
    return
  }

  // 退货让库存回补，和入库审核同一类权力
  if (req.method === 'POST' && pathname === '/api/sales-returns') {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: createSalesReturn(context.db, { ...body, operatorId: user.id }),
    })
    return
  }

  // 改退货草稿（数量、单价、原因、备注）。和建单同一个权限
  if (req.method === 'PUT' && /^\/api\/sales-returns\/\d+$/.test(pathname)) {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
    const id = readRouteId(pathname, '/api/sales-returns/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateSalesReturn(context.db, id, body ?? {}) })
    return
  }

  if (req.method === 'GET' && /^\/api\/sales-orders\/\d+\/reversal-preview$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/reversal-preview'.length), '/api/sales-orders/')
    sendJson(res, 200, { ok: true, data: previewSalesReversal(context.db, id) })
    return
  }

  // 红冲影响面最大：整单反转 + 原单永久只读 + 不计入销售统计
  if (req.method === 'POST' && /^\/api\/sales-orders\/\d+\/reverse$/.test(pathname)) {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_REVERSE)
    const id = readRouteId(pathname.slice(0, -'/reverse'.length), '/api/sales-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reverseSalesOrder(context.db, id, body ?? {}, user.id) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/sales-orders/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/sales-orders/')
    sendJson(res, 200, { ok: true, data: getSalesOrder(context.db, id) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/sales-orders') {
    const user = requireAuth(req)
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: createSalesOrder(context.db, { ...body, operatorId: user.id }),
    })
    return
  }

  // 过账扣库存，要 stock.outbound.create；建单/改草稿不需要
  if (req.method === 'POST' && /^\/api\/sales-orders\/\d+\/post$/.test(pathname)) {
    const user = requireAuth(req)
    assertPermission(context.db, user.id, PERMISSION_KEYS.STOCK_OUTBOUND_CREATE)
    const id = readRouteId(pathname.slice(0, -'/post'.length), '/api/sales-orders/')
    sendJson(res, 200, { ok: true, data: postSalesOrder(context.db, id, user.id) })
    return
  }

  // 已过账的未付款单补登「已付款」：只改收款登记，不动库存、不写欠款
  if (req.method === 'POST' && /^\/api\/sales-orders\/\d+\/payment$/.test(pathname)) {
    const user = requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/payment'.length), '/api/sales-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: markSalesOrderPaid(context.db, id, body, user.id) })
    return
  }

  if (req.method === 'POST' && /^\/api\/sales-orders\/\d+\/void$/.test(pathname)) {
    requireAuth(req)
    const id = readRouteId(pathname.slice(0, -'/void'.length), '/api/sales-orders/')
    sendJson(res, 200, { ok: true, data: voidSalesOrder(context.db, id) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/sales-orders/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/sales-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateSalesOrder(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/sales-orders/')) {
    requireAuth(req)
    const id = readRouteId(pathname, '/api/sales-orders/')
    deleteSalesOrder(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/diagnostics/observability') {
    sendJson(res, 200, {
      ok: true,
      data: {
        ...getApiObservabilitySummary(context.db, readOptionalNumber(url.searchParams.get('limit'))),
        syncRecovery: {
          required: context.syncRecoveryRequired,
          reason: context.syncRecoveryReason,
          since: context.syncRecoverySince,
        },
      },
    })
    return
  }

  assertCompatibleMutationClient(context, req)

  if (req.method === 'GET' && pathname === '/api/events') {
    openDataChangeStream(context, req, res, url)
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/payment-methods') {
    sendJson(res, 200, { ok: true, data: getPaymentMethods(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/payment-methods/usage') {
    sendJson(res, 200, { ok: true, data: getPaymentMethodUsageMap(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/storage-locations') {
    sendJson(res, 200, { ok: true, data: getStorageLocations(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/storage-locations/usage') {
    sendJson(res, 200, { ok: true, data: getStorageLocationUsageMap(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/sales-fee-names') {
    sendJson(res, 200, { ok: true, data: getSalesFeeNames(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/sales-fee-names/usage') {
    sendJson(res, 200, { ok: true, data: getSalesFeeNameUsageMap(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/payment-initial-balances') {
    sendJson(res, 200, { ok: true, data: getPaymentInitialBalances(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/payment-initial-balances/status') {
    sendJson(res, 200, { ok: true, data: getPaymentInitialBalanceStatus(context.db) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/payment-initial-balances') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setPaymentInitialBalances(context.db, body?.balances) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/logs') {
    sendJson(res, 200, { ok: true, data: getLogs(context.db, readLogFilters(url)) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/logs') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addLog(context.db, body?.content, body?.category) })
    return
  }

  if (req.method === 'DELETE' && pathname === '/api/logs') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: clearLogs(context.db, body?.password) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/quote-company-info') {
    sendJson(res, 200, { ok: true, data: getQuoteCompanyInfo(context.db) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/quote-company-info') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setQuoteCompanyInfo(context.db, body) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/doc-print') {
    sendJson(res, 200, { ok: true, data: getDocPrintSettings(context.db) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/doc-print') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setDocPrintSettings(context.db, body) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/todos') {
    sendJson(res, 200, { ok: true, data: getTodoTasks(context.db, readTodoFilters(url)) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/todos') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createTodoTask(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/todos/reorder') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reorderTodoTasks(context.db, body?.tasks) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/todos/')) {
    const id = readRouteId(pathname, '/api/todos/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateTodoTask(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/todos/')) {
    const id = readRouteId(pathname, '/api/todos/')
    sendJson(res, 200, { ok: true, data: deleteTodoTask(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/attendance/employees') {
    sendJson(res, 200, { ok: true, data: getAttendanceEmployees(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/attendance/salary/status') {
    sendJson(res, 200, { ok: true, data: getAttendanceSalaryAccessStatus(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/attendance/salary/password') {
    const body = await readJsonBody(req)
    setAttendanceSalaryPassword(context.db, body?.password)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/attendance/salary/password') {
    const body = await readJsonBody(req)
    changeAttendanceSalaryPassword(context.db, body?.oldPassword, body?.newPassword)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/attendance/salary/access') {
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: getAttendanceSalaryConfigs(context.db, body?.month, body?.password),
    })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/attendance/salary') {
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: saveAttendanceSalaryConfig(context.db, body, body?.password),
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/attendance/employees') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createAttendanceEmployee(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/attendance/employees/')) {
    const id = readRouteId(pathname, '/api/attendance/employees/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateAttendanceEmployee(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/attendance/employees/')) {
    const id = readRouteId(pathname, '/api/attendance/employees/')
    sendJson(res, 200, { ok: true, data: deleteAttendanceEmployee(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/attendance/records') {
    sendJson(res, 200, { ok: true, data: getAttendanceRecords(context.db, url.searchParams.get('month')) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/attendance/records') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: saveAttendanceRecord(context.db, body) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchases') {
    sendJson(res, 200, { ok: true, data: getPurchases(context.db, readPurchaseFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchases/addresses') {
    sendJson(res, 200, { ok: true, data: getPurchaseAddresses(context.db, url.searchParams.get('query') || '') })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchases/dashboard-stats') {
    sendJson(res, 200, { ok: true, data: getDashboardStats(context.db, readPurchaseFilters(url)) })
    return
  }

  if (req.method === 'GET' && /^\/api\/purchases\/\d+$/.test(pathname)) {
    sendJson(res, 200, { ok: true, data: getPurchase(context.db, readRouteId(pathname, '/api/purchases/')) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchase-orders') {
    sendJson(res, 200, { ok: true, data: getPurchaseOrders(context.db, readPurchaseOrderFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchase-orders/stats') {
    sendJson(res, 200, { ok: true, data: getPurchaseOrderStats(context.db, readPurchaseOrderFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/purchase-orders/next-number') {
    sendJson(res, 200, { ok: true, data: getNextPurchaseOrderNo(context.db) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/purchase-orders/')) {
    const id = readRouteId(pathname, '/api/purchase-orders/')
    sendJson(res, 200, { ok: true, data: getPurchaseOrder(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries') {
    const data = url.searchParams.get('snapshot') === '1'
      ? getAccountEntriesSnapshot(context.db, url.searchParams.get('date'))
      : getAccountEntriesByDate(context.db, url.searchParams.get('date'))
    sendJson(res, 200, { ok: true, data })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries/summary') {
    sendJson(res, 200, { ok: true, data: getAccountEntrySummary(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries/linked-debt-orders') {
    sendJson(res, 200, { ok: true, data: getLinkedDebtOrderRefs(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/payment-reminders') {
    sendJson(res, 200, { ok: true, data: getAccountPaymentReminders(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/unlinked-payments') {
    sendJson(res, 200, { ok: true, data: getUnlinkedLedgerPayments(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/payment-reminders/ignore') {
    const body = await readJsonBody(req) as { syncKey?: unknown, force?: unknown }
    sendJson(res, 200, { ok: true, data: ignoreAccountPaymentReminder(context.db, body?.syncKey, body?.force) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/payment-reminders/restore') {
    const body = await readJsonBody(req) as { syncKey?: unknown }
    sendJson(res, 200, { ok: true, data: restoreAccountPaymentReminder(context.db, body?.syncKey) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries/payment-balances-before') {
    sendJson(res, 200, { ok: true, data: getPaymentBalancesBeforeDate(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/account-entries/day') {
    const body = await readJsonBody(req)
    setMutationMetadata(req, { commandId: String(body?.commandId ?? '').trim() })
    const saved = saveAccountEntriesForDate(
      context.db,
      body?.date,
      body?.entries,
      body?.expectedDayRevision,
      body?.commandId,
      body?.expectedDatabaseGeneration,
      context.testHooks?.beforeAccountSaveCommit
        ? {
            afterReconcile: () => context.testHooks?.beforeAccountSaveCommit?.({
              commandId: String(body?.commandId ?? '').trim(),
              date: String(body?.date ?? '').trim(),
            }),
          }
        : undefined,
    )
    setMutationMetadata(req, {
      suppressChangeEvent: saved.idempotentReplay === true,
      affectedDates: [String(body?.date ?? '')].filter(Boolean),
      accountSyncKeys: Array.isArray(body?.entries)
        ? body.entries.map((entry: { syncKey?: unknown }) => String(entry?.syncKey ?? '')).filter(Boolean)
        : [],
      depositIds: saved.rows.flatMap((entry: { depositId?: number | null, settlementDepositId?: number | null }) =>
        [entry.depositId, entry.settlementDepositId].filter((id): id is number => Number.isSafeInteger(id) && Number(id) > 0)),
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/account-entries/reorder') {
    const body = await readJsonBody(req)
    setMutationMetadata(req, { commandId: String(body?.commandId ?? '').trim() })
    const saved = reorderAccountEntries(
      context.db,
      body?.date,
      body?.items,
      body?.commandId,
      body?.expectedDatabaseGeneration,
    )
    setMutationMetadata(req, {
      suppressChangeEvent: saved.idempotentReplay === true || saved.changed === false,
      affectedDates: [String(body?.date ?? '')].filter(Boolean),
      accountSyncKeys: Array.isArray(body?.items)
        ? body.items.map((item: { syncKey?: unknown }) => String(item?.syncKey ?? '')).filter(Boolean)
        : [],
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'PATCH' && pathname.startsWith('/api/account-entries/')) {
    const body = await readJsonBody(req)
    const syncKey = pathname.slice('/api/account-entries/'.length)
    setMutationMetadata(req, { commandId: String(body?.commandId ?? '').trim() })
    const saved = patchAccountEntry(
      context.db,
      syncKey,
      body?.date,
      body?.entry,
      body?.expectedVersion,
      body?.commandId,
      body?.expectedDatabaseGeneration,
      context.testHooks?.beforeAccountSaveCommit
        ? {
            afterReconcile: () => context.testHooks?.beforeAccountSaveCommit?.({
              commandId: String(body?.commandId ?? '').trim(),
              date: String(body?.date ?? '').trim(),
            }),
          }
        : undefined,
    )
    setMutationMetadata(req, {
      suppressChangeEvent: saved.idempotentReplay === true,
      affectedDates: [String(body?.date ?? '')].filter(Boolean),
      accountSyncKeys: [syncKey].filter(Boolean),
      depositIds: saved.affectedDeposits.map((deposit: { id: number }) => deposit.id),
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/account-entries/')) {
    const body = await readJsonBody(req)
    const syncKey = pathname.slice('/api/account-entries/'.length)
    setMutationMetadata(req, { commandId: String(body?.commandId ?? '').trim() })
    const saved = deleteAccountEntry(
      context.db,
      syncKey,
      body?.expectedVersion,
      body?.commandId,
      body?.expectedDatabaseGeneration,
      context.testHooks?.beforeAccountSaveCommit
        ? {
            afterReconcile: () => context.testHooks?.beforeAccountSaveCommit?.({
              commandId: String(body?.commandId ?? '').trim(),
              date: '',
            }),
          }
        : undefined,
    )
    setMutationMetadata(req, {
      suppressChangeEvent: saved.idempotentReplay === true,
      affectedDates: [saved.date],
      accountSyncKeys: [syncKey].filter(Boolean),
      depositIds: saved.affectedDeposits.map((deposit: { id: number }) => deposit.id),
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'GET' && pathname === '/api/deposits') {
    sendJson(res, 200, { ok: true, data: getDepositRecords(context.db, readDepositFilters(url)) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/deposits') {
    const body = await readJsonBody(req)
    const requestedStatus = String(body?.status ?? 'PENDING_DEDUCTION').trim()
    const statusChangeReason = String(body?.statusChangeReason ?? '').trim()
    if (requestedStatus !== 'PENDING_DEDUCTION' && !statusChangeReason) {
      throw createRequestValidationError('手工设置定金状态时必须填写原因', { field: 'statusChangeReason' })
    }
    const saved = createDepositRecord(context.db, body)
    setMutationMetadata(req, {
      depositIds: [saved.id],
      auditDetails: requestedStatus === 'PENDING_DEDUCTION' ? undefined : {
        entity: 'deposit',
        entityId: saved.id,
        action: 'STATUS_CHANGE',
        beforeStatus: null,
        afterStatus: saved.status,
        reason: statusChangeReason,
      },
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/deposits/')) {
    const id = readRouteId(pathname, '/api/deposits/')
    sendJson(res, 200, { ok: true, data: getDepositRecord(context.db, id) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/deposits/')) {
    const id = readRouteId(pathname, '/api/deposits/')
    const body = await readJsonBody(req)
    const before = getDepositRecord(context.db, id)
    const requestedStatus = String(body?.status ?? before.status).trim()
    const statusChangeReason = String(body?.statusChangeReason ?? '').trim()
    if (requestedStatus !== before.status && !statusChangeReason) {
      throw createRequestValidationError('手工修改定金状态时必须填写原因', { field: 'statusChangeReason' })
    }
    const beforeDates = getDepositSourceDates(context.db, id)
    const saved = updateDepositRecord(context.db, id, body)
    setMutationMetadata(req, {
      affectedDates: Array.from(new Set([...beforeDates, ...getDepositSourceDates(context.db, id)])),
      depositIds: [saved.id],
      auditDetails: requestedStatus === before.status ? undefined : {
        entity: 'deposit',
        entityId: saved.id,
        action: 'STATUS_CHANGE',
        beforeStatus: before.status,
        afterStatus: saved.status,
        reason: statusChangeReason,
      },
    })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/deposits/')) {
    const id = readRouteId(pathname, '/api/deposits/')
    const affectedDates = getDepositSourceDates(context.db, id)
    const deleted = deleteDepositRecord(context.db, id, url.searchParams.get('expectedVersion'))
    setMutationMetadata(req, { affectedDates, depositIds: [id] })
    sendJson(res, 200, { ok: true, data: deleted })
    return
  }

  if (req.method === 'POST' && pathname === '/api/purchases') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createPurchase(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/purchases/')) {
    const id = readRouteId(pathname, '/api/purchases/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updatePurchase(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/purchases/')) {
    const id = readRouteId(pathname, '/api/purchases/')
    deletePurchase(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/purchase-orders') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createPurchaseOrder(context.db, body) })
    return
  }

  if (req.method === 'PUT' && /^\/api\/purchase-orders\/\d+\/payment$/.test(pathname)) {
    const id = readRouteId(pathname.slice(0, -'/payment'.length), '/api/purchase-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: payPurchaseOrder(context.db, id, body) })
    return
  }

  if (req.method === 'PUT' && /^\/api\/purchase-orders\/\d+\/payment-correction$/.test(pathname)) {
    const id = readRouteId(pathname.slice(0, -'/payment-correction'.length), '/api/purchase-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: correctPurchaseOrderPayAmount(context.db, id, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/purchase-orders/')) {
    const id = readRouteId(pathname, '/api/purchase-orders/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updatePurchaseOrder(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/purchase-orders/')) {
    const id = readRouteId(pathname, '/api/purchase-orders/')
    deletePurchaseOrder(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/purchase-pickups') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createPurchasePickup(context.db, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/purchase-pickups/')) {
    const id = readRouteId(pathname, '/api/purchase-pickups/')
    sendJson(res, 200, { ok: true, data: deletePurchasePickup(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/quotes') {
    sendJson(res, 200, { ok: true, data: getQuotes(context.db, readQuoteFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/quotes/stats') {
    sendJson(res, 200, { ok: true, data: getQuoteStats(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/quotes/next-number') {
    sendJson(res, 200, { ok: true, data: getNextQuoteNo(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/quotes') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createQuote(context.db, body) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/quotes/')) {
    const id = readRouteId(pathname, '/api/quotes/')
    sendJson(res, 200, { ok: true, data: getQuote(context.db, id) })
    return
  }

  if (req.method === 'PUT' && /^\/api\/quotes\/\d+\/status$/.test(pathname)) {
    const id = readRouteId(pathname.slice(0, -'/status'.length), '/api/quotes/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateQuoteStatus(context.db, id, body?.status) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/quotes/')) {
    const id = readRouteId(pathname, '/api/quotes/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateQuote(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/quotes/')) {
    const id = readRouteId(pathname, '/api/quotes/')
    deleteQuote(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/customers') {
    sendJson(res, 200, { ok: true, data: getDebtCustomers(context.db, { includeInactive: url.searchParams.get('includeInactive') === 'true' }) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/customers') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDebtCustomer(context.db, body) })
    return
  }

  // 一次建档：客户 + 首个送货地址，一个事务（快速建档、详细建档页、开单现场建档共用）
  if (req.method === 'POST' && pathname === '/api/debt/customers/with-ledger') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDebtCustomerWithLedger(context.db, body ?? {}) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/debt/customers/') && pathname.endsWith('/active')) {
    const id = readRouteId(pathname.slice(0, -'/active'.length), '/api/debt/customers/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: setDebtCustomerActive(context.db, id, !!body?.active) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/debt/customers/')) {
    const id = readRouteId(pathname, '/api/debt/customers/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateDebtCustomer(context.db, id, body) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/stats') {
    sendJson(res, 200, { ok: true, data: getDebtDashboardStats(context.db, url.searchParams.get('month') || undefined) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/ledgers') {
    const customerId = readOptionalNumber(url.searchParams.get('customerId'))
    const data = customerId ? getDebtLedgersByCustomer(context.db, customerId) : getDebtLedgers(context.db)
    sendJson(res, 200, { ok: true, data })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/ledgers') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDebtLedger(context.db, body) })
    return
  }

  if (req.method === 'POST' && pathname.startsWith('/api/debt/ledgers/') && pathname.endsWith('/archive')) {
    const id = readRouteId(pathname.slice(0, -'/archive'.length), '/api/debt/ledgers/')
    sendJson(res, 200, { ok: true, data: archiveDebtLedger(context.db, id) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/debt/ledgers/')) {
    const id = readRouteId(pathname, '/api/debt/ledgers/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateDebtLedger(context.db, id, body) })
    return
  }

  if (req.method === 'GET' && pathname.startsWith('/api/debt/ledgers/') && pathname.endsWith('/transactions')) {
    const id = readRouteId(pathname.slice(0, -'/transactions'.length), '/api/debt/ledgers/')
    sendJson(res, 200, { ok: true, data: getDebtLedgerTransactions(context.db, id) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/order-no-exists') {
    sendJson(res, 200, {
      ok: true,
      data: debtOrderNoExists(context.db, url.searchParams.get('orderNo') || '', url.searchParams.get('excludeTxId') || undefined),
    })
    return
  }

  if (req.method === 'GET' && pathname === '/api/debt/sales-orders') {
    sendJson(res, 200, { ok: true, data: getDebtSalesOrders(context.db, url.searchParams.get('query') || '') })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/transactions') {
    const body = await readJsonBody(req)
    const saved = createDebtTransaction(context.db, body)
    setMutationMetadata(req, { depositIds: saved.depositId ? [saved.depositId] : [] })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/debt/transactions/')) {
    const id = readRouteId(pathname, '/api/debt/transactions/')
    const body = await readJsonBody(req)
    const saved = updateDebtTransaction(context.db, id, body)
    setMutationMetadata(req, { depositIds: saved.depositId ? [saved.depositId] : [] })
    sendJson(res, 200, { ok: true, data: saved })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/debt/ledgers/') && pathname.includes('/transactions/')) {
    const match = pathname.match(/^\/api\/debt\/ledgers\/(\d+)\/transactions\/(\d+)$/)
    if (!match) throw new Error('无效的 ID')
    const deleted = deleteDebtTransaction(context.db, Number(match[1]), Number(match[2]))
    setMutationMetadata(req, { depositIds: deleted.depositId ? [deleted.depositId] : [] })
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/goods') {
    sendJson(res, 200, { ok: true, data: getGoods(context.db, readGoodsFilters(url)) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/goods/stats') {
    sendJson(res, 200, { ok: true, data: getGoodsStats(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/goods/search') {
    sendJson(res, 200, { ok: true, data: searchGoodsByCode(context.db, url.searchParams.get('code') || '', url.searchParams.get('limit')) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/goods') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createGoods(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/goods/')) {
    const id = readRouteId(pathname, '/api/goods/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateGoods(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/goods/')) {
    const id = readRouteId(pathname, '/api/goods/')
    deleteGoods(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/goods-units') {
    sendJson(res, 200, { ok: true, data: getGoodsUnits(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/goods-units') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addGoodsUnit(context.db, body?.name) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/goods-units/')) {
    const name = pathname.slice('/api/goods-units/'.length)
    deleteGoodsUnit(context.db, name)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/goods-specs') {
    sendJson(res, 200, { ok: true, data: getGoodsSpecs(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/goods-specs') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addGoodsSpec(context.db, body?.name) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/goods-specs/')) {
    const name = pathname.slice('/api/goods-specs/'.length)
    deleteGoodsSpec(context.db, name)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  // 规格实体（带换算的三元组）。上面的 /api/goods-specs 是旧的纯文本字典，过渡期两者并存。
  if (req.method === 'GET' && pathname === '/api/spec-profiles') {
    sendJson(res, 200, {
      ok: true,
      data: getSpecProfiles(context.db, {
        sizeText: url.searchParams.get('sizeText') ?? undefined,
        search: url.searchParams.get('search') ?? undefined,
      }),
    })
    return
  }

  // 补资料用的工作队列：哪些尺寸还没配换算、各覆盖多少个编号。
  // 放在 POST /api/spec-profiles 之前无所谓——上面那条是精确匹配，不会抢这个路径。
  if (req.method === 'GET' && pathname === '/api/spec-profiles/coverage') {
    sendJson(res, 200, { ok: true, data: getSpecSizeCoverage(context.db) })
    return
  }

  // 改名 / 合并：预览只读，执行走 POST。两条都排在下面的 /:id 路由之前，
  // 否则 readRouteId 会把 'rename' 当成 id 解析失败。
  if (req.method === 'GET' && pathname === '/api/spec-profiles/rename-preview') {
    sendJson(res, 200, {
      ok: true,
      data: previewRenameSpecSize(
        context.db,
        url.searchParams.get('from'),
        url.searchParams.get('to'),
      ),
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/spec-profiles/rename') {
    const body = await readJsonBody(req)
    sendJson(res, 200, {
      ok: true,
      data: renameSpecSize(context.db, body?.fromSizeText, body?.toSizeText, body?.securityCode),
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/spec-profiles') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createSpecProfile(context.db, body) })
    return
  }

  if (req.method === 'POST' && /^\/api\/spec-profiles\/\d+\/default$/.test(pathname)) {
    const id = readRouteId(pathname.slice(0, -'/default'.length), '/api/spec-profiles/')
    sendJson(res, 200, { ok: true, data: setDefaultSpecProfile(context.db, id) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/spec-profiles/')) {
    const id = readRouteId(pathname, '/api/spec-profiles/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateSpecProfile(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/spec-profiles/')) {
    const id = readRouteId(pathname, '/api/spec-profiles/')
    deleteSpecProfile(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/suppliers') {
    sendJson(res, 200, { ok: true, data: getSuppliers(context.db, readSupplierFilters(url)) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/suppliers') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createSupplier(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/suppliers/')) {
    const id = readRouteId(pathname, '/api/suppliers/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateSupplier(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/suppliers/')) {
    const id = readRouteId(pathname, '/api/suppliers/')
    deleteSupplier(context.db, id)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/supplier-types') {
    sendJson(res, 200, { ok: true, data: getSupplierTypes(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/supplier-types') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addSupplierType(context.db, body?.name) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/supplier-types/')) {
    const name = decodeURIComponent(pathname.slice('/api/supplier-types/'.length))
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateSupplierType(context.db, name, body?.name) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/supplier-types/')) {
    const name = decodeURIComponent(pathname.slice('/api/supplier-types/'.length))
    deleteSupplierType(context.db, name)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/payment-methods') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addPaymentMethod(context.db, body?.name) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/payment-methods/order') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reorderPaymentMethods(context.db, body?.names) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/settings/payment-methods/')) {
    const name = pathname.slice('/api/settings/payment-methods/'.length)
    deletePaymentMethod(context.db, name)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/storage-locations') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addStorageLocation(context.db, body?.name) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/storage-locations/order') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reorderStorageLocations(context.db, body?.names) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/settings/storage-locations/')) {
    deleteStorageLocation(context.db, pathname.slice('/api/settings/storage-locations/'.length))
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/sales-fee-names') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addSalesFeeName(context.db, body?.name) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/settings/sales-fee-names/order') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: reorderSalesFeeNames(context.db, body?.names) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/settings/sales-fee-names/')) {
    deleteSalesFeeName(context.db, pathname.slice('/api/settings/sales-fee-names/'.length))
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/database-rebuild/status') {
    sendJson(res, 200, { ok: true, data: getDatabaseRebuildStatus(context.db) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/database-rebuild/password') {
    const body = await readJsonBody(req)
    setDatabaseRebuildPassword(context.db, body?.password)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/database-rebuild') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: rebuildDatabase(context.db, body?.password) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/database-backup') {
    // 手动备份：所有门店 + 账号库（返回主库那一份的信息，界面照旧显示）
    sendJson(res, 200, { ok: true, data: await backupAllStores(context.shared, 'manual', true) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/database-backup/config') {
    // 备份目录、保留份数全服务一套，存在主库里
    const primary = openStoreContext(context.shared, context.shared.primaryDbPath)
    sendJson(res, 200, { ok: true, data: getDatabaseBackupConfig(primary.db, primary.dbPath) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/database-backup/config') {
    const body = await readJsonBody(req)
    const primary = openStoreContext(context.shared, context.shared.primaryDbPath)
    sendJson(res, 200, { ok: true, data: setDatabaseBackupConfig(primary.db, primary.dbPath, body ?? {}) })
    return
  }

  sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'API route not found' } })
}

function trackClient(context: ApiContext, req: IncomingMessage) {
  const address = normalizeClientAddress(req.socket.remoteAddress)
  if (!address) return
  context.clients.set(address, Date.now())

  // Track authenticated user
  const user = (req as any).currentUser as User | undefined
  if (user) {
    context.onlineUsers.set(user.id, {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      lastSeenAt: Date.now(),
    })
  }

  try {
    recordApiClientObservation(context.db, {
      clientId: String(req.headers['x-client-id'] ?? '').trim(),
      clientVersion: String(req.headers['x-client-version'] ?? '').trim(),
      clientAddress: address,
    })
  } catch (error) {
    console.error('[observability] client observation failed:', error)
  }
  pruneInactiveClients(context)
  pruneInactiveUsers(context)
}

interface MutationMetadata {
  suppressChangeEvent?: boolean
  commandId?: string
  affectedDates?: string[]
  accountSyncKeys?: string[]
  depositIds?: number[]
  auditDetails?: unknown
}

type MutationRequest = IncomingMessage & { mutationMetadata?: MutationMetadata }

function setMutationMetadata(req: IncomingMessage, metadata: MutationMetadata) {
  const request = req as MutationRequest
  request.mutationMetadata = { ...(request.mutationMetadata ?? {}), ...metadata }
}

function assertCompatibleMutationClient(context: ApiContext, req: IncomingMessage) {
  const method = req.method ?? 'GET'
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return
  const clientVersion = String(req.headers['x-client-version'] ?? '').trim()
  if (clientVersion !== packageJson.version) {
    const error = new Error('客户端版本过旧，读取仍可继续；请升级后再进行写入操作。') as Error & {
      statusCode: number
      code: string
      details: unknown
    }
    error.statusCode = 426
    error.code = 'CLIENT_UPGRADE_REQUIRED'
    error.details = { clientVersion: clientVersion || null, serverVersion: packageJson.version }
    throw error
  }

  const expectedGeneration = String(req.headers['x-database-generation'] ?? '').trim()
  const currentGeneration = getDatabaseGeneration(context.db)
  if (expectedGeneration === currentGeneration) return
  const error = new Error('数据库已还原或重新启动，请重新加载后再进行写入操作。') as Error & {
    statusCode: number
    code: string
    details: unknown
  }
  error.statusCode = 409
  error.code = expectedGeneration ? 'DATABASE_GENERATION_CHANGED' : 'DATABASE_GENERATION_REQUIRED'
  error.details = { expectedGeneration: expectedGeneration || null, currentGeneration }
  throw error
}

function openDataChangeStream(context: ApiContext, req: IncomingMessage, res: ServerResponse, url: URL) {
  const clientId = String(url.searchParams.get('clientId') ?? '').trim()
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  const headerSequence = Number(req.headers['last-event-id'] ?? 0)
  const querySequence = Number(url.searchParams.get('lastSequence') ?? 0)
  const lastSequence = Number.isSafeInteger(headerSequence) && headerSequence > 0
    ? headerSequence
    : Number.isSafeInteger(querySequence) && querySequence > 0
      ? querySequence
      : 0
  const missingEvents = lastSequence > 0
    ? getDataChangeEventsAfter(context.db, lastSequence)
    : []
  const requiresFullRefresh = lastSequence === 0
    || context.syncRecoveryRequired
    || lastSequence > context.changeRevision
    || (lastSequence < context.changeRevision && (missingEvents.length === 0 || missingEvents[0].sequence !== lastSequence + 1))
  res.write(`retry: 3000\nevent: connected\ndata: ${JSON.stringify({
    revision: context.changeRevision,
    databaseGeneration: getDatabaseGeneration(context.db),
    requiresFullRefresh,
    syncRecoveryRequired: context.syncRecoveryRequired,
  })}\n\n`)
  if (!requiresFullRefresh) {
    for (const event of missingEvents) {
      res.write(`id: ${event.sequence}\nevent: change\ndata: ${JSON.stringify(event)}\n\n`)
    }
  }
  context.changeStreams.set(res, clientId)
  req.on('close', () => context.changeStreams.delete(res))
}

function publishDataChange(context: ApiContext, topics: string[], req: IncomingMessage) {
  context.testHooks?.beforePublishDataChange?.()
  const sourceClientId = String(req.headers['x-client-id'] ?? '').trim()
  const metadata = (req as MutationRequest).mutationMetadata ?? {}
  const change = appendDataChangeEvent(context.db, {
    topics,
    affectedDates: metadata.affectedDates ?? [],
    accountSyncKeys: metadata.accountSyncKeys ?? [],
    depositIds: metadata.depositIds ?? [],
    sourceClientId,
  })
  context.changeRevision = change.sequence
  const event = JSON.stringify({
    revision: change.sequence,
    topics: change.topics,
    affectedDates: change.affectedDates,
    accountSyncKeys: change.accountSyncKeys,
    depositIds: change.depositIds,
    sourceClientId,
    changedAt: change.changedAt,
    databaseGeneration: getDatabaseGeneration(context.db),
  })
  for (const response of context.changeStreams.keys()) {
    if (response.destroyed) {
      context.changeStreams.delete(response)
      continue
    }
    response.write(`id: ${change.sequence}\nevent: change\ndata: ${event}\n\n`)
  }
}

function publishDataChangeSafely(
  context: ApiContext,
  topics: string[],
  req: IncomingMessage,
  requestId: string,
  startedAt: number,
) {
  try {
    publishDataChange(context, topics, req)
  } catch (error) {
    context.syncRecoveryRequired = true
    context.syncRecoveryReason = 'DATA_CHANGE_EVENT_PERSIST_FAILED'
    context.syncRecoverySince ||= new Date().toISOString()
    safelyRecordRequestEvent(context, req, requestId, startedAt, {
      outcome: 'SYNC_RECOVERY',
      statusCode: 200,
      errorCode: context.syncRecoveryReason,
      details: {
        topics,
        message: error instanceof Error ? error.message : String(error),
      },
    })
    for (const response of context.changeStreams.keys()) {
      if (!response.destroyed) response.end()
    }
    context.changeStreams.clear()
    console.error('[sync] change event persistence failed; clients will be forced to full refresh:', error)
  }
}

function isMutationRequest(req: IncomingMessage) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method ?? 'GET')
}

function classifyRequestFailure(statusCode: number): ApiRequestOutcome {
  if (statusCode === 409) return 'CONFLICT'
  if (statusCode === 422) return 'VALIDATION_ERROR'
  if (statusCode === 426) return 'CLIENT_REJECTED'
  return 'TRANSACTION_ERROR'
}

function createRequestValidationError(message: string, details?: unknown) {
  const error = new Error(message) as Error & { statusCode: number, code: string, details?: unknown }
  error.statusCode = 422
  error.code = 'VALIDATION_ERROR'
  error.details = details
  return error
}

function safelyRecordRequestEvent(
  context: ApiContext,
  req: IncomingMessage,
  requestId: string,
  startedAt: number,
  result: {
    outcome: ApiRequestOutcome
    statusCode: number
    errorCode?: string
    details?: unknown
  },
) {
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    const metadata = (req as MutationRequest).mutationMetadata ?? {}
    recordApiRequestEvent(context.db, {
      requestId,
      commandId: metadata.commandId,
      method: req.method ?? 'GET',
      path: pathname,
      outcome: result.outcome,
      statusCode: result.statusCode,
      errorCode: result.errorCode,
      clientId: String(req.headers['x-client-id'] ?? '').trim(),
      clientVersion: String(req.headers['x-client-version'] ?? '').trim(),
      clientAddress: normalizeClientAddress(req.socket.remoteAddress),
      databaseGeneration: getDatabaseGeneration(context.db),
      durationMs: Date.now() - startedAt,
      details: result.details ?? metadata.auditDetails,
    })
  } catch (error) {
    console.error('[observability] request event failed:', error)
  }
}

function withRequestId(details: unknown, requestId: string) {
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    return { ...(details as Record<string, unknown>), requestId }
  }
  return details === undefined ? { requestId } : { requestId, originalDetails: details }
}

function getMutationTopics(req: IncomingMessage) {
  const method = req.method ?? 'GET'
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return []
  if ((req as MutationRequest).mutationMetadata?.suppressChangeEvent) return []
  const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
  if (pathname.startsWith('/api/auth') || pathname.startsWith('/api/users')) return []
  const topics = new Set<string>(['logs'])

  if (pathname.startsWith('/api/purchases')) topics.add('purchases')
  if (pathname.startsWith('/api/purchase-orders') || pathname.startsWith('/api/purchase-pickups')) topics.add('purchases')
  if (pathname.startsWith('/api/quotes')) topics.add('quotes')
  if (pathname.startsWith('/api/todos')) topics.add('todos')
  if (pathname.startsWith('/api/attendance')) topics.add('attendance')
  if (pathname.startsWith('/api/account-entries')) {
    topics.add('account')
    topics.add('deposits')
    topics.add('debt-ledgers')
    topics.add('debt-customers')
  }
  if (pathname.startsWith('/api/account-days')) {
    topics.add('account')
    topics.add('deposits')
    topics.add('debt-ledgers')
    topics.add('debt-customers')
  }
  if (pathname.startsWith('/api/deposits')) {
    topics.add('deposits')
    if (((req as MutationRequest).mutationMetadata?.affectedDates?.length ?? 0) > 0) topics.add('account')
  }
  if (pathname.startsWith('/api/debt/customers')) topics.add('debt-customers')
  // 一次建档同时建了地址账本，别的客户端的账本列表也要刷
  if (pathname === '/api/debt/customers/with-ledger') topics.add('debt-ledgers')
  // 忽略/关联会动 account_entries 的标记和 debt_transactions 的来源，两头都要刷
  if (pathname.startsWith('/api/debt/payment-reminders')) {
    topics.add('debt-ledgers')
    topics.add('debt-customers')
    topics.add('account')
  }
  if (pathname.startsWith('/api/debt/ledgers') || pathname.startsWith('/api/debt/transactions')) {
    topics.add('debt-ledgers')
    topics.add('debt-customers')
    if (pathname.startsWith('/api/debt/transactions')) topics.add('deposits')
  }
  if (pathname.startsWith('/api/stock') || pathname.startsWith('/api/warehouses') || pathname.startsWith('/api/admin/warehouses')) topics.add('stock')
  // 入库过账会改进货记录的 received_qty / submit_status / stock_status，
  // 进货工作台要跟着刷，所以两个 topic 都发
  if (pathname.startsWith('/api/stock-inbound')) topics.add('purchases')
  // 盘点过账会改库存，但过账本身不改商品档案——只刷 stock 即可
  if (pathname.startsWith('/api/goods')) topics.add('goods')
  // 规格实体挂在商品档案上，复用 goods topic，不新增 DataSyncTopic
  if (pathname.startsWith('/api/spec-profiles')) topics.add('goods')
  if (pathname.startsWith('/api/suppliers') || pathname.startsWith('/api/supplier-types')) {
    topics.add('suppliers')
    topics.add('goods')
    topics.add('purchases')
  }
  if (pathname.startsWith('/api/settings/payment')) {
    topics.add('settings')
    topics.add('account')
    topics.add('purchases')
  }
  // 库位字典改了，入库审核页的下拉要跟着刷
  if (pathname.startsWith('/api/settings/storage-locations')) {
    topics.add('settings')
    topics.add('stock')
  }
  if (pathname === '/api/settings/quote-company-info') topics.add('quotes')
  if (pathname === '/api/settings/doc-print') topics.add('stock')
  if (pathname === '/api/logs') topics.add('logs')
  if (pathname === '/api/settings/database-rebuild') topics.add('all')

  return Array.from(topics)
}

function getHealthStatus(context: ApiContext, req: IncomingMessage) {
  pruneInactiveClients(context)
  pruneInactiveUsers(context)
  const clientAddress = normalizeClientAddress(req.socket.remoteAddress)
  const lanClients = Array.from(context.clients.keys()).filter(address => !isLocalAddress(address))
  const onlineUsers = Array.from(context.onlineUsers.values())
  return {
    status: 'ok',
    version: packageJson.version,
    databaseGeneration: getDatabaseGeneration(context.db),
    clientAddress,
    isLocalClient: isLocalAddress(clientAddress),
    lanClientCount: lanClients.length,
    lanClients,
    onlineUserCount: onlineUsers.length,
    onlineUsers: onlineUsers.map(u => ({
      userId: u.userId,
      username: u.username,
      displayName: u.displayName,
    })),
    syncRecoveryRequired: context.syncRecoveryRequired,
    syncRecoveryReason: context.syncRecoveryReason,
    syncRecoverySince: context.syncRecoverySince,
  }
}

function pruneInactiveClients(context: ApiContext) {
  const cutoff = Date.now() - 30_000
  for (const [address, lastSeen] of context.clients) {
    if (lastSeen < cutoff) context.clients.delete(address)
  }
}

function pruneInactiveUsers(context: ApiContext) {
  const cutoff = Date.now() - 30_000
  for (const [userId, user] of context.onlineUsers) {
    if (user.lastSeenAt < cutoff) context.onlineUsers.delete(userId)
  }
}

function normalizeClientAddress(address: string | undefined) {
  if (!address) return ''
  if (address.startsWith('::ffff:')) return address.slice('::ffff:'.length)
  return address
}

function isLocalAddress(address: string | undefined) {
  const value = normalizeClientAddress(address)
  return !value || value === '::1' || value === '127.0.0.1' || value.startsWith('127.')
}
