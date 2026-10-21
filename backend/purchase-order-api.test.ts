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

/** 断言失败时把后端返回的错误带出来，否则只能看到 false !== true。 */
async function readOk(response: Response, label: string) {
  const body = await readResponse(response)
  assert.equal(body.ok, true, `${label} 失败 (${response.status}): ${JSON.stringify(body.error ?? body)}`)
  return body
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-purchase-order-api-'))
  const dbPath = path.join(tempDir, 'api.db')
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath, host: '127.0.0.1', port: 0 })

    const setup = await readResponse(await fetch(`${server.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'AdminPassword123' }),
    }))
    // 写操作要带数据库世代号，采购单路由和其余写接口走同一套守卫。
    const health = await readResponse(await fetch(`${server.baseUrl}/api/health`))
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(setup.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': String(health.data?.databaseGeneration ?? ''),
    }

    // ── 精确路由必须排在 /:id 之前，否则 stats / next-number 会被当成 id ──
    const statsResponse = await fetch(`${server.baseUrl}/api/purchase-orders/stats`, { headers })
    const emptyStats = await readResponse(statsResponse)
    assert.equal(statsResponse.status, 200)
    assert.equal(emptyStats.ok, true)
    assert.equal(emptyStats.data.totalOrders, 0)
    assert.equal(emptyStats.data.pendingQty, 0)

    const nextNoResponse = await fetch(`${server.baseUrl}/api/purchase-orders/next-number`, { headers })
    const nextNo = await readResponse(nextNoResponse)
    assert.equal(nextNoResponse.status, 200)
    assert.match(String(nextNo.data), /^CG-\d{8}-01$/)

    // ── 建单 ──
    const created = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        date: '2026-09-06',
        supplierName: '李老板',
        items: [
          { code: 'A', spec: '600x600', unit: '箱', qty: 100, price: 50 },
          { code: 'B', spec: '600x600', unit: '箱', qty: 100, price: 60 },
        ],
      }),
    }), '创建采购单')
    const orderId = Number(created.data.id)
    assert.equal(created.data.totalQty, 200)
    assert.equal(created.data.items.length, 2)

    // ── 列表与详情 ──
    const list = await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders?pickState=pending`, { headers }))
    assert.equal(list.data.total, 1)
    assert.equal(list.data.rows[0].remainingQty, 200)

    const detail = await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}`, { headers }))
    assert.equal(detail.data.items.length, 2)
    const recordA = detail.data.items.find((item: any) => item.code === 'A')

    // ── 提货 ──
    const afterPickup = await readResponse(await fetch(`${server.baseUrl}/api/purchase-pickups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recordId: recordA.id, date: '2026-09-10', qty: 50 }),
    }))
    assert.equal(afterPickup.ok, true)
    assert.equal(afterPickup.data.pickedQty, 50)
    assert.equal(afterPickup.data.items.find((item: any) => item.code === 'A').remainingQty, 50)

    // 超量提货走业务错误而不是 500
    const overPickup = await fetch(`${server.baseUrl}/api/purchase-pickups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recordId: recordA.id, date: '2026-09-11', qty: 999 }),
    })
    assert.notEqual(overPickup.status, 200)
    assert.match(String((await readResponse(overPickup)).error?.message ?? ''), /只剩 50 未提/)

    // ── 整单付款 ──
    const paid = await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}/payment`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ amount: 11000, date: '2026-09-12', method: '现金' }),
    }))
    assert.equal(paid.data.payAmount, 11000)
    assert.equal(paid.data.payStatus, 1, '11000 = 100*50 + 100*60 的全额，应结清')

    // ── 直发进货列表不应混入采购单明细 ──
    const purchases = await readResponse(await fetch(`${server.baseUrl}/api/purchases`, { headers }))
    assert.equal(purchases.data.total, 0, '采购单明细不能出现在直发进货列表')

    // ── 已开单的采购单锁定（2026-10-14）：改单被拦下，只能提货、付款 ──
    const updated = await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        date: '2026-09-06',
        supplierName: '李老板',
        items: detail.data.items.map((item: any) => ({ ...item, qty: item.code === 'A' ? 120 : item.qty })),
      }),
    })
    assert.equal(updated.status, 422)
    assert.match(String((await readResponse(updated)).error?.message ?? ''), /已开单/)

    const filledStats = await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders/stats`, { headers }))
    assert.equal(filledStats.data.totalOrders, 1)
    assert.equal(filledStats.data.pendingQty, 150, '开单量没被改，仍是 200 − 已提 50')

    // 已开单的不能删，只能作废；付过款的先撤销付款
    const removed = await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}`, { method: 'DELETE', headers })
    assert.equal(removed.status, 422)
    const paidVoid = await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}/void`, { method: 'POST', headers, body: '{}' })
    assert.equal(paidVoid.status, 422)
    assert.match(String((await readResponse(paidVoid)).error?.message ?? ''), /撤销付款/)
    const undonePay = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}/payment`, {
      method: 'DELETE', headers,
    }), '撤销付款')
    assert.equal(undonePay.data.payAmount, 0)
    assert.equal(undonePay.data.payMethod, null)
    const voided = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders/${orderId}/void`, {
      method: 'POST', headers, body: '{}',
    }), '作废')
    assert.equal(voided.data.status, 'VOID')
    assert.equal((await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders`, { headers }))).data.total, 1, '作废的单还在列表里')
    const voidStats = await readResponse(await fetch(`${server.baseUrl}/api/purchase-orders/stats`, { headers }))
    assert.equal(voidStats.data.totalOrders, 0, '作废的单不进指标')

    // ── 采购单据页（2026-10-11）：草稿 → 确认开单 → 批量提货 → 整批撤销 → 导出明细 ──
    const supplierId = Number((await readOk(await fetch(`${server.baseUrl}/api/suppliers`, {
      method: 'POST', headers, body: JSON.stringify({ name: '宏达陶瓷', type: '生产厂家' }),
    }), '新建供应商')).data.id)
    const draft = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        draft: true, date: '2026-10-11', supplierId, supplierName: '宏达陶瓷',
        items: [{ code: 'HD1', unit: '片', qty: 30, price: 10 }, { code: 'HD2', unit: '片', qty: 20, price: 5 }],
        fees: [{ name: '送货费', amount: 50 }],
      }),
    }), '存草稿')
    assert.equal(draft.data.status, 'DRAFT')
    assert.equal(draft.data.orderNo, '')
    const draftList = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders?status=DRAFT`, { headers }), '草稿列表')
    assert.equal(draftList.data.total, 1)
    const opened = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders/${draft.data.id}/open`, {
      method: 'POST', headers, body: '{}',
    }), '确认开单')
    assert.equal(opened.data.status, 'OPEN')
    assert.match(String(opened.data.orderNo), /^CG-\d{8}-\d{2}$/)
    const truck = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders/${draft.data.id}/pickups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        date: '2026-10-11', remark: '粤E·3K721',
        lines: opened.data.items.map((item: any) => ({ recordId: item.id, qty: item.qty })),
      }),
    }), '批量提货')
    assert.equal(truck.data.pickedQty, 50)
    const batchKey = String(truck.data.pickups[0].batchKey)
    assert.equal(truck.data.pickups[1].batchKey, batchKey)
    const exported = await readOk(await fetch(`${server.baseUrl}/api/purchase-orders/items/export?supplierId=${supplierId}`, { headers }), '导出明细')
    assert.equal(exported.data.rows.length, 2)
    const undone = await readOk(await fetch(`${server.baseUrl}/api/purchase-pickup-batches/${encodeURIComponent(batchKey)}`, {
      method: 'DELETE', headers,
    }), '整批撤销')
    assert.equal(undone.data.pickedQty, 0)
    const feeNames = await readOk(await fetch(`${server.baseUrl}/api/settings/purchase-fee-names`, { headers }), '采购单费用名称')
    assert.ok(feeNames.data.includes('送货费'))

    console.log('采购单 API 路由与冒烟测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
