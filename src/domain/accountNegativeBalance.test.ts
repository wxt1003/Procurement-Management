import assert from 'node:assert/strict'
import type { AccountEntryDraft } from '../types'
import {
  detectNegativeBalanceExpense,
  formatNegativeBalanceMessage,
  negativeBalanceSignature,
} from './accountNegativeBalance'

function entry(overrides: Partial<AccountEntryDraft>): AccountEntryDraft {
  return {
    syncKey: 'row-1',
    date: '2026-12-03',
    direction: 'EXPENSE',
    entryType: '费用',
    subject: '日常开支',
    paymentMethod: '微信',
    amount: -100,
    remark: '',
    ...overrides,
  }
}

/* ── 1. 新增支出：余额足够不提醒，刚好为 0 不提醒，为负则提醒 ── */
assert.equal(
  detectNegativeBalanceExpense({ 微信: 500 }, [], entry({ amount: -200 })),
  null,
  '余额足够时不提醒',
)
assert.equal(
  detectNegativeBalanceExpense({ 微信: 500 }, [], entry({ amount: -500 })),
  null,
  '支出后余额刚好为 0 不提醒',
)
const overAlert = detectNegativeBalanceExpense(
  { 微信: 300 },
  [entry({ syncKey: 'inc-1', direction: 'INCOME', entryType: '销售单', amount: 100 })],
  entry({ syncKey: 'exp-1', subject: '买建材', amount: -500 }),
)
assert.deepEqual(overAlert, {
  syncKey: 'exp-1',
  paymentMethod: '微信',
  subject: '买建材',
  expenseAmount: 500,
  balanceBefore: 400,
  balanceAfter: -100,
  signature: negativeBalanceSignature('微信', -500),
})
assert.equal(
  formatNegativeBalanceMessage(overAlert!),
  '保存该笔支出（「买建材」，支出 ¥500.00）后，「微信」账户余额将由 ¥400.00 变为 −¥100.00。\n\n是否继续保存该笔流水记录？',
)

/* ── 2. 已保存为负余额的支出：只改备注/科目或调小支出不重复提醒，加大支出提醒 ── */
const savedExp = entry({ syncKey: 'exp-1', amount: -500 })
assert.equal(
  detectNegativeBalanceExpense({ 微信: 300 }, [savedExp], { ...savedExp, remark: '补备注', subject: '新科目' }),
  null,
  '只改备注或科目不重复提醒',
)
assert.equal(
  detectNegativeBalanceExpense({ 微信: 300 }, [savedExp], { ...savedExp, amount: -400 }),
  null,
  '调小支出金额（余额仍为负但变大）不提醒',
)
const largerAlert = detectNegativeBalanceExpense({ 微信: 300 }, [savedExp], { ...savedExp, amount: -600 })
assert.deepEqual(largerAlert, {
  syncKey: 'exp-1',
  paymentMethod: '微信',
  subject: '日常开支',
  expenseAmount: 600,
  balanceBefore: -200,
  balanceAfter: -300,
  signature: negativeBalanceSignature('微信', -600),
})

/* ── 3. 切换支付方式到余额不足的账户时提醒 ── */
const savedOnAlipay = entry({ syncKey: 'exp-2', paymentMethod: '支付宝', amount: -500 })
const switchedAlert = detectNegativeBalanceExpense(
  { 支付宝: 1000, 微信: 200 },
  [savedOnAlipay],
  { ...savedOnAlipay, paymentMethod: '微信' },
)
assert.equal(switchedAlert?.balanceBefore, 200)
assert.equal(switchedAlert?.balanceAfter, -300)

/* ── 4. 收入流水或未选账户不触发 ── */
assert.equal(
  detectNegativeBalanceExpense({ 微信: -500 }, [], entry({ direction: 'INCOME', amount: 100 })),
  null,
  '收入流水不触发提醒',
)
assert.equal(
  detectNegativeBalanceExpense({ 微信: 0 }, [], entry({ paymentMethod: '', amount: -100 })),
  null,
  '未选支付方式不触发提醒',
)

/* ── 5. 科目为空时文案自然 ── */
const noSubject = detectNegativeBalanceExpense({ 现金: 0 }, [], entry({ paymentMethod: '现金', subject: '', amount: -88.5 }))
assert.equal(
  formatNegativeBalanceMessage(noSubject!),
  '保存该笔支出（支出 ¥88.50）后，「现金」账户余额将由 ¥0.00 变为 −¥88.50。\n\n是否继续保存该笔流水记录？',
)

console.log('✅ accountNegativeBalance tests passed')
