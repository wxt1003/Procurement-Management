import assert from 'node:assert/strict'
import { axisYuan, bucketDaily, bucketPurchaseDaily, classifyAbc, deltaOf, periodOf, shiftYear, yuan } from './analyticsPresentation'

// 时间段与对比期间
assert.deepEqual(periodOf('d7', '2026-10-12').range, { from: '2026-10-06', to: '2026-10-12' })
assert.deepEqual(periodOf('d7', '2026-10-12').previous, { from: '2026-09-29', to: '2026-10-05' })
assert.deepEqual(periodOf('mtd', '2026-10-12').previous, { from: '2026-09-01', to: '2026-09-12' }, '本月对比上月同期')
assert.deepEqual(periodOf('mtd', '2026-03-31').previous, { from: '2026-02-01', to: '2026-02-28' }, '上月没有这一天取月末')
assert.deepEqual(periodOf('lm', '2026-01-05').range, { from: '2025-12-01', to: '2025-12-31' })
assert.deepEqual(periodOf('lm', '2026-01-05').previous, { from: '2025-11-01', to: '2025-11-30' })

// 同比按日历日；闰日退到 2-28
assert.equal(shiftYear('2026-10-12', -1), '2025-10-12')
assert.equal(shiftYear('2028-02-29', -1), '2027-02-28')

// 按周汇总（周一开头），毛利率只算有成本的部分
const points = [
  { date: '2026-10-04', netCents: 100, profitCents: 30, costedCents: 100 }, // 周日
  { date: '2026-10-05', netCents: 200, profitCents: 50, costedCents: 100 }, // 周一
  { date: '2026-10-06', netCents: 300, profitCents: null, costedCents: null },
]
const weeks = bucketDaily(points, 'week')
assert.equal(weeks.length, 2)
assert.equal(weeks[0].label, '10-04')
assert.equal(weeks[1].netCents, 500)
assert.equal(weeks[1].marginRate, 0.5)
assert.equal(bucketDaily(points, 'month')[0].label, '10月')

// ABC：前 70% 为 A
const abc = classifyAbc([
  { code: 'a', spec: '', netCents: 700, qty: 1, marginRate: null },
  { code: 'b', spec: '', netCents: 200, qty: 1, marginRate: null },
  { code: 'c', spec: '', netCents: 100, qty: 1, marginRate: null },
  { code: 'd', spec: '', netCents: -50, qty: -1, marginRate: null },
])
assert.deepEqual(abc.map(row => row.cls), ['A', 'B', 'C'], '净额为负的不分级')

// 环比 / 同比
assert.deepEqual(deltaOf(110, 100), { text: '10.0%', tone: 'good', arrow: '▲' })
assert.equal(deltaOf(0.05, 0.03, { upIsGood: false, isRate: true }).tone, 'bad', '退货率上升是坏事')
assert.equal(deltaOf(100, 0).text, '无可比数据')
assert.equal(yuan(987600), '¥9,876')
assert.equal(yuan(42700000), '¥427,000', '金额写全，不折成「万」')
assert.equal(yuan(-8000), '−¥80', '负号放在 ¥ 前面')
assert.equal(yuan(-20), '¥0', '四舍五入为 0 时不出负号')
assert.equal(axisYuan(123456700), '1,234,567')

// 采购趋势按周汇总（周一开头）
const purchaseWeeks = bucketPurchaseDaily([
  { date: '2026-10-04', directNetCents: 1000, orderNetCents: 0, freightCents: 200, returnCents: 0 }, // 周日
  { date: '2026-10-05', directNetCents: 2000, orderNetCents: 5000, freightCents: 300, returnCents: 100 }, // 周一
  { date: '2026-10-06', directNetCents: 1500, orderNetCents: 0, freightCents: 100, returnCents: 0 },
], 'week')
assert.equal(purchaseWeeks.length, 2)
assert.equal(purchaseWeeks[0].totalNetCents, 1200)
assert.equal(purchaseWeeks[1].directNetCents, 3500)
assert.equal(purchaseWeeks[1].orderNetCents, 5000)
assert.equal(purchaseWeeks[1].freightCents, 400)
assert.equal(purchaseWeeks[1].returnCents, 100)
assert.equal(purchaseWeeks[1].totalNetCents, 8900)

console.log('✅ analyticsPresentation tests passed')
