import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import {
  archiveDebtLedger,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  ensureWalkInCustomer,
  getAnalyticsSales,
  getDataChangeEventsAfter,
  getDebtCustomers,
  getDebtLedgersByCustomer,
  getDebtLedgerTransactions,
  getLogs,
  mergeDebtCustomers,
  openAppDatabase,
  previewCustomerMerge,
  setDebtCustomerActive,
} from './db'
import { startApiServer, type ApiServerHandle } from './server'

function makeTempDir(prefix: string) {
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  return fs.mkdtempSync(path.join(process.cwd(), '.tmp', prefix))
}

async function readJson(response: Response) {
  return await response.json() as { ok?: boolean; data?: any; error?: { code?: string; message?: string } }
}

function testDbMergeCore() {
  const dir = makeTempDir('customer-merge-db-')
  const db = openAppDatabase(path.join(dir, 'test.db'))
  try {
    const today = '2026-12-06'
    const custA = createDebtCustomer(db, {
      type: 'COMPANY',
      name: '恒达装饰',
      phone: '13800001111',
      remark: 'A客户原备注',
    })
    const custB = createDebtCustomer(db, {
      type: 'INDIVIDUAL',
      name: '李工地负责人',
      phone: '13900002222',
      remark: 'B客户原备注',
    })

    const ledgerA1 = createDebtLedger(db, {
      customerId: custA.id,
      address: '城东花园1期',
      recipient: '张经理',
      recipientPhone: '13800001111',
    })
    // B1：收货人与电话均为空 → 应自动补填 B 的姓名与电话
    const ledgerB1 = createDebtLedger(db, {
      customerId: custB.id,
      address: '城西锦绣2期',
      recipient: '',
      recipientPhone: '',
    })
    // B2：已有单独收货人与电话 → 方案 2A 默认保留原值
    const ledgerB2 = createDebtLedger(db, {
      customerId: custB.id,
      address: '城南阳光3期',
      recipient: '王工长',
      recipientPhone: '13700003333',
    })
    // B3：仅电话已有、收货人为空，且已归档 → 仅补填收货人，归档状态保留
    const ledgerB3 = createDebtLedger(db, {
      customerId: custB.id,
      address: '城北老工地',
      recipient: '',
      recipientPhone: '13600004444',
    })
    archiveDebtLedger(db, ledgerB3.id)

    createDebtTransaction(db, { ledgerId: ledgerA1.id, date: today, type: 'DEBT', amount: 1000 })
    createDebtTransaction(db, { ledgerId: ledgerB1.id, date: today, type: 'DEBT', amount: 2500 })
    createDebtTransaction(db, { ledgerId: ledgerB1.id, date: today, type: 'PAYMENT', amount: 500, method: '现金' })
    createDebtTransaction(db, { ledgerId: ledgerB2.id, date: today, type: 'DEBT', amount: 800 })

    // 写入关联每日流水（debt_ledger_id）与两张销售单（一张已过账，一张草稿）
    db.prepare(`
      INSERT INTO account_entries
        (sync_key, date, direction, entry_type, subject, payment_method, debt_ledger_id, amount_cents, remark, created_at, updated_at)
      VALUES ('sync-merge-1', ?, 'INCOME', '欠款入账', '城西锦绣2期', '现金', ?, 50000, '', ?, ?)
    `).run(today, ledgerB1.id, today, today)

    const postedOrderId = Number(db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, customer_id, customer_name, ledger_id, address, recipient, recipient_phone, warehouse_id, total_cents, total_qty, created_at, updated_at)
      VALUES ('XSCKD-20261206-0001', ?, 'POSTED', 'OUT', ?, ?, ?, ?, '', '', 1, 250000, 10, ?, ?)
    `).run(today, custB.id, custB.name, ledgerB1.id, ledgerB1.address, today, today).lastInsertRowid)

    const draftOrderId = Number(db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, customer_id, customer_name, ledger_id, address, recipient, recipient_phone, warehouse_id, total_cents, total_qty, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', 'OUT', ?, ?, ?, ?, '', '', 1, 120000, 5, ?, ?)
    `).run(today, custB.id, custB.name, ledgerB1.id, ledgerB1.address, today, today).lastInsertRowid)

    // 1. 预览校验（方案 2A 默认补填规则）
    const preview = previewCustomerMerge(db, custB.id, custA.id)
    assert.equal(preview.source.id, custB.id)
    assert.equal(preview.target.id, custA.id)
    assert.equal(preview.combinedTotalDebt, 3800)
    assert.equal(preview.source.salesOrderCount, 2)
    assert.equal(preview.source.draftSalesOrderCount, 1)
    assert.equal(preview.ledgerPlans.length, 3)

    const planB1 = preview.ledgerPlans.find(p => p.ledgerId === ledgerB1.id)!
    assert.equal(planB1.recipient, '李工地负责人')
    assert.equal(planB1.recipientPhone, '13900002222')
    assert.equal(planB1.recipientFilledFromSource, true)
    assert.equal(planB1.recipientPhoneFilledFromSource, true)
    assert.equal(planB1.addressConflict, false)

    const planB2 = preview.ledgerPlans.find(p => p.ledgerId === ledgerB2.id)!
    assert.equal(planB2.recipient, '王工长')
    assert.equal(planB2.recipientPhone, '13700003333')
    assert.equal(planB2.recipientFilledFromSource, false)
    assert.equal(planB2.recipientPhoneFilledFromSource, false)

    const planB3 = preview.ledgerPlans.find(p => p.ledgerId === ledgerB3.id)!
    assert.equal(planB3.recipient, '李工地负责人')
    assert.equal(planB3.recipientPhone, '13600004444')
    assert.equal(planB3.recipientFilledFromSource, true)
    assert.equal(planB3.recipientPhoneFilledFromSource, false)
    assert.equal(planB3.status, 'ARCHIVED')

    // 2. 边界拦截：自己合并自己、散客参与合并
    assert.throws(() => previewCustomerMerge(db, custA.id, custA.id), /不能将客户合并到自己名下/)
    const walkIn = ensureWalkInCustomer(db)
    assert.throws(() => previewCustomerMerge(db, walkIn.customerId, custA.id), /散客/)
    assert.throws(() => mergeDebtCustomers(db, { sourceId: custB.id, targetId: walkIn.customerId }), /散客/)

    // 3. 执行合并（不传 overrides 使用方案 2A 默认规则）
    const result = mergeDebtCustomers(db, { sourceId: custB.id, targetId: custA.id })
    assert.equal(result.movedLedgerCount, 3)
    assert.equal(result.updatedSalesOrderCount, 2)
    assert.equal(result.updatedDraftSalesOrderCount, 1)
    assert.equal(result.combinedTotalDebt, 3800)

    // B 档案已删除，A 聚合数据准确
    const customers = getDebtCustomers(db, { includeInactive: true })
    assert.equal(customers.some(c => c.id === custB.id), false, '被合并客户档案应已删除')
    const afterA = customers.find(c => c.id === custA.id)!
    assert.equal(afterA.totalDebt, 3800)
    assert.equal(afterA.activeLedgers, 3)
    assert.ok(afterA.remark.includes('A客户原备注'))
    assert.ok(afterA.remark.includes('[合并自 李工地负责人 13900002222] B客户原备注'))

    // 工地 ID 与流水、收货人、归档状态全部准确
    const ledgersA = getDebtLedgersByCustomer(db, custA.id)
    assert.equal(ledgersA.length, 4)
    const movedB1 = ledgersA.find(l => l.id === ledgerB1.id)!
    assert.equal(movedB1.recipient, '李工地负责人')
    assert.equal(movedB1.recipientPhone, '13900002222')
    assert.equal(movedB1.total, 2000)
    assert.equal(getDebtLedgerTransactions(db, ledgerB1.id).length, 2)

    const movedB2 = ledgersA.find(l => l.id === ledgerB2.id)!
    assert.equal(movedB2.recipient, '王工长')
    assert.equal(movedB2.recipientPhone, '13700003333')

    const movedB3 = ledgersA.find(l => l.id === ledgerB3.id)!
    assert.equal(movedB3.status, 'ARCHIVED')
    assert.equal(movedB3.recipient, '李工地负责人')
    assert.equal(movedB3.recipientPhone, '13600004444')

    // 销售单校验（方案 3A）：
    // - 已过账历史单：customer_id 归入 A，customer_name 保留原快照 B.name
    // - 草稿单：customer_id、customer_name、recipient、recipient_phone 全部同步刷新
    const postedOrder = db.prepare('SELECT customer_id, customer_name, recipient, recipient_phone FROM sales_orders WHERE id = ?')
      .get(postedOrderId) as Record<string, unknown>
    assert.equal(Number(postedOrder.customer_id), custA.id)
    assert.equal(String(postedOrder.customer_name), '李工地负责人', '已过账历史单应保留原客户名快照')

    const draftOrder = db.prepare('SELECT customer_id, customer_name, recipient, recipient_phone FROM sales_orders WHERE id = ?')
      .get(draftOrderId) as Record<string, unknown>
    assert.equal(Number(draftOrder.customer_id), custA.id)
    assert.equal(String(draftOrder.customer_name), '恒达装饰', '草稿单应同步更新为目标客户名')
    assert.equal(String(draftOrder.recipient), '李工地负责人')
    assert.equal(String(draftOrder.recipient_phone), '13900002222')

    // 每日流水仍然绑定原 ledgerB1.id
    const accountEntry = db.prepare("SELECT debt_ledger_id FROM account_entries WHERE sync_key = 'sync-merge-1'")
      .get() as { debt_ledger_id: number }
    assert.equal(Number(accountEntry.debt_ledger_id), ledgerB1.id)

    // 数据分析客户排行中，B 的已过账出库单归入 A 统计不丢失
    const salesAnalytics = getAnalyticsSales(db, { from: today, to: today })
    const rankedA = salesAnalytics.customers.find(row => row.id === custA.id)
    assert.ok(rankedA, '数据分析客户排行应包含合并后的目标客户 A')
    assert.equal(rankedA!.netCents, 250000)

    // 操作日志留痕
    const logs = getLogs(db, { search: '合并客户' }).rows
    assert.ok(logs.length >= 1 && logs[0].content.includes('李工地负责人') && logs[0].content.includes('恒达装饰'))

    // B 原来的电话已释放，不再触发唯一冲突
    const newCustWithOldPhone = createDebtCustomer(db, { type: 'INDIVIDUAL', name: '新客户测试', phone: '13900002222' })
    assert.ok(newCustWithOldPhone.id > 0)

    // 4. 同名地址冲突检测、事务回滚与改名解决 + 不活跃目标客户自动恢复活跃
    const conflictSource = createDebtCustomer(db, { type: 'INDIVIDUAL', name: '同名工地来源', phone: '13500005555' })
    const conflictLedger = createDebtLedger(db, { customerId: conflictSource.id, address: '城东花园1期' })
    setDebtCustomerActive(db, custA.id, false)

    const conflictPreview = previewCustomerMerge(db, conflictSource.id, custA.id)
    assert.equal(conflictPreview.ledgerPlans[0].addressConflict, true)
    assert.ok(conflictPreview.warnings.some(w => w.includes('重名')))
    assert.ok(conflictPreview.warnings.some(w => w.includes('不活跃')))

    assert.throws(
      () => mergeDebtCustomers(db, { sourceId: conflictSource.id, targetId: custA.id }),
      (err: any) => err?.code === 'LEDGER_ADDRESS_DUPLICATE',
      '地址重名未修改时必须拒绝并回滚',
    )
    // 回滚后来源客户与工地均完好
    assert.equal(getDebtLedgersByCustomer(db, conflictSource.id).length, 1)

    const resolved = mergeDebtCustomers(db, {
      sourceId: conflictSource.id,
      targetId: custA.id,
      ledgerOverrides: [{
        ledgerId: conflictLedger.id,
        address: '城东花园1期（原同名工地来源）',
        recipient: '自定义收货人',
        recipientPhone: '13500009999',
      }],
    })
    assert.equal(resolved.targetActivated, true)
    const reactivatedA = getDebtCustomers(db, { includeInactive: true }).find(c => c.id === custA.id)!
    assert.equal(reactivatedA.status, 'ACTIVE')
    const renamedLedger = getDebtLedgersByCustomer(db, custA.id).find(l => l.id === conflictLedger.id)!
    assert.equal(renamedLedger.address, '城东花园1期（原同名工地来源）')
    assert.equal(renamedLedger.recipient, '自定义收货人')
    assert.equal(renamedLedger.recipientPhone, '13500009999')
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function testHttpAuthAndSync() {
  const dir = makeTempDir('customer-merge-http-')
  let server: ApiServerHandle | null = null
  try {
    const dbPath = path.join(dir, 'api.db')
    server = await startApiServer({ dbPath, host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    const setup = await readJson(await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    }))
    const generation = String((await readJson(await fetch(`${base}/api/health`))).data?.databaseGeneration ?? '')
    const headersFor = (token: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    })
    const admin = headersFor(String(setup.data?.token ?? ''))

    const createdUser = await readJson(await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ username: 'clerk', displayName: '店员', password: 'ClerkPassword123' }),
    }))
    const login = await readJson(await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'clerk', password: 'ClerkPassword123' }),
    }))
    const clerk = headersFor(String(login.data?.token ?? ''))

    const aRes = await readJson(await fetch(`${base}/api/debt/customers/with-ledger`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ name: '目标A', phone: '13811110001', address: '工地A' }),
    }))
    const bRes = await readJson(await fetch(`${base}/api/debt/customers/with-ledger`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ name: '来源B', phone: '13811110002', address: '工地B' }),
    }))
    const targetId = Number(aRes.data.customer.id)
    const sourceId = Number(bRes.data.customer.id)

    // 无 debt.review 权限的普通店员：预览与执行均 403
    const forbiddenPreview = await fetch(`${base}/api/debt/customers/merge-preview?sourceId=${sourceId}&targetId=${targetId}`, { headers: clerk })
    assert.equal(forbiddenPreview.status, 403, '无 debt.review 权限不能预览客户合并')
    const forbiddenMerge = await fetch(`${base}/api/debt/customers/merge`, {
      method: 'POST', headers: clerk,
      body: JSON.stringify({ sourceId, targetId }),
    })
    assert.equal(forbiddenMerge.status, 403, '无 debt.review 权限不能执行客户合并')

    // 授予 debt.review 后：可正常预览并执行合并
    const grantRes = await readJson(await fetch(`${base}/api/users/${createdUser.data.id}/permissions`, {
      method: 'PUT', headers: admin,
      body: JSON.stringify({ permissions: ['debt.review'] }),
    }))
    assert.equal(grantRes.ok, true)

    const previewRes = await readJson(await fetch(`${base}/api/debt/customers/merge-preview?sourceId=${sourceId}&targetId=${targetId}`, { headers: clerk }))
    assert.equal(previewRes.ok, true)
    assert.equal(previewRes.data.ledgerPlans.length, 1)
    assert.equal(previewRes.data.ledgerPlans[0].recipient, '来源B')
    assert.equal(previewRes.data.ledgerPlans[0].recipientPhone, '13811110002')

    const mergeRes = await readJson(await fetch(`${base}/api/debt/customers/merge`, {
      method: 'POST', headers: clerk,
      body: JSON.stringify({ sourceId, targetId }),
    }))
    assert.equal(mergeRes.ok, true, JSON.stringify(mergeRes.error))
    assert.equal(mergeRes.data.movedLedgerCount, 1)

    // 确认多端同步事件包含 debt-customers、debt-ledgers、account
    const db = openAppDatabase(dbPath)
    try {
      const events = getDataChangeEventsAfter(db, 0)
      const mergeEvent = events.at(-1)
      assert.ok(mergeEvent, '应写入 data_change_events')
      assert.ok(mergeEvent!.topics.includes('debt-customers'))
      assert.ok(mergeEvent!.topics.includes('debt-ledgers'))
      assert.ok(mergeEvent!.topics.includes('account'))
    } finally {
      db.close()
    }
  } finally {
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main() {
  testDbMergeCore()
  await testHttpAuthAndSync()
  console.log('✅ 客户合并：工地迁入、空收货人补填、同名冲突回滚、销售单口径、debt.review 鉴权与多端同步测试全数通过')
}

main().catch(error => {
  console.error('❌ customer-merge tests failed:', error)
  process.exitCode = 1
})
