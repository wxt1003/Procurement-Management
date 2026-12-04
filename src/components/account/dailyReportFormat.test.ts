import assert from 'node:assert/strict'
import { feeGroups, feeMetaText, salesBreakdown } from './dailyReportFormat'
import { sumMoney } from '../../utils/money'
import type { DailyReport } from '../../types'

const fees: DailyReport['fees'] = [
  { detail: '话费', method: '微信', amount: -30.50, subtype: 'DAILY' },
  { detail: '废品收入', method: '现金', amount: 20.10, subtype: 'DAILY' },
  { detail: '陶壹货款', method: '微信', amount: -400.00, subtype: 'PURCHASE' },
  { detail: '退货退款', method: '微信', amount: 50.00, subtype: 'PURCHASE' },
  { detail: '物流单号：SF001', method: '微信', amount: -45.25, subtype: 'LOGISTICS' },
]
const costs: NonNullable<DailyReport['costs']> = [
  { detail: '采购成本', method: '微信', amount: -500.25, subtype: 'COST' },
  { detail: '成本退款', method: '微信', amount: 50.10, subtype: 'COST' },
]

const groups = feeGroups({ fees, costs })
assert.deepEqual(
  groups.map(group => [group.title, group.isCost, group.rows.length, sumMoney(group.rows.map(row => row.amount))]),
  [
    ['日常开支', false, 2, -10.40],
    ['货款', true, 2, -350.00],
    ['物流费', true, 1, -45.25],
    ['成本', true, 2, -450.15],
  ],
  '按日常开支、货款、物流费、成本四个小类顺序分组，并标记成本项与分别统计笔数与小计',
)
assert.equal(feeMetaText({ fees, costs }), '日常开支 2 笔，货款 2 笔，物流费 1 笔，成本 2 笔')
assert.deepEqual(groups[3].rows, costs, '成本退款也归成本，不混入其他分类')
assert.equal(sumMoney(groups.flatMap(group => group.rows.map(row => row.amount))), -855.80, '净额包含各分类且只计一次')
assert.deepEqual(feeGroups({ fees: [], costs }), [{ title: '成本', rows: costs, isCost: true }], '只有成本时仍显示成本明细')
assert.equal(feeMetaText({ fees: [], costs }), '日常开支 0 笔，货款 0 笔，物流费 0 笔，成本 2 笔')
assert.deepEqual(feeGroups({ fees, costs: [] }).map(group => [group.title, group.isCost]), [['日常开支', false], ['货款', true], ['物流费', true]])
assert.deepEqual(feeGroups({ fees: [], costs: [] }), [])

const legacyFees = [
  { detail: '运费支出', method: '微信', amount: -20.15 },
  { detail: '运费收入', method: '现金', amount: 30.20 },
]
assert.deepEqual(feeGroups({ fees: legacyFees, costs }).map(group => [group.title, group.isCost]), [['支出', false], ['收入', false], ['成本', true]], '兼容未返回子类的旧服务端并标记成本项')
assert.deepEqual(feeGroups({ fees: legacyFees }).map(group => group.title), ['支出', '收入'], '兼容未返回子类的旧服务端')
assert.equal(feeMetaText({ fees: legacyFees }), '支出 1 笔，收入 1 笔，成本 0 笔', '兼容旧服务端的汇总文案')

assert.deepEqual(
  salesBreakdown({ salesTodayOut: 1250.37, salesTodayReturn: 85.12 }),
  {
    out: '1,250.37',
    ret: '85.12',
    text: '出货 1,250.37 / 退货 85.12',
    title: '出货金额 1,250.37 / 退货金额 85.12',
  },
  '今日销售额副标题格式化出货与退货金额',
)
assert.deepEqual(
  salesBreakdown({ salesTodayOut: 0, salesTodayReturn: 0 }),
  {
    out: '0.00',
    ret: '0.00',
    text: '出货 0.00 / 退货 0.00',
    title: '出货金额 0.00 / 退货金额 0.00',
  },
  '零金额也保持固定格式显示',
)
assert.equal(salesBreakdown({}), null, '兼容未返回出货 / 退货分项的旧服务端')
assert.equal(salesBreakdown({ salesTodayOut: 100 }), null, '缺少任一分项时不展示不完整副标题')
assert.equal(salesBreakdown({ salesTodayReturn: 20 }), null, '缺少出货分项时不展示不完整副标题')

console.log('日报销售额分项与费用四小类分组、汇总、净额测试通过')
