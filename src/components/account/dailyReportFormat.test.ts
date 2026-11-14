import assert from 'node:assert/strict'
import { feeGroups } from './dailyReportFormat'
import { sumMoney } from '../../utils/money'

const fees = [
  { detail: '运费支出', method: '微信', amount: -20.15 },
  { detail: '运费收入', method: '现金', amount: 30.20 },
]
const costs = [
  { detail: '采购成本', method: '微信', amount: -500.25 },
  { detail: '成本退款', method: '微信', amount: 50.10 },
]
const groups = feeGroups({ fees, costs })
assert.deepEqual(groups.map(group => [group.title, group.rows.length]), [['支出', 1], ['收入', 1], ['成本', 2]])
assert.deepEqual(groups[2].rows, costs, '成本退款也归成本，不混入费用收入')
assert.equal(sumMoney(groups.flatMap(group => group.rows.map(row => row.amount))), -440.10, '净额包含各分类且只计一次')
assert.deepEqual(feeGroups({ fees: [], costs }), [{ title: '成本', rows: costs }], '只有成本时仍显示成本明细')
assert.deepEqual(feeGroups({ fees, costs: [] }).map(group => group.title), ['支出', '收入'])
assert.deepEqual(feeGroups({ fees }).map(group => group.title), ['支出', '收入'], '兼容旧服务端')
assert.deepEqual(feeGroups({ fees: [], costs: [] }), [])
console.log('日报费用 / 成本独立分类与净额测试通过')
