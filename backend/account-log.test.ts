import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomerWithLedger,
  deleteAccountEntry,
  getAccountEntriesSnapshot,
  getDatabaseGeneration,
  getLogs,
  ignoreAccountPaymentReminder,
  openAppDatabase,
  patchAccountEntry,
  reorderAccountEntries,
  restoreAccountPaymentReminder,
  saveAccountEntriesForDate,
  setPaymentInitialBalances,
} from './db'
import { logHtmlToText } from '../src/utils/logHtml'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-log-'))
const dbPath = path.join(tempDir, 'account-log.db')
const db = openAppDatabase(dbPath)

function latestLogs(limit = 10) {
  return getLogs(db, { page: 1, pageSize: limit }).rows
}

try {
  const gen = getDatabaseGeneration(db)
  const date = '2026-11-27'

  // 1. 期初余额登记日志：含各方式明细与合计
  setPaymentInitialBalances(db, { 微信: 1000, 支付宝: 500.5, 现金: 200 })
  const initLog = latestLogs(1)[0]
  assert.equal(initLog.category, 'account')
  assert.match(logHtmlToText(initLog.content), /登记支付方式初始金额：.*微信 ¥1,000\.00.*支付宝 ¥500\.50.*现金 ¥200\.00/)
  assert.match(logHtmlToText(initLog.content), /合计 ¥1,700\.50/)

  // 2. 新增普通费用 + XSS 转义
  const created1 = patchAccountEntry(
    db,
    'log-test-exp-1',
    date,
    {
      entryType: '费用',
      subject: '店面电费<script>',
      paymentMethod: '微信',
      amount: -320.5,
      remark: '11月电费',
      sortOrder: 0,
    },
    0,
    'cmd-log-create-1',
    gen,
  )
  assert.ok(created1.row.id > 0)
  const logCreate1 = latestLogs(1)[0]
  assert.equal(logCreate1.category, 'account')
  assert.ok(!logCreate1.content.includes('log-test-exp-1'), '日志不应输出内部 syncKey')
  assert.ok(!logCreate1.content.includes('<script>'), '用户输入必须转义')
  const create1Text = logHtmlToText(logCreate1.content)
  assert.match(create1Text, /^新增流水：2026-11-27 · 费用 · 支出 -¥320\.50 · 支付方式：微信 · 科目：店面电费<script> · 备注：11月电费$/)

  // 3. 新增物流费（多单号）
  const createdLogistics = patchAccountEntry(
    db,
    'log-test-logistics',
    date,
    {
      entryType: '费用',
      expenseSubtype: 'LOGISTICS',
      trackingNumbers: ['SF10001', 'YT20002'],
      subject: 'SF10001、YT20002',
      paymentMethod: '支付宝',
      amount: -85,
      remark: '发砖运费',
      sortOrder: 1,
    },
    0,
    'cmd-log-create-logistics',
    gen,
  )
  const logLogistics = latestLogs(1)[0]
  assert.equal(logLogistics.category, 'account')
  assert.match(logHtmlToText(logLogistics.content), /新增流水：2026-11-27 · 费用（物流费） · 支出 -¥85\.00 · 支付方式：支付宝 .*物流单号：SF10001、YT20002 · 备注：发砖运费/)

  // 4. 修改物流费（改金额、支付方式、单号、备注）-> 字段级前后差异 + 动作筛选归类为 update
  patchAccountEntry(
    db,
    'log-test-logistics',
    date,
    {
      entryType: '费用',
      expenseSubtype: 'LOGISTICS',
      trackingNumbers: ['SF10001', 'YT20002', 'JD30003'],
      subject: 'SF10001、YT20002、JD30003',
      paymentMethod: '现金',
      amount: -120,
      remark: '补发加急',
      sortOrder: 1,
    },
    createdLogistics.row.version,
    'cmd-log-update-logistics',
    gen,
  )
  const logUpdateLogistics = latestLogs(1)[0]
  assert.equal(logUpdateLogistics.category, 'account')
  const updateText = logHtmlToText(logUpdateLogistics.content)
  assert.match(updateText, /^修改流水：2026-11-27 · 费用（物流费）/)
  assert.match(updateText, /支付方式：「支付宝」→「现金」/)
  assert.match(updateText, /金额：「支出 -¥85\.00」→「支出 -¥120\.00」/)
  assert.match(updateText, /物流单号：「SF10001、YT20002」→「SF10001、YT20002、JD30003」/)
  assert.match(updateText, /备注：「发砖运费」→「补发加急」/)
  // 确保修改日志不被误归类为 delete 或 create
  const updateFiltered = getLogs(db, { category: 'account', action: 'update', pageSize: 20 }).rows
  assert.ok(updateFiltered.some(row => row.id === logUpdateLogistics.id), '修改流水应命中 action=update')
  const deleteFiltered = getLogs(db, { category: 'account', action: 'delete', pageSize: 20 }).rows
  assert.ok(!deleteFiltered.some(row => row.id === logUpdateLogistics.id), '修改流水不得命中 action=delete')

  // 5. 新增定金流水 + 仅修改定金联系人/电话（验证定金子字段差异捕获）
  const createdDeposit = patchAccountEntry(
    db,
    'log-test-deposit',
    date,
    {
      entryType: '定金',
      subject: 'DJ-001 / 观音桥8号',
      paymentMethod: '微信',
      amount: 2000,
      remark: '首批定金',
      sortOrder: 2,
      linkedDeposit: {
        date,
        orderNo: 'DJ-001',
        depositAmount: 2000,
        paymentMethod: '微信',
        address: '观音桥8号',
        contact: '李四',
        contactPhone: '13800001111',
        status: 'PENDING_DEDUCTION',
      },
    },
    0,
    'cmd-log-create-deposit',
    gen,
  )
  const logCreateDeposit = latestLogs(1)[0]
  assert.match(logHtmlToText(logCreateDeposit.content), /新增流水：2026-11-27 · 定金 · 收入 \+¥2,000\.00 .*关联定金：单号 DJ-001、地址 观音桥8号、联系人 李四 13800001111/)

  const depositUpdated = patchAccountEntry(
    db,
    'log-test-deposit',
    date,
    {
      entryType: '定金',
      depositId: createdDeposit.row.depositId,
      subject: createdDeposit.row.subject,
      paymentMethod: '微信',
      amount: 2000,
      remark: '首批定金',
      sortOrder: 2,
      linkedDeposit: {
        id: createdDeposit.row.depositId!,
        expectedVersion: createdDeposit.affectedDeposits[0].version,
        date,
        orderNo: 'DJ-001',
        depositAmount: 2000,
        paymentMethod: '微信',
        address: '观音桥8号',
        contact: '王五',
        contactPhone: '13900002222',
        status: 'PENDING_DEDUCTION',
      },
    },
    createdDeposit.row.version,
    'cmd-log-update-deposit-contact',
    gen,
  )
  const logUpdateDeposit = latestLogs(1)[0]
  assert.match(logHtmlToText(logUpdateDeposit.content), /修改流水：2026-11-27 · 定金 .*定金联系人：「李四」→「王五」；定金电话：「13800001111」→「13900002222」/)

  // 6. 新增欠款入账 + 忽略/恢复收款待办日志
  const { ledger } = createDebtCustomerWithLedger(db, { name: '张老板', phone: '13800009999', address: '云枣路1号' })
  assert.ok(ledger)
  const createdDebt = patchAccountEntry(
    db,
    'log-test-debt',
    date,
    {
      entryType: '欠款入账',
      debtLedgerId: ledger.id,
      subject: '云枣路1号',
      paymentMethod: '现金',
      amount: 5000,
      remark: '货款尾款',
      sortOrder: 3,
    },
    0,
    'cmd-log-create-debt',
    gen,
  )
  const logCreateDebt = latestLogs(1)[0]
  assert.ok(createdDebt.row.id > 0)
  assert.match(logHtmlToText(logCreateDebt.content), /新增流水：2026-11-27 · 欠款入账 · 收入 \+¥5,000\.00 · 支付方式：现金 · 科目：云枣路1号 · 关联账本：张老板 · 云枣路1号 · 备注：货款尾款/)

  // 历史未关联账本收款的欠款入账（待办忽略 / 恢复）
  db.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, subject, payment_method, debt_ledger_id, amount_cents, remark, version, sort_order, created_at, updated_at)
    VALUES ('log-test-legacy-debt', '2026-11-20', 'INCOME', '欠款入账', '云枣路1号', '现金', ?, 300000, '历史回款', 1, 0, '2026-11-20 10:00:00', '2026-11-20 10:00:00')
  `).run(ledger.id)
  ignoreAccountPaymentReminder(db, 'log-test-legacy-debt', true, 1)
  const logIgnoreReminder = latestLogs(1)[0]
  assert.equal(logIgnoreReminder.category, 'account')
  assert.match(logHtmlToText(logIgnoreReminder.content), /忽略收款待办：云枣路1号 · 2026-11-20 · 收入 \+¥3,000\.00 · 支付方式：现金 · 备注：历史回款/)

  restoreAccountPaymentReminder(db, 'log-test-legacy-debt')
  const logRestoreReminder = latestLogs(1)[0]
  assert.equal(logRestoreReminder.category, 'account')
  assert.ok(!logRestoreReminder.content.includes('log-test-legacy-debt'), '恢复收款待办日志不应输出内部 syncKey')
  assert.match(logHtmlToText(logRestoreReminder.content), /恢复收款待办：云枣路1号 · 2026-11-20 · 收入 \+¥3,000\.00 · 支付方式：现金/)

  // 7. 调整流水排序：将第 4 行（欠款入账）拖到第 1 行
  const beforeReorder = getAccountEntriesSnapshot(db, date).rows
  const reorderedKeys = [beforeReorder[3], beforeReorder[0], beforeReorder[1], beforeReorder[2]]
  reorderAccountEntries(
    db,
    date,
    reorderedKeys.map(row => ({ syncKey: row.syncKey, expectedVersion: row.version })),
    'cmd-log-reorder',
    gen,
  )
  const logReorder = latestLogs(1)[0]
  assert.equal(logReorder.category, 'account')
  assert.match(logHtmlToText(logReorder.content), /调整流水排序：2026-11-27 · 将「欠款入账 · 云枣路1号 · \+¥5,000\.00」从第 4 行移至第 1 行（共 4 条流水）/)

  // 8. 删除定金流水：应记录完整被删信息及关联定金撤销提示
  const afterReorder = getAccountEntriesSnapshot(db, date).rows
  const depositRowNow = afterReorder.find(row => row.syncKey === 'log-test-deposit')!
  assert.ok(depositUpdated.row.depositId)
  deleteAccountEntry(db, 'log-test-deposit', depositRowNow.version, 'cmd-log-delete-deposit', gen)
  const logDeleteDeposit = latestLogs(1)[0]
  assert.equal(logDeleteDeposit.category, 'account')
  assert.ok(!logDeleteDeposit.content.includes('log-test-deposit'))
  assert.match(logHtmlToText(logDeleteDeposit.content), /删除流水：2026-11-27 · 定金 · 收入 \+¥2,000\.00 .*关联定金：单号 DJ-001、地址 观音桥8号、联系人 王五 13900002222 .*同步撤销关联待抵扣定金/)

  // 9. 整日保存（对账助手同步场景）：同时新增 1 条、修改 1 条、删除 1 条，只对实际变更行写明细日志
  const snapBeforeDay = getAccountEntriesSnapshot(db, date)
  const logCountBeforeDay = getLogs(db, { page: 1, pageSize: 1 }).total
  const keptRows: Array<Record<string, unknown>> = snapBeforeDay.rows
    .filter(row => row.syncKey !== 'log-test-exp-1') // 删除电费
    .map(row => row.syncKey === 'log-test-debt'
      ? { ...row, amount: 5200, remark: '对账补差' } // 修改欠款入账
      : row)
  keptRows.push({
    syncKey: 'log-test-reconcile-add',
    date,
    direction: 'EXPENSE',
    entryType: '其他',
    subject: '对账补录杂费',
    paymentMethod: '现金',
    amount: -50,
    remark: '对账补录',
    sortOrder: keptRows.length,
  })
  saveAccountEntriesForDate(
    db,
    date,
    keptRows.map((row, idx) => ({ ...row, sortOrder: idx })),
    snapBeforeDay.revision,
    'cmd-log-day-diff',
    gen,
  )
  const logCountAfterDay = getLogs(db, { page: 1, pageSize: 1 }).total
  assert.equal(logCountAfterDay - logCountBeforeDay, 3, '整日保存应只为新增/修改/删除的 3 行写明细日志，不记录未变更行')
  const dayLogs = latestLogs(3).map(row => logHtmlToText(row.content))
  assert.ok(dayLogs.some(text => /新增流水：2026-11-27 · 其他 · 支出 -¥50\.00 · 支付方式：现金 · 科目：对账补录杂费 · 备注：对账补录/.test(text)))
  assert.ok(dayLogs.some(text => /修改流水：2026-11-27 · 欠款入账 .*金额：「收入 \+¥5,000\.00」→「收入 \+¥5,200\.00」；备注：「货款尾款」→「对账补差」/.test(text)))
  assert.ok(dayLogs.some(text => /删除流水：2026-11-27 · 费用 · 支出 -¥320\.50 · 支付方式：微信 · 科目：店面电费<script> · 备注：11月电费/.test(text)))

  // 10. 无实质变动的重复提交不产生冗余日志
  const snapNoop = getAccountEntriesSnapshot(db, date)
  const logCountBeforeNoop = getLogs(db, { page: 1, pageSize: 1 }).total
  saveAccountEntriesForDate(
    db,
    date,
    snapNoop.rows.map((row, idx) => ({ ...row, sortOrder: idx })),
    snapNoop.revision,
    'cmd-log-day-noop',
    gen,
  )
  assert.equal(getLogs(db, { page: 1, pageSize: 1 }).total, logCountBeforeNoop, '无变更的整日保存不应产生冗余日志')

  console.log('每日流水详细审计日志测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
