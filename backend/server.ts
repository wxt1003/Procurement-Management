import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import packageJson from '../package.json'
import {
  addGoodsSpec,
  addGoodsUnit,
  addLog,
  addPaymentMethod,
  addSupplierType,
  archiveDebtLedger,
  backupDatabase,
  createAttendanceEmployee,
  createGoods,
  createPurchase,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createDepositRecord,
  createSupplier,
  clearLogs,
  createTodoTask,
  deleteGoods,
  deleteAttendanceEmployee,
  deleteGoodsSpec,
  deleteGoodsUnit,
  deletePurchase,
  deleteDebtTransaction,
  deleteDepositRecord,
  deleteSupplier,
  deletePaymentMethod,
  deleteSupplierType,
  deleteTodoTask,
  getGoods,
  getAttendanceEmployees,
  getAttendanceRecords,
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
  getDebtSalesOrders,
  getDepositRecord,
  getDepositRecords,
  getAccountEntriesByDate,
  getAccountEntrySummary,
  getLinkedDebtOrderRefs,
  getPaymentBalancesBeforeDate,
  getPaymentInitialBalanceStatus,
  getPaymentMethods,
  getPaymentInitialBalances,
  getPurchaseAddresses,
  getPurchases,
  getSupplierTypes,
  getSuppliers,
  getTodoTasks,
  openAppDatabase,
  rebuildDatabase,
  reorderTodoTasks,
  searchGoodsByCode,
  saveAccountEntriesForDate,
  saveAttendanceRecord,
  setDatabaseRebuildPassword,
  setPaymentInitialBalances,
  setDebtCustomerActive,
  updateDebtCustomer,
  updateDebtLedger,
  updateDebtTransaction,
  updateDepositRecord,
  updateAttendanceEmployee,
  updateGoods,
  updatePurchase,
  updateSupplier,
  updateTodoTask,
  debtOrderNoExists,
  type AppDatabase,
} from './db'
import { readJsonBody, readOptionalNumber, readRouteId, sendJson, setCorsHeaders } from './http'
import {
  readDepositFilters,
  readGoodsFilters,
  readLogFilters,
  readPurchaseFilters,
  readSupplierFilters,
  readTodoFilters,
} from './requestFilters'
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
  dbPath: string
  clients: Map<string, number>
}

const DEFAULT_HOST = '0.0.0.0'
const DEFAULT_PORT = 31230

export async function startApiServer(options: ApiServerOptions): Promise<ApiServerHandle> {
  const host = options.host ?? DEFAULT_HOST
  const port = options.port ?? Number(process.env.PROCUREMENT_API_PORT || DEFAULT_PORT)
  const db = openAppDatabase(options.dbPath)
  const context: ApiContext = { db, dbPath: options.dbPath, clients: new Map() }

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
    baseUrl: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise(resolve => {
      server.close(async () => {
        try {
          await backupDatabase(db, options.dbPath, 'auto')
        } catch (error) {
          console.error('[db] auto backup failed:', error)
        } finally {
          db.close()
        }
        resolve()
      })
    }),
  }
}

async function routeRequest(context: ApiContext, req: IncomingMessage, res: ServerResponse) {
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
    sendJson(res, 200, { ok: true, data: getHealthStatus(context, req) })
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

  if (req.method === 'GET' && pathname === '/api/account-entries/linked-debt-orders') {
    sendJson(res, 200, { ok: true, data: getLinkedDebtOrderRefs(context.db) })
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

  if (req.method === 'GET' && pathname === '/api/deposits') {
    sendJson(res, 200, { ok: true, data: getDepositRecords(context.db, readDepositFilters(url)) })
    return
  }

  if (req.method === 'POST' && pathname === '/api/deposits') {
    const body = await readJsonBody(req)
    sendJson(res, 200, { ok: true, data: createDepositRecord(context.db, body) })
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
    sendJson(res, 200, { ok: true, data: updateDepositRecord(context.db, id, body) })
    return
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/deposits/')) {
    const id = readRouteId(pathname, '/api/deposits/')
    sendJson(res, 200, { ok: true, data: deleteDepositRecord(context.db, id) })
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

  if (req.method === 'GET' && pathname === '/api/debt/sales-orders') {
    sendJson(res, 200, { ok: true, data: getDebtSalesOrders(context.db, url.searchParams.get('query') || '') })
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

  if (req.method === 'POST' && pathname === '/api/settings/database-backup') {
    sendJson(res, 200, { ok: true, data: await backupDatabase(context.db, context.dbPath, 'manual') })
    return
  }

  sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'API route not found' } })
}

function trackClient(context: ApiContext, req: IncomingMessage) {
  const address = normalizeClientAddress(req.socket.remoteAddress)
  if (!address) return
  context.clients.set(address, Date.now())
  pruneInactiveClients(context)
}

function getHealthStatus(context: ApiContext, req: IncomingMessage) {
  pruneInactiveClients(context)
  const clientAddress = normalizeClientAddress(req.socket.remoteAddress)
  const lanClients = Array.from(context.clients.keys()).filter(address => !isLocalAddress(address))
  return {
    status: 'ok',
    version: packageJson.version,
    clientAddress,
    isLocalClient: isLocalAddress(clientAddress),
    lanClientCount: lanClients.length,
    lanClients,
  }
}

function pruneInactiveClients(context: ApiContext) {
  const cutoff = Date.now() - 30_000
  for (const [address, lastSeen] of context.clients) {
    if (lastSeen < cutoff) context.clients.delete(address)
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
