import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  archiveDebtLedger,
  createDebtTransaction,
  createUser,
  deleteDebtTransaction,
  ensureDefaultOrganization,
  getAccountEntriesSnapshot,
  getAccountPaymentReminders,
  getDatabaseGeneration,
  getDebtLedgerTransactions,
  getMissingAccountEntries,
  getPendingDebtReviews,
  ignoreMissingAccountEntry,
  openAppDatabase,
  PERMISSION_KEYS,
  restoreMissingAccountEntry,
  reviewDebtTransaction,
  saveAccountEntriesForDate,
  setDebtReviewSalesStartDate,
  setDebtReviewStartDate,
  setUserPermissions,
  updateDebtTransaction,
  type AppDatabase,
} from './db'

// 地址账本复核（防私收）：对不上退货单的退货冲减要人复核；收款没有资金流水作证的，
// 改由每日流水页提醒补记 / 忽略（2026-10-16）；删除 / 改小欠款要「复核地址账本」权限。
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-debt-review-'))
const db: AppDatabase = openAppDatabase(path.join(tempDir, 'review.db'))

try {
  // 口径固定：历史按流水日期从 08-01 起算；功能 08-01 零点上线，之后录入 / 改金额的一律进复核
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_start_date', '2026-08-01')").run()
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_enabled_at', '2026-08-01 00:00:00')").run()
  // 进销存 08-01 启用：这之前的退货冲减单号来自外部系统，不复核
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_sales_start_date', '2026-08-01')").run()
  db.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '复核测试客户', '', '', 'ACTIVE', '2026-08-01 09:00:00')
  `).run()
  const addLedger = (address: string) => Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, ?, '', '', 'ACTIVE', '2026-08-01 09:00:00', '')
  `).run(address).lastInsertRowid)
  const ledgerId = addLedger('复核测试地址')

  const txOf = (id: number | string) => getDebtLedgerTransactions(db, ledgerId).find(tx => tx.id === Number(id))!
  const pendingIds = () => getPendingDebtReviews(db).map(item => item.transactionId)
  const missingIds = () => getMissingAccountEntries(db).pending.map(item => item.transactionId)
  const isMissing = (id: number | string) => txOf(id).missingAccountEntry
  const saveEntry = (syncKey: string, date: string, amount: number, ledger = ledgerId) => {
    const snapshot = getAccountEntriesSnapshot(db, date)
    saveAccountEntriesForDate(db, date, [...snapshot.rows, {
      syncKey, date, direction: 'INCOME', entryType: '欠款入账',
      subject: '复核测试地址', paymentMethod: '现金', debtLedgerId: ledger, amount, remark: '',
    }], snapshot.revision, `review-${syncKey}`, getDatabaseGeneration(db))
  }

  createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: 1000, date: '2026-08-02', orderNo: 'XSCKD-20260802-0001' })

  /* ── 1. 没有资金流水作证的收款进每日流水提醒，不再走复核；对不上退货单的退货冲减要复核 ── */
  const bare = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 100, date: '2026-08-03', method: '现金' })
  assert.equal(bare.missingAccountEntry, true, '手录收款没有资金流水作证，每日流水页要提醒')
  assert.equal(bare.needsReview, false, '收款不再走账本页复核')
  assert.throws(
    () => createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 20, date: '2026-08-03', method: '抹零/优惠' }),
    /请用「减免」登记/, '抹零不能再借付款方式记成收款',
  )
  const discount = createDebtTransaction(db, { ledgerId, type: 'WRITE_OFF', amount: 20, date: '2026-08-03', writeOffReason: '抹零' })
  assert.equal(discount.missingAccountEntry, false, '减免本来就没有资金进账，不提醒')
  assert.equal(discount.needsReview, false)
  const backdated = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 30, date: '2026-01-05', method: '微信' })
  assert.equal(backdated.missingAccountEntry, true, '上线后录入的，流水日期填到起算日之前也躲不过去')
  const returned = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: -50, date: '2026-08-03', orderNo: 'XSTHD-20260803-0001' })
  assert.equal(returned.needsReview, true, '退货冲减对不上销售退货单（没这张单），要复核')
  assert.equal(returned.missingAccountEntry, false)
  assert.deepEqual(pendingIds(), [Number(returned.id)])
  assert.deepEqual(missingIds().sort(), [bare.id, backdated.id].map(Number).sort())
  const missingItem = getMissingAccountEntries(db).pending.find(item => item.transactionId === Number(bare.id))!
  assert.equal(missingItem.ledgerAddress, '复核测试地址')
  assert.equal(missingItem.amount, 100)
  assert.equal(missingItem.method, '现金')

  /* ── 1b. 退货冲减对得上销售业务里的退货单（同单号、同地址、已过账、金额一致）就不用复核 ── */
  const addReturnOrder = (orderNo: string, totalCents: number) => Number(db.prepare(`
    INSERT INTO sales_orders(order_no, date, status, customer_id, ledger_id, total_cents, doc_type, created_at, updated_at)
    VALUES (?, '2026-08-03', 'POSTED', 1, ?, ?, 'RETURN', '2026-08-03 10:00:00', '2026-08-03 10:00:00')
  `).run(orderNo, ledgerId, totalCents).lastInsertRowid)
  const returnOrderId = addReturnOrder('XSTHD-20260803-0002', 8000)
  const matchedReturn = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: -80, date: '2026-08-03', orderNo: 'XSTHD-20260803-0002' })
  assert.equal(matchedReturn.needsReview, false, '金额和退货单一致，退货单本身就是作证')
  addReturnOrder('XSTHD-20260803-0003', 9000)
  const mismatchedReturn = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: -100, date: '2026-08-03', orderNo: 'XSTHD-20260803-0003' })
  assert.equal(mismatchedReturn.needsReview, true, '冲减金额比退货单多，要复核')
  db.prepare('UPDATE sales_orders SET reversed_by_id = 999 WHERE id = ?').run(returnOrderId)
  assert.equal(txOf(matchedReturn.id).needsReview, true, '退货单被红冲后，那笔冲减就没了作证')
  db.prepare('UPDATE sales_orders SET reversed_by_id = 0 WHERE id = ?').run(returnOrderId)
  assert.equal(txOf(matchedReturn.id).needsReview, false)
  deleteDebtTransaction(db, ledgerId, Number(mismatchedReturn.id))

  /* ── 1c. 进销存启用前的退货冲减：单号来自外部系统，对不上是必然的，不复核 ── */
  const legacyReturn = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: -60, date: '2026-07-20', orderNo: 'TH-OLD-0001' })
  assert.equal(legacyReturn.needsReview, false, '进销存启用前的退货冲减不复核')
  const legacyPayment = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 60, date: '2026-07-20', method: '现金' })
  assert.equal(legacyPayment.missingAccountEntry, true, '启用日只管退货冲减，收款照旧提醒')
  setDebtReviewSalesStartDate(db, '2026-07-01')
  assert.equal(txOf(legacyReturn.id).needsReview, true, '启用日往前调，这笔就落进复核范围')
  setDebtReviewSalesStartDate(db, '2026-08-01')
  assert.equal(txOf(legacyReturn.id).needsReview, false)
  deleteDebtTransaction(db, ledgerId, Number(legacyReturn.id))
  deleteDebtTransaction(db, ledgerId, Number(legacyPayment.id))

  /* ── 2. 有资金流水作证的不用复核：先记流水 / 先记账本都能自动接上 ── */
  saveEntry('flow-first', '2026-08-04', 200)
  const claimed = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 200, date: '2026-08-04', method: '现金' })
  assert.equal(claimed.sourceKey, 'flow-first')
  assert.equal(claimed.missingAccountEntry, false)

  const ledgerFirst = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 300, date: '2026-08-05', method: '现金' })
  assert.equal(ledgerFirst.missingAccountEntry, true, '流水还没记之前先挂着')
  saveEntry('ledger-first', '2026-08-06', 300)
  assert.equal(isMissing(ledgerFirst.id), false, '记上每日流水后自动接上，提示消失')
  assert.equal(txOf(ledgerFirst.id).sourceKey, 'ledger-first')

  /* ── 3. 作证的流水被删 → 那笔收款重新进提醒 ── */
  const day = getAccountEntriesSnapshot(db, '2026-08-06')
  saveAccountEntriesForDate(db, '2026-08-06', [], day.revision, 'review-drop-ledger-first', getDatabaseGeneration(db))
  assert.equal(isMissing(ledgerFirst.id), true, '资金流水删了，账本那笔收款就没了证据')

  /* ── 3b. 流水删了再按另一天重记：关联失效的那笔收款要能重新接上，两边提醒都消失 ── */
  const reminderKeys = () => getAccountPaymentReminders(db).map(item => `${item.action}:${item.syncKey}`)
  saveEntry('relink-after-delete', '2026-08-08', 300)
  assert.equal(isMissing(ledgerFirst.id), false, '失效关联的收款被新流水重新认领')
  assert.equal(txOf(ledgerFirst.id).sourceKey, 'relink-after-delete')
  assert.ok(!reminderKeys().includes('CREATE_PAYMENT:relink-after-delete'), '账本页不再提醒去记收款')
  assert.ok(!reminderKeys().some(key => key.startsWith('DELETE_PAYMENT:')), '也不再提醒删除那笔收款')
  // 还有效的关联不能被同金额的新流水抢走
  saveEntry('no-steal', '2026-08-05', 200)
  assert.equal(txOf(claimed.id).sourceKey, 'flow-first', '有效关联不被抢')
  assert.ok(reminderKeys().includes('CREATE_PAYMENT:no-steal'), '多出来的这笔照常提醒去记收款')

  /* ── 4. 复核放行（退货冲减）；收款不走复核 ── */
  const reviewed = reviewDebtTransaction(db, Number(returned.id), '退货单据已核对', '老板')
  assert.equal(reviewed.needsReview, false)
  assert.equal(reviewed.reviewedBy, '老板')
  assert.equal(reviewed.reviewNote, '退货单据已核对')
  assert.ok(!pendingIds().includes(Number(returned.id)))
  assert.throws(
    () => reviewDebtTransaction(db, Number(returned.id), '', '老板'),
    error => (error as { code?: string }).code === 'DEBT_REVIEW_NOT_PENDING',
    '已复核的不能再复核一次',
  )
  assert.throws(
    () => reviewDebtTransaction(db, Number(bare.id), '', '老板'),
    error => (error as { code?: string }).code === 'DEBT_REVIEW_NOT_PENDING',
    '收款不走复核',
  )

  /* ── 4b. 每日流水页忽略 / 恢复 ── */
  const notPending = (error: unknown) => (error as { code?: string }).code === 'MISSING_ACCOUNT_NOT_PENDING'
  ignoreMissingAccountEntry(db, Number(bare.id), '客户转账截图已核对', '店员')
  assert.equal(isMissing(bare.id), false, '忽略后不再提醒')
  assert.ok(!missingIds().includes(Number(bare.id)))
  const ignoredItem = getMissingAccountEntries(db).ignored.find(item => item.transactionId === Number(bare.id))
  assert.equal(ignoredItem?.ignoredBy, '店员')
  assert.equal(ignoredItem?.ignoreNote, '客户转账截图已核对')
  assert.throws(() => ignoreMissingAccountEntry(db, Number(bare.id), '', '店员'), notPending, '已忽略的不能再忽略')
  assert.throws(() => ignoreMissingAccountEntry(db, Number(claimed.id), '', '店员'), notPending, '有资金流水作证的不用忽略')
  assert.throws(() => ignoreMissingAccountEntry(db, Number(discount.id), '', '店员'), notPending, '抹零不在提醒里')
  restoreMissingAccountEntry(db, Number(bare.id))
  assert.equal(isMissing(bare.id), true, '恢复后重新提醒')
  assert.throws(
    () => restoreMissingAccountEntry(db, Number(bare.id)),
    error => (error as { code?: string }).code === 'MISSING_ACCOUNT_NOT_IGNORED',
  )
  ignoreMissingAccountEntry(db, Number(bare.id), '', '店员')

  /* ── 5. 忽略过的收款改了金额 → 忽略作废；只改备注不动 ── */
  updateDebtTransaction(db, bare.id, { ledgerId, type: 'PAYMENT', amount: 100, date: '2026-08-03', method: '现金', remark: '补个备注' })
  assert.equal(isMissing(bare.id), false, '只改备注，忽略保留')
  updateDebtTransaction(db, bare.id, { ledgerId, type: 'PAYMENT', amount: 500, date: '2026-08-03', method: '现金' })
  assert.equal(isMissing(bare.id), true, '忽略后把金额改大，要重新提醒')
  assert.equal(txOf(bare.id).reviewedAt, undefined)

  /* ── 6. 上线前的老数据按流水日期看起算日；改了金额就重新进入复核 ── */
  const insertLegacy = (date: string, cents: number) => Number(db.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, amount_cents, date, method, remark, balance_cents, created_at)
    VALUES (?, 'PAYMENT', ?, ?, '现金', '', 0, '2026-07-20 10:00:00')
  `).run(ledgerId, cents, date).lastInsertRowid)
  const legacyId = insertLegacy('2026-05-01', 4000)
  assert.equal(isMissing(legacyId), false, '起算日之前的老收款不追溯')
  const legacyInWindow = insertLegacy('2026-08-10', 1500)
  assert.equal(isMissing(legacyInWindow), true, '上线前导入、但流水日期在起算日之后的要提醒')
  updateDebtTransaction(db, legacyId, { ledgerId, type: 'PAYMENT', amount: 90, date: '2026-05-01', method: '现金' })
  assert.equal(isMissing(legacyId), true, '老收款改了金额，以改动时间重新进入提醒')

  // 管理员把起算日往后挪：只影响上线前的老数据
  setDebtReviewStartDate(db, '2026-09-01')
  assert.equal(isMissing(legacyInWindow), false, '起算日挪到 09-01，08-10 的老收款退出提醒')
  assert.equal(isMissing(backdated.id), true, '上线后录入的不受起算日影响')
  assert.equal(isMissing(legacyId), true, '上线后改过金额的不受起算日影响')
  assert.throws(() => setDebtReviewStartDate(db, '9月1日'))
  setDebtReviewStartDate(db, '2026-08-01')

  /* ── 7. 删除 / 改小欠款要权限 ── */
  const org = ensureDefaultOrganization(db)
  const staff = createUser(db, { username: 'clerk', displayName: '店员', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  const reviewer = createUser(db, { username: 'finance', displayName: '财务', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  const admin = createUser(db, { username: 'boss', displayName: '老板', organizationId: org.id, isSystemAdmin: true }, 'scrypt$fake$hash')
  setUserPermissions(db, reviewer.id, [PERMISSION_KEYS.DEBT_REVIEW])
  const isForbidden = (error: unknown) => (error as { code?: string }).code === 'FORBIDDEN'

  const debt = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: 800, date: '2026-08-07', orderNo: 'XSCKD-20260807-0001' }, staff.id)
  const debtInput = { ledgerId, type: 'DEBT' as const, date: '2026-08-07', orderNo: 'XSCKD-20260807-0001' }
  assert.throws(() => deleteDebtTransaction(db, ledgerId, debt.id, staff.id), isForbidden, '店员不能删欠款')
  assert.throws(() => updateDebtTransaction(db, debt.id, { ...debtInput, amount: 100 }, staff.id), isForbidden, '店员不能改小欠款')
  assert.throws(
    () => updateDebtTransaction(db, debt.id, { ...debtInput, type: 'PAYMENT', amount: 800, method: '现金' }, staff.id),
    isForbidden, '欠款改成收款等于把欠款抹掉',
  )
  const otherLedger = addLedger('另一个地址')
  assert.throws(
    () => updateDebtTransaction(db, debt.id, { ...debtInput, ledgerId: otherLedger, amount: 800 }, staff.id),
    isForbidden, '挪到别的地址，原地址的欠款就没了',
  )
  updateDebtTransaction(db, debt.id, { ...debtInput, amount: 900, remark: '补录运费' }, staff.id)
  assert.equal(txOf(debt.id).amount, 900, '改大欠款、改备注不拦')
  updateDebtTransaction(db, debt.id, { ...debtInput, amount: 850 }, reviewer.id)
  assert.equal(txOf(debt.id).amount, 850, '有复核权限可以改小')
  deleteDebtTransaction(db, ledgerId, debt.id, admin.id)
  assert.equal(txOf(debt.id), undefined, '系统管理员天然有复核权限')
  deleteDebtTransaction(db, ledgerId, returned.id, staff.id)
  assert.equal(txOf(returned.id), undefined, '删退货冲减会让欠款变多，不拦')
  deleteDebtTransaction(db, ledgerId, discount.id, staff.id)
  assert.equal(txOf(discount.id), undefined, '删收款会让欠款变多，不拦')

  /* ── 8. 有待复核 / 每日流水没记的流水，账本不能归档（2026-10-14）；规则之前就归档了的照样列出来 ── */
  const hideout = addLedger('冲平归档地址')
  createDebtTransaction(db, { ledgerId: hideout, type: 'DEBT', amount: 600, date: '2026-08-08', orderNo: 'XSCKD-20260808-0001' })
  const fake = createDebtTransaction(db, { ledgerId: hideout, type: 'PAYMENT', amount: 600, date: '2026-08-08', method: '现金' })
  assert.throws(() => archiveDebtLedger(db, hideout), /1 笔收款在每日流水里没有记录/, '冲平了但收款没进每日流水，不能归档')
  // 这条规则上线前就归档了的老账本
  db.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(hideout)
  const archivedItem = getMissingAccountEntries(db).pending.find(item => item.transactionId === Number(fake.id))
  assert.equal(archivedItem?.ledgerStatus, 'ARCHIVED')
  ignoreMissingAccountEntry(db, Number(fake.id), '', '老板')
  assert.ok(!missingIds().includes(Number(fake.id)), '已归档地址的收款也能忽略')

  const returnLedger = addLedger('退货冲平地址')
  createDebtTransaction(db, { ledgerId: returnLedger, type: 'DEBT', amount: 200, date: '2026-08-08', orderNo: 'XSCKD-20260808-0002' })
  const fakeReturn = createDebtTransaction(db, { ledgerId: returnLedger, type: 'DEBT', amount: -200, date: '2026-08-08', orderNo: 'XSTHD-20260808-0009' })
  assert.throws(() => archiveDebtLedger(db, returnLedger), /1 笔待审核的流水/, '冲平了但还有待复核的退货冲减，不能归档')
  reviewDebtTransaction(db, Number(fakeReturn.id), '', '老板')
  assert.equal(archiveDebtLedger(db, returnLedger).status, 'ARCHIVED', '复核完就能归档')

  // 补记 / 忽略完就能归档，不要额外权限
  const settledLedger = addLedger('忽略完归档地址')
  createDebtTransaction(db, { ledgerId: settledLedger, type: 'DEBT', amount: 300, date: '2026-08-09', orderNo: 'XSCKD-20260809-0001' })
  const cash = createDebtTransaction(db, { ledgerId: settledLedger, type: 'PAYMENT', amount: 300, date: '2026-08-09', method: '现金' })
  ignoreMissingAccountEntry(db, Number(cash.id), '', '店员')
  assert.equal(archiveDebtLedger(db, settledLedger).status, 'ARCHIVED', '没有待处理流水就能归档')

  console.log('地址账本复核测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
