/**
 * 付款方式是全系统共用的基础项，删掉一个还在用的会让已落库的记录指向不存在的
 * 账户。这里逐个覆盖引用它的五张表 + 期初余额，确认删除都被拦住，且没人用时
 * 仍然删得掉。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createDepositRecord,
  deleteDepositRecord,
  deletePaymentMethod,
  deleteDebtTransaction,
  getAllPaymentMethods,
  getPaymentInitialBalances,
  getPaymentMethodUsage,
  getPaymentMethodUsageMap,
  getPaymentMethods,
  openAppDatabase,
  reorderPaymentMethods,
  setPaymentInitialBalances,
  setPaymentMethodActive,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-method-test-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null

/** 删除应当被拒绝，并把原因说清楚 */
function assertBlocked(database: AppDatabase, name: string, expectInMessage: string) {
  assert.throws(
    () => deletePaymentMethod(database, name),
    (error: Error & { code?: string, statusCode?: number }) => {
      assert.equal(error.code, 'PAYMENT_METHOD_IN_USE', '走的是「使用中」这条拒绝分支')
      assert.equal(error.statusCode, 409)
      assert.ok(
        error.message.includes(expectInMessage),
        `错误信息里要点明来源，实际是：${error.message}`,
      )
      return true
    },
  )
  assert.ok(getAllPaymentMethods(database).includes(name), `被拒绝后「${name}」仍在列表里`)
}

try {
  db = openAppDatabase(dbPath)
  const now = '2026-09-16 10:00:00'

  // 0. 没有任何引用时应当删得掉，否则后面的断言说明不了问题
  addPaymentMethod(db, '临时方式')
  assert.equal(getPaymentMethodUsage(db, '临时方式').inUse, false)
  deletePaymentMethod(db, '临时方式')
  assert.ok(!getPaymentMethods(db).includes('临时方式'), '无引用的付款方式可以删除')

  // 1. 每日流水（account_entries）
  addPaymentMethod(db, '流水方式')
  db.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark, created_at, updated_at)
    VALUES ('k-entry', '2026-09-01', 'EXPENSE', '费用', '测试', '流水方式', -10000, '', ?, ?)
  `).run(now, now)
  assertBlocked(db, '流水方式', '每日流水 1 条')

  // 2. 定金记录（deposit_records）
  assert.throws(() => addPaymentMethod(db!, '定金微信'), /不是付款方式/)
  addPaymentMethod(db, '预收方式')
  const deposit = createDepositRecord(db, {
    date: '2026-09-02',
    orderNo: 'DJ-001',
    depositAmount: 500,
    paymentMethod: '预收方式',
    address: '测试地址',
  }) as { id: number, version: number }
  assertBlocked(db, '预收方式', '定金记录 1 条')

  // 2b. 软删除的记录一样算数：它还躺在库里，对账和审计仍会读到这个名字
  deleteDepositRecord(db, deposit.id, deposit.version)
  const depositUsage = getPaymentMethodUsage(db, '预收方式')
  assert.equal(depositUsage.inUse, true, '软删除的定金仍然锁住付款方式')
  assert.ok(depositUsage.summary.includes('含已删除 1 条'), `摘要要标出已删除，实际是：${depositUsage.summary}`)
  assertBlocked(db, '预收方式', '含已删除 1 条')

  // 3. 欠款流水（debt_transactions）
  addPaymentMethod(db, '欠款方式')
  const customer = createDebtCustomer(db, { type: '个人', name: '张三', phone: '13800138000' }) as { id: number }
  const ledger = createDebtLedger(db, {
    customerId: customer.id,
    address: '重庆市渝北区某小区 1-1',
    recipient: '张三',
    recipientPhone: '13800138000',
  }) as { id: number }
  createDebtTransaction(db, {
    ledgerId: ledger.id,
    type: 'DEBT',
    amount: 2000,
    date: '2026-09-03',
    orderNo: '[运费]',
  })
  const payment = createDebtTransaction(db, {
    ledgerId: ledger.id,
    type: 'PAYMENT',
    amount: 800,
    date: '2026-09-04',
    method: '欠款方式',
  }) as { id: number }
  assertBlocked(db, '欠款方式', '欠款流水 1 条')

  deleteDebtTransaction(db, ledger.id, payment.id)
  assert.equal(getPaymentMethodUsage(db, '欠款方式').inUse, true, '软删除的欠款流水仍然锁住付款方式')

  // 4. 进货付款（purchase_records）
  addPaymentMethod(db, '进货方式')
  db.prepare(`
    INSERT INTO purchase_records
      (date, code, spec, supplier_name, qty, price, subtotal, pay_status, pay_amount, pay_date, pay_method)
    VALUES ('2026-09-05', 'A-01', '800x800', '某供应商', 10, 30, 300, 1, 300, '2026-09-05', '进货方式')
  `).run()
  assertBlocked(db, '进货方式', '进货付款 1 条')

  // 5. 备货单付款（purchase_orders）
  addPaymentMethod(db, '备货方式')
  db.prepare(`
    INSERT INTO purchase_orders
      (order_no, date, supplier_id, supplier_name, pay_status, pay_amount, pay_date, pay_method, remark, created_at, updated_at)
    VALUES ('BH-001', '2026-09-06', 0, '某供应商', 1, 1000, '2026-09-06', '备货方式', '', ?, ?)
  `).run(now, now)
  assertBlocked(db, '备货方式', '备货单付款 1 条')

  // 6. 期初余额：一条流水都没有，但记过账户金额，同样不能删
  addPaymentMethod(db, '期初方式')
  const balances: Record<string, number> = {}
  for (const method of getPaymentMethods(db)) balances[method] = method === '期初方式' ? 1200 : 0
  setPaymentInitialBalances(db, balances)
  const initialUsage = getPaymentMethodUsage(db, '期初方式')
  assert.equal(initialUsage.inUse, true)
  assert.equal(initialUsage.initialBalance, 1200)
  assert.ok(initialUsage.items.every(item => item.count === 0 && item.deletedCount === 0), '它确实没有任何往来记录')
  assertBlocked(db, '期初方式', '期初余额 1200.00 元')

  // 7. 期初余额为 0 且无记录的，仍然可以删
  addPaymentMethod(db, '零余额方式')
  assert.equal(getPaymentMethodUsage(db, '零余额方式').inUse, false, '开账后新增、余额为 0 的付款方式不该被锁')
  deletePaymentMethod(db, '零余额方式')
  assert.ok(!getPaymentMethods(db).includes('零余额方式'))

  // 8. 设置页用的总表：每个付款方式都有一条，且与单条查询一致
  const usageMap = getPaymentMethodUsageMap(db)
  for (const method of getPaymentMethods(db)) {
    assert.ok(usageMap[method], `总表里有「${method}」`)
    assert.equal(usageMap[method].inUse, getPaymentMethodUsage(db, method).inUse, `「${method}」两种查法结论一致`)
  }
  assert.equal(usageMap['流水方式'].inUse, true)
  assert.equal(usageMap['微信'].inUse, false, '没被用过的默认付款方式不该被锁')

  // 9. 边界：空名字与不存在的名字
  assert.throws(() => deletePaymentMethod(db!, '   '), /付款方式不能为空/)
  assert.throws(() => deletePaymentMethod(db!, '根本没有这个方式'), /付款方式不存在/)

  // 10. 停用：删不掉又不想再用的，从各处选项里拿掉，历史记录照旧
  // 10a. 账上还有钱的不能停用（流水方式记了 -100，期初方式有 1200）
  assert.throws(() => setPaymentMethodActive(db!, '流水方式', false), /账上还有 -100\.00 元/)
  assert.throws(() => setPaymentMethodActive(db!, '期初方式', false), /账上还有 1200\.00 元/)
  assert.ok(getPaymentMethods(db).includes('流水方式'), '被拒绝后仍是启用的')

  // 10b. 只被进货付款用着、账上没钱的可以停用
  setPaymentMethodActive(db, '进货方式', false)
  assert.ok(!getPaymentMethods(db).includes('进货方式'), '停用后新记录的选项里没有它')
  assert.ok(getAllPaymentMethods(db).includes('进货方式'), '完整列表里还在')
  assert.equal(getPaymentMethodUsageMap(db)['进货方式'].disabled, true, '设置页能看出它停用了')
  assert.equal(getPaymentMethodUsageMap(db)['进货方式'].inUse, true, '引用照旧统计')
  assertBlocked(db, '进货方式', '进货付款 1 条')
  assert.throws(() => addPaymentMethod(db!, '进货方式'), /已停用，请在列表里重新启用/, '同名再加要提示去启用')

  // 10c. 排序带上停用的，顺序不丢
  const fullOrder = getAllPaymentMethods(db)
  const reordered = [fullOrder[fullOrder.length - 1], ...fullOrder.slice(0, -1)]
  assert.deepEqual(reorderPaymentMethods(db, reordered), reordered, '停用的也参与排序')
  assert.deepEqual(getAllPaymentMethods(db), reordered)

  // 10d. 期初余额里停用的那项保留（引用统计靠它），重新启用后一切照旧
  assert.ok('进货方式' in getPaymentInitialBalances(db))
  setPaymentMethodActive(db, '进货方式', true)
  assert.ok(getPaymentMethods(db).includes('进货方式'), '重新启用')
  setPaymentMethodActive(db, '进货方式', true)  // 重复启用不报错

  // 10e. 至少留一个启用的；不存在的报错
  assert.throws(() => setPaymentMethodActive(db!, '根本没有这个方式', false), /付款方式不存在/)
  const solo = openAppDatabase(path.join(tempDir, 'solo.db'))
  try {
    const [last, ...rest] = getPaymentMethods(solo)
    for (const name of rest) setPaymentMethodActive(solo, name, false)
    assert.throws(() => setPaymentMethodActive(solo, last, false), /至少要保留一个启用的付款方式/)
  } finally {
    solo.close()
  }

  console.log('✅ 付款方式删除保护测试全数通过！')
} finally {
  if (db) db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
