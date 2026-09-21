/**
 * 库存与盘点的 API 冒烟测试。
 *
 * 这一层专门抓**编译查不出、运行才炸**的问题：
 * · 路由顺序（`/api/stock-counts/next-number` 会不会被 `/api/stock-counts/:id` 前缀吃掉）
 * · 权限拦截是否真的在后端生效，而不是只靠前端藏按钮
 * · view.cost 脱敏在 HTTP 边界上是否真的把成本置成了 null
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { startApiServer, type ApiServerHandle } from './server'

async function readResponse(response: Response) {
  return await response.json() as {
    ok?: boolean
    data?: any
    error?: { code?: string, message?: string }
  }
}

async function readOk(response: Response, label: string) {
  const body = await readResponse(response)
  assert.equal(body.ok, true, `${label} 失败 (${response.status}): ${JSON.stringify(body.error ?? body)}`)
  return body
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-api-'))
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath: path.join(tempDir, 'api.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl

    const setup = await readResponse(await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '系统管理员', password: 'AdminPassword123' }),
    }))
    const health = await readResponse(await fetch(`${base}/api/health`))
    const generation = String(health.data?.databaseGeneration ?? '')
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(setup.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    }

    /* ── 1. 基础只读接口 ─────────────────────────────────────── */
    const warehouses = await readOk(await fetch(`${base}/api/warehouses`, { headers: adminHeaders }), '仓库列表')
    assert.equal(warehouses.data.length, 1, '应有一个种下的默认仓库')
    const warehouseId = warehouses.data[0].id

    const emptyBalances = await readOk(await fetch(`${base}/api/stock/balances`, { headers: adminHeaders }), '空结存')
    assert.deepEqual(emptyBalances.data, [])

    const stats = await readOk(await fetch(`${base}/api/stock/stats`, { headers: adminHeaders }), '库存指标')
    assert.equal(stats.data.activeGoodsCount, 0)
    assert.equal(stats.data.dfRatio, 0)

    /* ── 2. 路由顺序：具名子路径不能被 :id 前缀吃掉 ─────────── */
    const nextNo = await readOk(
      await fetch(`${base}/api/stock-counts/next-number`, { headers: adminHeaders }),
      'next-number 路由',
    )
    assert.match(String(nextNo.data), /^PD-\d{8}-\d{4}$/, 'next-number 必须排在 /api/stock-counts/:id 之前')

    /* ── 3. 建档 → 盘点建账 → 过账 ──────────────────────────── */
    const goods = await readOk(await fetch(`${base}/api/goods`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 }),
    }), '新增商品')
    const goodsId = goods.data.id

    const preview = await readOk(await fetch(`${base}/api/stock-counts/import-preview`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        warehouseId,
        rows: [
          { code: '84301', colorCode: '2605', actualQty: '700' },
          { code: '不存在', colorCode: '', actualQty: '5' },
        ],
      }),
    }), '导入预检')
    assert.equal(preview.data.matched.length, 1)
    assert.equal(preview.data.unknownCodes.length, 1, '不匹配的编号必须原样返回，不能静默丢弃')

    const order = await readOk(await fetch(`${base}/api/stock-counts`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        date: '2026-09-21',
        countType: 'OPENING',
        warehouseId,
        items: [{ goodsId, colorCode: '2605', actualQty: 700 }],
      }),
    }), '建盘点单')
    const orderId = order.data.id
    assert.equal(order.data.status, 'DRAFT')

    const detail = await readOk(await fetch(`${base}/api/stock-counts/${orderId}`, { headers: adminHeaders }), '盘点单详情')
    assert.equal(detail.data.items.length, 1)

    const posted = await readOk(await fetch(`${base}/api/stock-counts/${orderId}/post`, {
      method: 'POST',
      headers: adminHeaders,
    }), '过账')
    assert.equal(posted.data.order.status, 'POSTED')
    assert.equal(posted.data.postedLines, 1)

    const balances = await readOk(await fetch(`${base}/api/stock/balances`, { headers: adminHeaders }), '过账后结存')
    assert.equal(balances.data.length, 1)
    assert.equal(balances.data[0].qty, 700)
    assert.equal(balances.data[0].colorCode, '2605')

    /* ── 4. 负库存策略读写 ──────────────────────────────────── */
    const policy = await readOk(
      await fetch(`${base}/api/stock/settings/negative-policy`, { headers: adminHeaders }),
      '读策略',
    )
    assert.equal(policy.data, 'WARN', '默认应为警告放行')

    await readOk(await fetch(`${base}/api/stock/settings/negative-policy`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ policy: 'FORBID' }),
    }), '改策略')
    const changed = await readOk(
      await fetch(`${base}/api/stock/settings/negative-policy`, { headers: adminHeaders }),
      '重读策略',
    )
    assert.equal(changed.data, 'FORBID')

    const invalidPolicy = await readResponse(await fetch(`${base}/api/stock/settings/negative-policy`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ policy: 'NONSENSE' }),
    }))
    assert.equal(invalidPolicy.ok, false, '非法策略值应被拒绝')

    /* ── 5. 权限：过账受 stock.count.approve 管控 ───────────── */
    const staff = await readOk(await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'xiaocai', displayName: '蔡蔡', password: 'StaffPassword123', isSystemAdmin: false,
      }),
    }), '新建普通用户')

    const login = await readOk(await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'xiaocai', password: 'StaffPassword123' }),
    }), '普通用户登录')
    const staffHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(login.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    }

    const myPerms = await readOk(
      await fetch(`${base}/api/auth/me/permissions`, { headers: staffHeaders }),
      '自查权限',
    )
    assert.deepEqual(myPerms.data, [], '新用户默认没有任何业务权限')

    const staffOrder = await readOk(await fetch(`${base}/api/stock-counts`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({
        date: '2026-09-21', warehouseId,
        items: [{ goodsId, colorCode: '2605', actualQty: 690 }],
      }),
    }), '普通用户建草稿')

    // 建草稿不需要权限，过账需要
    const denied = await readResponse(await fetch(`${base}/api/stock-counts/${staffOrder.data.id}/post`, {
      method: 'POST', headers: staffHeaders,
    }))
    assert.equal(denied.ok, false, '无权限过账必须被后端拒绝，不能只靠前端藏按钮')
    assert.equal(denied.error?.code, 'FORBIDDEN')

    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['stock.count.approve'] }),
    }), '授予盘点审核权')

    // 权限变更即时生效，不要求重新登录
    const allowed = await readOk(await fetch(`${base}/api/stock-counts/${staffOrder.data.id}/post`, {
      method: 'POST', headers: staffHeaders,
    }), '授权后过账')
    assert.equal(allowed.data.order.status, 'POSTED')

    /* ── 6. view.cost 脱敏在 HTTP 边界上生效 ────────────────── */
    const adminView = await readOk(await fetch(`${base}/api/stock/movements`, { headers: adminHeaders }), '管理员看流水')
    assert.ok(adminView.data.length > 0)
    assert.ok(
      adminView.data.every((row: { costCents: unknown }) => typeof row.costCents === 'number'),
      '管理员天然有 view.cost，成本不应被脱敏',
    )

    const staffView = await readOk(await fetch(`${base}/api/stock/movements`, { headers: staffHeaders }), '普通用户看流水')
    assert.ok(
      staffView.data.every((row: { costCents: unknown }) => row.costCents === null),
      '无 view.cost 权限时，成本必须在接口出口就被置 null',
    )
    assert.ok(
      staffView.data.every((row: { qty: unknown }) => typeof row.qty === 'number'),
      '数量不是成本，不应被一起脱敏',
    )

    const staffBalances = await readOk(await fetch(`${base}/api/stock/balances`, { headers: staffHeaders }), '普通用户看结存')
    assert.ok(
      staffBalances.data.every((row: { lastCostCents: unknown }) => row.lastCostCents === null),
      '结存行上的最近进价同样要脱敏',
    )

    // 授予 view.cost 后不再脱敏。这里用流水的 costCents 验证：
    // 有权限时它是数字（本例为 0），无权限时是 null——两者可区分，null 只来自脱敏。
    //
    // 结存行上的 lastCostCents 在本用例里两种情况都是 null，但那不是脱敏造成的：
    // 它取自「有成本的入库流水」，而**盘点建账本来就不带成本**——实物盘点不会
    // 告诉你花了多少钱。成本要到 M2 采购入库才有值。
    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['stock.count.approve', 'view.cost'] }),
    }), '追加 view.cost')
    const staffWithCost = await readOk(await fetch(`${base}/api/stock/movements`, { headers: staffHeaders }), '授权后看流水')
    assert.ok(
      staffWithCost.data.every((row: { costCents: unknown }) => typeof row.costCents === 'number'),
      '授予 view.cost 后，成本字段不应再被置 null',
    )

    console.log('库存与盘点 API 路由、权限与脱敏测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
