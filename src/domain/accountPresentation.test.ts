import assert from 'node:assert/strict'
import { accountGroupAccent, depositStatusChangedDate, depositStatusIcon, depositStatusPillStyle, depositStatusTooltip, displayBillSubject, entryTypeIcon, entryTypePillStyle, paymentMethodIcon } from './accountPresentation'

assert.equal(paymentMethodIcon('微信'), 'chat')
assert.equal(paymentMethodIcon('微信支付'), 'chat')
assert.equal(paymentMethodIcon('支付宝'), 'scan')
assert.equal(paymentMethodIcon('支付宝转账'), 'scan')
assert.equal(paymentMethodIcon('现金'), 'money')
assert.equal(paymentMethodIcon('备用金'), 'money')
assert.equal(paymentMethodIcon('银行卡'), 'building-bank')
assert.equal(paymentMethodIcon('对公转账'), 'building-bank')
assert.equal(paymentMethodIcon('挂账'), 'receipt')
assert.equal(paymentMethodIcon('刷卡'), 'payment')
assert.equal(paymentMethodIcon('其他方式'), 'wallet')
assert.equal(paymentMethodIcon(null), 'wallet')

assert.equal(entryTypeIcon('费用'), 'receipt')
assert.equal(entryTypeIcon('日常开支'), 'receipt')
assert.equal(entryTypeIcon('货款'), 'link')
assert.equal(entryTypeIcon('成本'), 'calculator')
assert.equal(entryTypeIcon('物流费'), 'vehicle-truck')
assert.equal(entryTypeIcon('销售单'), 'vehicle-truck')
assert.equal(entryTypeIcon('定金'), 'coin-multiple')
assert.equal(entryTypeIcon('欠款入账'), 'book-coins')
assert.equal(entryTypeIcon('其他'), 'more-horizontal')
assert.notEqual(entryTypeIcon('定金'), entryTypeIcon('欠款入账'))
assert.notEqual(entryTypeIcon('定金'), entryTypeIcon('费用'))
assert.notEqual(entryTypeIcon('销售单'), entryTypeIcon('费用'))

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

assert.equal(depositStatusIcon('DEDUCTED'), 'checkmark-circle')
assert.equal(depositStatusIcon('REFUNDED'), 'arrow-undo')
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

assert.equal(displayBillSubject('XSCKD-20260816-0001'), 'XSCKD-20260816-0001')
assert.equal(displayBillSubject('XSTHD-20260816-0002'), 'XSTHD-20260816-0002')
assert.equal(displayBillSubject('CKD-20260816-0003'), 'CKD-20260816-0003')
assert.equal(displayBillSubject('THD-20260816-0004'), 'THD-20260816-0004')
assert.equal(displayBillSubject('20260816-0005'), '20260816-0005')
assert.equal(displayBillSubject({ subject: 'XSCKD-20260816-0006' }), 'XSCKD-20260816-0006')
assert.equal(displayBillSubject({ subject: 'XSTHD-20260816-0007' }), 'XSTHD-20260816-0007')
assert.equal(displayBillSubject(''), '')
assert.equal(displayBillSubject(undefined), '')
assert.equal(displayBillSubject(null), '')

const pendingStyle = depositStatusPillStyle('PENDING_DEDUCTION')
assert.equal(pendingStyle['--method-pill-bg'], '#FFF7ED')
assert.equal(pendingStyle['--method-pill-text'], '#C2410C')

const deductedStyle = depositStatusPillStyle('DEDUCTED')
assert.equal(deductedStyle['--method-pill-bg'], '#F0FDF4')
assert.equal(deductedStyle['--method-pill-text'], '#15803D')

const refundedStyle = depositStatusPillStyle('REFUNDED')
assert.equal(refundedStyle['--method-pill-bg'], '#F3F4F6')
assert.equal(refundedStyle['--method-pill-text'], '#4B5563')

const feeStyle = entryTypePillStyle('费用')
const salesStyle = entryTypePillStyle('销售单')
const depositTypeStyle = entryTypePillStyle('定金')
const debtTypeStyle = entryTypePillStyle('欠款入账')
const otherTypeStyle = entryTypePillStyle('其他')

assert.equal(feeStyle['--method-pill-bg'], 'var(--fui-neutral-bg-2, #FAFAFA)')
assert.equal(feeStyle['--method-pill-text'], 'var(--fui-text-1, #242424)')
assert.equal(salesStyle['--method-pill-bg'], feeStyle['--method-pill-bg'])
assert.equal(depositTypeStyle['--method-pill-bg'], feeStyle['--method-pill-bg'])
assert.equal(debtTypeStyle['--method-pill-bg'], feeStyle['--method-pill-bg'])
assert.equal(otherTypeStyle['--method-pill-bg'], feeStyle['--method-pill-bg'])

assert.equal(accountGroupAccent('type', '销售单'), 'var(--fui-brand)')
assert.equal(accountGroupAccent('type', '定金'), 'var(--fui-warning-fg)')
assert.equal(accountGroupAccent('type', '欠款入账'), 'var(--fui-success-fg)')
assert.equal(accountGroupAccent('type', '日常开支'), 'var(--fui-text-3)')
assert.equal(accountGroupAccent('type', '货款'), 'var(--fui-chart-2)')
assert.equal(accountGroupAccent('type', '成本'), 'var(--fui-chart-7)')
assert.equal(accountGroupAccent('type', '物流费'), 'var(--fui-chart-3)')
assert.equal(accountGroupAccent('payment', '微信'), 'var(--fui-success-fg)')
assert.equal(accountGroupAccent('payment', '支付宝'), 'var(--fui-brand)')
assert.equal(accountGroupAccent('payment', '现金'), 'var(--fui-warning-fg)')
assert.equal(accountGroupAccent('payment', '对公转账'), 'var(--fui-chart-7)')
assert.match(accountGroupAccent('payment', '自定义账户'), /^var\(--fui-chart-\d+\)$/)

console.log('定金状态变更日期展示规则与单据科目展示规则及状态胶囊色彩测试通过')


