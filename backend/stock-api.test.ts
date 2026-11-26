/**
 * 库存与盘点的 API 冒烟测试。
 *
 * 这一层专门抓**编译查不出、运行才炸**的问题：
 * · 路由顺序（`/api/stock-counts/next-number` 会不会被 `/api/stock-counts/:id` 前缀吃掉）
 * · 权限拦截是否真的在后端生效，而不是只靠前端藏按钮
 * · 成本脱敏在 HTTP 边界上是否真的把成本置成了 null（看成本已并入「审核采购入库」权限）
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
    error?: { code?: string, message?: string, details?: { confirmation?: string } }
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

    /* ── 6. 成本脱敏在 HTTP 边界上生效 ──────────────────────── */
    const adminView = await readOk(await fetch(`${base}/api/stock/movements`, { headers: adminHeaders }), '管理员看流水')
    assert.ok(adminView.data.length > 0)
    assert.ok(
      adminView.data.every((row: { costCents: unknown }) => typeof row.costCents === 'number'),
      '管理员天然能看成本，不应被脱敏',
    )

    const staffView = await readOk(await fetch(`${base}/api/stock/movements`, { headers: staffHeaders }), '普通用户看流水')
    assert.ok(
      staffView.data.every((row: { costCents: unknown }) => row.costCents === null),
      '没有审核入库权限（也就不能看成本）时，成本必须在接口出口就被置 null',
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

    const adminValues = await readOk(await fetch(`${base}/api/stock/balances?includeValue=true&groupBy=goods&page=1&pageSize=1`, { headers: adminHeaders }), '库存台账金额')
    assert.ok(adminValues.data.summary, '分页接口随列表返回全部筛选结果的金额')
    assert.equal(adminValues.data.summary.valueCents, adminValues.data.rows.reduce((sum: number, row: { valueCents: number | null }) => sum + (row.valueCents ?? 0), 0))
    const staffValues = await readOk(await fetch(`${base}/api/stock/balances?includeValue=true&groupBy=goods&page=1&pageSize=1`, { headers: staffHeaders }), '无成本权限看金额')
    assert.equal(staffValues.data.summary.valueCents, null, '筛选合计必须在 HTTP 出口脱敏')
    for (const row of staffValues.data.rows) {
      assert.equal(row.averageUnitCostCents, null, '单位成本不能泄露')
      assert.equal(row.valueCents, null, '行金额不能泄露')
      assert.ok(row.locationValues.every((split: { valueCents: unknown }) => split.valueCents === null), '库位金额也必须脱敏')
    }
    const staffExportValues = await readOk(await fetch(`${base}/api/stock/balances?includeValue=true`, { headers: staffHeaders }), '无成本权限导出金额')
    assert.ok(staffExportValues.data.every((row: { valueCents: unknown }) => row.valueCents === null), '非分页导出也必须脱敏')

    // 进销存汇总（M6）：毛利、盘盈亏金额是成本信息，数量与销售额不是
    const adminReport = await readOk(
      await fetch(`${base}/api/stock/report/summary?dateFrom=2026-09-01&dateTo=2026-09-30`, { headers: adminHeaders }),
      '管理员看进销存汇总',
    )
    assert.ok(adminReport.data.rows.length > 0, '盘点建账的货应出现在汇总里')
    assert.equal(typeof adminReport.data.totals.grossProfitCents, 'number')
    assert.equal(typeof adminReport.data.totals.adjustValueCents, 'number')
    const staffReport = await readOk(
      await fetch(`${base}/api/stock/report/summary?dateFrom=2026-09-01&dateTo=2026-09-30&groupBy=batch&page=1&pageSize=1`, { headers: staffHeaders }),
      '普通用户看进销存汇总',
    )
    assert.equal(staffReport.data.groupBy, 'batch')
    assert.equal(staffReport.data.rows.length, 1)
    assert.equal(staffReport.data.page, 1)
    assert.ok(
      staffReport.data.rows.every((row: { grossProfitCents: unknown; adjustValueCents: unknown }) =>
        row.grossProfitCents === null && row.adjustValueCents === null),
      '没有看成本权限时，汇总表的毛利与盘盈亏金额必须在接口出口置 null',
    )
    assert.equal(staffReport.data.totals.grossProfitCents, null, '合计行同样脱敏')
    assert.equal(typeof staffReport.data.totals.closingQty, 'number', '数量照常返回')
    const badRange = await readResponse(await fetch(
      `${base}/api/stock/report/summary?dateFrom=2026-09-30&dateTo=2026-09-01`, { headers: adminHeaders },
    ))
    assert.equal(badRange.ok, false, '起始日期晚于结束日期应被拒绝')

    const staffStats = await readOk(await fetch(`${base}/api/stock/stats`, { headers: staffHeaders }), '普通用户看指标')
    assert.equal(staffStats.data.staleValueCents, null, '呆滞库存的占用资金是成本，要脱敏')
    assert.equal(typeof staffStats.data.staleRows, 'number')

    // 库存预警（M6）：读给所有人，规则只给管理员改；呆滞占用资金按看成本权限脱敏
    const staffAlerts = await readOk(await fetch(`${base}/api/stock/alerts`, { headers: staffHeaders }), '普通用户看预警')
    assert.equal(staffAlerts.data.rules.staleDays, 90, '默认 90 天')
    assert.equal(staffAlerts.data.stale.valueCents, null, '呆滞占用资金是成本，要脱敏')
    assert.ok(Array.isArray(staffAlerts.data.negative))
    const staffSetRules = await readResponse(await fetch(`${base}/api/stock/alert-rules`, {
      method: 'PUT', headers: staffHeaders, body: JSON.stringify({ staleDays: 30 }),
    }))
    assert.equal(staffSetRules.ok, false, '普通用户不能改预警规则')
    const savedRules = await readOk(await fetch(`${base}/api/stock/alert-rules`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ staleDays: 60, lowStockEnabled: true }),
    }), '改预警规则')
    assert.equal(savedRules.data.staleDays, 60)
    assert.equal(savedRules.data.lowStockEnabled, true)
    assert.equal(savedRules.data.dfThresholdPct, 40, '没传的字段沿用原值')
    const badRules = await readResponse(await fetch(`${base}/api/stock/alert-rules`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ staleDays: 0 }),
    }))
    assert.equal(badRules.ok, false, '呆滞天数至少 1 天')
    const adminAlerts = await readOk(await fetch(`${base}/api/stock/alerts`, { headers: adminHeaders }), '管理员看预警')
    assert.equal(typeof adminAlerts.data.stale.valueCents, 'number', '管理员能看占用资金')

    // 待审队列里的进价、上车费同样要脱敏
    await readOk(await fetch(`${base}/api/purchases`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        date: '2026-09-22', goodsId, code: '84301', spec: '400*800', unit: '片',
        qty: 10, supplierId: 1, supplierName: '大竹华亿陶', price: 4.6,
      }),
    }), '录一条进货记录')
    const staffPending = await readOk(
      await fetch(`${base}/api/stock-inbound/pending`, { headers: staffHeaders }),
      '普通用户看待审队列',
    )
    const staffLine = staffPending.data[0]?.lines[0]
    assert.ok(staffLine, '待审队列应有刚录的那条')
    assert.equal(staffLine.price, null, '没有审核入库权限时，待审行的进价要脱敏')
    assert.equal(staffLine.feeRate, null, '上车费也是成本')
    assert.equal(staffLine.remainingQty, 10, '数量照常返回')

    // 单独的「查看成本价」已经拿掉，不能再授予
    const oldKey = await readResponse(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['view.cost'] }),
    }))
    assert.equal(oldKey.ok, false, 'view.cost 已并入审核入库权限，不应再能单独授予')

    // 授予审核入库权限后不再脱敏。这里用流水的 costCents 验证：
    // 有权限时它是数字（本例为 0），无权限时是 null——两者可区分，null 只来自脱敏。
    //
    // 结存行上的 lastCostCents 在本用例里两种情况都是 null，但那不是脱敏造成的：
    // 它取自「有成本的入库流水」，而**盘点建账本来就不带成本**——实物盘点不会
    // 告诉你花了多少钱。成本要到 M2 采购入库才有值。
    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['stock.count.approve', 'stock.inbound.approve'] }),
    }), '追加审核入库权限')
    const staffWithCost = await readOk(await fetch(`${base}/api/stock/movements`, { headers: staffHeaders }), '授权后看流水')
    assert.ok(
      staffWithCost.data.every((row: { costCents: unknown }) => typeof row.costCents === 'number'),
      '授予审核入库权限后，成本字段不应再被置 null',
    )
    const approverPending = await readOk(
      await fetch(`${base}/api/stock-inbound/pending`, { headers: staffHeaders }),
      '授权后看待审队列',
    )
    assert.equal(approverPending.data[0].lines[0].price, 4.6, '能审入库就能看进价')

    /* ── 7. 结存带供货商；台账上改库位 ─────────────────────── */
    const supplier = await readOk(await fetch(`${base}/api/suppliers`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: '佛山宏宇', type: '瓷砖' }),
    }), '新增供货商')
    await readOk(await fetch(`${base}/api/goods/${goodsId}`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ supplierId: supplier.data.id }),
    }), '商品绑定供货商')
    const withSupplier = await readOk(
      await fetch(`${base}/api/stock/balances?search=${encodeURIComponent('宏宇')}`, { headers: adminHeaders }),
      '按供货商搜结存',
    )
    assert.equal(withSupplier.data.length, 1, '综合搜索应能按供货商名命中')
    assert.equal(withSupplier.data[0].supplierName, '佛山宏宇')

    const countDetail = await readOk(await fetch(`${base}/api/stock-counts/${orderId}`, { headers: adminHeaders }), '盘点明细带供货商')
    assert.equal(countDetail.data.items[0].supplierName, '佛山宏宇', '盘点明细要现取商品档案上的供货商')

    // 编号重名：另一家的同号商品。弹窗从档案加时带 goodsId，账面数不能取成别家的
    const twin = await readOk(await fetch(`${base}/api/goods`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ code: '84301', brand: '别家', spec: '600*600', unit: '片', price: 5 }),
    }), '新增同编号商品')
    const twinPreview = await readOk(await fetch(`${base}/api/stock-counts/import-preview`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ warehouseId, rows: [{ goodsId: twin.data.id, code: '84301', colorCode: '2605', actualQty: '0' }] }),
    }), '按 goodsId 预检')
    assert.equal(twinPreview.data.matched[0].goodsId, twin.data.id, '给了 goodsId 就按 id 找，不按编号')
    assert.equal(twinPreview.data.matched[0].bookQty, 0, '同号的另一家没有库存，账面数不能取成 84301 佛山宏宇的')
    assert.equal(twinPreview.data.matched[0].supplierName, '')

    // 商品档案搜索带 limit：只取前 N 条，完全相同的编号排最前；不带 limit 的老用法照旧全返回
    await readOk(await fetch(`${base}/api/goods`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ code: '843011', brand: '包含它的编号', spec: '600*600', unit: '片', price: 5 }),
    }), '新增包含 84301 的编号')
    const limited = await readOk(await fetch(`${base}/api/goods/search?code=84301&limit=2`, { headers: adminHeaders }), '限条数搜索')
    assert.deepEqual(limited.data.map((g: { code: string }) => g.code), ['84301', '84301'], '完全相同的编号排在「包含它」的前面')
    const unlimited = await readOk(await fetch(`${base}/api/goods/search?code=84301`, { headers: adminHeaders }), '不限条数搜索')
    assert.equal(unlimited.data.length, 3)

    for (const name of ['A-01', 'B-02']) {
      await readOk(await fetch(`${base}/api/settings/storage-locations`, {
        method: 'POST', headers: adminHeaders, body: JSON.stringify({ name }),
      }), `新增库位 ${name}`)
    }
    const move = (headers: Record<string, string>, from: string, to: string) => fetch(`${base}/api/stock/batch-location`, {
      method: 'PUT', headers, body: JSON.stringify({ goodsId, colorCode: '2605', warehouseId, from, to }),
    })
    const readLocation = async () => (await readOk(
      await fetch(`${base}/api/stock/balances`, { headers: adminHeaders }), '读库位',
    )).data[0].location

    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: [] }),
    }), '收回权限')
    const moveDenied = await readResponse(await move(staffHeaders, '', 'A-01'))
    assert.equal(moveDenied.error?.code, 'FORBIDDEN', '改库位要审核入库权限，后端必须拦')

    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['stock.inbound.approve'] }),
    }), '重新授予审核入库权限')
    await readOk(await move(staffHeaders, '', 'A-01'), '改库位')
    assert.equal(await readLocation(), 'A-01')
    await readOk(await move(staffHeaders, 'A-01', 'B-02'), '再挪一次')
    assert.equal(await readLocation(), 'B-02', '整处挪走，A-01 不再有货')

    const unknownLocation = await readResponse(await move(staffHeaders, 'B-02', '不存在的库位'))
    assert.equal(unknownLocation.ok, false, '只能选库位字典里的')
    assert.equal(await readLocation(), 'B-02')

    const noBatch = await readResponse(await fetch(`${base}/api/stock/batch-location`, {
      method: 'PUT', headers: staffHeaders, body: JSON.stringify({ goodsId, colorCode: '9999', warehouseId, from: '', to: 'A-01' }),
    }))
    assert.equal(noBatch.ok, false, '没有库存记录的批次不能凭空建库位')

    await readOk(await move(staffHeaders, 'B-02', ''), '清空库位')
    assert.equal(await readLocation(), '', '传空串就是清掉库位')

    /* ── 多门店（2026-10-05）：每个门店一个库，独立核算 ─────────────
       普通用户只能用自己门店的数据；伪造 X-Store-Id 一律 403；管理员按请求头切门店。 */
    const stores = await readOk(await fetch(`${base}/api/stores`, { headers: adminHeaders }), '门店列表')
    assert.equal(stores.data.length, 1, '初始化只有一个门店')
    const homeStoreId = stores.data[0].id

    const branch = await readOk(await fetch(`${base}/api/organizations`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: '鱼洞店' }),
    }), '新建门店')
    const branchId = branch.data.id
    // 库版本按门店各一份：写入要带这个门店自己的版本号（健康检查带上会话和门店头就返回它）
    const branchHealth = await readResponse(await fetch(`${base}/api/health`, {
      headers: { Authorization: adminHeaders.Authorization, 'X-Store-Id': String(branchId) },
    }))
    const branchHeaders = {
      ...adminHeaders, 'X-Store-Id': String(branchId),
      'X-Database-Generation': String(branchHealth.data?.databaseGeneration ?? ''),
    }
    assert.notEqual(branchHeaders['X-Database-Generation'], generation, '每个门店的库版本各自独立')

    await readOk(await fetch(`${base}/api/users`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({
        username: 'yudong', displayName: '鱼洞店员', password: 'StaffPassword123', isSystemAdmin: false, organizationId: branchId,
      }),
    }), '新建鱼洞店员工')
    const branchLogin = await readOk(await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'yudong', password: 'StaffPassword123' }),
    }), '鱼洞店员工登录')
    const branchStaffHeaders = { ...staffHeaders, Authorization: `Bearer ${String(branchLogin.data?.token ?? '')}` }

    // 新门店是空库：默认仓库按门店命名，商品、结存都没有
    const branchWarehouses = await readOk(await fetch(`${base}/api/warehouses`, { headers: branchStaffHeaders }), '鱼洞店仓库')
    assert.deepEqual(branchWarehouses.data.map((w: { name: string }) => w.name), ['鱼洞仓库'], '新门店的默认仓库按门店命名')
    assert.deepEqual((await readOk(await fetch(`${base}/api/goods`, { headers: branchStaffHeaders }), '鱼洞店商品')).data, [],
      '别的门店的商品看不到')
    assert.deepEqual((await readOk(await fetch(`${base}/api/stock/balances`, { headers: branchStaffHeaders }), '鱼洞店结存')).data, [])
    assert.ok((await readOk(await fetch(`${base}/api/goods`, { headers: adminHeaders }), '渝北店商品')).data.length > 0,
      '本门店的商品照常在')

    const myStores = await readOk(await fetch(`${base}/api/stores`, { headers: branchStaffHeaders }), '普通用户门店列表')
    assert.deepEqual(myStores.data.map((s: { id: number }) => s.id), [branchId], '普通用户只看到自己的门店')

    const spoof = await readResponse(await fetch(`${base}/api/goods`, {
      headers: { ...branchStaffHeaders, 'X-Store-Id': String(homeStoreId) },
    }))
    assert.equal(spoof.error?.code, 'FORBIDDEN', '伪造门店请求头被拒')

    // 管理员带请求头进鱼洞店建档，鱼洞店员工看得到，渝北店看不到
    await readOk(await fetch(`${base}/api/goods`, {
      method: 'POST', headers: branchHeaders,
      body: JSON.stringify({ code: 'YD-001', spec: '600*600', unit: '片', price: 3 }),
    }), '管理员在鱼洞店建商品')
    assert.deepEqual((await readOk(await fetch(`${base}/api/goods`, { headers: branchStaffHeaders }), '鱼洞店商品')).data
      .map((g: { code: string }) => g.code), ['YD-001'])
    assert.ok(!(await readOk(await fetch(`${base}/api/goods`, { headers: adminHeaders }), '渝北店商品')).data
      .some((g: { code: string }) => g.code === 'YD-001'), '渝北店看不到鱼洞店的商品')

    // 一店一仓：每个门店只有自己的仓库，不能新增；改名只改当前门店的
    const addWarehouse = await fetch(`${base}/api/admin/warehouses`, {
      method: 'POST', headers: branchHeaders, body: JSON.stringify({ name: '鱼洞二仓' }),
    })
    assert.equal(addWarehouse.status, 404, '不能新增仓库')
    await readOk(await fetch(`${base}/api/admin/warehouses/${branchWarehouses.data[0].id}`, {
      method: 'PUT', headers: branchHeaders, body: JSON.stringify({ name: '鱼洞总仓' }),
    }), '鱼洞店仓库改名')
    assert.deepEqual((await readOk(await fetch(`${base}/api/warehouses`, { headers: adminHeaders }), '渝北店仓库')).data
      .map((w: { id: number }) => w.id), [warehouseId], '渝北店的仓库不受影响')
    const staffAdminList = await readResponse(await fetch(`${base}/api/admin/warehouses`, { headers: branchStaffHeaders }))
    assert.equal(staffAdminList.error?.code, 'FORBIDDEN', '仓库管理只给系统管理员')
    const stopDefault = await readResponse(await fetch(`${base}/api/admin/warehouses/${warehouseId}`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ isActive: false }),
    }))
    assert.match(String(stopDefault.error?.message), /门店仓库不能停用/)

    const dropBranch = await readResponse(await fetch(`${base}/api/organizations/${branchId}`, {
      method: 'DELETE', headers: adminHeaders,
    }))
    assert.match(String(dropBranch.error?.message), /已经有业务数据/, '有库的门店不能删')

    const deniedReverse = await fetch(`${base}/api/stock-counts/${orderId}/reverse`, {
      method: 'POST', headers: staffHeaders, body: '{}',
    })
    assert.equal(deniedReverse.status, 403)
    await readOk(await fetch(`${base}/api/stock/settings/negative-policy`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ policy: 'WARN' }),
    }), '启用红冲负库存确认')
    const warning = await readResponse(await fetch(`${base}/api/stock-counts/${orderId}/reverse`, {
      method: 'POST', headers: adminHeaders, body: '{}',
    }))
    assert.equal(warning.error?.code, 'COUNT_REVERSAL_NEGATIVE')
    const reversed = await readOk(await fetch(`${base}/api/stock-counts/${orderId}/reverse`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ confirmation: warning.error?.details?.confirmation }),
    }), '红冲盘点单')
    assert.ok(reversed.data.reversedAt)

    // 手动备份覆盖每个门店和账号库
    await readOk(await fetch(`${base}/api/settings/database-backup`, { method: 'POST', headers: adminHeaders }), '手动备份')
    const backupDir = path.join(tempDir, 'backups')
    assert.ok(fs.readdirSync(backupDir).some(name => name.startsWith('procurement-backup-manual-')), '主库备份')
    assert.ok(fs.readdirSync(path.join(backupDir, `store-${branchId}`)).length > 0, '鱼洞店备份')
    assert.ok(fs.readdirSync(path.join(backupDir, 'accounts')).length > 0, '账号库备份')
    assert.ok(fs.existsSync(path.join(tempDir, 'accounts.db')), '账号库在主库旁边')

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
