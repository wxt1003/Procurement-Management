import assert from 'node:assert/strict'
import { purchasePaymentDifference as difference } from './purchasePaymentDifference'

assert.equal(difference(100, 80, true), '少付 ¥20.00')
assert.equal(difference(100, 120, true), '多付 ¥20.00')
assert.equal(difference(100, 100, true), null)
assert.equal(difference(100, 0, true), '少付 ¥100.00')
assert.equal(difference(100, 0, false), null, '未登记付款不应当作少付')
assert.equal(difference(100, null, true), null, '历史记录缺少实付金额时不猜测')
assert.equal(difference(100, undefined, true), null)
assert.equal(difference(0.1 + 0.2, 0.3, true), null, '浮点误差不能产生警告')
assert.equal(difference(100.01, 100, true), '少付 ¥0.01')
assert.equal(difference(100, 100.01, true), '多付 ¥0.01')
assert.equal(difference(-100, -80, true, true), '少退 ¥20.00')
assert.equal(difference(-100, -120, true, true), '多退 ¥20.00')
assert.equal(difference(-100, -100, true, true), null)
assert.equal(difference(100, Number.NaN, true), null)
assert.equal(difference(Number.POSITIVE_INFINITY, 100, true), null)
console.log('采购付款差额、退款方向、分币精度与历史空金额测试通过')
