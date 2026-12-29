import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { nowLocal } from './db/core'
import { startApiServer, type ApiServerHandle } from './server'

async function main() {
  const directory = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'purchase-payment-permission-'))
  let server: ApiServerHandle | undefined
  try {
    server = await startApiServer({ dbPath: path.join(directory, 'permission.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    let generation = '', sequence = 0
    async function request(route: string, token = '', method = 'GET', body?: unknown, status = 200) {
      const response = await fetch(base + route, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Client-Version': packageJson.version,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(generation ? { 'X-Database-Generation': generation } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const result = await response.json() as any
      assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(result)}`)
      if (status === 403) assert.equal(result.error.code, 'FORBIDDEN')
      else if (status >= 400) assert.equal(result.ok, false, JSON.stringify(result))
      else assert.equal(result.ok, true, JSON.stringify(result))
      return status >= 400 ? result.error : result.data
    }
    const admin = await request('/api/auth/setup', '', 'POST', { username: 'admin', displayName: 'Admin', password: 'PaymentTest123' })
    const adminToken = admin.token as string
    generation = (await request('/api/health')).databaseGeneration
    const user = await request('/api/users', adminToken, 'POST', { username: 'editor', displayName: 'Editor', password: 'PaymentTest123', isSystemAdmin: false })
    const basePermissions = ['purchase.edit', 'account.edit']
    const grant = (permissions: string[]) => request(`/api/users/${user.id}/permissions`, adminToken, 'PUT', { permissions })
    await grant(basePermissions)
    const staffToken = (await request('/api/auth/login', '', 'POST', { username: 'editor', password: 'PaymentTest123' })).token as string
    const definitions = await request('/api/permissions/definitions', adminToken)
    const definition = definitions.find((item: any) => item.key === 'purchase.payment')
    assert.equal(definition.label, '管理采购付款 / 退款')
    assert.equal(definition.group, '进货')
    assert.equal(definition.impliedBy, undefined, '编辑权限不能隐式包含付款权限')
    assert.ok(definition.description.includes('未授予时仍可通过每日流水'))
    assert.ok((await request('/api/auth/me/permissions', adminToken)).includes('purchase.payment'))
    assert.ok(!(await request('/api/auth/me/permissions', staffToken)).includes('purchase.payment'))

    const date = nowLocal().slice(0, 10)
    const createSource = (extra: Record<string, unknown> = {}) => request('/api/purchases', adminToken, 'POST', {
      date, code: `PERMISSION-${++sequence}`, spec: '600×600', unit: '片', qty: 10, price: 10, supplierName: '权限验收供货商', ...extra,
    })
    const source = await createSource()
    const returned = await createSource({ qty: 2 })
    await request(`/api/purchases/${returned.id}`, adminToken, 'PUT', { qty: -2 })
    const order = await request('/api/purchase-orders', adminToken, 'POST', {
      date, supplierName: '权限验收供货商', items: [{ code: 'PAYMENT-ORDER', spec: '600×600', unit: '片', qty: 10, price: 10 }],
    })

    // Ordinary editing remains available, including an unchanged payment snapshot from a row editor.
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { remark: '普通编辑允许', payStatus: 0, payAmount: null, payDate: null, payMethod: null })
    await request('/api/purchases', staffToken, 'POST', { date, code: 'UNPAID-EDITOR', qty: 1, price: 10, supplierName: '权限验收供货商' })
    for (const payment of [{ payStatus: 1 }, { payAmount: 10 }, { payDate: date }, { payMethod: '现金' }]) {
      await request(`/api/purchases/${source.id}`, staffToken, 'PUT', payment, 403)
    }
    await request('/api/purchases', staffToken, 'POST', { date, code: 'PAID-BYPASS', qty: 1, price: 10, payStatus: 1, payAmount: 10 }, 403)
    await request(`/api/purchase-orders/${order.id}/payment`, staffToken, 'PUT', { amount: 10, date, method: '现金' }, 403)
    await request(`/api/purchase-orders/${order.id}/payment-correction`, staffToken, 'PUT', { paidAmount: 100, date, method: '现金' }, 403)

    const paidSource = await request(`/api/purchases/${source.id}`, adminToken, 'PUT', { payStatus: 1, payAmount: 100, payDate: date, payMethod: '现金' })
    await request(`/api/purchase-orders/${order.id}/payment`, adminToken, 'PUT', { amount: 100, date, method: '现金' })
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { ...paidSource, remark: '已付记录仍可修改普通备注' })
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null }, 403)
    await request(`/api/purchase-orders/${order.id}/payment`, staffToken, 'DELETE', undefined, 403)

    // The same login starts working immediately after a separate grant.
    await grant([...basePermissions, 'purchase.payment'])
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { payStatus: 1, payAmount: 100, payDate: date, payMethod: '现金' })
    const refund = await request(`/api/purchases/${returned.id}`, staffToken, 'PUT', { payStatus: 1, payAmount: -20, payDate: date, payMethod: '现金' })
    assert.equal(refund.payStatus, 1)
    assert.equal(refund.payAmount, -20)
    await request(`/api/purchases/${returned.id}`, staffToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
    await request(`/api/purchase-orders/${order.id}/payment`, staffToken, 'DELETE')
    const partial = await request(`/api/purchase-orders/${order.id}/payment`, staffToken, 'PUT', { amount: 40, date, method: '现金' })
    assert.equal(partial.payAmount, 40)
    const corrected = await request(`/api/purchase-orders/${order.id}/payment-correction`, staffToken, 'PUT', { paidAmount: 100, date, method: '现金' })
    assert.equal(corrected.payStatus, 1)

    // Revocation is checked again by the database layer without logging out.
    await grant(basePermissions)
    await request(`/api/purchase-orders/${order.id}/payment`, staffToken, 'DELETE', undefined, 403)
    await request(`/api/purchase-orders/${order.id}/payment-correction`, staffToken, 'PUT', { paidAmount: 0, date, method: '现金' }, 403)
    assert.equal((await request(`/api/purchase-orders/${order.id}`, adminToken)).payAmount, 100)

    // Without the direct-payment grant, payments must go through the daily ledger.
    const ledgerSource = await createSource()
    const entry = { syncKey: 'linked-payment', date, entryType: '费用', expenseSubtype: 'PURCHASE', subject: '货款',
      purchaseRecordId: ledgerSource.id, trackingNumbers: [], paymentMethod: '现金', amount: -100, remark: '',
      purchasePayment: { expectedPaymentVersion: ledgerSource.paymentVersion, warehouseId: ledgerSource.warehouseId },
    }
    const patch = (token: string, value: any, version: number, status = 200) => request(`/api/account-entries/${value.syncKey}`, token, 'PATCH', {
      date, entry: value, expectedVersion: version, commandId: `payment-permission-${++sequence}`, expectedDatabaseGeneration: generation,
    }, status)
    // Both existing business edit grants are still required by the ledger workflow.
    await grant(['account.edit'])
    await patch(staffToken, entry, 0, 403)
    await grant(['purchase.edit', 'purchase.payment'])
    await patch(staffToken, entry, 0, 403)
    assert.equal((await request(`/api/purchases/${ledgerSource.id}`, adminToken)).payStatus, 0)
    await grant(basePermissions)
    const linked = (await patch(staffToken, entry, 0)).row
    const linkedRecord = await request(`/api/purchases/${ledgerSource.id}`, adminToken)
    assert.equal(linkedRecord.payStatus, 1)
    assert.equal(linkedRecord.payLinkedAccountDate, date)
    await request(`/api/purchases/${ledgerSource.id}`, staffToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null }, 403)
    // 即使是系统管理员，也不允许从进货记录接口把每日流水「货款」登记的付款改回未付款
    const adminBlocked = await request(`/api/purchases/${ledgerSource.id}`, adminToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null }, 422)
    assert.equal(adminBlocked.code, 'VALIDATION_ERROR')
    assert.match(adminBlocked.message, /不允许手动改回未付款/)
    assert.equal((await request(`/api/purchases/${ledgerSource.id}`, adminToken)).payStatus, 1)
    assert.ok((await request(`/api/account-entries?date=${date}`, adminToken)).some((r: any) => r.syncKey === 'linked-payment'))
    const noted = (await patch(staffToken, { ...linked, remark: '仅核对备注' }, linked.version)).row
    await grant(['account.edit'])
    const remove = (row: any, status = 200) => request(`/api/account-entries/${row.syncKey}`, staffToken, 'DELETE', {
      expectedVersion: row.version, commandId: `payment-permission-${++sequence}`, expectedDatabaseGeneration: generation,
    }, status)
    await remove(noted, 403)
    assert.equal((await request(`/api/purchases/${ledgerSource.id}`, adminToken)).payStatus, 1)
    await grant(basePermissions)
    await remove(noted)
    assert.equal((await request(`/api/purchases/${ledgerSource.id}`, adminToken)).payStatus, 0)

    // Refunds and purchase-order payments also remain available through ledger entries.
    const refundSource = await request(`/api/purchases/${returned.id}`, adminToken)
    const refundEntry = { ...entry, syncKey: 'ledger-refund', purchaseRecordId: returned.id, amount: 20,
      purchasePayment: { expectedPaymentVersion: refundSource.paymentVersion, warehouseId: refundSource.warehouseId } }
    const refundRow = (await patch(staffToken, refundEntry, 0)).row
    const refunded = await request(`/api/purchases/${returned.id}`, adminToken)
    assert.equal(refunded.payStatus, 1)
    assert.equal(refunded.payAmount, -20)
    assert.equal(refunded.payLinkedAccountDate, date)
    await request(`/api/purchases/${returned.id}`, staffToken, 'PUT', { payStatus: 0 }, 403)
    const adminRefundBlocked = await request(`/api/purchases/${returned.id}`, adminToken, 'PUT', { payStatus: 0, payAmount: null, payDate: null, payMethod: null }, 422)
    assert.equal(adminRefundBlocked.code, 'VALIDATION_ERROR')
    assert.match(adminRefundBlocked.message, /不允许手动改回待退款/)
    assert.equal((await request(`/api/purchases/${returned.id}`, adminToken)).payStatus, 1)
    await remove(refundRow)
    assert.equal((await request(`/api/purchases/${returned.id}`, adminToken)).payStatus, 0)

    const ledgerOrder = await request('/api/purchase-orders', adminToken, 'POST', {
      date, supplierName: '权限验收供货商', items: [{ code: 'LEDGER-ORDER', spec: '600×600', unit: '片', qty: 10, price: 10 }],
    })
    const orderCandidate = (await request(`/api/account-entries/purchase-candidates?warehouseId=${ledgerOrder.warehouseId}&search=${encodeURIComponent(ledgerOrder.orderNo)}`, staffToken))
      .rows.find((candidate: any) => candidate.purchaseOrderId === ledgerOrder.id)
    assert.ok(orderCandidate, '无直接付款权限时仍可选择未付款采购单')
    const orderEntry = { ...entry, syncKey: 'ledger-order', purchaseRecordId: null, purchasePayment: undefined,
      purchaseItems: [{ purchaseRecordId: 0, purchaseOrderId: ledgerOrder.id, amount: -100,
        expectedPaymentVersion: orderCandidate.paymentVersion, warehouseId: orderCandidate.warehouseId }] }
    const orderRow = (await patch(staffToken, orderEntry, 0)).row
    assert.equal((await request(`/api/purchase-orders/${ledgerOrder.id}`, adminToken)).payStatus, 1)
    await request(`/api/purchase-orders/${ledgerOrder.id}/payment`, staffToken, 'DELETE', undefined, 403)
    await remove(orderRow)
    assert.equal((await request(`/api/purchase-orders/${ledgerOrder.id}`, adminToken)).payAmount, 0)

    await grant(['purchase.view', 'purchase.payment'])
    await request(`/api/purchases/${source.id}`, staffToken, 'PUT', { payStatus: 0 }, 403)
    console.log('直接采购付款独立授权、即时撤权，以及无独立授权时通过每日流水付款/退款/撤销 API 测试通过')
  } finally {
    await server?.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
