import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  createDebtTransaction,
  getDebtDashboardStats,
  getDebtLedgerTransactions,
  getDebtWriteOffSettings,
  getPendingDebtReviews,
  getAllPaymentMethods,
  getPaymentMethodUsageMap,
  getPaymentMethods,
  openAppDatabase,
  setPaymentMethodActive,
  reviewDebtTransaction,
  setDebtWriteOffThreshold,
  updateDebtTransaction,
  type AppDatabase,
} from './db'
import { upgradeDebtWriteOffType } from './db/migrations'

// 地址账本「减免」（2026-10-16）：抹零 / 优惠不再借付款方式记成收款，单列一种流水类型，
// 原因固定选项，单笔超过审核金额要复核。
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-debt-write-off-'))
const db: AppDatabase = openAppDatabase(path.join(tempDir, 'write-off.db'))
const one = (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as Record<string, unknown>

try {
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_start_date', '2026-08-01')").run()
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_enabled_at', '2026-08-01 00:00:00')").run()
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_sales_start_date', '2026-08-01')").run()
  db.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '减免测试客户', '', '', 'ACTIVE', '2026-08-01 09:00:00')
  `).run()
  const ledgerId = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '减免测试地址', '', '', 'ACTIVE', '2026-08-01 09:00:00', '')
  `).run().lastInsertRowid)
  const txOf = (id: number | string) => getDebtLedgerTransactions(db, ledgerId).find(tx => tx.id === Number(id))!
  const txOf2 = (id: number | string) => getDebtLedgerTransactions(db, Number(one("SELECT ledger_id FROM debt_transactions WHERE id = ?", Number(id)).ledger_id)).find(tx => tx.id === Number(id))!
  const ledgerTotal = () => Number(one(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS n
    FROM debt_transactions WHERE ledger_id = ? AND deleted_at = ''
  `, ledgerId).n)

  /* ── 1. 老库升级：表重建放开类型约束，借付款方式记的抹零转成减免，付款方式没人用了就删掉 ── */
  const legacySql = String(one("SELECT sql FROM sqlite_master WHERE name = 'debt_transactions'").sql)
    .replace("'DEBT', 'PAYMENT', 'WRITE_OFF'", "'DEBT', 'PAYMENT'")
  assert.ok(!legacySql.includes('WRITE_OFF'))
  db.exec('ALTER TABLE debt_transactions RENAME TO debt_transactions_old')
  db.exec(legacySql)
  db.exec('INSERT INTO debt_transactions SELECT * FROM debt_transactions_old; DROP TABLE debt_transactions_old')
  assert.throws(
    () => db.prepare("INSERT INTO debt_transactions(ledger_id, type, amount_cents, date, created_at) VALUES (?, 'WRITE_OFF', 1, '2026-08-01', '')").run(ledgerId),
    /CHECK/, '老表不认 WRITE_OFF',
  )
  addPaymentMethod(db, '微信')
  db.prepare("INSERT INTO payment_methods(name, sort_order) VALUES ('抹零/优惠', 99)").run()
  const legacyInsert = db.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, amount_cents, date, method, remark, source_type, deleted_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-07-01 10:00:00')
  `)
  legacyInsert.run(ledgerId, 'DEBT', 100000, '2026-07-01', null, '', '', '')
  const legacyDiscount = Number(legacyInsert.run(ledgerId, 'PAYMENT', 3000, '2026-07-02', '抹零/优惠', '客户老熟人优惠30', '', '').lastInsertRowid)
  const legacyDeleted = Number(legacyInsert.run(ledgerId, 'PAYMENT', 500, '2026-07-03', '抹零/优惠', '', '', '2026-07-04 10:00:00').lastInsertRowid)
  const legacyCash = Number(legacyInsert.run(ledgerId, 'PAYMENT', 20000, '2026-07-03', '微信', '', '', '').lastInsertRowid)
  const totalBefore = ledgerTotal()

  upgradeDebtWriteOffType(db)
  assert.ok(String(one("SELECT sql FROM sqlite_master WHERE name = 'debt_transactions'").sql).includes("'WRITE_OFF'"))
  assert.equal(txOf(legacyDiscount).type, 'WRITE_OFF', '借付款方式记的抹零转成减免')
  assert.equal(txOf(legacyDiscount).writeOffReason, '抹零')
  assert.equal(txOf(legacyDiscount).method, undefined, '减免不再挂付款方式')
  assert.equal(txOf(legacyDiscount).remark, '客户老熟人优惠30', '备注原样保留')
  assert.equal(String(one('SELECT type FROM debt_transactions WHERE id = ?', legacyDeleted).type), 'WRITE_OFF', '软删除的也转，否则付款方式一直被它占着')
  assert.equal(txOf(legacyCash).type, 'PAYMENT', '真收款不动')
  assert.equal(ledgerTotal(), totalBefore, '欠款余额不变')
  assert.ok(!getPaymentMethods(db).includes('抹零/优惠'), '没人用了的「抹零/优惠」付款方式删掉')
  assert.ok(getPaymentMethods(db).includes('微信'))
  upgradeDebtWriteOffType(db)  // 幂等

  // 还被每日流水用着的，留着（设置页照常显示被谁引用）
  db.prepare("INSERT INTO payment_methods(name, sort_order) VALUES ('优惠券', 100)").run()
  db.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark, created_at, updated_at)
    VALUES ('wo-keep', '2026-07-05', 'INCOME', '其他', '测试', '优惠券', 100, '', '2026-07-05 10:00:00', '2026-07-05 10:00:00')
  `).run()
  upgradeDebtWriteOffType(db)
  assert.ok(getPaymentMethods(db).includes('优惠券'), '还有引用、账上还有钱的不删也不停用，免得余额条里少一块')

  // 只被进货付款用着、账上没钱的：删不掉就停用（老版本用户的「抹零/优惠」多半是这样）
  db.prepare("INSERT INTO payment_methods(name, sort_order) VALUES ('抹零/优惠', 101)").run()
  db.prepare(`
    INSERT INTO purchase_records (date, code, spec, supplier_name, qty, price, subtotal, pay_status, pay_amount, pay_date, pay_method)
    VALUES ('2026-07-06', 'WO-1', '800x800', '某供应商', 2, 28, 56, 1, 56, '2026-07-06', '抹零/优惠')
  `).run()
  upgradeDebtWriteOffType(db)
  assert.ok(!getPaymentMethods(db).includes('抹零/优惠'), '停用后各处选项里不再出现')
  assert.ok(getAllPaymentMethods(db).includes('抹零/优惠'), '但还留在完整列表里，进货记录照旧指向它')
  assert.equal(getPaymentMethodUsageMap(db)['抹零/优惠'].disabled, true)
  assert.throws(() => setPaymentMethodActive(db, '抹零/优惠', true), /不能启用/, '这类名字不能再启用')
  upgradeDebtWriteOffType(db)  // 幂等
  assert.ok(!getPaymentMethods(db).includes('抹零/优惠'))

  /* ── 2. 付款方式里不能再建抹零 / 优惠 ── */
  assert.throws(() => addPaymentMethod(db, '抹零'), /不是付款方式/)
  assert.throws(() => addPaymentMethod(db, '老客户优惠'), /不是付款方式/)
  assert.throws(
    () => createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 5, date: '2026-08-02', method: '抹零' }),
    /请用「减免」登记/,
  )

  /* ── 3. 记减免：原因必选、「其他」要写备注、金额要大于 0、不挂付款方式 / 定金 / 资金流水 ── */
  const base = { ledgerId, type: 'WRITE_OFF' as const, date: '2026-08-02' }
  assert.throws(() => createDebtTransaction(db, { ...base, amount: 5 }), /请选择减免原因/)
  assert.throws(() => createDebtTransaction(db, { ...base, amount: 5, writeOffReason: '随便' }), /请选择减免原因/)
  assert.throws(() => createDebtTransaction(db, { ...base, amount: 5, writeOffReason: '其他' }), /写明/)
  assert.throws(() => createDebtTransaction(db, { ...base, amount: 0, writeOffReason: '抹零' }), /大于 0/)
  assert.throws(() => createDebtTransaction(db, { ...base, amount: 5, writeOffReason: '抹零', sourceType: 'ACCOUNT_PAYMENT_REMINDER', sourceKey: 'x' }), /不能关联资金流水/)
  const before = ledgerTotal()
  assert.throws(() => createDebtTransaction(db, {
    ...base, amount: before / 100 + 0.01, writeOffReason: '抹零',
  }), /减免不能超过账本还欠/)
  const small = createDebtTransaction(db, { ...base, amount: 5, writeOffReason: '抹零', method: '微信', orderNo: 'XSCKD-1' })
  assert.equal(small.type, 'WRITE_OFF')
  assert.equal(small.method, undefined, '减免不记付款方式')
  assert.equal(small.orderNo, undefined)
  assert.equal(ledgerTotal(), before - 500, '减免让欠款变少')
  assert.equal(small.missingAccountEntry, false, '减免不进每日流水缺失提醒')
  const other = createDebtTransaction(db, { ...base, amount: 8, writeOffReason: '其他', remark: '店庆活动' })
  assert.equal(other.writeOffReason, '其他')

  /* ── 4. 审核金额：默认 ¥50，超过才复核；管理员可改；0 = 每笔都复核 ── */
  assert.equal(getDebtWriteOffSettings(db).reviewThreshold, 50)
  assert.deepEqual(getDebtWriteOffSettings(db).reasons, ['抹零', '优惠让利', '质量折让', '坏账核销', '其他'])
  assert.equal(small.needsReview, false, '¥5 不用复核')
  const atLimit = createDebtTransaction(db, { ...base, amount: 50, writeOffReason: '优惠让利' })
  assert.equal(atLimit.needsReview, false, '正好等于审核金额不用复核')
  const big = createDebtTransaction(db, { ...base, amount: 300, writeOffReason: '质量折让' })
  assert.equal(big.needsReview, true, '超过审核金额要复核')
  const pending = getPendingDebtReviews(db).find(item => item.transactionId === Number(big.id))
  assert.equal(pending?.type, 'WRITE_OFF')
  assert.equal(pending?.writeOffReason, '质量折让')
  setDebtWriteOffThreshold(db, 500)
  assert.equal(txOf(big.id).needsReview, false, '审核金额调到 ¥500，¥300 不用复核了')
  setDebtWriteOffThreshold(db, 0)
  assert.equal(txOf(small.id).needsReview, true, '审核金额 0：每笔都要复核')
  assert.throws(() => setDebtWriteOffThreshold(db, -1), /不能为负数/)
  assert.throws(() => setDebtWriteOffThreshold(db, ''), /请填写/)
  setDebtWriteOffThreshold(db, 50)
  assert.equal(txOf(legacyDiscount).needsReview, false, '起算日之前的历史减免不追溯')
  reviewDebtTransaction(db, Number(big.id), '质检单已核对', '老板', pending?.reviewVersion)
  assert.equal(txOf(big.id).needsReview, false)
  assert.equal(txOf(big.id).reviewedBy, '老板')
  // 改了金额，复核作废
  updateDebtTransaction(db, big.id, { ...base, amount: 320, writeOffReason: '质量折让' })
  assert.equal(txOf(big.id).needsReview, true, '复核后改金额要重新复核')
  assert.throws(() => reviewDebtTransaction(db, Number(big.id), '', '老板', pending?.reviewVersion),
    (error: { code?: string }) => error.code === 'DEBT_REVIEW_CHANGED')
  assert.equal(txOf(big.id).needsReview, true, '旧版本不能复核修改后的金额')
  assert.throws(() => reviewDebtTransaction(db, Number(big.id), '', '老板', undefined),
    (error: { code?: string }) => error.code === 'DEBT_REVIEW_CHANGED')
  const latestReview = reviewDebtTransaction(db, Number(big.id), '已核对新金额', '老板', txOf(big.id).reviewVersion)
  assert.equal(latestReview.needsReview, false)
  const changedReason = updateDebtTransaction(db, big.id, { ...base, amount: 320, writeOffReason: '优惠让利' })
  assert.equal(changedReason.needsReview, true, '复核后改原因也要重新复核')
  // 收款改成减免同样落在复核口径里
  const cash = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 120, date: '2026-08-03', method: '微信' })
  updateDebtTransaction(db, cash.id, { ledgerId, type: 'WRITE_OFF', amount: 120, date: '2026-08-03', writeOffReason: '坏账核销' })
  assert.equal(txOf(cash.id).type, 'WRITE_OFF')
  assert.equal(txOf(cash.id).needsReview, true)
  assert.equal(txOf(cash.id).method, undefined)

  /* ── 5. 月度统计：减免单列，不算回款 ── */
  const stats = getDebtDashboardStats(db, '2026-08')
  assert.equal(stats.monthPayment, 0, '减免不算回款')
  assert.equal(stats.monthWriteOff, 5 + 8 + 50 + 320 + 120)
  assert.equal(stats.monthWriteOffCount, 5)

  /* ── 6. 记收款时一并减免（2026-10-23）：同一事务存两条，日期备注跟收款，减免不能超过收款后还欠的 ── */
  const ledger2 = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '一并减免地址', '', '', 'ACTIVE', '2026-09-01 09:00:00', '')
  `).run().lastInsertRowid)
  const owed2 = () => Number(one(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS n
    FROM debt_transactions WHERE ledger_id = ? AND deleted_at = ''
  `, ledger2).n)
  const count2 = () => Number(one("SELECT COUNT(*) AS n FROM debt_transactions WHERE ledger_id = ? AND deleted_at = ''", ledger2).n)
  createDebtTransaction(db, { ledgerId: ledger2, type: 'DEBT', amount: 1877.4, date: '2026-09-01', orderNo: 'XSCKD-20260901-0001' })
  const pay = { ledgerId: ledger2, type: 'PAYMENT' as const, amount: 1870, date: '2026-09-02', method: '微信', remark: '张女士' }
  const both = createDebtTransaction(db, { ...pay, writeOff: { amount: 7.4, reason: '抹零' } })
  assert.equal(both.type, 'PAYMENT')
  assert.equal(both.amount, 1870)
  assert.equal(both.writeOff?.type, 'WRITE_OFF')
  assert.equal(both.writeOff?.amount, 7.4)
  assert.equal(both.writeOff?.writeOffReason, '抹零')
  assert.equal(both.writeOff?.date, '2026-09-02', '减免日期跟收款')
  assert.equal(both.writeOff?.remark, '张女士', '备注两条都记')
  assert.equal(both.writeOff?.method, undefined)
  assert.equal(owed2(), 0, '收款加减免，账本清零')
  assert.equal(txOf2(both.writeOff!.id).balance, 0, '减免排在收款后面，余额按顺序算')

  createDebtTransaction(db, { ledgerId: ledger2, type: 'DEBT', amount: 500, date: '2026-09-03', orderNo: 'XSCKD-20260903-0001' })
  const before2 = count2()
  // 减免超过收款后还欠的：整笔不存，收款也不存
  assert.throws(() => createDebtTransaction(db, { ...pay, amount: 400, date: '2026-09-04', writeOff: { amount: 100.01, reason: '抹零' } }), /减免不能超过账本还欠的 ¥100\.00/)
  // 减免本身不合格（原因「其他」没写备注、金额 0）：收款也回滚
  assert.throws(() => createDebtTransaction(db, { ...pay, amount: 400, date: '2026-09-04', remark: '', writeOff: { amount: 50, reason: '其他' } }), /写明/)
  assert.throws(() => createDebtTransaction(db, { ...pay, amount: 400, date: '2026-09-04', writeOff: { amount: 0, reason: '抹零' } }), /大于 0/)
  // 只有收款能带减免
  assert.throws(() => createDebtTransaction(db, { ledgerId: ledger2, type: 'DEBT', amount: 10, date: '2026-09-04', orderNo: 'XSCKD-20260904-0009', writeOff: { amount: 1, reason: '抹零' } }), /只有收款能一并减免/)
  assert.equal(count2(), before2, '失败的都没留下流水')
  assert.equal(owed2(), 50000)

  // 只减一部分，超过审核金额的那条减免照样标复核
  const part = createDebtTransaction(db, { ...pay, amount: 400, date: '2026-09-04', writeOff: { amount: 60, reason: '优惠让利' } })
  assert.equal(part.writeOff?.needsReview, true, '一并减免的那条超过 ¥50 也要复核')
  assert.equal(part.needsReview, false, '收款那条不受影响')
  assert.equal(owed2(), 4000, '还欠 ¥40')
  const editWriteOff = { ledgerId: ledger2, date: part.date, type: 'WRITE_OFF', writeOffReason: '优惠让利' }
  assert.throws(() => updateDebtTransaction(db, part.writeOff!.id, { ...editWriteOff, amount: 100.01 }),
    /减免不能超过账本还欠的 ¥100\.00/)
  assert.equal(owed2(), 4000, '超额编辑被拒，原余额不变')
  updateDebtTransaction(db, part.writeOff!.id, { ...editWriteOff, amount: 100 })
  assert.equal(owed2(), 0, '编辑减免时可用余额包含原减免')

  console.log('地址账本减免测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
