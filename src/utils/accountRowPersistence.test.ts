import assert from 'node:assert/strict'
import { accountEntryBusinessSnapshot, planAccountRowPersistence } from './accountRowPersistence'
import type { AccountEntryDraft } from '../types'

function row(syncKey: string, version: number, sortOrder: number, amount: number): AccountEntryDraft {
  return {
    id: version > 0 ? sortOrder + 1 : undefined,
    syncKey,
    version,
    sortOrder,
    date: '2026-08-20',
    direction: 'INCOME',
    entryType: '其他',
    subject: syncKey,
    paymentMethod: '现金',
    depositId: null,
    debtLedgerId: null,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount,
    remark: '',
  }
}

const saved = [row('row-a', 2, 0, 10), row('row-b', 3, 1, 20)]
assert.equal(planAccountRowPersistence(structuredClone(saved), structuredClone(saved)), null)

const technicalOnly = structuredClone(saved)
technicalOnly[0].id = 999
technicalOnly[0].version = 99
technicalOnly[0].sortOrder = 0
assert.equal(accountEntryBusinessSnapshot(technicalOnly[0]), accountEntryBusinessSnapshot(saved[0]))
assert.equal(planAccountRowPersistence(technicalOnly, saved), null)

const changed = structuredClone(saved)
changed[1].amount = 25
assert.deepEqual(planAccountRowPersistence(changed, saved), {
  kind: 'patch',
  syncKey: 'row-b',
  entry: changed[1],
  snapshot: accountEntryBusinessSnapshot(changed[1]),
  expectedVersion: 3,
})

const created = [...structuredClone(saved), row('row-c', 0, 2, 30)]
assert.equal((planAccountRowPersistence(created, saved) as { kind: string }).kind, 'patch')
assert.equal((planAccountRowPersistence(created, saved) as { expectedVersion: number }).expectedVersion, 0)

assert.deepEqual(planAccountRowPersistence([saved[1]], saved), {
  kind: 'delete',
  syncKey: 'row-a',
  expectedVersion: 2,
})

const reordered = [
  { ...saved[1], sortOrder: 0 },
  { ...saved[0], sortOrder: 1 },
]
assert.deepEqual(planAccountRowPersistence(reordered, saved), {
  kind: 'reorder',
  items: [
    { syncKey: 'row-b', expectedVersion: 3 },
    { syncKey: 'row-a', expectedVersion: 2 },
  ],
})

// 编辑中的行被顺延，同一天其他行照常保存
const bothChanged = structuredClone(saved)
bothChanged[0].amount = 11
bothChanged[1].amount = 22
assert.equal(
  (planAccountRowPersistence(bothChanged, saved, 'row-a') as { syncKey: string }).syncKey,
  'row-b',
)

// 只有编辑中的行有改动时返回 deferred，调用方不能当作已保存
const onlyEditingChanged = structuredClone(saved)
onlyEditingChanged[0].amount = 11
assert.equal(planAccountRowPersistence(onlyEditingChanged, saved, 'row-a'), 'deferred')
assert.equal(planAccountRowPersistence(structuredClone(saved), saved, 'row-a'), null)

// 编辑中的行被移除时，删除同样顺延
assert.equal(planAccountRowPersistence([saved[1]], saved, 'row-a'), 'deferred')

// 纯排序变化与单元格编辑无关，仍然照常下发
assert.equal((planAccountRowPersistence(reordered, saved, 'row-a') as { kind: string }).kind, 'reorder')

// 顺延的行同时有内容改动时，不下发整表 reorder，避免与待写入的行打架
const reorderedAndChanged = [
  { ...structuredClone(saved[1]), sortOrder: 0 },
  { ...structuredClone(saved[0]), sortOrder: 1, amount: 77 },
]
assert.equal(planAccountRowPersistence(reorderedAndChanged, saved, 'row-a'), 'deferred')

// 支持一次顺延多行（如编辑中的行 + 暂缓确认的负余额行），不阻断其余行保存
const threeChanged = [...structuredClone(bothChanged), row('row-c', 0, 2, 30)]
assert.equal(
  (planAccountRowPersistence(threeChanged, saved, new Set(['row-a', 'row-b'])) as { syncKey: string }).syncKey,
  'row-c',
)
assert.equal(planAccountRowPersistence(bothChanged, saved, new Set(['row-a', 'row-b'])), 'deferred')

console.log('账户前端行级保存规划测试通过')
