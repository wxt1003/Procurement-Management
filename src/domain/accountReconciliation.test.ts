import assert from 'node:assert/strict'
import type { AccountEntry } from '../types'
import { mergeReconciliation, reconciliationChange, reconciliationMetrics, refreshReconciliationRows } from './accountReconciliation'

function entry(syncKey: string, amount: number, paymentMethod = '银行'): AccountEntry {
  return { id: syncKey, syncKey, date: '2026-11-13', version: 1, sortOrder: 0, entryType: '费用',
    direction: amount >= 0 ? 'INCOME' : 'EXPENSE', subject: syncKey, paymentMethod, amount, remark: '' }
}
const baseline = [entry('sale', 500), entry('fee', -20.1), entry('cash', 0.2, '现金')]
const rows = refreshReconciliationRows(baseline, [])
rows[0].checked = true
const first = reconciliationMetrics(rows, baseline, { 银行: 100.1, 现金: 5 }, '银行', 550)
assert.equal(first.bookCents, 58000, '用整数分计算承接余额加当日流水')
assert.equal(first.differenceCents, -3000)
assert.equal(first.checked, 1)
assert.equal(first.checkedCents, 50000)
rows[1].checked = true
assert.equal(reconciliationMetrics(rows, baseline, { 银行: 100.1 }, '银行', 550).differenceCents, -3000, '勾选不改变余额差额')
rows[1].entry.amount = -50.1
const fixed = reconciliationMetrics(rows, baseline, { 银行: 100.1 }, '银行', 550)
assert.equal(fixed.initialDifferenceCents, -3000)
assert.equal(fixed.differenceCents, 0, '只有修正账目才改变剩余差额')
assert.equal(reconciliationMetrics(rows, baseline, {}, '银行', null).differenceCents, null, '未输入实际余额不能默认为零')
assert.equal(reconciliationMetrics([], [], {}, '', 0).differenceCents, 0, '真实零余额有效')
assert.equal(reconciliationChange(rows[1], baseline), 'modified')
rows[1].deleted = true
assert.equal(reconciliationChange(rows[1], baseline), 'deleted')
rows[1].deleted = false
assert.equal(reconciliationChange(rows[1], baseline), 'modified', '恢复删除不能丢失之前的修改')

const latest = [...baseline.map(item => ({ ...item })), entry('other-client-new', 123)]
latest[2].amount = 8
latest[2].version = 2
const merged = mergeReconciliation(baseline, rows, latest)
assert.equal(merged.find(row => row.syncKey === 'fee')?.amount, -50.1)
assert.equal(merged.find(row => row.syncKey === 'cash')?.amount, 8, '保留其他客户端修改的无关流水')
assert.equal(merged.find(row => row.syncKey === 'other-client-new')?.amount, 123, '保留其他客户端补录')
assert.throws(() => mergeReconciliation(baseline, rows, latest.map(row => row.syncKey === 'fee' ? { ...row, version: 2 } : row)), /其他客户端/)
assert.throws(() => mergeReconciliation(baseline, rows, latest.filter(row => row.syncKey !== 'fee')), /其他客户端/)
const refreshed = refreshReconciliationRows(latest, rows)
assert.equal(refreshed[0].checked, true)
assert.equal(refreshed[1].checked, false, '金额已变的记录不能沿用原勾选')
assert.equal(refreshed[3].checked, false, '其他客户端新增必须重新核对')
assert.equal(reconciliationMetrics(rows, baseline, { 银行: 100.1, 现金: 5 }, '', 555.2).differenceCents, 0, '全部账户合计包含各自承接余额')
console.log('对账助手金额、差额、草稿恢复及并发合并测试通过')
