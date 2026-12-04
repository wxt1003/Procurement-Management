import assert from 'node:assert/strict'
import { summarizeExpenseSubtypes, typeGroupName } from './accountExpense'

assert.deepEqual(
  summarizeExpenseSubtypes([]),
  [
    { subtype: 'DAILY', label: '日常开支', amount: 0, count: 0 },
    { subtype: 'PURCHASE', label: '货款', amount: 0, count: 0 },
    { subtype: 'COST', label: '成本', amount: 0, count: 0 },
    { subtype: 'LOGISTICS', label: '物流费', amount: 0, count: 0 },
  ],
  '空列表按 日常开支 / 货款 / 成本 / 物流费 固定顺序返回零汇总',
)

const summary = summarizeExpenseSubtypes([
  { entryType: '费用', expenseSubtype: 'DAILY', amount: -20.1 },
  { entryType: '费用', expenseSubtype: null, amount: -0.2 }, // 未标子类的费用归入日常开支
  { entryType: '费用', expenseSubtype: 'DAILY', amount: 30 }, // 正数收入归当日总收入，不计入支出汇总
  { entryType: '费用', expenseSubtype: 'PURCHASE', amount: -400.5 },
  { entryType: '费用', expenseSubtype: 'PURCHASE', amount: 50 }, // 货款退款（正数）不抵减支出
  { entryType: '费用', expenseSubtype: 'COST', amount: -120.25 },
  { entryType: '成本', expenseSubtype: null, amount: -79.75 }, // 旧「成本」类型归入成本子类
  { entryType: '费用', expenseSubtype: 'LOGISTICS', amount: -35.8 },
  { entryType: '费用', expenseSubtype: 'LOGISTICS', amount: 0 }, // 0 元不计笔数
  { entryType: '销售单', expenseSubtype: null, amount: -88 }, // 非费用大类的退货退款不计入费用子类
  { entryType: '欠款入账', expenseSubtype: null, amount: -60 },
  { entryType: '定金', expenseSubtype: null, amount: -100 },
  { entryType: '其他', expenseSubtype: null, amount: -15 },
])

assert.deepEqual(
  summary,
  [
    { subtype: 'DAILY', label: '日常开支', amount: 20.3, count: 2 },
    { subtype: 'PURCHASE', label: '货款', amount: 400.5, count: 1 },
    { subtype: 'COST', label: '成本', amount: 200, count: 2 },
    { subtype: 'LOGISTICS', label: '物流费', amount: 35.8, count: 1 },
  ],
  '按四小类准确汇总费用支出金额（精确到分）与笔数，排除正数收入及非费用大类支出',
)

assert.equal(typeGroupName({ entryType: '费用', expenseSubtype: 'DAILY' }), '日常开支')
assert.equal(typeGroupName({ entryType: '费用', expenseSubtype: 'PURCHASE' }), '货款')
assert.equal(typeGroupName({ entryType: '费用', expenseSubtype: 'COST' }), '成本')
assert.equal(typeGroupName({ entryType: '费用', expenseSubtype: 'LOGISTICS' }), '物流费')
assert.equal(typeGroupName({ entryType: '费用', expenseSubtype: null }), '日常开支', '未标子类的费用归入日常开支分组')
assert.equal(typeGroupName({ entryType: '成本', expenseSubtype: null }), '成本', '旧成本类型归入成本分组')
assert.equal(typeGroupName({ entryType: '销售单' }), '销售单')
assert.equal(typeGroupName({ entryType: '定金' }), '定金')
assert.equal(typeGroupName({ entryType: '欠款入账' }), '欠款入账')
assert.equal(typeGroupName({ entryType: '其他' }), '其他')
assert.equal(typeGroupName({ entryType: '' }), '其他', '空类型归入其他分组')
assert.equal(typeGroupName({}), '其他')

console.log('费用四子类支出汇总与按类型分组测试通过')
