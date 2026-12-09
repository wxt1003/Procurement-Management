import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import crypto from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import packageJson from '../package.json'
import {
  appendDataChangeEvent,
  countUsers,
  createUserSession,
  findValidSessionByTokenHash,
  getApiObservabilitySummary,
  getDataChangeEventsAfter,
  getDatabaseGeneration,
  getUserByUsername,
  pruneApiObservability,
  recordApiClientObservation,
  recordApiRequestEvent,
  setupInitialAdmin,
  touchUserSession,
  updateUserLastLogin,
  type ApiRequestOutcome,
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
import { installerPath, readUpdatePackage } from './clientUpdate'
import { readOptionalNumber, sendJson, setCorsHeaders } from './http'
import { openAccountsDatabase } from './db/open'
import {
  accountsPathFor,
  ensurePrimaryStore,
  migrateAccountsFromLegacyStore,
} from './db/stores'
import {
  backupAllStores,
  httpError,
  openStoreContext,
  resolveRequestStore,
  type ApiContext,
  type ApiTestHooks,
  type MutationRequest,
  type ServerShared,
} from './apiContext'
import {
  authorizeRoute,
  compileRoutes,
  createBaseContext,
  isWriteMethod,
  matchRoute,
  type RouteDef,
  type RouteContext,
} from './router'
import { identityRoutes } from './routes/identity'
import { stockRoutes } from './routes/stock'
import { salesRoutes } from './routes/sales'
import { financeRoutes } from './routes/finance'
import { catalogRoutes } from './routes/catalog'
import { systemRoutes } from './routes/system'
import { analyticsRoutes } from './routes/analytics'
import { legacyRoutes } from './routes/legacy'
import { createConnectionAuth } from './connectionAuth'
import { createMemoDuePushScheduler } from './pushplus'

export interface ApiServerOptions {
  dbPath: string
  host?: string
  port?: number
  /** 主机分发给客户端的安装包所在目录（见 clientUpdate.ts），不传就不提供升级 */
  updatesDir?: string
  testHooks?: ApiTestHooks
  connectionPassword?: string
}

export interface ApiServerHandle {
  baseUrl: string
  close: () => Promise<void>
  setConnectionPassword?: (password: string) => void
}

const DEFAULT_HOST = '0.0.0.0'
const DEFAULT_PORT = 31230

export async function startApiServer(options: ApiServerOptions): Promise<ApiServerHandle> {
  const connectionAuth = createConnectionAuth(options.connectionPassword)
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
    sessionTouches: new Map(),
    updatesDir: options.updatesDir,
    testHooks: options.testHooks,
  }
  const primary = openStoreContext(shared, primaryDbPath)

  const server = http.createServer((req, res) => {
    if (req.method !== 'OPTIONS' && !connectionAuth.accepts(req)) {
      setCorsHeaders(res, req)
      sendJson(res, 401, { ok: false, error: { code: 'CONNECTION_AUTH_REQUIRED', message: '连接密码缺失或错误，请在连接设置中填写正确密码' } })
      return
    }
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
      .catch(rawError => {
        const error = toClientError(rawError, requestId)
        if (isMutationRequest(req)) {
          safelyRecordRequestEvent(contextOf(), req, requestId, startedAt, {
            outcome: classifyRequestFailure(error.statusCode),
            statusCode: error.statusCode,
            errorCode: error.code,
            details: error.internalDetails ?? error.details,
          })
        }
        if (!res.headersSent) {
          sendJson(res, error.statusCode, {
            ok: false,
            error: {
              code: error.code,
              message: error.message,
              details: withRequestId(error.details, requestId),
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

  const observationTimer = setInterval(() => {
    for (const context of shared.contexts.values()) flushClientObservations(context)
  }, OBSERVATION_FLUSH_INTERVAL_MS)
  observationTimer.unref()
  const pruneTimer = setInterval(() => {
    for (const context of shared.contexts.values()) pruneObservabilitySafely(context)
  }, OBSERVABILITY_PRUNE_INTERVAL_MS)
  pruneTimer.unref()
  pruneObservabilitySafely(primary)

  const memoDuePushScheduler = createMemoDuePushScheduler(shared)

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
    setConnectionPassword: password => {
      connectionAuth.setPassword(password)
      for (const context of shared.contexts.values()) {
        for (const response of context.changeStreams.keys()) response.end()
        context.changeStreams.clear()
      }
    },
    close: () => new Promise(resolve => {
      clearInterval(heartbeatTimer)
      clearInterval(observationTimer)
      clearInterval(pruneTimer)
      memoDuePushScheduler.stop()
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
          for (const context of shared.contexts.values()) {
            flushClientObservations(context)
            context.db.close()
          }
          shared.contexts.clear()
          accountsDb.close()
        }
        resolve()
      })
    }),
  }
}


/**
 * 只认 TCP 连接的对端地址。服务直接监听局域网，前面没有反向代理，
 * X-Forwarded-For 是客户端随便填的——以前优先读它，换个值就能绕过登录失败限流。
 */
function getClientAddress(req: IncomingMessage): string {
  return normalizeClientAddress(req.socket?.remoteAddress) || '127.0.0.1'
}

function createSession(context: ApiContext, req: IncomingMessage, userId: number) {
  const token = generateToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
  createUserSession(
    context.db,
    userId,
    hashToken(token),
    expiresAt,
    String(req.headers['user-agent'] ?? ''),
    getClientAddress(req),
  )
  return { token, expiresAt }
}

/**
 * 用户名不存在时也跑一遍同样代价的 scrypt，免得靠响应快慢判断「这个用户名存不存在」。
 * 懒生成：第一次有人输错用户名时才算这一次哈希
 */
let dummyPasswordHash = ''
function burnPasswordCheck(password: string) {
  if (!dummyPasswordHash) dummyPasswordHash = hashPassword(crypto.randomBytes(16).toString('hex'))
  verifyPassword(password, dummyPasswordHash)
}

/* ── 不需要登录的接口 ─────────────────────────────────────────────────────
   它们用主库连接：主库 ATTACH 了账号库，读写账号表都落到账号库 */

const publicRoutes: RouteDef[] = [
  {
    method: 'GET', path: '/api/health', auth: 'public',
    handler: ({ context, req, url }) => {
      // 带了有效会话：返回这个人当前门店的库版本（前端按门店存），并记为在线
      const token = extractBearerToken(req)
      let healthContext = context
      let user: User | undefined
      if (token) {
        const validSession = findValidSessionByTokenHash(context.db, hashToken(token))
        if (validSession) {
          touchSessionThrottled(context, validSession.id)
          user = validSession.user
          ;(req as any).currentUser = user
          trackClient(context, req)
          try { healthContext = resolveRequestStore(context.shared, req, url, user) } catch { /* 门店不对就按主库答 */ }
        }
      }
      // 没登录只给版本号和库版本（客户端版本校验、测试连接要用），
      // 在线用户名单、局域网各客户端 IP 只给登录用户
      if (!user) return getPublicHealthStatus(healthContext)
      return getHealthStatus(healthContext, req)
    },
  },
  // 客户端自动升级：版本不一致时登录不进去，所以这两个不要登录。安装包本来就是发给店里每台电脑的，不算机密
  {
    method: 'GET', path: '/api/client-update', auth: 'public',
    handler: ({ context }) => {
      const pkg = readUpdatePackage(context.shared.updatesDir)
      return {
        serverVersion: packageJson.version,
        package: pkg && { version: pkg.version, size: pkg.size, sha512: pkg.sha512 },
      }
    },
  },
  {
    method: 'GET', path: '/api/client-update/download', auth: 'public',
    handler: async ({ context, res }) => {
      const pkg = readUpdatePackage(context.shared.updatesDir)
      if (!pkg) throw httpError(404, 'UPDATE_PACKAGE_MISSING', '主机还没有导入安装包')
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(pkg.size),
        'X-Update-Version': pkg.version,
      })
      await pipeline(fs.createReadStream(installerPath(context.shared.updatesDir!, pkg)), res)
    },
  },
  {
    method: 'GET', path: '/api/auth/status', auth: 'public',
    handler: ({ db }) => ({ setupRequired: countUsers(db) === 0 }),
  },
  {
    method: 'POST', path: '/api/auth/setup', auth: 'public',
    handler: async ({ body, context, db, req }) => {
      if (countUsers(db) > 0) throw httpError(409, 'SETUP_NOT_ALLOWED', '系统已有用户，不能进行重复初始化')
      const data = await body()
      const passwordValidation = validatePassword(data?.password)
      if (!passwordValidation.valid) throw httpError(422, 'VALIDATION_ERROR', passwordValidation.message ?? '密码无效')
      const admin = setupInitialAdmin(db, data, hashPassword(String(data.password)))
      // 第一个组织（门店）认领主库
      ensurePrimaryStore(context.shared.accountsDb, context.shared.primaryDbPath)
      return { user: admin, ...createSession(context, req, admin.id) }
    },
  },
  {
    method: 'POST', path: '/api/auth/login', auth: 'public',
    handler: async ({ body, context, db, req }) => {
      const clientAddr = getClientAddress(req)
      const rateLimit = checkLoginRateLimit(clientAddr)
      if (!rateLimit.allowed) {
        throw httpError(429, 'TOO_MANY_REQUESTS', `尝试失败次数过多，请 ${rateLimit.remainingSeconds} 秒后再试`)
      }

      const data = await body()
      const username = String(data?.username ?? '').trim()
      const password = String(data?.password ?? '')

      const userWithHash = getUserByUsername(db, username)
      if (!userWithHash) burnPasswordCheck(password)
      if (!userWithHash || !verifyPassword(password, userWithHash.passwordHash)) {
        recordFailedLoginAttempt(clientAddr)
        throw httpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误')
      }
      if (!userWithHash.isActive) throw httpError(403, 'ACCOUNT_DISABLED', '账号已被禁用')

      resetFailedLoginAttempt(clientAddr)
      updateUserLastLogin(db, userWithHash.id)
      const { passwordHash: _, ...safeUser } = userWithHash
      return { user: safeUser, ...createSession(context, req, userWithHash.id) }
    },
  },
]

/* ── 和服务端运行状态相关的登录后接口 ── */

const serverRoutes: RouteDef[] = [
  // 请求失败记录、客户端版本分布、所有客户端地址：只给管理员
  {
    method: 'GET', path: '/api/diagnostics/observability', auth: 'admin', versionCheck: false,
    handler: ({ context, query }) => {
      flushClientObservations(context)
      return {
        ...getApiObservabilitySummary(context.db, readOptionalNumber(query('limit'))),
        syncRecovery: {
          required: context.syncRecoveryRequired,
          reason: context.syncRecoveryReason,
          since: context.syncRecoverySince,
        },
      }
    },
  },
  {
    method: 'GET', path: '/api/events', auth: 'user',
    handler: ({ context, req, res, url }) => { openDataChangeStream(context, req, res, url) },
  },
]

/** 全部路由声明（route-auth.test.ts 用它审查每条写接口的权限） */
export const ROUTE_DEFINITIONS: ReadonlyArray<RouteDef> = [
  ...publicRoutes,
  ...serverRoutes,
  ...identityRoutes,
  ...stockRoutes,
  ...salesRoutes,
  ...financeRoutes,
  ...catalogRoutes,
  ...systemRoutes,
  ...analyticsRoutes,
  ...legacyRoutes,
]

const ROUTES = compileRoutes([...ROUTE_DEFINITIONS])

function respond(res: ServerResponse, result: unknown) {
  if (res.headersSent || res.writableEnded) return
  sendJson(res, 200, { ok: true, data: result === undefined ? null : result })
}

async function routeRequest(shared: ServerShared, req: IncomingMessage, res: ServerResponse) {
  const primary = openStoreContext(shared, shared.primaryDbPath)
  setCorsHeaders(res, req)
  trackClient(primary, req)
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url ?? '/', 'http://localhost')
  const method = req.method ?? 'GET'
  const match = matchRoute(ROUTES, method, url.pathname)

  if (match && match.def.auth === 'public') {
    const result = await match.def.handler(createBaseContext(req, res, url, match.params, primary))
    respond(res, result)
    return
  }

  // --- 登录校验 ---
  const token = extractBearerToken(req, url)
  if (!token) throw httpError(401, 'AUTH_REQUIRED', '需要身份认证')
  const tokenHash = hashToken(token)
  const validSession = findValidSessionByTokenHash(primary.db, tokenHash)
  if (!validSession) throw httpError(401, 'INVALID_SESSION', '会话无效或已过期')

  touchSessionThrottled(primary, validSession.id)
  const user = validSession.user
  ;(req as any).currentUser = user
  ;(req as any).currentTokenHash = tokenHash

  // 登录后的一切都在这个人当前门店的库里做
  const storeContext = resolveRequestStore(shared, req, url, user)
  ;(req as any).storeContext = storeContext
  trackClient(storeContext, req)

  if (!match) throw httpError(404, 'NOT_FOUND', 'API route not found')
  const def = match.def as Exclude<RouteDef, { auth: 'public' }>

  return requestContextStore.run({ currentUser: user }, async () => {
    authorizeRoute(storeContext.db, def.auth, user)
    if (def.versionCheck !== false && isWriteMethod(method)) assertCompatibleMutationClient(storeContext, req)
    const ctx: RouteContext = { ...createBaseContext(req, res, url, match.params, storeContext), user }
    respond(res, await def.handler(ctx))
  })
}

/*
 * 每个请求都要做的记录（客户端在线、客户端版本、会话最后活跃时间）只在内存里更新，
 * 定时批量落库。以前每个请求都同步写 2~4 次库，还带一次整表扫描的过期清理，
 * 和真正的业务写入抢 SQLite 的写锁。
 */
const SESSION_TOUCH_INTERVAL_MS = 60_000
export const OBSERVATION_FLUSH_INTERVAL_MS = 30_000
export const OBSERVABILITY_PRUNE_INTERVAL_MS = 60 * 60_000

/** 会话的 last_seen_at 只用来显示「最近活动」，一分钟内最多写一次 */
function touchSessionThrottled(context: ApiContext, sessionId: number) {
  const touches = context.shared.sessionTouches
  const now = Date.now()
  if (now - (touches.get(sessionId) ?? 0) < SESSION_TOUCH_INTERVAL_MS) return
  touches.set(sessionId, now)
  if (touches.size > 1000) {
    for (const [id, at] of touches) if (now - at >= SESSION_TOUCH_INTERVAL_MS) touches.delete(id)
  }
  touchUserSession(context.db, sessionId)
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

  const clientId = String(req.headers['x-client-id'] ?? '').trim()
  const clientVersion = String(req.headers['x-client-version'] ?? '').trim()
  const key = clientId ? `id:${clientId}` : `address:${address}`
  const pending = context.pendingClientObservations.get(key)
  const observedAt = new Date().toISOString()
  if (pending) {
    pending.requestCount += 1
    pending.observedAt = observedAt
    pending.clientVersion = clientVersion
    pending.clientAddress = address
  } else {
    context.pendingClientObservations.set(key, { clientId, clientVersion, clientAddress: address, requestCount: 1, observedAt })
  }
  pruneInactiveClients(context)
  pruneInactiveUsers(context)
}

/** 把内存里攒的客户端访问记录一次写进库 */
function flushClientObservations(context: ApiContext) {
  if (context.pendingClientObservations.size === 0) return
  const batch = Array.from(context.pendingClientObservations.values())
  context.pendingClientObservations.clear()
  try {
    context.db.transaction(() => {
      for (const observation of batch) recordApiClientObservation(context.db, observation)
    })()
  } catch (error) {
    console.error('[observability] client observation flush failed:', error)
  }
}

function pruneObservabilitySafely(context: ApiContext) {
  try {
    pruneApiObservability(context.db)
  } catch (error) {
    console.error('[observability] prune failed:', error)
  }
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
      res.write(`id: ${event.sequence}\nevent: change\ndata: ${JSON.stringify({
        ...event, revision: event.sequence, databaseGeneration: getDatabaseGeneration(context.db),
      })}\n\n`)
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
    receiptLedgerIds: metadata.receiptLedgerIds ?? [],
    sourceClientId,
  })
  context.changeRevision = change.sequence
  const event = JSON.stringify({
    revision: change.sequence,
    topics: change.topics,
    affectedDates: change.affectedDates,
    accountSyncKeys: change.accountSyncKeys,
    depositIds: change.depositIds,
    receiptLedgerIds: change.receiptLedgerIds,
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

/**
 * 把抛出来的错误变成给客户端的响应。
 *
 * · 带 statusCode 的是业务代码有意抛的（校验 422、权限 403、冲突 409……），原样返回
 * · SQLite 约束冲突（唯一键、外键）→ 409，给一句人话，不把表名、列名丢到界面上
 * · 金额格式错误（MoneyValueError）→ 422
 * · 其余都是没预料到的服务端故障 → 500，只给通用提示 + 请求编号，
 *   原始信息写进服务端日志和请求记录，不回传（可能带 SQL 片段、文件路径）
 */
export function toClientError(error: any, requestId: string): {
  statusCode: number
  code: string
  message: string
  details?: unknown
  internalDetails?: unknown
} {
  const statusCode = Number(error?.statusCode)
  if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600) {
    return {
      statusCode,
      code: String(error?.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR')),
      message: String(error?.message ?? ''),
      details: error?.details,
    }
  }
  const sqliteCode = String(error?.code ?? '')
  if (sqliteCode.startsWith('SQLITE_CONSTRAINT')) {
    return {
      statusCode: 409,
      code: 'CONSTRAINT_CONFLICT',
      message: '保存失败：数据与已有记录冲突（重复或仍被引用），请刷新后重试',
      internalDetails: { sqliteCode, message: String(error?.message ?? '') },
    }
  }
  if (error?.name === 'MoneyValueError') {
    return { statusCode: 422, code: 'VALIDATION_ERROR', message: String(error.message) }
  }
  console.error(`[api] unexpected error (request ${requestId}):`, error)
  return {
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: `服务器内部错误，请稍后重试（请求编号 ${requestId.slice(0, 8)}）`,
    internalDetails: { message: error instanceof Error ? error.message : String(error) },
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

  if (pathname.startsWith('/api/purchases')) { topics.add('purchases'); topics.add('account') }
  if (pathname.startsWith('/api/purchase-orders') || pathname.startsWith('/api/purchase-pickup')) topics.add('purchases')
  if (pathname.startsWith('/api/quotes')) topics.add('quotes')
  if (pathname.startsWith('/api/todos')) topics.add('todos')
  if (pathname.startsWith('/api/attendance')) topics.add('attendance')
  if (pathname.startsWith('/api/account-entries')) {
    topics.add('purchases')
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
  // 客户合并会迁移工地归属并改变每日流水里关联账本的客户展示名
  if (pathname === '/api/debt/customers/merge') {
    topics.add('debt-ledgers')
    topics.add('account')
  }
  // 忽略/关联会动 account_entries 的标记和 debt_transactions 的来源，两头都要刷
  if (pathname.startsWith('/api/debt/payment-reminders')) {
    topics.add('debt-ledgers')
    topics.add('debt-customers')
    topics.add('account')
  }
  if (pathname.startsWith('/api/debt/ledgers') || pathname.startsWith('/api/debt/transactions')) {
    topics.add('debt-ledgers')
    topics.add('debt-customers')
    if (((req as MutationRequest).mutationMetadata?.affectedDates?.length ?? 0) > 0) topics.add('account')
    if (pathname.startsWith('/api/debt/transactions')) topics.add('deposits')
  }
  if (pathname.startsWith('/api/stock') || pathname.startsWith('/api/warehouses') || pathname.startsWith('/api/admin/warehouses')) topics.add('stock')
  // 入库过账会改进货记录的 received_qty / submit_status / stock_status，
  // 进货工作台要跟着刷，所以两个 topic 都发
  if (pathname.startsWith('/api/stock-inbound')) topics.add('purchases')
  // 销售出库单的定金抵扣存草稿时就占用定金，定金列表要跟着刷
  if (pathname.startsWith('/api/sales-orders')) {
    topics.add('deposits')
    if (method === 'POST' && /\/(post|reverse)$/.test(pathname)) topics.add('stock')
    if (method === 'POST' && pathname.endsWith('/reverse')) {
      topics.add('debt-ledgers')
      topics.add('debt-customers')
    }
    // 收银台登记付款会写每日流水（money/salesPaymentEntries.ts）
    if (((req as MutationRequest).mutationMetadata?.affectedDates?.length ?? 0) > 0) topics.add('account')
  }
  // 盘点过账会改库存，但过账本身不改商品档案——只刷 stock 即可
  if (pathname.startsWith('/api/goods')) topics.add('goods')
  // 编号合并：转移库存、删除商品档案、改挂报价单
  if (pathname.startsWith('/api/goods-merge')) {
    topics.add('stock')
    topics.add('quotes')
  }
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

function getPublicHealthStatus(context: ApiContext) {
  return {
    status: 'ok',
    version: packageJson.version,
    databaseGeneration: getDatabaseGeneration(context.db),
  }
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
