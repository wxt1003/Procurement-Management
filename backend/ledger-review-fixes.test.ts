import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  archiveDebtLedger,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createDepositRecord,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  deleteAccountEntry,
  deleteDebtTransaction,
  deleteSalesOrder,
  getAccountEntriesSnapshot,
  getAccountPaymentReminders,
  getDatabaseGeneration,
  getDebtLedgers,
  getDebtLedgerTransactions,
  getLogs,
  getSalesOrder,
  ignoreAccountPaymentReminder,
  lookupSalesOrderForDebt,
  openAppDatabase,
  patchAccountEntry,
  postSalesOrder,
  reverseSalesOrder,
  saveAccountEntriesForDate,
  setPaymentMethodActive,
  updateDebtTransaction,
  type AppDatabase,
} from './db'
import { getDailyRepayment } from './db/money/dailyRepayment'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'ledger-review-fixes-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null
const DAY = '2026-11-23'

try {
  db = openAppDatabase(dbPath)
  const database = db
  const getDebtLedger = (id: number) => getDebtLedgers(database).find(item => item.id === id)!
  const lastDeletionLog = () => getLogs(database, { action: 'delete', search: '删除欠款流水', pageSize: 1 }).rows[0].content
  const customer = createDebtCustomer(database, { name: '复核修复测试客户', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '一号测试工地' })
  const ledger2 = createDebtLedger(database, { customerId: customer.id, address: '二号测试工地' })

  /* ── 1. 禁止没有实际定金记录的假定金抵扣冲平欠款并归档 ── */
  assert.throws(() => addPaymentMethod(database, '定金微信'), /不是付款方式/)
  database.prepare("INSERT INTO payment_methods (name, sort_order, is_active) VALUES ('老定金方式', 99, 0)").run()
  assert.throws(() => setPaymentMethodActive(database, '老定金方式', true), /不能启用/)

  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 100, date: DAY, orderNo: '[运费]' })
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'PAYMENT', amount: 100, date: DAY, method: '定金微信' }),
    /定金记录/,
    '仅凭含「定金」的付款方式名称不能记假定金抵扣',
  )
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'PAYMENT', amount: 100, date: DAY, method: '微信', depositOrderNo: 'FAKE-DJ-1' }),
    /有效的定金记录/,
    '只传定金单号、不关联真实定金记录必须拒绝',
  )
  assert.equal(getDebtLedger(ledger.id).total, 100, '被拦截后欠款余额未变')
  assert.equal(getDailyRepayment(database, DAY).reconciliation.depositOffsetAmount, 0, '日报不应出现假定金抵扣')

  // 关联真实定金记录时仍正常扣减定金并冲减欠款
  const realDeposit = createDepositRecord(database, {
    date: DAY, orderNo: 'REAL-DJ-1', depositAmount: 100, paymentMethod: '微信', status: 'PENDING_DEDUCTION',
  })
  const realDepositPay = createDebtTransaction(database, {
    ledgerId: ledger.id, type: 'PAYMENT', amount: 100, date: DAY, method: '微信',
    depositId: realDeposit.id, expectedDepositVersion: realDeposit.version,
  })
  assert.equal(getDebtLedger(ledger.id).total, 0)
  assert.equal(getDailyRepayment(database, DAY).reconciliation.depositOffsetAmount, 100)
  deleteDebtTransaction(database, ledger.id, realDepositPay.id)
  assert.match(lastDeletionLog(), /定金抵扣 ¥100\.00.*定金单号：REAL-DJ-1.*已释放本笔定金抵扣/)
  assert.equal(getDebtLedger(ledger.id).total, 100)

  /* ── 2. 出库单记欠款金额必须等于销售单，已红冲原单不可补记欠款 ── */
  const goods = createGoods(database, { code: 'FIX-TILE', brand: '测试', spec: '800x800', unit: '片', price: 60 })
  const outOrder = createSalesOrder(database, {
    date: DAY,
    ledgerId: ledger.id,
    items: [{ goodsId: goods.id, colorCode: 'DF', qty: 10, priceCents: 6000 }],
  })
  const postedOut = postSalesOrder(database, outOrder.id).order
  assert.equal(postedOut.totalCents, 60000)

  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 60, date: DAY, orderNo: postedOut.orderNo }),
    /欠款金额与销售单金额 ¥600\.00 不一致/,
    '出库单少记欠款必须被拦住',
  )
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 650, date: DAY, orderNo: postedOut.orderNo }),
    /欠款金额与销售单金额 ¥600\.00 不一致/,
    '出库单多记欠款必须被拦住',
  )
  assert.equal(getSalesOrder(database, postedOut.id).debtState, 'none', '被拒绝后销售单仍为未记账')

  // 不存在的销售单号 / 退货单号不能记欠款，校验接口也返回不存在
  assert.equal(lookupSalesOrderForDebt(database, { orderNo: 'XSCKD-20261123-9999', ledgerId: ledger.id }).found, false)
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 600, date: DAY, orderNo: 'XSCKD-20261123-9999' }),
    /不存在/,
    '不存在的销售出库单号不能记成欠款',
  )
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: -100, date: DAY, orderNo: 'XSTHD-20261123-9999' }),
    /不存在/,
    '不存在的销售退货单号不能冲减欠款',
  )
  const outLookup = lookupSalesOrderForDebt(database, { orderNo: postedOut.orderNo, ledgerId: ledger.id })
  assert.equal(outLookup.found, true)
  assert.equal(outLookup.eligible, true)
  assert.equal(outLookup.order?.expectedDebtAmount, 600)
  assert.equal(lookupSalesOrderForDebt(database, { orderNo: postedOut.orderNo, ledgerId: ledger2.id }).eligible, false, '不同地址校验不通过')

  const exactDebt = createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 600, date: DAY, orderNo: postedOut.orderNo })
  assert.equal(getSalesOrder(database, postedOut.id).debtState, 'done')
  assert.equal(lookupSalesOrderForDebt(database, { orderNo: postedOut.orderNo, ledgerId: ledger.id }).eligible, false, '已录入欠款的销售单不可重复记账')
  assert.throws(
    () => updateDebtTransaction(database, exactDebt.id, { ledgerId: ledger.id, type: 'DEBT', amount: 500, date: DAY, orderNo: postedOut.orderNo }),
    /欠款金额与销售单金额 ¥600\.00 不一致/,
    '已挂销售单的欠款不能被改小',
  )

  // 已存在的历史外部单号仅修改备注或日期仍允许通过
  const historicalTxId = Number(database.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, order_no, remark, balance_cents, created_at)
    VALUES (?, 'DEBT', 5000, '2026-07-01', 'XSCKD-20260701-0001', '', 0, '2026-07-01 10:00:00')
  `).run(ledger2.id).lastInsertRowid)
  const editedLegacy = updateDebtTransaction(database, historicalTxId, {
    ledgerId: ledger2.id, type: 'DEBT', amount: 50, date: '2026-07-02', orderNo: 'XSCKD-20260701-0001', remark: '补备注<&>',
  })
  assert.equal(editedLegacy.remark, '补备注<&>')
  deleteDebtTransaction(database, ledger2.id, historicalTxId)
  assert.match(lastDeletionLog(), /客户：复核修复测试客户.*地址账本：二号测试工地.*欠款 ¥50\.00.*业务日期：2026-07-02.*单号：XSCKD-20260701-0001.*备注：补备注&lt;&amp;&gt;.*账本余额：¥50\.00 → ¥0\.00/)

  // 历史库若已存在金额不符的出库欠款，销售页状态应标为 wrong 而不是 done
  database.prepare('UPDATE debt_transactions SET amount_cents = 6000 WHERE id = ?').run(exactDebt.id)
  assert.equal(getSalesOrder(database, postedOut.id).debtState, 'wrong', '金额不符的出库欠款不能显示为已记账')
  database.prepare('UPDATE debt_transactions SET amount_cents = 60000 WHERE id = ?').run(exactDebt.id)
  deleteDebtTransaction(database, ledger.id, exactDebt.id)

  // 已红冲的原出库单不可再补记欠款
  const reversedDraft = createSalesOrder(database, {
    date: DAY,
    ledgerId: ledger.id,
    items: [{ goodsId: goods.id, colorCode: 'DF', qty: 2, priceCents: 6000 }],
  })
  const postedToReverse = postSalesOrder(database, reversedDraft.id).order
  reverseSalesOrder(database, postedToReverse.id, { reason: '开错单据' })
  assert.throws(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 120, date: DAY, orderNo: postedToReverse.orderNo }),
    /已被红冲/,
    '已红冲的出库单不能再记欠款',
  )

  /* ── 3. 收款与一并减免的关联、撤销联动及更正余额保护 ── */
  const woLedger = createDebtLedger(database, { customerId: customer.id, address: '减免联动测试工地' })
  const debt100 = createDebtTransaction(database, { ledgerId: woLedger.id, type: 'DEBT', amount: 100, date: DAY, orderNo: '[运费]' })
  const bundled = createDebtTransaction(database, {
    ledgerId: woLedger.id, type: 'PAYMENT', amount: 95, date: DAY, method: '微信',
    writeOff: { amount: 5, reason: '抹零' },
  })
  assert.equal(bundled.writeOff?.linkedPaymentId, Number(bundled.id), '一并减免记录关联的收款 ID')
  assert.equal(getDebtLedger(woLedger.id).total, 0)

  // 更正原欠款为 ¥95 时，不能留下 ¥5 虚假客户结余
  assert.throws(
    () => updateDebtTransaction(database, debt100.id, { ledgerId: woLedger.id, type: 'DEBT', amount: 95, date: DAY, orderNo: '[运费]' }),
    /超出欠款余额/,
    '改小欠款导致减免超额形成结余时必须拒绝',
  )
  assert.throws(
    () => deleteDebtTransaction(database, woLedger.id, debt100.id),
    /超出欠款余额/,
    '删除欠款导致减免超额时必须拒绝',
  )
  assert.throws(
    () => updateDebtTransaction(database, bundled.id, { ledgerId: woLedger.id, type: 'PAYMENT', amount: 98, date: DAY, method: '微信' }),
    /超出欠款余额/,
    '改大收款导致减免超额时必须拒绝',
  )
  assert.throws(
    () => updateDebtTransaction(database, bundled.id, { ledgerId: ledger2.id, type: 'PAYMENT', amount: 95, date: DAY, method: '微信' }),
    /关联了附带减免/,
    '带附带减免的收款不能直接移到其他账本',
  )

  // 从账本侧撤销收款：一并创建的 ¥5 减免同时撤销，欠款恢复 ¥100
  const deletedResult = deleteDebtTransaction(database, woLedger.id, bundled.id)
  assert.equal(deletedResult.deletedWriteOffCount, 1)
  assert.match(lastDeletionLog(), /收款 ¥95\.00.*付款方式：微信.*同步撤销附带减免：减免 ¥5\.00.*减免原因：抹零.*同步删除每日流水：2026-11-23 欠款入账.*账本余额：¥0\.00 → ¥100\.00/)
  assert.equal(getDebtLedger(woLedger.id).total, 100, '撤销收款时应同时撤销附带减免')
  assert.equal(getDebtLedgerTransactions(database, woLedger.id).length, 1)

  // 从每日流水侧删除同步收款：一并创建的减免也必须同步撤销
  const bundled2 = createDebtTransaction(database, {
    ledgerId: woLedger.id, type: 'PAYMENT', amount: 95, date: DAY, method: '现金',
    writeOff: { amount: 5, reason: '抹零' },
  })
  assert.equal(getDebtLedger(woLedger.id).total, 0)
  const dailySnap = getAccountEntriesSnapshot(database, DAY)
  const linkedAccountRow = dailySnap.rows.find(row => row.syncKey === bundled2.sourceKey)!
  assert.ok(linkedAccountRow)
  assert.throws(
    () => patchAccountEntry(database, linkedAccountRow.syncKey, DAY, { ...linkedAccountRow, debtLedgerId: ledger2.id }, linkedAccountRow.version, 'move-bundled-acct', getDatabaseGeneration(database)),
    /附带了减免/,
    '每日流水侧也不能直接把带减免的收款改到其他地址',
  )
  deleteAccountEntry(database, linkedAccountRow.syncKey, linkedAccountRow.version, 'del-bundled-acct', getDatabaseGeneration(database))
  assert.equal(getDebtLedger(woLedger.id).total, 100, '每日流水侧删除收款也同步撤销附带减免')
  assert.equal(getDebtLedgerTransactions(database, woLedger.id).length, 1)

  /* ── 4. 归档校验销售草稿 + 过账重新校验账本归档状态 ── */
  const archiveLedgerTarget = createDebtLedger(database, { customerId: customer.id, address: '归档草稿测试工地' })
  const draftOrder = createSalesOrder(database, {
    date: DAY,
    ledgerId: archiveLedgerTarget.id,
    items: [{ goodsId: goods.id, colorCode: 'DF', qty: 3, priceCents: 6000 }],
  })
  assert.throws(
    () => archiveDebtLedger(database, archiveLedgerTarget.id),
    /未过账的销售草稿/,
    '还有销售草稿的零余额账本不能归档',
  )
  // 若草稿建好后账本被标记为已归档，出库草稿过账时也必须被拦住
  database.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(archiveLedgerTarget.id)
  assert.throws(
    () => postSalesOrder(database, draftOrder.id),
    /已归档，不能过账出库单/,
    '已归档账本的出库草稿不可过账',
  )
  assert.equal(getSalesOrder(database, draftOrder.id).status, 'DRAFT', '被拒绝后单据仍为草稿')

  // 删除未过账出库草稿后可归档；归档后仍允许补开退货单并过账
  database.prepare("UPDATE debt_ledgers SET status = 'ACTIVE' WHERE id = ?").run(archiveLedgerTarget.id)
  deleteSalesOrder(database, draftOrder.id)
  archiveDebtLedger(database, archiveLedgerTarget.id)
  assert.equal(getDebtLedger(archiveLedgerTarget.id).status, 'ARCHIVED')
  const retDraft = createSalesReturn(database, {
    date: DAY,
    ledgerId: archiveLedgerTarget.id,
    reason: '完工退料',
    lines: [{ goodsId: goods.id, colorCode: 'DF', qty: 1, priceCents: 6000 }],
  })
  assert.equal(postSalesOrder(database, retDraft.id).order.status, 'POSTED', '已归档账本的退货单允许过账')

  /* ── 5. 后端编辑流水时校验原账本归档状态 ── */
  const archivedEditLedger = createDebtLedger(database, { customerId: customer.id, address: '已归档防移出工地' })
  const archivedDebt = createDebtTransaction(database, { ledgerId: archivedEditLedger.id, type: 'DEBT', amount: 50, date: DAY, orderNo: '[运费]' })
  createDebtTransaction(database, { ledgerId: archivedEditLedger.id, type: 'PAYMENT', amount: 50, date: DAY, method: '现金' })
  archiveDebtLedger(database, archivedEditLedger.id)
  assert.throws(
    () => updateDebtTransaction(database, archivedDebt.id, { ledgerId: ledger2.id, type: 'DEBT', amount: 50, date: DAY, orderNo: '[运费]' }),
    /已归档账本不可编辑/,
    '不能通过换目标账本绕过原账本归档校验',
  )

  /* ── 6. 忽略收款待办校验每日流水版本 ── */
  const versionLedger = createDebtLedger(database, { customerId: customer.id, address: '待办版本校验工地' })
  const syncKey = 'ignore-ver-test'
  database.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, subject, payment_method, debt_ledger_id, amount_cents, version, created_at, updated_at)
    VALUES (?, ?, 'INCOME', '欠款入账', '待办版本校验工地', '微信', ?, 50000, 1, ?, ?)
  `).run(syncKey, DAY, versionLedger.id, DAY, DAY)
  const reminder = getAccountPaymentReminders(database).find(r => r.syncKey === syncKey)!
  assert.equal(reminder.version, 1)
  // 模拟每日流水被修改（金额变了、version 递增为 2）
  database.prepare('UPDATE account_entries SET amount_cents = 500000, version = version + 1 WHERE sync_key = ?').run(syncKey)
  assert.throws(
    () => ignoreAccountPaymentReminder(database, syncKey, true, reminder.version),
    (error: { code?: string; statusCode?: number }) => error.code === 'ENTRY_EDIT_CONFLICT' && error.statusCode === 409,
    '旧版本忽略待办必须返回 409 冲突',
  )
  const refreshedReminder = getAccountPaymentReminders(database).find(r => r.syncKey === syncKey)!
  assert.equal(refreshedReminder.version, 2)
  assert.equal(ignoreAccountPaymentReminder(database, syncKey, true, refreshedReminder.version).resolution, 'IGNORED')

  // 确认：已归档账本若被同步/撤销导致余额非 0，自动恢复为 ACTIVE
  const reopenLedger = createDebtLedger(database, { customerId: customer.id, address: '自动恢复活跃工地' })
  createDebtTransaction(database, { ledgerId: reopenLedger.id, type: 'DEBT', amount: 200, date: DAY, orderNo: '[运费]' })
  const reopenPay = createDebtTransaction(database, { ledgerId: reopenLedger.id, type: 'PAYMENT', amount: 200, date: DAY, method: '微信' })
  archiveDebtLedger(database, reopenLedger.id)
  assert.equal(getDebtLedger(reopenLedger.id).status, 'ARCHIVED')
  const reopenSnap = getAccountEntriesSnapshot(database, DAY)
  const reopenAccRow = reopenSnap.rows.find(row => row.syncKey === reopenPay.sourceKey)!
  patchAccountEntry(database, reopenAccRow.syncKey, DAY, { ...reopenAccRow, amount: 150 }, reopenAccRow.version, 'reopen-by-edit', getDatabaseGeneration(database))
  assert.equal(getDebtLedger(reopenLedger.id).total, 50)
  assert.equal(getDebtLedger(reopenLedger.id).status, 'ACTIVE', '余额变为非零时账本自动恢复活跃')

  // 确认：没有减免时，客户正常超付形成结余后修改欠款不受影响
  const creditLedger = createDebtLedger(database, { customerId: customer.id, address: '正常结余工地' })
  const creditDebt = createDebtTransaction(database, { ledgerId: creditLedger.id, type: 'DEBT', amount: 100, date: DAY, orderNo: '[运费]', remark: '一楼<&>' })
  const createLog = getLogs(database, { action: 'create', search: '新增欠款流水', pageSize: 1 }).rows[0].content
  assert.match(createLog, /客户：复核修复测试客户.*地址账本：正常结余工地.*欠款 ¥100\.00.*业务日期：2026-11-23.*单号：\[运费\].*备注：一楼&lt;&amp;&gt;.*账本余额：¥0\.00 → ¥100\.00/)
  createDebtTransaction(database, { ledgerId: creditLedger.id, type: 'PAYMENT', amount: 120, date: DAY, method: '现金' })
  updateDebtTransaction(database, creditDebt.id, { ledgerId: creditLedger.id, type: 'DEBT', amount: 90, date: DAY, orderNo: '[运费]' })
  assert.equal(getDebtLedger(creditLedger.id).total, -30)
  const lastEditLog = () => getLogs(database, { action: 'update', search: '修改欠款流水', pageSize: 1 }).rows[0].content
  assert.match(lastEditLog(), /金额：「¥100\.00」→「¥90\.00」.*备注：「一楼&lt;&amp;&gt;」→「未填」.*账本余额：¥-20\.00 → ¥-30\.00/)

  const movedTo = createDebtLedger(database, { customerId: customer.id, address: '运费转入工地' })
  updateDebtTransaction(database, creditDebt.id, { ledgerId: movedTo.id, type: 'DEBT', amount: 90, date: DAY, orderNo: '[运费]' })
  assert.match(lastEditLog(), /正常结余工地.* → .*运费转入工地.*原账本余额：¥-30\.00 → ¥-120\.00.*目标账本余额：¥0\.00 → ¥90\.00/)

  // 验证 saveAccountEntriesForDate 正常写入仍不回归
  const snapAfter = getAccountEntriesSnapshot(database, DAY)
  assert.ok(snapAfter.rows.length > 0)
  saveAccountEntriesForDate(database, DAY, snapAfter.rows, snapAfter.revision, 'noop-resave', getDatabaseGeneration(database))

  /* ── 7. 账本流水附带关联销售单/退货单的正常（未红冲）状态 ── */
  const salesWarnLedger = createDebtLedger(database, { customerId: customer.id, address: '删除提示测试工地' })
  const activeOut = postSalesOrder(database, createSalesOrder(database, {
    date: DAY, ledgerId: salesWarnLedger.id,
    items: [{ goodsId: goods.id, colorCode: 'DF', qty: 2, priceCents: 5000 }],
  }).id).order
  const activeOutDebt = createDebtTransaction(database, {
    ledgerId: salesWarnLedger.id, type: 'DEBT', amount: 100, date: DAY, orderNo: activeOut.orderNo,
  })
  const activeRet = postSalesOrder(database, createSalesReturn(database, {
    date: DAY, ledgerId: salesWarnLedger.id, reason: '余料退货',
    lines: [{ goodsId: goods.id, colorCode: 'DF', qty: 1, priceCents: 5000 }],
  }).id).order
  const activeRetDebt = createDebtTransaction(database, {
    ledgerId: salesWarnLedger.id, type: 'DEBT', amount: -50, date: DAY, orderNo: activeRet.orderNo,
  })
  const expenseRow = createDebtTransaction(database, {
    ledgerId: salesWarnLedger.id, type: 'DEBT', amount: 20, date: DAY, orderNo: '[运费]',
  })
  const warnRows = getDebtLedgerTransactions(database, salesWarnLedger.id)
  const outRow = warnRows.find(row => row.id === activeOutDebt.id)!
  assert.equal(outRow.salesOrderId, activeOut.id)
  assert.equal(outRow.salesOrderDocType, 'OUT')
  assert.equal(outRow.salesOrderActive, true, '已过账未红冲销售出库单标记为 active')
  const retRow = warnRows.find(row => row.id === activeRetDebt.id)!
  assert.equal(retRow.salesOrderId, activeRet.id)
  assert.equal(retRow.salesOrderDocType, 'RETURN')
  assert.equal(retRow.salesOrderActive, true, '已过账未红冲销售退货单标记为 active')
  const expRow = warnRows.find(row => row.id === expenseRow.id)!
  assert.equal(expRow.salesOrderId, undefined, '费用欠款不带销售单关联')
  assert.equal(expRow.salesOrderActive, undefined)
  // 模拟原单被红冲后挂留的旧欠款流水：salesOrderActive 必须为 false
  database.prepare('UPDATE sales_orders SET reversed_by_id = 9999 WHERE id = ?').run(activeOut.id)
  const reversedOutRow = getDebtLedgerTransactions(database, salesWarnLedger.id).find(row => row.id === activeOutDebt.id)!
  assert.equal(reversedOutRow.salesOrderId, activeOut.id)
  assert.equal(reversedOutRow.salesOrderActive, false, '已红冲销售单标记为非 active')

  console.log('✅ 账本漏洞修复全量回归测试通过！')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
