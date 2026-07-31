import assert from 'node:assert/strict'
import { depositStatusChangedDate, depositStatusIcon, depositStatusTooltip } from './accountPresentation'

assert.equal(depositStatusChangedDate({
  status: 'PENDING_DEDUCTION',
  updatedAt: '2026-07-21 10:00:00',
  statusChangedAt: '',
}), '')

assert.equal(depositStatusChangedDate({
  status: 'DEDUCTED',
  updatedAt: '2026-07-21 10:00:00',
  statusChangedAt: '2026-07-22 09:30:00',
}), '2026-07-22')

assert.equal(depositStatusChangedDate({
  status: 'REFUNDED',
  updatedAt: '2026-07-23T15:20:00.000Z',
}), '2026-07-23')

assert.equal(depositStatusChangedDate({
  status: 'REFUNDED',
  updatedAt: '',
}), '')

assert.equal(depositStatusIcon('DEDUCTED'), 'ti ti-circle-check')
assert.equal(depositStatusIcon('REFUNDED'), 'ti ti-arrow-back-up')
assert.notEqual(depositStatusIcon('DEDUCTED'), depositStatusIcon('REFUNDED'))

assert.equal(depositStatusTooltip({
  status: 'DEDUCTED',
  statusChangeReason: '订单结算',
}), '已抵扣')
assert.equal(depositStatusTooltip({
  status: 'REFUNDED',
  statusChangeReason: ' 客户取消订单 ',
}), '已退款｜退款原因：客户取消订单')
assert.equal(depositStatusTooltip({
  status: 'REFUNDED',
  statusChangeReason: '',
}), '已退款｜退款原因：未记录')

console.log('定金状态变更日期展示规则测试通过')
