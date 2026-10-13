/**
 * 费用分摊计算（用户给的三个场景）：按比例分公共费用（分到分、零头给最后一行）+ 编号自己的费用，每单位分摊到分
 */
import assert from 'node:assert/strict'
import { allocateFreight } from './freightAllocation'

const line = (recordId: number, qty: number, basisValue: number | null, extra: Record<string, unknown> = {}) =>
  ({ recordId, qty, basisValue, boxes: 0, ownMode: 'none' as const, ownValue: 0, ...extra })

// 场景 1：A 2 吨 700 片、B 4 吨 600 片、C 3 吨 600 片，按重量分 1200
const s1 = allocateFreight([{ name: '运费', amount: 1000 }, { name: '下车费', amount: 200 }], [
  line(1, 700, 2000), line(2, 600, 4000), line(3, 600, 3000),
])
assert.deepEqual(s1.errors, [])
assert.deepEqual(s1.lines.map(l => l.share), [266.67, 533.33, 400])
assert.deepEqual(s1.lines.map(l => l.unitFee), [0.38, 0.89, 0.67])
assert.equal(s1.allocated, 1200, '分出去的合计正好等于费用')
assert.equal(s1.booked, 1202, '每片取到分记进成本：266 + 534 + 402，比费用多 2 元尾差')

// 场景 2：A 另有 50 元取货费
const s2 = allocateFreight([{ name: '运费', amount: 1200 }], [
  line(1, 700, 2000, { ownMode: 'fixed', ownValue: 50 }), line(2, 600, 4000), line(3, 600, 3000),
])
assert.equal(s2.total, 1250)
assert.equal(s2.lines[0].total, 316.67)
assert.equal(s2.lines[0].unitFee, 0.45)

// 场景 3：没有公共费用，按件各收各的：A 3 件 × 20 ÷ 6 片，B 4 件 × 10 ÷ 4 平方
const s3 = allocateFreight([], [
  line(1, 6, null, { boxes: 3, ownMode: 'rate', ownValue: 20 }),
  line(2, 4, null, { boxes: 4, ownMode: 'rate', ownValue: 10 }),
])
assert.deepEqual(s3.errors, [], '没有公共费用时不需要比例依据')
assert.deepEqual(s3.lines.map(l => l.unitFee), [10, 10])
assert.equal(s3.total, 100)

// 零头给最后一行
const odd = allocateFreight([{ name: '运费', amount: 100 }], [line(1, 1, 1), line(2, 1, 1), line(3, 1, 1)])
assert.deepEqual(odd.lines.map(l => l.share), [33.33, 33.33, 33.34])

// 负数、缺依据、没费用
assert.match(allocateFreight([{ name: '抹零', amount: -20 }], [line(1, 1, 1)]).errors.join(), /负数/)
const missing = allocateFreight([{ name: '运费', amount: 100 }], [line(1, 1, 1), line(2, 1, null)])
assert.deepEqual(missing.missing, [2])
assert.match(allocateFreight([], [line(1, 1, 1)]).errors.join(), /还没录费用/)

console.log('费用分摊计算（按比例、单独费用、尾差、校验）测试通过')
