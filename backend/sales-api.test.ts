/**
 * 销售出库与价位的 API 冒烟测试。
 *
 * 这一层专门抓**编译查不出、运行才炸**的问题：
 * · 路由顺序（`/api/sales-orders/stats`、`/goods`、`/resolve-price` 会不会被
 *   `/api/sales-orders/:id` 前缀吃掉；`/api/goods/:id/prices` 会不会被 `PUT /api/goods/:id` 吃掉）
 * · 过账权限是否真的在后端生效，而不是只靠前端藏按钮
 * · 价位从「客户档案 → 商品价格 → 开单取价」整条链在 HTTP 边界上是否真的通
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
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-api-'))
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

    /* ── 1. 路由顺序：具名子路径不能被 :id 前缀吃掉 ─────────── */
    const stats = await readOk(await fetch(`${base}/api/sales-orders/stats`, { headers: adminHeaders }), 'stats 路由')
    assert.equal(stats.data.monthOrders, 0, 'stats 必须排在 /api/sales-orders/:id 之前')
    assert.equal(stats.data.draftCount, 0)
    const related = await readOk(await fetch(`${base}/api/related-bills?phone=13883660319&isWalkIn=1`, { headers: adminHeaders }), '相关单据路由')
    assert.equal(related.data.total, 0)
    assert.deepEqual(related.data.sourceCounts, { all: 0, current: 0, legacy: 0 })
    assert.equal(related.data.legacyAvailable, false)

    const emptySearch = await readOk(
      await fetch(`${base}/api/sales-orders/goods?code=84301`, { headers: adminHeaders }),
      'goods 路由',
    )
    assert.deepEqual(emptySearch.data, [], 'goods 必须排在 /api/sales-orders/:id 之前')

    const emptyPrice = await readOk(
      await fetch(`${base}/api/sales-orders/resolve-price?goodsId=999&customerId=0`, { headers: adminHeaders }),
      'resolve-price 路由',
    )
    assert.equal(emptyPrice.data.source, 'MANUAL')

    /* ── 2. 价位表 CRUD ──────────────────────────────────────── */
    const tiers = await readOk(await fetch(`${base}/api/price-tiers`, { headers: adminHeaders }), '价位列表')
    assert.deepEqual(tiers.data.map((t: { code: string }) => t.code), ['A', 'B'])

    await readOk(await fetch(`${base}/api/price-tiers`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ code: 'C', label: '工程价', sortOrder: 3 }),
    }), '新增价位')

    await readOk(await fetch(`${base}/api/price-tiers/C`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ label: '大工程价' }),
    }), '改价位')

    await readOk(await fetch(`${base}/api/price-tiers/C`, {
      method: 'DELETE', headers: adminHeaders,
    }), '删价位')
    const afterDelete = await readOk(await fetch(`${base}/api/price-tiers`, { headers: adminHeaders }), '删后列表')
    assert.equal(afterDelete.data.length, 2)

    /* ── 3. 商品价格：/api/goods/:id/prices 不被 PUT /api/goods/:id 吃掉 ── */
    const goods = await readOk(await fetch(`${base}/api/goods`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 }),
    }), '新增商品')
    const goodsId = goods.data.id

    await readOk(await fetch(`${base}/api/goods/${goodsId}/prices`, {
      method: 'PUT', headers: adminHeaders,
      body: JSON.stringify({ prices: [{ tier: 'A', price: 5.2 }, { tier: 'B', price: 4.8 }] }),
    }), '写商品价格')

    const prices = await readOk(
      await fetch(`${base}/api/goods/${goodsId}/prices`, { headers: adminHeaders }),
      '读商品价格',
    )
    assert.equal(prices.data.length, 2)

    // 商品档案本身还能正常改，说明 /prices 没有把 PUT /api/goods/:id 挡掉
    await readOk(await fetch(`${base}/api/goods/${goodsId}`, {
      method: 'PUT', headers: adminHeaders,
      body: JSON.stringify({ code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.7 }),
    }), '改商品档案')

    /* ── 4. 客户指定价位 → 开单取价 ──────────────────────────── */
    const customer = await readOk(await fetch(`${base}/api/debt/customers`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ name: '李工', type: 'COMPANY', priceTier: 'B' }),
    }), '新增客户（指定 B 档）')
    const customerId = customer.data.id
    assert.equal(customer.data.priceTier, 'B', '价位应回读得到')

    const ledger = await readOk(await fetch(`${base}/api/debt/ledgers`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ customerId, address: '西环路仓库', recipient: '李工', recipientPhone: '13800000002' }),
    }), '新增地址账本')
    const ledgerId = ledger.data.id

    // 送货地址搜索：地址 / 收货人 / 电话 / 客户名都能搜，多个词同时命中，只回前 N 条；
    // 路由不能被 /api/sales-orders/:id 吃掉
    const searchLedgers = async (query: string) => (await readOk(
      await fetch(`${base}/api/sales-orders/ledgers${query}`, { headers: adminHeaders }), `搜地址 ${query}`,
    )).data as Array<{ id: number, customer: string, address: string, status: string }>
    assert.equal((await searchLedgers('?keyword=西环'))[0]?.id, ledgerId, '按地址搜')
    assert.equal((await searchLedgers('?keyword=0002'))[0]?.id, ledgerId, '按收货电话搜')
    assert.equal((await searchLedgers(`?keyword=${encodeURIComponent('李工 西环')}`))[0]?.id, ledgerId, '多个词同时命中')
    assert.equal((await searchLedgers(`?keyword=${encodeURIComponent('李工 不存在')}`)).length, 0, '有一个词没命中就不算')
    assert.equal((await searchLedgers('?keyword=%25')).length, 0, '% 按字面找，不当通配符')
    assert.equal((await searchLedgers(`?ledgerId=${ledgerId}`))[0]?.customer, '李工', '按 id 取一个')
    assert.equal((await searchLedgers('?limit=1')).length, 1, 'limit 生效')

    // 散客：内置地址（首次访问时建档）与开单现场建档，路由同样不能被 :id 吃掉
    const walkIn = (await readOk(await fetch(`${base}/api/sales-orders/walk-in`, { headers: adminHeaders }), '散客地址')).data
    assert.equal(walkIn.customer, '散客', 'walk-in 必须排在 /api/sales-orders/:id 之前')
    assert.equal((await readOk(await fetch(`${base}/api/sales-orders/walk-in`, { headers: adminHeaders }), '散客地址')).data.id, walkIn.id)
    assert.ok(!(await searchLedgers('?excludeWalkIn=1')).some(l => l.id === walkIn.id), 'excludeWalkIn 生效')
    assert.ok((await searchLedgers('')).some(l => l.id === walkIn.id), '默认仍能搜到散客地址（退货用）')
    const created = (await readOk(await fetch(`${base}/api/debt/customers/with-ledger`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ name: '常客王', phone: '13900000009', address: '南湖路 8 号', ledgerRemark: '月结' }),
    }), '一次建档')).data
    assert.equal(created.customer.name, '常客王')
    assert.equal(created.ledger.address, '南湖路 8 号')
    assert.equal(created.ledger.remark, '月结')
    const dupResponse = await fetch(`${base}/api/debt/customers/with-ledger`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ name: '另一个王', phone: '13900000009', address: '别处' }),
    })
    const dup = await readResponse(dupResponse)
    assert.equal(dupResponse.status, 409, '电话重复必须是 409')
    assert.equal(dup.error?.code, 'CUSTOMER_PHONE_DUPLICATE')
    assert.equal((dup.error as any).details.customerId, created.customer.id, '报错带上已有客户，界面据此引导加地址')

    const resolved = await readOk(
      await fetch(`${base}/api/sales-orders/resolve-price?goodsId=${goodsId}&customerId=${customerId}`, { headers: adminHeaders }),
      '取价',
    )
    assert.equal(resolved.data.priceCents, 480)
    assert.equal(resolved.data.source, 'TIER')

    /* ── 5. 开单 → 过账 ──────────────────────────────────────── */
    // 先铺库存：盘点建账
    await readOk(await fetch(`${base}/api/stock-counts`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ date: '2026-09-20', items: [{ goodsId, colorCode: '2605', actualQty: 500 }] }),
    }), '建盘点单')
    const counts = await readOk(await fetch(`${base}/api/stock-counts`, { headers: adminHeaders }), '盘点单列表')
    const countId = (Array.isArray(counts.data) ? counts.data : counts.data.rows)[0].id
    await readOk(await fetch(`${base}/api/stock-counts/${countId}/post`, {
      method: 'POST', headers: adminHeaders,
    }), '盘点过账')

    const searchGoods = await readOk(
      await fetch(`${base}/api/sales-orders/goods?code=84301&customerId=${customerId}`, { headers: adminHeaders }),
      '开单搜商品',
    )
    assert.equal(searchGoods.data[0].colorCode, '2605')
    assert.equal(searchGoods.data[0].availableQty, 500)
    assert.equal(searchGoods.data[0].priceSource, 'TIER')

    const order = await readOk(await fetch(`${base}/api/sales-orders`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({
        date: '2026-09-22', ledgerId,
        items: [{ goodsId, colorCode: '2605', qty: 120, priceCents: 480, priceSource: 'TIER' }],
      }),
    }), '建销售单')
    assert.equal(order.data.orderNo, '', '草稿不占单号')
    assert.equal(order.data.customerName, '李工')
    const orderId = order.data.id

    /* ── 6. 过账受 stock.outbound.create 管控 ────────────────── */
    const staff = await readOk(await fetch(`${base}/api/users`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({
        username: 'xiaocai', displayName: '蔡蔡', password: 'StaffPassword123', isSystemAdmin: false,
      }),
    }), '新建普通用户')

    const login = await readOk(await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'xiaocai', password: 'StaffPassword123' }),
    }), '普通用户登录')
    const staffHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(login.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    }

    // 建草稿不需要权限，过账需要
    const staffDraft = await readOk(await fetch(`${base}/api/sales-orders`, {
      method: 'POST', headers: staffHeaders,
      body: JSON.stringify({ date: '2026-09-22', ledgerId, items: [{ goodsId, colorCode: '2605', qty: 5, priceCents: 480 }] }),
    }), '普通用户建草稿')

    const denied = await readResponse(await fetch(`${base}/api/sales-orders/${staffDraft.data.id}/post`, {
      method: 'POST', headers: staffHeaders,
    }))
    assert.equal(denied.ok, false, '没有 stock.outbound.create 不该能过账')
    assert.equal(denied.error?.code, 'FORBIDDEN')

    await readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions: ['stock.outbound.create'] }),
    }), '授予出库权限')

    const staffPosted = await readOk(await fetch(`${base}/api/sales-orders/${staffDraft.data.id}/post`, {
      method: 'POST', headers: staffHeaders,
    }), '授权后过账')
    assert.equal(staffPosted.data.order.status, 'POSTED')
    assert.equal(staffPosted.data.order.orderNo, 'XSCKD-20260922-0001')
    assert.equal(staffPosted.data.order.postedByName, '蔡蔡', '过账人应记到单上')

    const posted = await readOk(await fetch(`${base}/api/sales-orders/${orderId}/post`, {
      method: 'POST', headers: adminHeaders,
    }), '管理员过账')
    assert.equal(posted.data.order.orderNo, 'XSCKD-20260922-0002')

    /* ── 7. 库存真的被扣掉了 ─────────────────────────────────── */
    const balances = await readOk(await fetch(`${base}/api/stock/balances`, { headers: adminHeaders }), '结存')
    const row = (Array.isArray(balances.data) ? balances.data : balances.data.rows)
      .find((item: { colorCode: string }) => item.colorCode === '2605')
    assert.equal(row.qty, 500 - 5 - 120, '销售过账应扣减结存')

    /* ── 8. 已过账不可改不可删 ───────────────────────────────── */
    const editDenied = await readResponse(await fetch(`${base}/api/sales-orders/${orderId}`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ ledgerId, remark: '改一下' }),
    }))
    assert.equal(editDenied.ok, false, '已过账的单不该能改')

    const deleteDenied = await readResponse(await fetch(`${base}/api/sales-orders/${orderId}`, {
      method: 'DELETE', headers: adminHeaders,
    }))
    assert.equal(deleteDenied.ok, false, '已过账的单不该能删')

    /* ── 8b. 过账后记欠款（T3.10 的预填 + 人工确认那一步）────── */
    // 前端 askRecordDebt 发的就是这个 payload，逐字段对齐
    const debtTx = await readResponse(await fetch(`${base}/api/debt/transactions`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        ledgerId,
        type: 'DEBT',
        amount: posted.data.order.totalCents / 100,
        date: posted.data.order.date,
        orderNo: posted.data.order.orderNo,
        remark: '',
      }),
    }))
    assert.equal(debtTx.ok, true,
      `过账后应能把同一张单记进欠款账本: ${JSON.stringify(debtTx.error ?? debtTx)}`)
    assert.equal(debtTx.data.orderNo, posted.data.order.orderNo, '欠款流水应带上销售单号')

    const ledgerTxs = await readOk(
      await fetch(`${base}/api/debt/ledgers/${ledgerId}/transactions`, { headers: adminHeaders }),
      '账本流水',
    )
    assert.equal(
      ledgerTxs.data.some((t: { orderNo?: string }) => t.orderNo === posted.data.order.orderNo),
      true,
      '记入的欠款要能在账本流水里查到',
    )

    /* ── 9. 列表 / 详情 / 统计 ───────────────────────────────── */
    const detail = await readOk(await fetch(`${base}/api/sales-orders/${orderId}`, { headers: adminHeaders }), '单据详情')
    assert.equal(detail.data.items.length, 1)
    assert.equal(detail.data.items[0].priceSource, 'TIER')

    const list = await readOk(
      await fetch(`${base}/api/sales-orders?search=西环&page=1&pageSize=10`, { headers: adminHeaders }),
      '列表筛选',
    )
    assert.equal(list.data.total, 2, '按地址应搜到两张单')

    // 单据日期写死在 2026-09，统计也钉在这个月，结果才不随运行日期变
    const finalStats = await readOk(await fetch(`${base}/api/sales-orders/stats?month=2026-09`, { headers: adminHeaders }), '最终指标')
    assert.equal(finalStats.data.monthOrders, 2)
    assert.equal(finalStats.data.monthQty, 125)
    assert.equal(typeof finalStats.data.monthGrossProfitCents, 'number', '管理员能看到毛利')

    // 毛利按「看成本」（= 审核采购入库）权限在后端脱敏：只有出库权限的普通用户拿到 null
    const staffStats = await readOk(await fetch(`${base}/api/sales-orders/stats?month=2026-09`, { headers: staffHeaders }), '普通用户指标')
    assert.equal(staffStats.data.monthGrossProfitCents, null, '没有看成本权限不该拿到毛利')
    assert.equal(staffStats.data.monthCostMissingLines, 0)
    assert.equal(staffStats.data.monthSalesCents, finalStats.data.monthSalesCents, '销售金额不受成本权限影响')

    /* ── 10. 按地址退货 + 冲减欠款 ───────────────────────────── */
    // 路由不能被 /api/sales-orders/:id 吃掉；可退清单跨这个地址的两张出库单汇总
    const returnable = await readOk(
      await fetch(`${base}/api/sales-returns/returnable?ledgerId=${ledgerId}`, { headers: adminHeaders }),
      '地址可退清单',
    )
    const returnLine = returnable.data.lines.find((l: { colorCode: string }) => l.colorCode === '2605')
    assert.equal(returnLine.soldQty, 125, '两张出库单（5 + 120）应汇总成一行')
    assert.equal(returnLine.sources.length, 2)

    const salesReturn = await readOk(await fetch(`${base}/api/sales-returns`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({
        ledgerId, date: '2026-09-23', reason: '完工退货',
        lines: [{ goodsId, colorCode: '2605', qty: 10 }],
      }),
    }), '按地址开退货单')
    assert.equal(salesReturn.data.returnSourceNos.length, 2, '来源原单快照列出这个地址卖出过该批次的两张单')
    assert.equal(salesReturn.data.totalCents, 10 * 480)

    // 改退货草稿：和建单同一个权限，路由不能被 /api/sales-orders/:id 吃掉。
    // 退货单归「开销售出库单 / 退货单」（stock.outbound.create，2026-10-25）：只有审核入库权限的不能改
    const setStaffPermissions = async (permissions: string[]) => readOk(await fetch(`${base}/api/users/${staff.data.id}/permissions`, {
      method: 'PUT', headers: adminHeaders, body: JSON.stringify({ permissions }),
    }), '调整普通用户权限')
    await setStaffPermissions(['stock.inbound.approve'])
    const editReturnDenied = await readResponse(await fetch(`${base}/api/sales-returns/${salesReturn.data.id}`, {
      method: 'PUT', headers: staffHeaders,
      body: JSON.stringify({ lines: [{ goodsId, colorCode: '2605', qty: 10, priceCents: 400 }] }),
    }))
    assert.equal(editReturnDenied.ok, false, '只有 stock.inbound.approve、没有 stock.outbound.create 不该能改退货单')
    assert.equal(editReturnDenied.error?.code, 'FORBIDDEN')
    await setStaffPermissions(['stock.outbound.create'])
    const editedReturn = await readOk(await fetch(`${base}/api/sales-returns/${salesReturn.data.id}`, {
      method: 'PUT', headers: staffHeaders,
      body: JSON.stringify({ lines: [{ goodsId, colorCode: '2605', qty: 10, priceCents: 480 }] }),
    }), '有开销售出库单 / 退货单权限的人能改退货草稿')
    assert.equal(editedReturn.data.docType, 'RETURN')
    assert.equal(editedReturn.data.totalCents, 10 * 480)

    // 列表的新参数：出库页签合并红冲单、欠款筛选；统计带出库 / 退货草稿数与欠款待处理数
    const doneList = await readOk(await fetch(
      `${base}/api/sales-orders?docType=OUT,REVERSAL&debt=done&sort=recent&page=1&pageSize=10`,
      { headers: adminHeaders },
    ), '欠款筛选')
    assert.deepEqual(
      doneList.data.rows.map((o: { orderNo: string }) => o.orderNo), [posted.data.order.orderNo],
      '只有记过欠款的那张出库单是「已记账」',
    )
    const midStats = await readOk(await fetch(`${base}/api/sales-orders/stats`, { headers: adminHeaders }), '草稿指标')
    assert.equal(midStats.data.returnDraftCount, 1)
    assert.equal(midStats.data.debtAttentionCount, 0)

    // 无出货记录退货（老系统时期卖的货，2026-10-24）：超出可退量也能开，多出来的记成无出货记录；列表能单独筛出来
    const legacyReturn = await readOk(await fetch(`${base}/api/sales-returns`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ ledgerId, date: '2026-09-23', lines: [{ goodsId, colorCode: '2605', qty: returnLine.returnableQty + 5 }] }),
    }), '超出可退量的退货')
    assert.equal(legacyReturn.data.items[0].untrackedQty, 5, '超出可退量的 5 记成无出货记录（草稿不算已退）')
    const untrackedList = await readOk(await fetch(
      `${base}/api/sales-orders?docType=RETURN&untracked=1&page=1&pageSize=10`, { headers: adminHeaders },
    ), '无出货记录筛选')
    assert.deepEqual(untrackedList.data.rows.map((o: { id: number }) => o.id), [legacyReturn.data.id], '只筛出含无出货记录的退货单')
    assert.equal(untrackedList.data.rows[0].untrackedQty, 5, '列表行带出无出货记录数量')
    await readOk(await fetch(`${base}/api/sales-orders/${legacyReturn.data.id}`, { method: 'DELETE', headers: adminHeaders }), '删掉这张草稿')

    const returnPosted = await readOk(await fetch(`${base}/api/sales-orders/${salesReturn.data.id}/post`, {
      method: 'POST', headers: adminHeaders,
    }), '退货过账')
    assert.match(returnPosted.data.order.orderNo, /^XSTHD-/)

    // 前端 askOffsetDebt 发的就是这个 payload：类型「欠款」、金额为负——
    // 沿用外部进销存在欠款账本里留下的 XSTHD 记法
    const ledgerTotal = async () => {
      const all = await readOk(await fetch(`${base}/api/debt/ledgers`, { headers: adminHeaders }), '账本列表')
      return Number(all.data.find((l: { id: number }) => l.id === ledgerId).total)
    }
    const before = await ledgerTotal()
    await readOk(await fetch(`${base}/api/debt/transactions`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({
        ledgerId, type: 'DEBT', amount: -48,
        date: returnPosted.data.order.date, orderNo: returnPosted.data.order.orderNo, remark: '退货：完工退货',
      }),
    }), '冲减欠款')
    assert.equal(await ledgerTotal(), before - 48, '冲减后欠款应减少，而不是增加')

    console.log('销售出库与价位 API 路由、权限测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
