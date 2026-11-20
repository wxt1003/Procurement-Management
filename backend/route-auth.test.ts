/**
 * 路由权限审查。
 *
 * 1. 静态：所有「普通登录用户就能写」的接口锁成下面这份清单。新加一条写接口时，
 *    要么给它声明权限（admin / 业务权限点），要么有意识地把它加进清单——
 *    不能再像以前那样，忘了写权限检查就默认谁都能调。
 * 2. 动态：起一个真服务，用没有任何权限的普通账号逐个调管理员接口，确认后端真的拦了。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { ROUTE_DEFINITIONS, startApiServer, type ApiServerHandle } from './server'
import { isWriteMethod } from './router'

/** 普通登录用户可调的写接口（草稿级操作、日常记账、档案与字典维护） */
const USER_WRITE_ROUTES = [
  'DELETE /api/attendance/employees/:id',
  'DELETE /api/debt/ledgers/:id/transactions/:txId',
  'DELETE /api/goods-specs/*name',
  'DELETE /api/goods-units/*name',
  'DELETE /api/goods/:id',
  'DELETE /api/price-tiers/*code',
  // 撤销付款：和登记付款、更正已付同级（2026-10-21）
  'DELETE /api/quotes/:id',
  'DELETE /api/sales-orders/:id',
  'DELETE /api/settings/dot-matrix/:kind/presets',
  'DELETE /api/settings/payment-methods/*name',
  'DELETE /api/settings/purchase-fee-names/*name',
  'DELETE /api/settings/sales-fee-names/*name',
  'DELETE /api/settings/storage-locations/*name',
  'DELETE /api/spec-profiles/:id',
  'DELETE /api/stock-counts/:id',
  'DELETE /api/supplier-types/*name',
  'DELETE /api/suppliers/:id',
  'DELETE /api/todos/:id',
  // 数据分析 AI：只读业务数据，写的只是简报表和调用记录；毛利在工具里按「查看成本」权限拦（2026-10-12）
  'POST /api/analytics/ai/ask',
  'POST /api/analytics/ai/brief',
  'POST /api/attendance/employees',
  'POST /api/attendance/salary/access',
  'POST /api/auth/logout',
  'POST /api/debt/customers',
  'POST /api/debt/customers/with-ledger',
  'POST /api/debt/ledgers',
  'POST /api/debt/ledgers/:id/archive',
  'POST /api/debt/payment-reminders/ignore',
  'POST /api/debt/payment-reminders/restore',
  'POST /api/debt/transactions',
  'POST /api/goods',
  'POST /api/goods-specs',
  'POST /api/goods-units',
  'POST /api/price-tiers',
  'POST /api/quotes',
  'POST /api/sales-orders',
  'POST /api/sales-orders/:id/void',
  'POST /api/settings/dot-matrix/:kind/presets',
  'POST /api/settings/payment-methods',
  'POST /api/settings/purchase-fee-names',
  'POST /api/settings/sales-fee-names',
  'POST /api/settings/storage-locations',
  'POST /api/spec-profiles',
  'POST /api/spec-profiles/:id/default',
  'POST /api/spec-profiles/rename',
  'POST /api/stock-counts',
  'POST /api/stock-counts/:id/void',
  'POST /api/stock-counts/import-preview',
  'POST /api/supplier-types',
  'POST /api/suppliers',
  'POST /api/todos',
  'PUT /api/attendance/employees/:id',
  'PUT /api/attendance/records',
  'PUT /api/attendance/salary',
  'PUT /api/auth/password',
  // 只改自己的显示名称、头像（门店、管理员身份不认）
  'PUT /api/auth/profile',
  'PUT /api/debt/customers/:id',
  'PUT /api/debt/customers/:id/active',
  'PUT /api/debt/ledgers/:id',
  'PUT /api/debt/transactions/:id',
  'PUT /api/goods/:id',
  'PUT /api/goods/:id/prices',
  'PUT /api/price-tiers/*code',
  'PUT /api/quotes/:id',
  'PUT /api/quotes/:id/status',
  'PUT /api/sales-orders/:id',
  // 只改业务员、送货信息，不动库存和金额，和改草稿同级
  'PUT /api/sales-orders/:id/more-info',
  'PUT /api/settings/doc-print',
  // 针式打印四联排版：和单据打印设置同一级别，登录即可改
  'PUT /api/settings/dot-matrix/:kind',
  // 停用 / 启用付款方式：和增删、排序同级（字典是日常维护）
  'PUT /api/settings/payment-methods/active',
  'PUT /api/settings/payment-methods/order',
  'PUT /api/settings/quote-company-info',
  'PUT /api/settings/purchase-fee-names/order',
  'PUT /api/settings/sales-fee-names/order',
  'PUT /api/settings/storage-locations/order',
  'PUT /api/spec-profiles/:id',
  'PUT /api/stock-counts/:id',
  'PUT /api/supplier-types/*name',
  'PUT /api/suppliers/:id',
  'PUT /api/todos/:id',
  'PUT /api/todos/reorder',
]

/** 必须只给系统管理员的接口：系统配置、备份、重建、账号、安全码、诊断 */
const ADMIN_ROUTES = [
  'GET /api/diagnostics/observability',
  'POST /api/logs',
  'DELETE /api/logs',
  'PUT /api/settings/payment-initial-balances',
  'POST /api/attendance/salary/password',
  'PUT /api/attendance/salary/password',
  'POST /api/settings/database-rebuild/password',
  'POST /api/settings/database-rebuild',
  'POST /api/settings/database-backup',
  'GET /api/settings/database-backup/config',
  'POST /api/settings/database-backup/config',
  'GET /api/users',
  'POST /api/users',
  'PUT /api/users/:id',
  'PUT /api/users/:id/status',
  'POST /api/users/:id/password',
  'PUT /api/users/:id/permissions',
]

// 客户端升级的两个只读接口：版本不一致时登录不进去，只能不要登录（见 server.ts）
const PUBLIC_ROUTES = [
  'GET /api/health', 'GET /api/auth/status', 'POST /api/auth/setup', 'POST /api/auth/login',
  'GET /api/client-update', 'GET /api/client-update/download',
]

function checkDeclarations() {
  const keyOf = (route: { method: string, path: string }) => `${route.method} ${route.path}`

  const publicRoutes = ROUTE_DEFINITIONS.filter(route => route.auth === 'public').map(keyOf).sort()
  assert.deepEqual(publicRoutes, [...PUBLIC_ROUTES].sort(), '不需要登录的接口只能是这几个')

  const userWrites = ROUTE_DEFINITIONS
    .filter(route => route.auth === 'user' && isWriteMethod(route.method))
    .map(keyOf)
    .sort()
  const expected = [...USER_WRITE_ROUTES].sort()
  const added = userWrites.filter(key => !expected.includes(key))
  const removed = expected.filter(key => !userWrites.includes(key))
  assert.deepEqual(
    { added, removed },
    { added: [], removed: [] },
    '普通用户可写的接口有变化：新增的请先确认是否需要权限，确认后再更新 USER_WRITE_ROUTES',
  )

  for (const key of ADMIN_ROUTES) {
    const route = ROUTE_DEFINITIONS.find(item => keyOf(item) === key)
    assert.ok(route, `路由不存在：${key}`)
    assert.equal(route.auth, 'admin', `${key} 必须只给系统管理员`)
  }

  const payment = ROUTE_DEFINITIONS.find(item => keyOf(item) === 'POST /api/sales-orders/:id/payment')
  assert.ok(payment && typeof payment.auth === 'object', '补登收款必须要业务权限')
}

async function readBody(response: Response) {
  return await response.json() as { ok?: boolean, data?: any, error?: { code?: string, message?: string } }
}

async function checkHttp() {
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-route-auth-'))
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath: path.join(tempDir, 'api.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    const setup = await readBody(await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    }))
    const generation = String((await readBody(await fetch(`${base}/api/health`))).data?.databaseGeneration ?? '')
    const headersFor = (token: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    })
    const admin = headersFor(String(setup.data?.token ?? ''))

    const created = await readBody(await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ username: 'clerk', displayName: '店员', password: 'ClerkPassword123' }),
    }))
    assert.equal(created.ok, true, JSON.stringify(created.error))
    const login = await readBody(await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'clerk', password: 'ClerkPassword123' }),
    }))
    const clerk = headersFor(String(login.data?.token ?? ''))

    const forbidden: Array<[string, string, unknown?]> = [
      ['GET', '/api/diagnostics/observability'],
      ['POST', '/api/logs', { content: 'x' }],
      ['DELETE', '/api/logs', { password: 'whatever' }],
      ['PUT', '/api/settings/payment-initial-balances', { balances: { 现金: 100 } }],
      ['POST', '/api/attendance/salary/password', { password: '123456' }],
      ['POST', '/api/settings/database-rebuild/password', { password: '123456' }],
      ['POST', '/api/settings/database-rebuild', { password: '123456' }],
      ['POST', '/api/settings/database-backup'],
      ['GET', '/api/settings/database-backup/config'],
      ['POST', '/api/settings/database-backup/config', { dir: tempDir }],
    ]
    for (const [method, url, body] of forbidden) {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: clerk,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      assert.equal(response.status, 403, `普通用户调 ${method} ${url} 应被拒绝`)
      assert.equal((await readBody(response)).error?.code, 'FORBIDDEN')
    }

    // 普通用户的日常读写照常
    assert.equal((await fetch(`${base}/api/logs`, { headers: clerk })).status, 200)
    assert.equal((await fetch(`${base}/api/settings/payment-methods`, { headers: clerk })).status, 200)

    // 每日流水 / 定金：没有 account.edit 只读——能看，增删改 403；授权后能写
    const today = new Date().toISOString().slice(0, 10)
    assert.equal((await fetch(`${base}/api/account-entries?date=${today}`, { headers: clerk })).status, 200, '只读账号能看流水')
    assert.equal((await fetch(`${base}/api/deposits`, { headers: clerk })).status, 200, '只读账号能看定金')
    const depositBody = JSON.stringify({ date: today, orderNo: 'QX-001', depositAmount: 100, paymentMethod: '现金', address: '权限测试地址' })
    for (const [method, url, body] of [
      ['POST', '/api/deposits', depositBody],
      ['PUT', '/api/deposits/1', depositBody],
      ['DELETE', '/api/deposits/1', undefined],
      ['PUT', '/api/account-entries/day', JSON.stringify({ date: today, entries: [] })],
      ['PUT', '/api/account-entries/reorder', JSON.stringify({ date: today, items: [] })],
      ['PATCH', '/api/account-entries/k1', JSON.stringify({ date: today, entry: {} })],
      ['DELETE', '/api/account-entries/k1', '{}'],
    ] as const) {
      const response = await fetch(`${base}${url}`, { method, headers: clerk, body })
      assert.equal(response.status, 403, `没有 account.edit 调 ${method} ${url} 应被拒绝`)
    }
    const granted = await readBody(await fetch(`${base}/api/users/${created.data?.id}/permissions`, {
      method: 'PUT', headers: admin, body: JSON.stringify({ permissions: ['account.edit'] }),
    }))
    assert.equal(granted.ok, true, JSON.stringify(granted.error))
    const deposit = await readBody(await fetch(`${base}/api/deposits`, { method: 'POST', headers: clerk, body: depositBody }))
    assert.equal(deposit.ok, true, `授权后能新增定金：${JSON.stringify(deposit.error)}`)

    // 进货管理：没有 purchase.view / purchase.edit 读写都 403；只给查看能读不能写；给编辑全能
    assert.equal((await fetch(`${base}/api/purchases`, { headers: clerk })).status, 403, '无进货权限不能看调货记录')
    assert.equal((await fetch(`${base}/api/purchase-orders`, { headers: clerk })).status, 403, '无进货权限不能看采购单')
    const purchaseAnalyticsUrl = `/api/analytics/purchase?from=${today}&to=${today}&prevFrom=${today}&prevTo=${today}`
    assert.equal((await fetch(`${base}${purchaseAnalyticsUrl}`, { headers: clerk })).status, 403, '无进货权限不能看采购分析')
    const grantPurchase = async (keys: string[]) => {
      const result = await readBody(await fetch(`${base}/api/users/${created.data?.id}/permissions`, {
        method: 'PUT', headers: admin, body: JSON.stringify({ permissions: keys }),
      }))
      assert.equal(result.ok, true, JSON.stringify(result.error))
    }
    await grantPurchase(['purchase.view'])
    assert.equal((await fetch(`${base}/api/purchases`, { headers: clerk })).status, 200, '查看权限能看调货记录')
    assert.equal((await fetch(`${base}/api/purchase-orders/stats`, { headers: clerk })).status, 200, '查看权限能看采购单指标')
    assert.equal((await fetch(`${base}${purchaseAnalyticsUrl}`, { headers: clerk })).status, 200, '查看权限能看采购分析')
    for (const [method, url] of [
      ['POST', '/api/purchases'],
      ['PUT', '/api/purchases/1'],
      ['DELETE', '/api/purchases/1'],
      ['POST', '/api/purchase-orders'],
      ['PUT', '/api/purchase-orders/1/payment'],
      ['POST', '/api/purchase-pickups'],
    ] as const) {
      const response = await fetch(`${base}${url}`, { method, headers: clerk, body: '{}' })
      assert.equal(response.status, 403, `只有查看权限调 ${method} ${url} 应被拒绝`)
    }
    await grantPurchase(['purchase.edit'])
    assert.equal((await fetch(`${base}/api/purchases`, { headers: clerk })).status, 200, '编辑权限含查看')
    const draftOrder = await readBody(await fetch(`${base}/api/purchase-orders`, {
      method: 'POST', headers: clerk, body: JSON.stringify({ date: today, supplierId: 0, supplierName: '', items: [] }),
    }))
    assert.notEqual(draftOrder.error?.code, 'FORBIDDEN', '编辑权限能开采购单')

    // 未登录的健康检查只给版本信息，不给在线用户名单和客户端 IP
    const publicHealth = await readBody(await fetch(`${base}/api/health`))
    assert.deepEqual(Object.keys(publicHealth.data).sort(), ['databaseGeneration', 'status', 'version'])
    const privateHealth = await readBody(await fetch(`${base}/api/health`, { headers: clerk }))
    assert.ok(Array.isArray(privateHealth.data.onlineUsers), '登录后照常返回在线用户')

    // ?token= 只在 SSE 接口上认，其他接口一律 401
    const clerkToken = String(login.data?.token ?? '')
    assert.equal((await fetch(`${base}/api/goods?token=${clerkToken}`)).status, 401)

    // CORS 白名单：Electron 的 file:// 页面（Origin: null）和本机开发服务器可以，其他网站不行
    const corsOf = async (origin: string) => (await fetch(`${base}/api/health`, { headers: { Origin: origin } }))
      .headers.get('access-control-allow-origin')
    assert.equal(await corsOf('null'), 'null')
    assert.equal(await corsOf('http://127.0.0.1:5173'), 'http://127.0.0.1:5173')
    assert.equal(await corsOf('http://evil.example'), null)

    // 未登录 → 401；登录后不存在的接口 → 404
    assert.equal((await fetch(`${base}/api/goods`)).status, 401)
    assert.equal((await fetch(`${base}/api/not-exists`, { headers: clerk })).status, 404)
    // :id 只认数字
    assert.equal((await fetch(`${base}/api/goods/abc`, { method: 'PUT', headers: clerk, body: '{}' })).status, 404)

    // 名称里带 % 的字典项：路径参数只解码一次（以前解两次，直接 500）
    const typeName = '100%棉'
    const added = await readBody(await fetch(`${base}/api/supplier-types`, {
      method: 'POST', headers: clerk, body: JSON.stringify({ name: typeName }),
    }))
    assert.equal(added.ok, true, JSON.stringify(added.error))
    const renamed = await readBody(await fetch(`${base}/api/supplier-types/${encodeURIComponent(typeName)}`, {
      method: 'PUT', headers: clerk, body: JSON.stringify({ name: '100%麻' }),
    }))
    assert.equal(renamed.ok, true, JSON.stringify(renamed.error))
    const removed = await fetch(`${base}/api/supplier-types/${encodeURIComponent('100%麻')}`, { method: 'DELETE', headers: clerk })
    assert.equal(removed.status, 200)

    // 系统安全码：错 5 次之后第 6 次直接 429，正确密码也要等窗口过去
    const setCode = await fetch(`${base}/api/attendance/salary/password`, {
      method: 'POST', headers: admin, body: JSON.stringify({ password: 'Code123456' }),
    })
    assert.equal(setCode.status, 200)
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await fetch(`${base}/api/logs`, { method: 'DELETE', headers: admin, body: JSON.stringify({ password: 'wrong' }) })
      assert.notEqual(wrong.status, 200)
      assert.notEqual(wrong.status, 429, `第 ${attempt + 1} 次还不该被限流`)
    }
    const locked = await fetch(`${base}/api/logs`, { method: 'DELETE', headers: admin, body: JSON.stringify({ password: 'Code123456' }) })
    assert.equal(locked.status, 429, '安全码连续错 5 次后应限流')

    // 登录限流不能靠伪造 X-Forwarded-For 绕过（放在最后：会把本机地址锁 1 分钟）
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${attempt + 1}` },
        body: JSON.stringify({ username: 'clerk', password: 'wrong-password' }),
      })
    }
    const blocked = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.99' },
      body: JSON.stringify({ username: 'clerk', password: 'ClerkPassword123' }),
    })
    assert.equal(blocked.status, 429, '换 X-Forwarded-For 不能绕过登录限流')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

async function main() {
  checkDeclarations()
  await checkHttp()
  console.log('✅ route-auth tests passed')
}

main().catch(error => {
  console.error('❌ route-auth tests failed:', error)
  process.exit(1)
})
