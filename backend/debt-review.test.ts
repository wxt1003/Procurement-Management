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
  getDatabaseGeneration,
  getDebtLedgerTransactions,
  getPendingDebtReviews,
  openAppDatabase,
  PERMISSION_KEYS,
  reviewDebtTransaction,
  saveAccountEntriesForDate,
  setDebtReviewStartDate,
  setUserPermissions,
  updateDebtTransaction,
  type AppDatabase,
} from './db'

// 地址账本复核（防私收）：让欠款变少、又没有资金流水作证的账本流水要人复核；
// 删除 / 改小欠款要「复核地址账本」权限。
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-debt-review-'))
const db: AppDatabase = openAppDatabase(path.join(tempDir, 'review.db'))

try {
  // 口径固定：历史按流水日期从 08-01 起算；功能 08-01 零点上线，之后录入 / 改金额的一律进复核
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_start_date', '2026-08-01')").run()
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('debt_review_enabled_at', '2026-08-01 00:00:00')").run()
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
  const saveEntry = (syncKey: string, date: string, amount: number, ledger = ledgerId) => {
    const snapshot = getAccountEntriesSnapshot(db, date)
    saveAccountEntriesForDate(db, date, [...snapshot.rows, {
      syncKey, date, direction: 'INCOME', entryType: '欠款入账',
      subject: '复核测试地址', paymentMethod: '现金', debtLedgerId: ledger, amount, remark: '',
    }], snapshot.revision, `review-${syncKey}`, getDatabaseGeneration(db))
  }

  createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: 1000, date: '2026-08-02', orderNo: 'XSCKD-20260802-0001' })

  /* ── 1. 没有资金流水作证的收款要复核 ── */
  const bare = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 100, date: '2026-08-03', method: '现金' })
  assert.equal(bare.needsReview, true, '手录收款没有资金流水作证，要复核')
  const discount = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 20, date: '2026-08-03', method: '抹零/优惠' })
  assert.equal(discount.needsReview, true, '抹零 / 优惠对欠款的效果和收款一样，同样要复核')
  const backdated = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 30, date: '2026-01-05', method: '微信' })
  assert.equal(backdated.needsReview, true, '上线后录入的，流水日期填到起算日之前也躲不过去')
  const returned = createDebtTransaction(db, { ledgerId, type: 'DEBT', amount: -50, date: '2026-08-03', orderNo: 'XSTHD-20260803-0001' })
  assert.equal(returned.needsReview, true, '退货冲减也让欠款变少，要复核')
  assert.deepEqual(pendingIds().sort(), [bare.id, discount.id, backdated.id, returned.id].map(Number).sort())

  /* ── 2. 有资金流水作证的不用复核：先记流水 / 先记账本都能自动接上 ── */
  saveEntry('flow-first', '2026-08-04', 200)
  const claimed = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 200, date: '2026-08-04', method: '现金' })
  assert.equal(claimed.sourceKey, 'flow-first')
  assert.equal(claimed.needsReview, false)

  const ledgerFirst = createDebtTransaction(db, { ledgerId, type: 'PAYMENT', amount: 300, date: '2026-08-05', method: '现金' })
  assert.equal(ledgerFirst.needsReview, true, '流水还没记之前先挂着')
  saveEntry('ledger-first', '2026-08-06', 300)
  assert.equal(txOf(ledgerFirst.id).needsReview, false, '记上每日流水后自动接上，提示消失')
  assert.equal(txOf(ledgerFirst.id).sourceKey, 'ledger-first')

  /* ── 3. 作证的流水被删 → 那笔收款重新变成待复核 ── */
  const day = getAccountEntriesSnapshot(db, '2026-08-06')
  saveAccountEntriesForDate(db, '2026-08-06', [], day.revision, 'review-drop-ledger-first', getDatabaseGeneration(db))
  assert.equal(txOf(ledgerFirst.id).needsReview, true, '资金流水删了，账本那笔收款就没了证据')

  /* ── 4. 复核放行 ── */
  const reviewed = reviewDebtTransaction(db, Number(bare.id), '客户转账截图已核对', '老板')
  assert.equal(reviewed.needsReview, false)
  assert.equal(reviewed.reviewedBy, '老板')
  assert.equal(reviewed.reviewNote, '客户转账截图已核对')
  assert.ok(!pendingIds().includes(Number(bare.id)))
  assert.throws(
    () => reviewDebtTransaction(db, Number(bare.id), '', '老板'),
    error => (error as { code?: string }).code === 'DEBT_REVIEW_NOT_PENDING',
    '已复核的不能再复核一次',
  )
  assert.throws(
    () => reviewDebtTransaction(db, Number(claimed.id), '', '老板'),
    error => (error as { code?: string }).code === 'DEBT_REVIEW_NOT_PENDING',
    '有资金流水作证的不需要复核',
  )

  /* ── 5. 复核过的收款改了金额 → 复核作废；只改备注不动复核 ── */
  updateDebtTransaction(db, bare.id, { ledgerId, type: 'PAYMENT', amount: 100, date: '2026-08-03', method: '现金', remark: '补个备注' })
  assert.equal(txOf(bare.id).reviewedBy, '老板', '只改备注，复核保留')
  updateDebtTransaction(db, bare.id, { ledgerId, type: 'PAYMENT', amount: 500, date: '2026-08-03', method: '现金' })
  assert.equal(txOf(bare.id).needsReview, true, '复核后把金额改大，要重新复核')
  assert.equal(txOf(bare.id).reviewedAt, undefined)

  /* ── 6. 上线前的老数据按流水日期看起算日；改了金额就重新进入复核 ── */
  const insertLegacy = (date: string, cents: number) => Number(db.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, amount_cents, date, method, remark, balance_cents, created_at)
    VALUES (?, 'PAYMENT', ?, ?, '现金', '', 0, '2026-07-20 10:00:00')
  `).run(ledgerId, cents, date).lastInsertRowid)
  const legacyId = insertLegacy('2026-05-01', 4000)
  assert.equal(txOf(legacyId).needsReview, false, '起算日之前的老收款不追溯')
  const legacyInWindow = insertLegacy('2026-08-10', 1500)
  assert.equal(txOf(legacyInWindow).needsReview, true, '上线前导入、但流水日期在起算日之后的要复核')
  updateDebtTransaction(db, legacyId, { ledgerId, type: 'PAYMENT', amount: 90, date: '2026-05-01', method: '现金' })
  assert.equal(txOf(legacyId).needsReview, true, '老收款改了金额，以改动时间重新进入复核')

  // 管理员把起算日往后挪：只影响上线前的老数据
  setDebtReviewStartDate(db, '2026-09-01')
  assert.equal(txOf(legacyInWindow).needsReview, false, '起算日挪到 09-01，08-10 的老收款退出复核')
  assert.equal(txOf(backdated.id).needsReview, true, '上线后录入的不受起算日影响')
  assert.equal(txOf(legacyId).needsReview, true, '上线后改过金额的不受起算日影响')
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

  /* ── 8. 冲平后归档的地址，待复核照样列出来 ── */
  const hideout = addLedger('冲平归档地址')
  createDebtTransaction(db, { ledgerId: hideout, type: 'DEBT', amount: 600, date: '2026-08-08', orderNo: 'XSCKD-20260808-0001' })
  const fake = createDebtTransaction(db, { ledgerId: hideout, type: 'PAYMENT', amount: 600, date: '2026-08-08', method: '现金' })
  archiveDebtLedger(db, hideout)
  const archivedItem = getPendingDebtReviews(db).find(item => item.transactionId === Number(fake.id))
  assert.equal(archivedItem?.ledgerStatus, 'ARCHIVED')
  reviewDebtTransaction(db, Number(fake.id), '', '老板')
  assert.ok(!pendingIds().includes(Number(fake.id)), '已归档地址的流水也能复核')

  console.log('地址账本复核测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
