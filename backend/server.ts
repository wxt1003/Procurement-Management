import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import {
  addGoodsSpec,
  addGoodsUnit,
  addLog,
  addPaymentMethod,
  addSupplierType,
  archiveDebtLedger,
  createGoods,
  createPurchase,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createSupplier,
  clearLogs,
  deleteGoods,
  deleteGoodsSpec,
  deleteGoodsUnit,
  deletePurchase,
  deleteDebtTransaction,
  deleteSupplier,
  deletePaymentMethod,
  deleteSupplierType,
  getGoods,
  getGoodsStats,
  getGoodsSpecs,
  getGoodsUnits,
  getLogs,
  getDatabaseRebuildStatus,
  getDashboardStats,
  getDebtCustomers,
  getDebtLedgerTransactions,
  getDebtLedgers,
  getDebtLedgersByCustomer,
  getAccountEntriesByDate,
  getAccountEntrySummary,
  getPaymentBalancesBeforeDate,
  getPaymentInitialBalanceStatus,
  getPaymentMethods,
  getPaymentInitialBalances,
  getPurchaseAddresses,
  getPurchases,
  getSupplierTypes,
  getSuppliers,
  openAppDatabase,
  rebuildDatabase,
  searchGoodsByCode,
  saveAccountEntriesForDate,
  setDatabaseRebuildPassword,
  setPaymentInitialBalances,
  setDebtCustomerActive,
  updateDebtCustomer,
  updateDebtLedger,
  updateDebtTransaction,
  updateGoods,
  updatePurchase,
  updateSupplier,
  debtOrderNoExists,
  type AppDatabase,
  type GoodsFilters,
  type LogFilters,
  type PurchaseFilters,
  type SupplierFilters,
} from './db'

export interface ApiServerOptions {
  dbPath: string
  host?: string
  port?: number
}

export interface ApiServerHandle {
  baseUrl: string
  close: () => Promise<void>
}

interface ApiContext {
  db: AppDatabase
}

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 31230

export async function startApiServer(options: ApiServerOptions): Promise<ApiServerHandle> {
  const host = options.host ?? DEFAULT_HOST
  const port = options.port ?? Number(process.env.PROCUREMENT_API_PORT || DEFAULT_PORT)
  const db = openAppDatabase(options.dbPath)
  const context: ApiContext = { db }

  const server = http.createServer((req, res) => {
    routeRequest(context, req, res).catch(error => {
      sendJson(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: error?.message ?? String(error) } })
    })
  })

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
    baseUrl: `http://${host}:${actualPort}`,
    close: () => new Promise(resolve => {
      server.close(() => {
        db.close()
        resolve()
      })
    }),
  }
}

async function routeRequest(context: ApiContext, req: IncomingMessage, res: ServerResponse) {
  setCorsHeaders(res)
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = decodeURIComponent(url.pathname)

  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, data: { status: 'ok' } })
    return
  }

  if (req.method === 'GET' && pathname === '/api/settings/payment-methods') {
    sendJson(res, 200, { ok: true, data: getPaymentMethods(context.db) })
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
    sendJson(res, 200, { ok: true, data: clearLogs(context.db) })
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
    sendJson(res, 200, { ok: true, data: getDashboardStats(context.db) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries') {
    sendJson(res, 200, { ok: true, data: getAccountEntriesByDate(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries/summary') {
    sendJson(res, 200, { ok: true, data: getAccountEntrySummary(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'GET' && pathname === '/api/account-entries/payment-balances-before') {
    sendJson(res, 200, { ok: true, data: getPaymentBalancesBeforeDate(context.db, url.searchParams.get('date')) })
    return
  }

  if (req.method === 'PUT' && pathname === '/api/account-entries/day') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: saveAccountEntriesForDate(context.db, body?.date, body?.entries) })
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

  if (req.method === 'GET' && pathname === '/api/debt/customers') {
    sendJson(res, 200, { ok: true, data: getDebtCustomers(context.db, { includeInactive: url.searchParams.get('includeInactive') === 'true' }) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/debt/customers') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDebtCustomer(context.db, body) })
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

  if (req.method === 'POST' && pathname === '/api/debt/transactions') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDebtTransaction(context.db, body) })
    return
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/debt/transactions/')) {
    const id = readRouteId(pathname, '/api/debt/transactions/')
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: updateDebtTransaction(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/debt/ledgers/') && pathname.includes('/transactions/')) {
    const match = pathname.match(/^\/api\/debt\/ledgers\/(\d+)\/transactions\/(\d+)$/)
    if (!match) throw new Error('无效的 ID')
    deleteDebtTransaction(context.db, Number(match[1]), Number(match[2]))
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
    sendJson(res, 200, { ok: true, data: searchGoodsByCode(context.db, url.searchParams.get('code') || '') })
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

  if (req.method === 'DELETE' && pathname.startsWith('/api/supplier-types/')) {
    const name = pathname.slice('/api/supplier-types/'.length)
    deleteSupplierType(context.db, name)
    sendJson(res, 200, { ok: true, data: null })
    return
  }

  if (req.method === 'POST' && pathname === '/api/settings/payment-methods') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: addPaymentMethod(context.db, body?.name) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/settings/payment-methods/')) {
    const name = pathname.slice('/api/settings/payment-methods/'.length)
    deletePaymentMethod(context.db, name)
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

  sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'API route not found' } })
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

function readSupplierFilters(url: URL): SupplierFilters {
  return {
    type: url.searchParams.get('type') || undefined,
    name: url.searchParams.get('name') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

function readGoodsFilters(url: URL): GoodsFilters {
  return {
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    code: url.searchParams.get('code') || undefined,
    spec: url.searchParams.get('spec') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

function readLogFilters(url: URL): LogFilters {
  return {
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    search: url.searchParams.get('search') || undefined,
    category: url.searchParams.get('category') || undefined,
    action: url.searchParams.get('action') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

function readPurchaseFilters(url: URL): PurchaseFilters {
  return {
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    stockStatus: readOptionalNumber(url.searchParams.get('stockStatus')),
    payStatus: readOptionalNumber(url.searchParams.get('payStatus')),
    search: url.searchParams.get('search') || undefined,
    qtyDirection: url.searchParams.get('qtyDirection') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

function readOptionalNumber(value: string | null) {
  if (value == null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

function readRouteId(pathname: string, prefix: string) {
  const id = Number(pathname.slice(prefix.length))
  if (!Number.isInteger(id) || id <= 0) throw new Error('无效的 ID')
  return id
}

async function readJsonBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}
